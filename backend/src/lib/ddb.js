'use strict';

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');

/** Shared document client. One per container; reused across invocations. */
const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
  marshallOptions: { removeUndefinedValues: true },
});

const GSI1_NAME = 'GSI1';
const DROPS_PARTITION = 'DROPS';

/** Single-table key builders. */
const keys = {
  drop: (dropId) => ({ PK: `DROP#${dropId}`, SK: 'META' }),
  entry: (dropId, userId) => ({ PK: `DROP#${dropId}`, SK: `USER#${userId}` }),
  secret: (dropId) => ({ PK: `DROP#${dropId}` }),
};

module.exports = { ddb, keys, GSI1_NAME, DROPS_PARTITION };
