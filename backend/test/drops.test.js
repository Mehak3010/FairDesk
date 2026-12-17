'use strict';

process.env.TABLE_NAME = 'FairDraw-test';

const { mockClient } = require('aws-sdk-client-mock');
const { DynamoDBDocumentClient, GetCommand, QueryCommand } = require('@aws-sdk/lib-dynamodb');

const ddbMock = mockClient(DynamoDBDocumentClient);
const drops = require('../src/handlers/drops');

const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

const drop = (over) => ({
  id: 'drop_1',
  PK: 'DROP#drop_1',
  SK: 'META',
  name: 'Summer 01',
  capacity: 10,
  commitment: 'abc',
  status: 'OPEN',
  opensAt: iso(-3_600_000),
  closesAt: iso(3_600_000),
  ...over,
});

beforeEach(() => ddbMock.reset());

describe('drops.listDrops', () => {
  it('returns drops ordered by opensAt with derived status', async () => {
    ddbMock.on(QueryCommand).resolves({
      Items: [
        drop({ id: 'drop_b', opensAt: iso(600_000), name: 'Later' }),
        drop({ id: 'drop_a', opensAt: iso(-600_000), name: 'Earlier' }),
      ],
    });

    const res = await drops.listDrops({});
    expect(res.statusCode).toBe(200);
    const { drops: list } = JSON.parse(res.body);
    expect(list.map((d) => d.id)).toEqual(['drop_a', 'drop_b']);
    expect(list[0].status).toBe('OPEN');
    // Internal fields are not leaked.
    expect(list[0].PK).toBeUndefined();
    expect(list[0].SK).toBeUndefined();
  });
});

describe('drops.getDrop', () => {
  it('returns 404 for an unknown drop', async () => {
    ddbMock.on(GetCommand).resolves({});
    const res = await drops.getDrop({ pathParameters: { id: 'drop_missing' } });
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).error).toBe('NOT_FOUND');
  });

  it('returns 200 with a derived status', async () => {
    ddbMock.on(GetCommand).resolves({ Item: drop({ closesAt: iso(-1_000) }) });
    const res = await drops.getDrop({ pathParameters: { id: 'drop_1' } });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).status).toBe('CLOSING');
  });
});
