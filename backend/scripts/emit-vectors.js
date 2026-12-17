'use strict';

/**
 * Generates the frozen cross-language test vectors.
 *
 * These vectors are the contract between the Node.js draw implementation and the
 * independent Python verifier. They are generated once from fixed, non-random
 * inputs and committed; both languages must reproduce them byte for byte.
 *
 *   node scripts/emit-vectors.js
 *
 * Writes ../vectors/draw-vectors.json (repo-root vectors directory).
 */

const fs = require('node:fs');
const path = require('node:path');
const { receiptOf, draw, ALGORITHM_VERSION } = require('../src/lib/fairdraw');

const SEED_A = '000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f';
const SEED_B = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';
const SEED_C = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';

const PEPPER = 'test-pepper-do-not-use-in-production';

// Build receipts deterministically so the vectors are reproducible.
function receiptsFor(dropId, users) {
  return users.map((userId) => receiptOf(dropId, userId, PEPPER));
}

function drawVector(name, dropId, seedHex, users, capacity) {
  const receipts = receiptsFor(dropId, users);
  const result = draw({ seedHex, receipts, capacity });
  return {
    name,
    algorithm: ALGORITHM_VERSION,
    dropId,
    seedHex,
    capacity,
    receipts,
    expected: {
      commitment: result.commitment,
      listHash: result.listHash,
      winners: result.winners,
    },
  };
}

const vectors = [
  drawVector(
    'draw-3-of-5',
    'drop_summer_01',
    SEED_A,
    ['u1', 'u2', 'u3', 'u4', 'u5'],
    3
  ),
  drawVector(
    'draw-all-when-capacity-exceeds-entries',
    'drop_winter_02',
    SEED_B,
    ['alice', 'bob'],
    5
  ),
  drawVector(
    'draw-1-of-8-odd-count',
    'drop_spring_03',
    SEED_C,
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
    1
  ),
];

// Receipt vectors: prove receiptOf is deterministic and pepper-sensitive.
const receiptVectors = [
  {
    name: 'receipt-basic',
    dropId: 'drop_summer_01',
    userId: 'u1',
    pepper: PEPPER,
    expected: receiptOf('drop_summer_01', 'u1', PEPPER),
  },
  {
    name: 'receipt-colon-containing-ids',
    dropId: 'drop:with:colons',
    userId: 'user:42',
    pepper: PEPPER,
    expected: receiptOf('drop:with:colons', 'user:42', PEPPER),
  },
];

// Error vectors: both languages must reject these with the same code.
const errorVectors = [
  { name: 'invalid-seed-short', seedHex: 'abcd', receipts: ['aa'], capacity: 1, expectError: 'INVALID_SEED' },
  {
    name: 'invalid-seed-nonhex',
    seedHex: 'zz0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f',
    receipts: ['aa'],
    capacity: 1,
    expectError: 'INVALID_SEED',
  },
  { name: 'invalid-capacity-zero', seedHex: SEED_A, receipts: ['aa'], capacity: 0, expectError: 'INVALID_CAPACITY' },
  { name: 'invalid-capacity-fraction', seedHex: SEED_A, receipts: ['aa'], capacity: 1.5, expectError: 'INVALID_CAPACITY' },
  { name: 'duplicate-receipt', seedHex: SEED_A, receipts: ['aa', 'aa'], capacity: 1, expectError: 'DUPLICATE_RECEIPT' },
];

const out = {
  algorithm: ALGORITHM_VERSION,
  generatedBy: 'backend/scripts/emit-vectors.js',
  note: 'Frozen cross-language contract. Do not regenerate to make a failing test pass.',
  vectors,
  receiptVectors,
  errorVectors,
};

const outDir = path.resolve(__dirname, '..', '..', 'vectors');
fs.mkdirSync(outDir, { recursive: true });
const outPath = path.join(outDir, 'draw-vectors.json');
fs.writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`);
console.log(`Wrote ${vectors.length} draw vectors, ${receiptVectors.length} receipt vectors, ${errorVectors.length} error vectors to ${outPath}`);
