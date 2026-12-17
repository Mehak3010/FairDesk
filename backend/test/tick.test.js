'use strict';

process.env.TABLE_NAME = 'FairDraw-test';
process.env.SECRETS_TABLE_NAME = 'FairDrawSecrets-test';
process.env.QUEUE_URL = 'https://sqs.us-east-1.amazonaws.com/000000000000/fairdraw-entries';
process.env.BUCKET_NAME = 'fairdraw-published-test';
process.env.CLOSE_GRACE_SECONDS = '30';
process.env.REVEAL_DELAY_SECONDS = '60';

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } = require('@aws-sdk/lib-dynamodb');
const { S3Client, GetObjectCommand, PutObjectCommand } = require('@aws-sdk/client-s3');
const { SQSClient, GetQueueAttributesCommand } = require('@aws-sdk/client-sqs');

const ddbMock = mockClient(DynamoDBDocumentClient);
const s3Mock = mockClient(S3Client);
const sqsMock = mockClient(SQSClient);

const tick = require('../src/handlers/tick');

const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

const drop = (over) => ({
  id: 'drop_1',
  name: 'Summer 01',
  capacity: 2,
  status: 'OPEN',
  opensAt: iso(-7_200_000),
  closesAt: iso(-120_000),
  ...over,
});

const listDropsReturns = (items) =>
  ddbMock.on(QueryCommand, { IndexName: 'GSI1' }).resolves({ Items: items });

// Entry queries have no IndexName; match them by their 'USER#' sort-key prefix.
const listEntriesReturns = (items) =>
  ddbMock.on(QueryCommand, { ExpressionAttributeValues: { ':sk': 'USER#' } }).resolves({ Items: items });

beforeEach(() => {
  ddbMock.reset();
  s3Mock.reset();
  sqsMock.reset();
});

describe('tick: closing', () => {
  it('closes a past-due OPEN drop once the queue is empty', async () => {
    listDropsReturns([drop()]);
    sqsMock.on(GetQueueAttributesCommand).resolves({
      Attributes: { ApproximateNumberOfMessages: '0', ApproximateNumberOfMessagesNotVisible: '0' },
    });
    // Entry query has no IndexName.
    listEntriesReturns([{ receipt: 'bb' }, { receipt: 'aa' }]);
    s3Mock.on(PutObjectCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

    const summary = await tick.handler();
    expect(summary.closed).toEqual(['drop_1']);

    const put = s3Mock.commandCalls(PutObjectCommand)[0];
    const doc = JSON.parse(put.args[0].input.Body);
    expect(doc.receipts).toEqual(['aa', 'bb']); // sorted
    expect(doc.count).toBe(2);
    expect(put.args[0].input.Key).toBe('drops/drop_1/entries.json');
    // Create-only, so an overlapping tick can never replace an archived list.
    expect(put.args[0].input.IfNoneMatch).toBe('*');

    // The entry read must be strongly consistent so the frozen list is not stale.
    const entryQuery = ddbMock
      .commandCalls(QueryCommand)
      .find((call) => call.args[0].input.ConsistentRead === true);
    expect(entryQuery).toBeDefined();
    expect(entryQuery.args[0].input.KeyConditionExpression).toBe('PK = :pk AND begins_with(SK, :sk)');
  });

  it('keeps an already-published list and still finishes the close', async () => {
    listDropsReturns([drop()]);
    sqsMock.on(GetQueueAttributesCommand).resolves({
      Attributes: { ApproximateNumberOfMessages: '0', ApproximateNumberOfMessagesNotVisible: '0' },
    });
    listEntriesReturns([{ receipt: 'aa' }]);
    s3Mock.on(PutObjectCommand).rejects(
      Object.assign(new Error('exists'), { name: 'PreconditionFailed', $metadata: { httpStatusCode: 412 } })
    );
    ddbMock.on(UpdateCommand).resolves({});

    const summary = await tick.handler();
    expect(summary.closed).toEqual(['drop_1']);
    expect(ddbMock.commandCalls(UpdateCommand)).toHaveLength(1);
  });

  it('does not close while the queue still has messages', async () => {
    listDropsReturns([drop()]);
    sqsMock.on(GetQueueAttributesCommand).resolves({
      Attributes: { ApproximateNumberOfMessages: '3' },
    });

    const summary = await tick.handler();
    expect(summary.closed).toEqual([]);
    expect(summary.skipped).toEqual(['drop_1']);
    expect(s3Mock.commandCalls(PutObjectCommand)).toHaveLength(0);
  });

  it('does not close before the grace period elapses', async () => {
    listDropsReturns([drop({ closesAt: iso(-1_000) })]);
    const summary = await tick.handler();
    expect(summary.closed).toEqual([]);
    expect(sqsMock.commandCalls(GetQueueAttributesCommand)).toHaveLength(0);
  });
});

describe('tick: drawing', () => {
  it('draws a CLOSED drop past the reveal delay and publishes the result', async () => {
    listDropsReturns([drop({ status: 'CLOSED', closedAt: iso(-300_000) })]);
    ddbMock.on(GetCommand).resolves({ Item: { seedHex: 'ab'.repeat(32) } });
    s3Mock.on(GetObjectCommand).resolves({
      Body: {
        transformToString: async () =>
          JSON.stringify({ listHash: 'lh', count: 2, receipts: ['aa', 'bb'] }),
      },
    });
    s3Mock.on(PutObjectCommand).resolves({});
    ddbMock.on(UpdateCommand).resolves({});

    const summary = await tick.handler();
    expect(summary.drawn).toEqual(['drop_1']);

    const put = s3Mock.commandCalls(PutObjectCommand)[0];
    const doc = JSON.parse(put.args[0].input.Body);
    expect(doc.seed).toBe('ab'.repeat(32));
    expect(doc.winners).toHaveLength(2);
    expect(put.args[0].input.Key).toBe('drops/drop_1/result.json');
  });

  it('waits when the reveal delay has not elapsed', async () => {
    listDropsReturns([drop({ status: 'CLOSED', closedAt: iso(-5_000) })]);
    const summary = await tick.handler();
    expect(summary.drawn).toEqual([]);
    expect(summary.skipped).toEqual(['drop_1']);
  });

  it('skips and logs when the seed is missing', async () => {
    listDropsReturns([drop({ status: 'CLOSED', closedAt: iso(-300_000) })]);
    ddbMock.on(GetCommand).resolves({});
    const summary = await tick.handler();
    expect(summary.drawn).toEqual([]);
    expect(summary.skipped).toEqual(['drop_1']);
  });
});
