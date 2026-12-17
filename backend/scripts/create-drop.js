'use strict';

/**
 * Admin: create a drop.
 *
 * Runs locally with your own AWS credentials. There is deliberately no public
 * admin endpoint. It generates a 32-byte seed, writes the drop META item and
 * stores the seed in the secrets table, printing only the commitment.
 *
 *   node scripts/create-drop.js \
 *     --name "Summer 01" --capacity 100 \
 *     --opens-at 2026-12-15T10:00:00Z --closes-at 2026-12-15T10:10:00Z \
 *     --table FairDraw-prod --secrets-table fairdraw-secrets-prod
 *
 * Add --show-seed to print the seed (do not do this on a shared screen: the seed
 * is the thing that must stay secret until the reveal).
 */

const crypto = require('node:crypto');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, PutCommand } = require('@aws-sdk/lib-dynamodb');
const { commitmentOf, ALGORITHM_VERSION } = require('../src/lib/fairdraw');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) {
      args[key] = true;
    } else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

function requireArg(args, name) {
  if (args[name] === undefined || args[name] === true) {
    throw new Error(`Missing required argument --${name}`);
  }
  return args[name];
}

function assertIsoDate(value, name) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`--${name} must be an ISO date, got: ${value}`);
  return date;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));

  const name = requireArg(args, 'name');
  const capacity = Number(requireArg(args, 'capacity'));
  const opensAt = assertIsoDate(requireArg(args, 'opens-at'), 'opens-at');
  const closesAt = assertIsoDate(requireArg(args, 'closes-at'), 'closes-at');
  const tableName = requireArg(args, 'table');
  const secretsTableName = requireArg(args, 'secrets-table');
  const dropId = args.id && args.id !== true ? String(args.id) : `drop_${crypto.randomBytes(6).toString('hex')}`;

  if (!Number.isInteger(capacity) || capacity < 1) throw new Error('--capacity must be a positive integer');
  if (closesAt <= opensAt) throw new Error('--closes-at must be after --opens-at');
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(dropId)) throw new Error('--id must match ^[A-Za-z0-9_-]{1,64}$');

  // 32 random bytes -> 64 hex characters. This is the secret.
  const seedHex = crypto.randomBytes(32).toString('hex');
  const commitment = commitmentOf(seedHex);
  const now = new Date().toISOString();

  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}), {
    marshallOptions: { removeUndefinedValues: true },
  });

  await client.send(
    new PutCommand({
      TableName: tableName,
      Item: {
        PK: `DROP#${dropId}`,
        SK: 'META',
        entity: 'Drop',
        id: dropId,
        name,
        capacity,
        opensAt: opensAt.toISOString(),
        closesAt: closesAt.toISOString(),
        commitment,
        algorithm: ALGORITHM_VERSION,
        status: 'OPEN',
        createdAt: now,
        GSI1PK: 'DROPS',
        GSI1SK: opensAt.toISOString(),
      },
      ConditionExpression: 'attribute_not_exists(PK)',
    })
  );

  await client.send(
    new PutCommand({
      TableName: secretsTableName,
      Item: { PK: `DROP#${dropId}`, seedHex, createdAt: now },
      ConditionExpression: 'attribute_not_exists(PK)',
    })
  );

  console.log('Drop created.');
  console.log(`  id         : ${dropId}`);
  console.log(`  name       : ${name}`);
  console.log(`  capacity   : ${capacity}`);
  console.log(`  opensAt    : ${opensAt.toISOString()}`);
  console.log(`  closesAt   : ${closesAt.toISOString()}`);
  console.log(`  commitment : ${commitment}`);
  console.log('The seed is stored in the secrets table and is NOT printed by default.');
  if (args['show-seed']) console.log(`  seed       : ${seedHex}`);
}

main().catch((err) => {
  console.error(`create-drop failed: ${err.message}`);
  process.exitCode = 1;
});
