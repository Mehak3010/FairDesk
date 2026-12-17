'use strict';

/**
 * Handler tests. AWS clients are mocked with aws-sdk-client-mock so these run
 * offline and assert the documented status codes and error shape.
 */

process.env.TABLE_NAME = 'FairDraw-test';
process.env.SECRETS_TABLE_NAME = 'FairDrawSecrets-test';
process.env.QUEUE_URL = 'https://sqs.us-east-1.amazonaws.com/000000000000/fairdraw-entries';
process.env.BUCKET_NAME = 'fairdraw-published-test';
process.env.ENTRY_PEPPER = 'test-pepper';

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand } = require('@aws-sdk/lib-dynamodb');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');

const { receiptOf } = require('../src/lib/fairdraw');

const ddbMock = mockClient(DynamoDBDocumentClient);
const sqsMock = mockClient(SQSClient);
const s3Mock = mockClient(S3Client);

const entrant = require('../src/handlers/enterDrop');
const published = require('../src/handlers/getPublished');

const UUID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

const openDrop = {
  id: 'drop_summer_01',
  PK: 'DROP#drop_summer_01',
  SK: 'META',
  status: 'OPEN',
  opensAt: iso(-3_600_000),
  closesAt: iso(3_600_000),
  capacity: 10,
  commitment: 'abc',
  name: 'Summer 01',
};

const enterEvent = (dropId, body) => ({
  pathParameters: { id: dropId },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const parse = (res) => JSON.parse(res.body);

beforeEach(() => {
  ddbMock.reset();
  sqsMock.reset();
  s3Mock.reset();
});

describe('enterDrop', () => {
  it('returns 202 with a deterministic receipt and enqueues one message', async () => {
    ddbMock.on(GetCommand).resolves({ Item: openDrop });
    sqsMock.on(SendMessageCommand).resolves({});

    const res = await entrant.handler(enterEvent('drop_summer_01', { userId: UUID }));

    expect(res.statusCode).toBe(202);
    expect(parse(res).receipt).toBe(receiptOf('drop_summer_01', UUID, 'test-pepper'));
    expect(sqsMock.commandCalls(SendMessageCommand)).toHaveLength(1);
  });

  it('returns 400 for a non-UUID userId', async () => {
    const res = await entrant.handler(enterEvent('drop_summer_01', { userId: 'not-a-uuid' }));
    expect(res.statusCode).toBe(400);
    expect(parse(res).error).toBe('INVALID_INPUT');
  });

  it('returns 400 for an invalid dropId in the path', async () => {
    const res = await entrant.handler(enterEvent('bad id!!', { userId: UUID }));
    expect(res.statusCode).toBe(400);
  });

  it('returns 404 for an unknown drop', async () => {
    ddbMock.on(GetCommand).resolves({});
    const res = await entrant.handler(enterEvent('drop_missing', { userId: UUID }));
    expect(res.statusCode).toBe(404);
    expect(parse(res).error).toBe('NOT_FOUND');
  });

  it('returns 409 DROP_NOT_OPEN when the drop is scheduled', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { ...openDrop, opensAt: iso(60_000) } });
    const res = await entrant.handler(enterEvent('drop_summer_01', { userId: UUID }));
    expect(res.statusCode).toBe(409);
    expect(parse(res).error).toBe('DROP_NOT_OPEN');
  });

  it('returns 409 DROP_NOT_OPEN when the drop has closed', async () => {
    ddbMock.on(GetCommand).resolves({ Item: { ...openDrop, closesAt: iso(-1_000) } });
    const res = await entrant.handler(enterEvent('drop_summer_01', { userId: UUID }));
    expect(res.statusCode).toBe(409);
    expect(parse(res).error).toBe('DROP_NOT_OPEN');
  });

  it('returns 400 for a malformed JSON body', async () => {
    const res = await entrant.handler(enterEvent('drop_summer_01', '{not json'));
    expect(res.statusCode).toBe(400);
  });
});

describe('getPublished', () => {
  it('returns 404 for an unknown drop', async () => {
    ddbMock.on(GetCommand).resolves({});
    const res = await published.listEntries({ pathParameters: { id: 'drop_missing' } });
    expect(res.statusCode).toBe(404);
    expect(parse(res).error).toBe('NOT_FOUND');
  });

  it('returns 409 NOT_CLOSED when entries.json is not published yet', async () => {
    ddbMock.on(GetCommand).resolves({ Item: openDrop });
    s3Mock.on(GetObjectCommand).rejects(Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' }));
    const res = await published.listEntries({ pathParameters: { id: 'drop_summer_01' } });
    expect(res.statusCode).toBe(409);
    expect(parse(res).error).toBe('NOT_CLOSED');
  });

  it('returns 200 with the published entries document', async () => {
    const doc = { listHash: 'lh', count: 2, receipts: ['aa', 'bb'] };
    ddbMock.on(GetCommand).resolves({ Item: openDrop });
    s3Mock.on(GetObjectCommand).resolves({ Body: { transformToString: async () => JSON.stringify(doc) } });
    const res = await published.listEntries({ pathParameters: { id: 'drop_summer_01' } });
    expect(res.statusCode).toBe(200);
    expect(parse(res)).toEqual(doc);
  });

  it('returns 500 INTERNAL for an unexpected storage failure', async () => {
    ddbMock.on(GetCommand).resolves({ Item: openDrop });
    s3Mock.on(GetObjectCommand).rejects(new Error('boom'));
    const res = await published.listEntries({ pathParameters: { id: 'drop_summer_01' } });
    expect(res.statusCode).toBe(500);
    expect(parse(res).error).toBe('INTERNAL');
  });

  it('returns 409 NOT_DRAWN when result.json is not published yet', async () => {
    ddbMock.on(GetCommand).resolves({ Item: openDrop });
    s3Mock.on(GetObjectCommand).rejects(Object.assign(new Error('NoSuchKey'), { name: 'NoSuchKey' }));
    const res = await published.getResult({ pathParameters: { id: 'drop_summer_01' } });
    expect(res.statusCode).toBe(409);
    expect(parse(res).error).toBe('NOT_DRAWN');
  });
});
