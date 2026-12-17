'use strict';

/**
 * GET /drops        -> list drops (via GSI1, GSI1PK = DROPS)
 * GET /drops/{id}   -> one drop
 *
 * Read-only. Needs dynamodb:GetItem and dynamodb:Query on the table + index.
 */

const { GetCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');
const { ddb, keys, GSI1_NAME, DROPS_PARTITION } = require('../lib/ddb');
const { json, handle } = require('../lib/http');
const { notFound, badRequest } = require('../lib/errors');
const { deriveStatus } = require('../lib/status');
const config = require('../lib/config');

/** Strips internal fields and adds the derived status. */
function toPublicDrop(drop, now) {
  return {
    id: drop.id,
    name: drop.name,
    capacity: drop.capacity,
    opensAt: drop.opensAt,
    closesAt: drop.closesAt,
    commitment: drop.commitment,
    status: deriveStatus(drop, now),
    listHash: drop.listHash || null,
  };
}

const listDrops = handle(async () => {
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

  const now = new Date();
  const drops = items
    .map((drop) => toPublicDrop(drop, now))
    .sort((a, b) => (a.opensAt < b.opensAt ? -1 : a.opensAt > b.opensAt ? 1 : 0));

  return json(200, { drops });
});

const getDrop = handle(async (event) => {
  const dropId = event.pathParameters && event.pathParameters.id;
  if (!dropId) throw badRequest('Missing dropId');

  const { Item } = await ddb.send(
    new GetCommand({ TableName: config.tableName(), Key: keys.drop(dropId) })
  );
  if (!Item) throw notFound('Unknown drop');

  return json(200, toPublicDrop(Item, new Date()));
});

module.exports = { listDrops, getDrop };
