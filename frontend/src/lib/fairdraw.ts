/**
 * The FairDraw public algorithm (v1) in the browser, using Web Crypto.
 *
 * This is a third independent implementation. It exists so the verify page can
 * recompute the winners locally: the visitor trusts their own machine, not the
 * server, and not even this deployment. It matches backend/src/lib/fairdraw.js
 * and verifier/fairdraw.py via the shared vectors.
 */

export const ALGORITHM_VERSION = 'v1';

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function fromHex(hex: string): Uint8Array {
  if (hex.length % 2 !== 0 || /[^0-9a-fA-F]/.test(hex)) throw new Error('INVALID_HEX');
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', data as BufferSource);
  return toHex(digest);
}

export const commitmentOf = (seedHex: string): Promise<string> => sha256Hex(fromHex(seedHex));

export const listHashOf = (receipts: string[]): Promise<string> =>
  sha256Hex([...receipts].sort().join(','));

export async function scoreOf(seedHex: string, listHash: string, receipt: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    fromHex(seedHex) as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(`${listHash}:${receipt}`));
  return toHex(signature);
}

export interface DrawResult {
  commitment: string;
  listHash: string;
  winners: string[];
}

export async function draw(
  seedHex: string,
  receipts: string[],
  capacity: number
): Promise<DrawResult> {
  if (!/^[0-9a-f]{64}$/.test(seedHex)) throw new Error('INVALID_SEED');
  if (!Number.isInteger(capacity) || capacity < 1) throw new Error('INVALID_CAPACITY');
  if (new Set(receipts).size !== receipts.length) throw new Error('DUPLICATE_RECEIPT');

  const listHash = await listHashOf(receipts);
  const scored = await Promise.all(
    receipts.map(async (receipt) => ({ receipt, score: await scoreOf(seedHex, listHash, receipt) }))
  );
  scored.sort((a, b) =>
    a.score < b.score ? -1 : a.score > b.score ? 1 : a.receipt < b.receipt ? -1 : 1
  );

  return {
    commitment: await commitmentOf(seedHex),
    listHash,
    winners: scored.slice(0, capacity).map((entry) => entry.receipt),
  };
}
