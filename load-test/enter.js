/**
 * FairDraw entry load test (k6).
 *
 * Fires 5,000 entry attempts at an OPEN drop and measures three things asked for
 * in the brief: correctness (every accepted response carries a well-formed
 * receipt), latency (a p95 budget) and throttling (429s from the API Gateway
 * usage plan). Throttled requests are expected and are counted, not treated as
 * failures; 5xx responses are always failures.
 *
 * Prepare: create a drop whose window comfortably outlasts the run, e.g.
 *   node backend/scripts/create-drop.js --name "Load test" --capacity 100 \
 *     --opens-at <now> --closes-at <now + 30m> --table ... --secrets-table ...
 *
 * Run:
 *   k6 run load-test/enter.js \
 *     -e BASE_URL=https://xxxx.execute-api.us-east-1.amazonaws.com/prod \
 *     -e API_KEY=<value of ApiKeyId> \
 *     -e DROP_ID=drop_xxxxxxxxxxxx
 *
 * After the run, compare `enter_accepted` with the published entries.json count
 * (GET /drops/{id}/entries) and run the Python verifier over result.json.
 */

import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import { randomBytes } from 'k6/crypto';

const BASE_URL = __ENV.BASE_URL;
const API_KEY = __ENV.API_KEY;
const DROP_ID = __ENV.DROP_ID;
const ENTRIES = Number(__ENV.ENTRIES || 5000);
const VUS = Number(__ENV.VUS || 50);

if (!BASE_URL || !API_KEY || !DROP_ID) {
  throw new Error('Set BASE_URL, API_KEY and DROP_ID via -e (see the file header).');
}

const accepted = new Counter('enter_accepted');
const throttled = new Counter('enter_throttled');
const serverErrors = new Counter('enter_server_errors');
const other = new Counter('enter_other');
const enterLatency = new Trend('enter_latency_ms', true);
const uniqueReceipts = new Counter('enter_unique_receipts');

export const options = {
  scenarios: {
    entries: {
      executor: 'shared-iterations',
      vus: VUS,
      iterations: ENTRIES,
      maxDuration: '20m',
    },
  },
  thresholds: {
    enter_server_errors: ['count==0'],
    enter_latency_ms: ['p(95)<3000'],
    checks: ['rate>0.99'],
    // k6 omits a custom metric that received no samples unless a threshold
    // references it. These no-op bounds force the status counters into the
    // summary export as explicit 0s, so a clean run (no 429s, no 5xx) still
    // records `throttled: 0` rather than leaving the metric out entirely.
    enter_throttled: ['count>=0'],
    enter_other: ['count>=0'],
  },
  summaryTrendStats: ['avg', 'min', 'med', 'p(90)', 'p(95)', 'p(99)', 'max', 'count'],
};

function uuidv4() {
  const bytes = new Uint8Array(randomBytes(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0'));
  return `${hex.slice(0, 4).join('')}-${hex.slice(4, 6).join('')}-${hex.slice(6, 8).join('')}-${hex.slice(8, 10).join('')}-${hex.slice(10, 16).join('')}`;
}

export default function () {
  const userId = uuidv4();
  const res = http.post(
    `${BASE_URL}/drops/${DROP_ID}/enter`,
    JSON.stringify({ userId }),
    {
      headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
      tags: { name: 'enter' },
    }
  );

  enterLatency.add(res.timings.duration);

  if (res.status === 202) {
    accepted.add(1);
    let receipt = '';
    try {
      receipt = JSON.parse(res.body).receipt || '';
    } catch (_e) {
      receipt = '';
    }
    const wellFormed = /^[0-9a-f]{64}$/.test(receipt);
    if (wellFormed) uniqueReceipts.add(1);
    check(res, { 'accepted response carries a 64-hex receipt': () => wellFormed });
  } else if (res.status === 429) {
    throttled.add(1);
  } else if (res.status >= 500) {
    serverErrors.add(1);
    check(res, { 'no server errors': () => false });
  } else {
    other.add(1);
    check(res, { 'unexpected status': () => false });
  }
}

export function handleSummary(data) {
  // Read each count safely: a k6 summary may nest metric values under `values`
  // (the default) or sit them flat on the metric. Optional chaining keeps this
  // from throwing on a different shape; a missing count falls back to 0.
  const count = (name) =>
    data?.metrics?.[name]?.values?.count ?? data?.metrics?.[name]?.count ?? 0;
  const acceptedCount = count('enter_accepted');
  const throttledCount = count('enter_throttled');
  const serverCount = count('enter_server_errors');
  return {
    'load-test/summary.json': JSON.stringify(data, null, 2),
    stdout: `\nFairDraw load test summary
  attempts      : ${ENTRIES}
  accepted (202): ${acceptedCount}
  throttled(429): ${throttledCount}
  server errors : ${serverCount}
Throttling is expected: it is the usage plan doing its job. Record accepted,
throttled and the p95 latency in the README, then verify the drawn result with
the Python verifier.\n`,
  };
}
