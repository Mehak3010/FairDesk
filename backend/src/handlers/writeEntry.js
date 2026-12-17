'use strict';

/**
 * SQS consumer: writes entries to DynamoDB.
 *
 * One entry per user per drop is enforced by a conditional put
 * (attribute_not_exists(SK)). A duplicate is an idempotent no-op, which is what
 * makes a double click safe.
 *
 * A message is dropped ONLY when it is malformed (bad JSON or a missing/invalid
 * field) - a redelivery would never help. Every other failure is returned in
 * batchItemFailures so SQS retries it and, after maxReceiveCount attempts, the
 * dead-letter queue catches it. The entrant already holds a receipt by the time
 * this runs, so silently swallowing a transient failure would leave them with a
 * receipt that never reaches the list.
 *
 * Needs dynamodb:PutItem.
 */

const { PutCommand } = require('@aws-sdk/lib-dynamodb');
const { ddb, keys } = require('../lib/ddb');
const config = require('../lib/config');

const RECEIPT_RE = /^[0-9a-f]{64}$/;

/** A message we can never process, however many times it is redelivered. */
class MalformedMessageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'MalformedMessageError';
  }
}

async function writeOne(body) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch (_err) {
    throw new MalformedMessageError('Entry message is not valid JSON');
  }

  const { dropId, userId, receipt } = parsed;
  if (
    typeof dropId !== 'string' ||
    !dropId ||
    typeof userId !== 'string' ||
    !userId ||
    typeof receipt !== 'string' ||
    !RECEIPT_RE.test(receipt)
  ) {
    throw new MalformedMessageError('Malformed entry message');
  }

  try {
    await ddb.send(
      new PutCommand({
        TableName: config.tableName(),
        Item: {
          ...keys.entry(dropId, userId),
          entity: 'Entry',
          dropId,
          receipt,
          enteredAt: new Date().toISOString(),
        },
        ConditionExpression: 'attribute_not_exists(SK)',
      })
    );
  } catch (err) {
    if (err.name !== 'ConditionalCheckFailedException') throw err;
    // Already recorded: nothing to do.
  }
}

exports.handler = async (event) => {
  const batchItemFailures = [];
  for (const record of event.Records || []) {
    try {
      await writeOne(record.body);
    } catch (err) {
      // Only a malformed message is dropped. Everything else is redriven, so it
      // is retried and the DLQ catches it if it keeps failing.
      const malformed = err.name === 'MalformedMessageError';
      console.error(
        'writeEntry failed:',
        record.messageId,
        malformed ? '(dropped: malformed)' : '(retrying)',
        err && err.message
      );
      if (!malformed) batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
};
