'use strict';

/**
 * POST /drops/{id}/enter  { "userId": "<uuid>" }
 *
 * Validates input, confirms the drop is OPEN, computes the deterministic receipt
 * and enqueues the write. Returns 202 because the write is asynchronous.
 *
 * Needs dynamodb:GetItem and sqs:SendMessage. This is the only function that
 * holds the receipt pepper.
 *
 * Wire this as the enterDrop handler:
 *   exports.handler = handler
 */

const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { SendMessageCommand } = require('@aws-sdk/client-sqs');
const { ddb, keys } = require('../lib/ddb');
const { sqs } = require('../lib/sqs');
const { json, handle } = require('../lib/http');
const { badRequest, notFound, conflict } = require('../lib/errors');
const { isEnterable } = require('../lib/status');
const { receiptOf } = require('../lib/fairdraw');
const config = require('../lib/config');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DROP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function parseBody(event) {
  if (!event.body) return {};
  try {
    return JSON.parse(event.body);
  } catch {
    throw badRequest('Body must be valid JSON');
  }
}

const handler = handle(async (event) => {
  const dropId = event.pathParameters && event.pathParameters.id;
  if (!dropId || !DROP_ID_RE.test(dropId)) throw badRequest('Invalid dropId');

  const { userId } = parseBody(event);
  if (typeof userId !== 'string' || !UUID_RE.test(userId)) {
    throw badRequest('userId must be a UUID');
  }

  const { Item: drop } = await ddb.send(
    new GetCommand({ TableName: config.tableName(), Key: keys.drop(dropId) })
  );
  if (!drop) throw notFound('Unknown drop');

  if (!isEnterable(drop)) throw conflict('DROP_NOT_OPEN', 'Drop is not open for entries');

  // Deterministic: a double click returns the same receipt and the conditional
  // write downstream rejects the duplicate.
  const receipt = receiptOf(dropId, userId, config.pepper());
  await sqs.send(
    new SendMessageCommand({
      QueueUrl: config.queueUrl(),
      MessageBody: JSON.stringify({ dropId, userId, receipt }),
    })
  );

  return json(202, { receipt });
});

module.exports = { handler };
