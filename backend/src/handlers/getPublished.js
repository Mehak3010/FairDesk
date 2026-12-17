'use strict';

/**
 * GET /drops/{id}/entries -> published receipt list + listHash
 * GET /drops/{id}/result  -> seed, inputs and winners
 *
 * Reads the immutable artefacts the tick Lambda published to S3. A known drop
 * with no artefact yet is 409 (not closed / not drawn); an unknown drop is 404.
 * The bucket stays private; there is no public read path.
 *
 * Needs dynamodb:GetItem and s3:GetObject.
 */

const { GetCommand } = require('@aws-sdk/lib-dynamodb');
const { GetObjectCommand } = require('@aws-sdk/client-s3');
const { ddb, keys } = require('../lib/ddb');
const { s3, entryKey, resultKey } = require('../lib/s3');
const { json, handle } = require('../lib/http');
const { notFound, conflict } = require('../lib/errors');
const config = require('../lib/config');

function isNoSuchKey(err) {
  return Boolean(
    err &&
      (err.name === 'NoSuchKey' ||
        err.Code === 'NoSuchKey' ||
        (err.$metadata && err.$metadata.httpStatusCode === 404))
  );
}

async function readJsonObject(key) {
  const res = await s3.send(new GetObjectCommand({ Bucket: config.bucketName(), Key: key }));
  return JSON.parse(await res.Body.transformToString());
}

async function assertDropExists(dropId) {
  const { Item } = await ddb.send(
    new GetCommand({ TableName: config.tableName(), Key: keys.drop(dropId) })
  );
  if (!Item) throw notFound('Unknown drop');
}

const listEntries = handle(async (event) => {
  const dropId = event.pathParameters && event.pathParameters.id;
  if (!dropId) throw conflict('NOT_CLOSED', 'Entries list is not published yet');
  await assertDropExists(dropId);
  try {
    return json(200, await readJsonObject(entryKey(dropId)));
  } catch (err) {
    if (isNoSuchKey(err)) throw conflict('NOT_CLOSED', 'Entries list is not published yet');
    throw err;
  }
});

const getResult = handle(async (event) => {
  const dropId = event.pathParameters && event.pathParameters.id;
  if (!dropId) throw conflict('NOT_DRAWN', 'Result is not published yet');
  await assertDropExists(dropId);
  try {
    return json(200, await readJsonObject(resultKey(dropId)));
  } catch (err) {
    if (isNoSuchKey(err)) throw conflict('NOT_DRAWN', 'Result is not published yet');
    throw err;
  }
});

module.exports = { listEntries, getResult };
