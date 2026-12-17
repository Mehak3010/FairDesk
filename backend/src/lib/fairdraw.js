'use strict';

/**
 * FairDraw public algorithm (v1).
 *
 * Every rule here is public and versioned. Once a version is published it must
 * never change: verifiers recompute winners from the revealed seed, the
 * published receipt list and this exact logic. Add new behaviour as v2, never
 * by editing v1.
 *
 * Conventions: lowercase hex for every digest, UTF-8 for every string.
 */

const { createHash, createHmac } = require('node:crypto');

const ALGORITHM_VERSION = 'v1';

/** SHA-256 of a string (UTF-8) or Buffer, as lowercase hex. */
const sha256Hex = (input) => createHash('sha256').update(input).digest('hex');

/** The commitment: SHA-256 of the raw 32 seed bytes. Published before entries open. */
const commitmentOf = (seedHex) => sha256Hex(Buffer.from(seedHex, 'hex'));

/**
 * The receipt: SHA-256 of `dropId:userId:pepper`.
 * Deterministic, so a double click returns the same receipt and the conditional
 * write rejects the duplicate. The pepper keeps userId out of any published data.
 */
const receiptOf = (dropId, userId, pepper) => sha256Hex(`${dropId}:${userId}:${pepper}`);

/** The list hash: SHA-256 of the sorted receipts joined with commas. Order-independent. */
const listHashOf = (receipts) => sha256Hex([...receipts].sort().join(','));

/**
 * The score: HMAC-SHA256 keyed by the seed bytes over `listHash:receipt`.
 * A keyed PRF avoids the length-extension weaknesses of hashing seed + data.
 */
const scoreOf = (seedHex, listHash, receipt) =>
  createHmac('sha256', Buffer.from(seedHex, 'hex')).update(`${listHash}:${receipt}`).digest('hex');

/**
 * The draw: the N receipts with the lowest score win, ascending; ties break by
 * receipt. Pure and deterministic — same inputs always yield the same winners.
 */
function draw({ seedHex, receipts, capacity }) {
  if (!/^[0-9a-f]{64}$/.test(seedHex)) throw new Error('INVALID_SEED');
  if (!Number.isInteger(capacity) || capacity < 1) throw new Error('INVALID_CAPACITY');
  if (new Set(receipts).size !== receipts.length) throw new Error('DUPLICATE_RECEIPT');

  const listHash = listHashOf(receipts);
  const ranked = receipts
    .map((receipt) => ({ receipt, score: scoreOf(seedHex, listHash, receipt) }))
    .sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.receipt < b.receipt ? -1 : 1));

  return {
    commitment: commitmentOf(seedHex),
    listHash,
    winners: ranked.slice(0, capacity).map((r) => r.receipt),
  };
}

module.exports = {
  ALGORITHM_VERSION,
  sha256Hex,
  commitmentOf,
  receiptOf,
  listHashOf,
  scoreOf,
  draw,
};
