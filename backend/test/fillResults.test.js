'use strict';

/**
 * Tests for scripts/fill-results.js.
 *
 * The fixture is SYNTHETIC test data (see its `_comment` field): the numbers are
 * hand-written and unreal. These tests only ever run the fixture through the
 * pure functions in memory - nothing here writes to the real README file, so the
 * fixture's numbers can never reach it. That is why the assertions below are the
 * only place those values appear.
 */

const fs = require('node:fs');
const path = require('node:path');

const { parseSummary, renderBlock, fillReadme, START, END, PENDING } = require('../../scripts/fill-results.js');

const FIXTURE_PATH = path.join(__dirname, 'fixtures', 'k6-summary.synthetic.json');
const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf8'));

/** Convert the nested `values` shape into the flat shape a k6 summary may use. */
function flatten(summary) {
  const out = {};
  for (const [name, metric] of Object.entries(summary.metrics)) {
    out[name] = { ...metric, ...metric.values };
    delete out[name].values;
  }
  return out;
}

describe('parseSummary', () => {
  it('reads metrics from the nested `values` shape', () => {
    expect(parseSummary(fixture)).toEqual({
      requestsSent: 33333,
      accepted: 11111,
      throttled: 22222,
      serverErrors: 0,
      p50: 123,
      p95: 246,
    });
  });

  it('reads the same numbers from the flat shape', () => {
    expect(parseSummary(flatten(fixture))).toEqual(parseSummary(fixture));
  });

  it('derives requests sent from the counters when http_reqs is absent', () => {
    const metrics = { ...fixture.metrics };
    delete metrics.http_reqs;
    expect(parseSummary({ metrics }).requestsSent).toBe(11111 + 22222 + 0 + 0);
  });

  it('throws a clear error naming the missing required metrics', () => {
    const broken = { metrics: { enter_accepted: { values: { count: 1 } } } };
    expect(() => parseSummary(broken)).toThrow(/missing required metric/i);
    expect(() => parseSummary(broken)).toThrow(/throttled \(429\)/);
    expect(() => parseSummary(broken)).toThrow(/latency p95/);
  });
});

describe('renderBlock', () => {
  it('wraps the table in the load-test markers', () => {
    const block = renderBlock({
      requestsSent: 1,
      accepted: 2,
      throttled: 3,
      serverErrors: 0,
      p50: 4,
      p95: 5,
      date: '2026-12-19',
      dropId: 'drop_x',
    });
    expect(block.startsWith(START)).toBe(true);
    expect(block.endsWith(END)).toBe(true);
    expect(block).toContain('| requests sent | 1 |');
    expect(block).toContain('| accepted (202) | 2 |');
    expect(block).toContain('| throttled (429) | 3 |');
    expect(block).toContain('| server errors (5xx) | 0 |');
    expect(block).toContain('| latency p50 | 4 ms |');
    expect(block).toContain('| latency p95 | 5 ms |');
    expect(block).toContain('| test date | 2026-12-19 |');
    expect(block).toContain('| drop id | drop_x |');
  });

  it('renders _pending_ for values that are absent', () => {
    const block = renderBlock({ accepted: 2 });
    expect(block).toContain(`| requests sent | ${PENDING} |`);
    expect(block).toContain(`| latency p50 | ${PENDING} |`);
    expect(block).toContain(`| drop id | ${PENDING} |`);
  });
});

describe('fillReadme', () => {
  const readme = ['# Title', '', 'before', START, 'stale table', END, 'after', ''].join('\n');

  it('replaces only the marker block and leaves everything else identical', () => {
    const updated = fillReadme(readme, { accepted: 2, p50: 1, p95: 2, date: 'd', dropId: 'x' });
    expect(updated.startsWith(`# Title\n\nbefore\n${START}`)).toBe(true);
    expect(updated.endsWith(`${END}\nafter\n`)).toBe(true);
    expect(updated).not.toContain('stale table');
  });

  it('throws when the markers are missing', () => {
    expect(() => fillReadme('# no markers here', {})).toThrow(/markers/);
  });
});
