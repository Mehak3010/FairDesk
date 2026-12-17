'use strict';

const { S3Client } = require('@aws-sdk/client-s3');

/** Shared S3 client. The published bucket is private; access is only via Lambda. */
const s3 = new S3Client({});

/** Canonical object keys for a drop's published artefacts. */
const entryKey = (dropId) => `drops/${dropId}/entries.json`;
const resultKey = (dropId) => `drops/${dropId}/result.json`;

module.exports = { s3, entryKey, resultKey };
