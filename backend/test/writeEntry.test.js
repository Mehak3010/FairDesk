'use strict';

process.env.TABLE_NAME = 'FairDraw-test';

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');

const ddbMock = mockClient(DynamoDBDocumentClient);
const writeEntry = require('../src/handlers/writeEntry');

const body = (over) =>
  JSON.stringify({ dropId: 'drop_1', userId: 'u1', receipt: 'a'.repeat(64), ...over });

const sqsEvent = (...bodies) => ({ Records: bodies.map((b, i) => ({ messageId: `m${i}`, body: b })) });

beforeEach(() => ddbMock.reset());

describe('writeEntry', () => {
  it('writes one entry with a conditional put and reports no failures', async () => {
    ddbMock.on(PutCommand).resolves({});
    const res = await writeEntry.handler(sqsEvent(body()));

    expect(res.batchItemFailures).toEqual([]);
    const call = ddbMock.commandCalls(PutCommand)[0];
    expect(call.args[0].input.ConditionExpression).toBe('attribute_not_exists(SK)');
    expect(call.args[0].input.Item.SK).toBe('USER#u1');
  });

  it('treats a duplicate (ConditionalCheckFailedException) as an idempotent no-op', async () => {
    ddbMock.on(PutCommand).rejects(
      Object.assign(new Error('exists'), { name: 'ConditionalCheckFailedException' })
    );
    const res = await writeEntry.handler(sqsEvent(body()));
    expect(res.batchItemFailures).toEqual([]);
  });

  it('drops a malformed message without retrying it', async () => {
    const res = await writeEntry.handler(sqsEvent(body({ receipt: 'not-hex' })));
    expect(res.batchItemFailures).toEqual([]);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('drops a message that is not valid JSON without retrying it', async () => {
    const res = await writeEntry.handler(sqsEvent('{ definitely not json'));
    expect(res.batchItemFailures).toEqual([]);
    expect(ddbMock.commandCalls(PutCommand)).toHaveLength(0);
  });

  it('returns throttled records for redrive', async () => {
    ddbMock.on(PutCommand).rejects(
      Object.assign(new Error('slow down'), { name: 'ProvisionedThroughputExceededException' })
    );
    const res = await writeEntry.handler(sqsEvent(body()));
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: 'm0' }]);
  });

  it('retries a generic transient failure instead of losing the entry', async () => {
    ddbMock.on(PutCommand).rejects(
      Object.assign(new Error('please retry'), { name: 'InternalServerError' })
    );
    const res = await writeEntry.handler(sqsEvent(body()));
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: 'm0' }]);
  });

  it('retries only the failing record in a mixed batch', async () => {
    ddbMock.on(PutCommand).callsFake((input) => {
      if (input.Item.SK === 'USER#u1') {
        throw Object.assign(new Error('boom'), { name: 'InternalServerError' });
      }
      return {};
    });
    const res = await writeEntry.handler(sqsEvent(body(), body({ userId: 'u2' })));
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: 'm0' }]);
  });
});
