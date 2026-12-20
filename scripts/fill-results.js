'use strict';

/**
 * Fill the README load-test table from a k6 summary export.
 *
 * The load test is run with `k6 run --summary-export=load-test/summary.json ...`.
 * This script reads that JSON, pulls the measured values out of it and rewrites
 * ONLY the block of the README that sits between the markers
 *
 *     <!-- LOADTEST:START -->
 *     <!-- LOADTEST:END -->
 *
 * Everything outside those markers is left byte-for-byte untouched. Any value the
 * summary does not contain stays the literal text `_pending_`; the script never
 * invents or estimates a number.
 *
 * It accepts both k6 summary shapes: metric values nested under `metric.values`
 * (the default) or sitting flat on the metric object.
 *
 * Usage (from the repository root):
 *
 *   node scripts/fill-results.js \
 *     --summary load-test/summary.json \
 *     --drop-id drop_summer_01 \
 *     [--date 2026-12-19] \
 *     [--readme README.md] \
 *     [--dry-run]
 *
 * `--dry-run` prints the block it would write and changes nothing.
 *
 * `--drop-id` is required because the k6 summary does not record the drop. The
 * date defaults to the summary file's modification date (when the run ended) and
 * can be overridden with `--date`. Exits non-zero, and changes nothing, if a
 * required metric is missing.
 */

const fs = require('node:fs');
const path = require('node:path');

const START = '<!-- LOADTEST:START -->';
const END = '<!-- LOADTEST:END -->';
const PENDING = '_pending_';

/** Metric names emitted by load-test/enter.js. */
const METRIC = {
  accepted: 'enter_accepted',
  throttled: 'enter_throttled',
  serverErrors: 'enter_server_errors',
  other: 'enter_other',
  latency: 'enter_latency_ms',
  requests: 'http_reqs',
};

/** Look up a metric object, accepting `summary.metrics[name]` or flat `summary[name]`. */
function readMetric(summary, name) {
  if (!summary || typeof summary !== 'object') return undefined;
  if (summary.metrics && typeof summary.metrics === 'object' && summary.metrics[name]) {
    return summary.metrics[name];
  }
  return summary[name];
}

/** Read one value off a metric, accepting `metric.values[key]` or flat `metric[key]`. */
function metricValue(metric, key) {
  if (!metric || typeof metric !== 'object') return undefined;
  const values = metric.values && typeof metric.values === 'object' ? metric.values : metric;
  const value = values[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Extract the measured numbers from a parsed k6 summary.
 * Throws when a required metric is missing so the caller can abort without
 * touching the README.
 */
function parseSummary(summary) {
  const missing = [];
  const need = (value, name) => {
    if (value === undefined) missing.push(name);
    return value;
  };

  // Counters measure how many times an event happened, so a counter that k6 left
  // out of the summary is a truthful 0 (k6 omits a metric that received no
  // samples). The latency trend, by contrast, only exists if the run happened:
  // its absence means the file is wrong, so those stay required.
  const counter = (name) => metricValue(readMetric(summary, name), 'count') ?? 0;
  const accepted = counter(METRIC.accepted);
  const throttled = counter(METRIC.throttled);
  const serverErrors = counter(METRIC.serverErrors);
  const other = counter(METRIC.other);

  const latency = readMetric(summary, METRIC.latency);
  const p50 = need(metricValue(latency, 'med'), 'latency p50');
  const p95 = need(metricValue(latency, 'p(95)'), 'latency p95');

  if (missing.length > 0) {
    throw new Error(`k6 summary is missing required metric(s): ${missing.join(', ')}`);
  }

  // "requests sent" is the total number of requests. Prefer k6's own http_reqs
  // counter; otherwise sum the counters the script records.
  let requestsSent = metricValue(readMetric(summary, METRIC.requests), 'count');
  if (requestsSent === undefined) {
    requestsSent = accepted + throttled + serverErrors + other;
  }

  return {
    requestsSent,
    accepted,
    throttled,
    serverErrors,
    p50: Math.round(p50),
    p95: Math.round(p95),
  };
}

const cell = (value) => (value === undefined || value === null || value === '' ? PENDING : value);

/** Render the marker-delimited markdown block for the given values. */
function renderBlock(values) {
  const ms = (v) => (v === undefined || v === null ? PENDING : `${v} ms`);
  return [
    START,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| requests sent | ${cell(values.requestsSent)} |`,
    `| accepted (202) | ${cell(values.accepted)} |`,
    `| throttled (429) | ${cell(values.throttled)} |`,
    `| server errors (5xx) | ${cell(values.serverErrors)} |`,
    `| latency p50 | ${ms(values.p50)} |`,
    `| latency p95 | ${ms(values.p95)} |`,
    `| test date | ${cell(values.date)} |`,
    `| drop id | ${cell(values.dropId)} |`,
    '',
    END,
  ].join('\n');
}

/** Replace everything between the markers with the rendered block. */
function fillReadme(readmeText, values) {
  const start = readmeText.indexOf(START);
  const end = readmeText.indexOf(END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`README is missing the ${START} / ${END} markers`);
  }
  return readmeText.slice(0, start) + renderBlock(values) + readmeText.slice(end + END.length);
}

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

const asString = (value) => (typeof value === 'string' && value.length > 0 ? value : undefined);

/** YYYY-MM-DD (local time) for a Date. */
function isoDate(date) {
  const p = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
}

function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const summaryPath = asString(args.summary) || 'load-test/summary.json';
  const readmePath = asString(args.readme) || 'README.md';
  const dryRun = args['dry-run'] === true;

  if (!fs.existsSync(summaryPath)) {
    throw new Error(`k6 summary not found at ${summaryPath} (run k6 with --summary-export first)`);
  }

  const summary = JSON.parse(fs.readFileSync(summaryPath, 'utf8'));
  const values = parseSummary(summary);

  const dropId = asString(args['drop-id']) || asString(summary.dropId) || asString(summary.drop_id);
  if (!dropId) {
    throw new Error('the k6 summary has no drop id; pass --drop-id <id>');
  }
  values.dropId = dropId;
  values.date = asString(args.date) || isoDate(fs.statSync(summaryPath).mtime);

  if (dryRun) {
    console.log(`Dry run: nothing was written. Would put this block into ${readmePath}:`);
    console.log(renderBlock(values));
    return;
  }

  const readme = fs.readFileSync(readmePath, 'utf8');
  const updated = fillReadme(readme, values);
  fs.writeFileSync(readmePath, updated, 'utf8');

  console.log(`Updated ${readmePath} load-test table:`);
  console.log(`  requests sent     : ${cell(values.requestsSent)}`);
  console.log(`  accepted (202)    : ${cell(values.accepted)}`);
  console.log(`  throttled (429)   : ${cell(values.throttled)}`);
  console.log(`  server errors     : ${cell(values.serverErrors)}`);
  console.log(`  latency p50 / p95 : ${values.p50} ms / ${values.p95} ms`);
  console.log(`  test date         : ${values.date}`);
  console.log(`  drop id           : ${values.dropId}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`fill-results failed: ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { main, parseSummary, renderBlock, fillReadme, START, END, PENDING };
