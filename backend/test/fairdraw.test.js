'use strict';

/**
 * Tests for the public, versioned draw algorithm (v1).
 *
 * Two layers:
 *  1. Property tests that recompute expected values independently with node:crypto,
 *     so a bug in the library cannot silently redefine "correct".
 *  2. Contract tests against the frozen cross-language vectors that the Python
 *     verifier also has to reproduce.
 */

const crypto = require('node:crypto');
const path = require('node:path');

const {
  ALGORITHM_VERSION,
  sha256Hex,
  commitmentOf,
  receiptOf,
  listHashOf,
  scoreOf,
  draw,
} = require('../src/lib/fairdraw');

const vectors = require(path.resolve(__dirname, '..', '..', 'vectors', 'draw-vectors.json'));

describe('sha256Hex', () => {
  it('hashes UTF-8 strings to lowercase hex', () => {
    const expected = crypto.createHash('sha256').update('hello', 'utf8').digest('hex');
    expect(sha256Hex('hello')).toBe(expected);
    expect(sha256Hex('hello')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('commitmentOf', () => {
  it('is SHA-256 of the raw seed bytes, not the hex text', () => {
    const seedHex = '00'.repeat(32);
    const expected = crypto.createHash('sha256').update(Buffer.from(seedHex, 'hex')).digest('hex');
    expect(commitmentOf(seedHex)).toBe(expected);
    // Sanity: hashing the hex text would give a different digest.
    const asText = crypto.createHash('sha256').update(seedHex).digest('hex');
    expect(commitmentOf(seedHex)).not.toBe(asText);
  });
});

describe('receiptOf', () => {
  it('is deterministic for the same inputs', () => {
    expect(receiptOf('d1', 'u1', 'pep')).toBe(receiptOf('d1', 'u1', 'pep'));
  });

  it('changes when the pepper changes', () => {
    expect(receiptOf('d1', 'u1', 'pepA')).not.toBe(receiptOf('d1', 'u1', 'pepB'));
  });

  it('matches an independent SHA-256 of `dropId:userId:pepper`', () => {
    const expected = crypto.createHash('sha256').update('d1:u1:pep', 'utf8').digest('hex');
    expect(receiptOf('d1', 'u1', 'pep')).toBe(expected);
  });
});

describe('listHashOf', () => {
  it('is independent of receipt order', () => {
    const a = ['aa', 'bb', 'cc'];
    const b = ['cc', 'aa', 'bb'];
    expect(listHashOf(a)).toBe(listHashOf(b));
  });

  it('does not mutate the input array', () => {
    const input = ['bb', 'aa'];
    const copy = [...input];
    listHashOf(input);
    expect(input).toEqual(copy);
  });
});

describe('scoreOf', () => {
  it('is HMAC-SHA256 keyed by the seed bytes over `listHash:receipt`', () => {
    const seedHex = '11'.repeat(32);
    const expected = crypto
      .createHmac('sha256', Buffer.from(seedHex, 'hex'))
      .update('lh:rc')
      .digest('hex');
    expect(scoreOf(seedHex, 'lh', 'rc')).toBe(expected);
  });
});

describe('draw', () => {
  it('rejects a non-64-hex seed with INVALID_SEED', () => {
    expect(() => draw({ seedHex: 'abcd', receipts: ['aa'], capacity: 1 })).toThrow('INVALID_SEED');
    expect(() =>
      draw({ seedHex: 'Z'.repeat(64), receipts: ['aa'], capacity: 1 })
    ).toThrow('INVALID_SEED');
  });

  it('rejects a non-positive or non-integer capacity with INVALID_CAPACITY', () => {
    const seedHex = '00'.repeat(32);
    expect(() => draw({ seedHex, receipts: ['aa'], capacity: 0 })).toThrow('INVALID_CAPACITY');
    expect(() => draw({ seedHex, receipts: ['aa'], capacity: 1.5 })).toThrow('INVALID_CAPACITY');
    expect(() => draw({ seedHex, receipts: ['aa'], capacity: '3' })).toThrow('INVALID_CAPACITY');
  });

  it('rejects duplicate receipts with DUPLICATE_RECEIPT', () => {
    expect(() => draw({ seedHex: '00'.repeat(32), receipts: ['aa', 'aa'], capacity: 1 })).toThrow(
      'DUPLICATE_RECEIPT'
    );
  });

  it('is deterministic for identical inputs', () => {
    const args = { seedHex: 'ab'.repeat(32), receipts: ['p', 'q', 'r', 's'], capacity: 2 };
    expect(draw(args)).toEqual(draw(args));
  });

  it('does not mutate the receipts array', () => {
    const receipts = ['z', 'a', 'm'];
    const copy = [...receipts];
    draw({ seedHex: '01'.repeat(32), receipts, capacity: 1 });
    expect(receipts).toEqual(copy);
  });

  it('returns winners that rank exactly by (score asc, receipt asc)', () => {
    const seedHex = '7f'.repeat(32);
    const receipts = ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'].map((s) => receiptOf('drop', s, 'pep'));
    const { commitment, listHash, winners } = draw({ seedHex, receipts, capacity: 4 });

    expect(commitment).toBe(commitmentOf(seedHex));
    expect(listHash).toBe(listHashOf(receipts));

    // Recompute the full ranking independently and take the top N.
    const ranking = receipts
      .map((r) => ({ r, s: scoreOf(seedHex, listHashOf(receipts), r) }))
      .sort((a, b) => (a.s < b.s ? -1 : a.s > b.s ? 1 : a.r < b.r ? -1 : 1))
      .map((x) => x.r);

    expect(winners).toEqual(ranking.slice(0, 4));
  });

  it('returns every receipt (in ranked order) when capacity exceeds entries', () => {
    const seedHex = '33'.repeat(32);
    const receipts = ['a', 'b', 'c'];
    const { winners } = draw({ seedHex, receipts, capacity: 10 });
    expect(winners).toHaveLength(3);
    expect(new Set(winners)).toEqual(new Set(receipts));
  });

  it('produces a winners list that is always a subset of the input receipts', () => {
    const seedHex = crypto.randomBytes(32).toString('hex');
    const receipts = Array.from({ length: 40 }, () => crypto.randomBytes(32).toString('hex'));
    const { winners } = draw({ seedHex, receipts, capacity: 7 });
    expect(winners).toHaveLength(7);
    expect(winners.every((w) => receipts.includes(w))).toBe(true);
  });
});

describe('cross-language contract vectors', () => {
  it('declares the same algorithm version as the library', () => {
    expect(vectors.algorithm).toBe(ALGORITHM_VERSION);
  });

  test.each(vectors.vectors.map((v) => [v.name, v]))('draw vector: %s', (_name, v) => {
    const result = draw({ seedHex: v.seedHex, receipts: v.receipts, capacity: v.capacity });
    expect(result.commitment).toBe(v.expected.commitment);
    expect(result.listHash).toBe(v.expected.listHash);
    expect(result.winners).toEqual(v.expected.winners);
  });

  test.each(vectors.receiptVectors.map((v) => [v.name, v]))('receipt vector: %s', (_name, v) => {
    expect(receiptOf(v.dropId, v.userId, v.pepper)).toBe(v.expected);
  });

  test.each(vectors.errorVectors.map((v) => [v.name, v]))('error vector: %s', (_name, v) => {
    expect(() =>
      draw({ seedHex: v.seedHex, receipts: v.receipts, capacity: v.capacity })
    ).toThrow(v.expectError);
  });
});
