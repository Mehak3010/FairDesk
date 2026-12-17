'use strict';

/**
 * Environment configuration. Values are read lazily (per call) so tests can set
 * process.env before invoking a handler, and so a cold start fails loudly with a
 * clear message if a required variable is missing.
 */

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function intValue(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

module.exports = {
  tableName: () => required('TABLE_NAME'),
  secretsTableName: () => required('SECRETS_TABLE_NAME'),
  queueUrl: () => required('QUEUE_URL'),
  bucketName: () => required('BUCKET_NAME'),
  pepper: () => required('ENTRY_PEPPER'),
  // Wait after closesAt for the entry queue to drain before fixing the list.
  closeGraceSeconds: () => intValue('CLOSE_GRACE_SECONDS', 30),
  // Wait after closing before revealing the seed. Spec requires >= 60 seconds.
  revealDelaySeconds: () => intValue('REVEAL_DELAY_SECONDS', 60),
};
