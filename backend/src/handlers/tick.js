'use strict';

/**
 * EventBridge tick, rate(1 minute).
 *
 * One sweep does two jobs so there is no per-drop scheduling state:
 *   1. Close drops past closesAt + grace, once the entry queue is empty.
 *      Publishes drops/<id>/entries.json (listHash + sorted receipts) and moves
 *      the drop to CLOSED.
 *   2. Draw drops that have been CLOSED for at least the reveal delay.
 *      Reads the seed from FairDrawSecrets, recomputes with the public algorithm,
 *      publishes drops/<id>/result.json and moves the drop to DRAWN.
 *
 * Needs: dynamodb Query/GetItem/UpdateItem (table), dynamodb GetItem (secrets),
 * s3 GetObject/PutObject (published bucket), sqs GetQueueAttributes.
 *
 * The gap between closing and revealing is the entrant's window to check their
 * receipt and archive the list. It is a floor (>= 60s), not a promise of exactly
 * 60s, because the tick only fires once a minute.
 */

const { GetCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { GetQueueAttributesCommand } = require('@aws-sdk/client-sqs');
const { ddb, keys, GSI1_NAME, DROPS_PARTITION } = require('../lib/ddb');
const { s3, entryKey, resultKey } = require('../lib/s3');
const { sqs } = require('../lib/sqs');
const { listHashOf, draw, ALGORITHM_VERSION } = require('../lib/fairdraw');
const { STORED } = require('../lib/status');
const config = require('../lib/config');

async function listDrops() {
  const items = [];
  let ExclusiveStartKey;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: config.tableName(),
        IndexName: GSI1_NAME,
        KeyConditionExpression: 'GSI1PK = :pk',
        ExpressionAttributeValues: { ':pk': DROPS_PARTITION },
        ExclusiveStartKey,
      })
    );
    items.push(...(page.Items || []));
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return items;
}

async function listEntryReceipts(dropId) {
  const receipts = [];
  let ExclusiveStartKey;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: config.tableName(),
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :sk)',
        ExpressionAttributeValues: { ':pk': `DROP#${dropId}`, ':sk': 'USER#' },
        // ConsistentRead matters here: the list is about to be frozen, so a
        // stale read could publish a listHash that misses the most recent
        // entries. It is allowed on a base-table query like this one.
        ConsistentRead: true,
        ExclusiveStartKey,
      })
    );
    for (const item of page.Items || []) receipts.push(item.receipt);
    ExclusiveStartKey = page.LastEvaluatedKey;
  } while (ExclusiveStartKey);
  return receipts.sort();
}

async function queueIsEmpty() {
  const res = await sqs.send(
    new GetQueueAttributesCommand({
      QueueUrl: config.queueUrl(),
      AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
    })
  );
  const attrs = res.Attributes || {};
  const visible = Number(attrs.ApproximateNumberOfMessages || 0);
  const inFlight = Number(attrs.ApproximateNumberOfMessagesNotVisible || 0);
  return visible + inFlight === 0;
}

async function closeDrop(drop) {
  const receipts = await listEntryReceipts(drop.id);
  const listHash = listHashOf(receipts);
  const closedAt = new Date().toISOString();

  try {
    await s3.send(
      new PutObjectCommand({
        Bucket: config.bucketName(),
        Key: entryKey(drop.id),
        ContentType: 'application/json',
        // Create-only: never replace a list entrants may already have archived.
        // The tick runs with reserved concurrency 1, so this is defence in depth.
        IfNoneMatch: '*',
        Body: JSON.stringify(
          { algorithm: ALGORITHM_VERSION, dropId: drop.id, listHash, count: receipts.length, receipts },
          null,
          2
        ),
      })
    );
  } catch (err) {
    const status = err && err.$metadata && err.$metadata.httpStatusCode;
    if (err.name === 'PreconditionFailed' || status === 412) {
      // entries.json already exists (a previous attempt published it but never
      // flipped the status). Keep the published list and just finish the close.
      console.warn('entries.json already published for', drop.id, '- keeping it');
    } else {
      throw err;
    }
  }

  await ddb.send(
    new UpdateCommand({
      TableName: config.tableName(),
      Key: keys.drop(drop.id),
      UpdateExpression: 'SET #s = :closed, closedAt = :now, listHash = :lh',
      ConditionExpression: '#s = :open',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':closed': STORED.CLOSED,
        ':open': STORED.OPEN,
        ':now': closedAt,
        ':lh': listHash,
      },
    })
  );
}

async function readSeed(dropId) {
  const { Item } = await ddb.send(
    new GetCommand({ TableName: config.secretsTableName(), Key: keys.secret(dropId) })
  );
  return Item && Item.seedHex;
}

async function drawDrop(drop) {
  const seedHex = await readSeed(drop.id);
  if (!seedHex) {
    console.error('No seed found for drop', drop.id);
    return false;
  }

  const obj = await s3.send(
    new GetObjectCommand({ Bucket: config.bucketName(), Key: entryKey(drop.id) })
  );
  const entriesDoc = JSON.parse(await obj.Body.transformToString());
  const receipts = entriesDoc.receipts;

  const result = draw({ seedHex, receipts, capacity: drop.capacity });
  const drawnAt = new Date().toISOString();

  await s3.send(
    new PutObjectCommand({
      Bucket: config.bucketName(),
      Key: resultKey(drop.id),
      ContentType: 'application/json',
      Body: JSON.stringify(
        {
          algorithm: ALGORITHM_VERSION,
          dropId: drop.id,
          name: drop.name,
          capacity: drop.capacity,
          seed: seedHex,
          commitment: result.commitment,
          listHash: result.listHash,
          count: receipts.length,
          receipts,
          winners: result.winners,
          closedAt: drop.closedAt || null,
          drawnAt,
        },
        null,
        2
      ),
    })
  );

  await ddb.send(
    new UpdateCommand({
      TableName: config.tableName(),
      Key: keys.drop(drop.id),
      UpdateExpression: 'SET #s = :drawn, drawnAt = :now',
      ConditionExpression: '#s = :closed',
      ExpressionAttributeNames: { '#s': 'status' },
      ExpressionAttributeValues: {
        ':drawn': STORED.DRAWN,
        ':closed': STORED.CLOSED,
        ':now': drawnAt,
      },
    })
  );

  return true;
}

exports.handler = async () => {
  const now = new Date();
  const drops = await listDrops();
  const summary = { closed: [], drawn: [], skipped: [] };

  for (const drop of drops) {
    try {
      if (drop.status === STORED.OPEN) {
        const readyAt = new Date(drop.closesAt).getTime() + config.closeGraceSeconds() * 1000;
        if (now.getTime() >= readyAt && (await queueIsEmpty())) {
          await closeDrop(drop);
          summary.closed.push(drop.id);
        } else {
          summary.skipped.push(drop.id);
        }
      } else if (drop.status === STORED.CLOSED) {
        const closedAt = drop.closedAt ? new Date(drop.closedAt).getTime() : null;
        const readyAt = closedAt === null ? null : closedAt + config.revealDelaySeconds() * 1000;
        if (readyAt !== null && now.getTime() >= readyAt) {
          if (await drawDrop(drop)) summary.drawn.push(drop.id);
          else summary.skipped.push(drop.id);
        } else {
          summary.skipped.push(drop.id);
        }
      }
    } catch (err) {
      console.error('tick failed for drop', drop.id, err && err.message);
      summary.skipped.push(drop.id);
    }
  }

  console.log('tick summary', JSON.stringify(summary));
  return summary;
};
