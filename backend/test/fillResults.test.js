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
const os = require('node:os');
const path = require('node:path');

const { main, parseSummary, renderBlock, fillReadme, START, END, PENDING } = require('../../scripts/fill-results.js');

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

  it('treats a counter k6 omitted (it had no samples) as zero', () => {
    // Real k6 drops a custom metric that never fired; for a counter that means 0.
    const metrics = { ...fixture.metrics };
    delete metrics.enter_throttled;
    delete metrics.enter_other;
    const parsed = parseSummary({ metrics });
    expect(parsed.throttled).toBe(0);
    expect(parsed.accepted).toBe(11111);
  });

  it('throws a clear error when the latency trend is missing (no real run)', () => {
    const broken = { metrics: { enter_accepted: { values: { count: 1 } } } };
    expect(() => parseSummary(broken)).toThrow(/missing required metric/i);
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

describe('--dry-run', () => {
  let tmpDir;
  let readmePath;

  beforeEach(() => {
    // Everything happens in a throwaway temp directory: the real README is never
    // opened, so the synthetic fixture's numbers can never reach it.
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fill-results-dryrun-'));
    readmePath = path.join(tmpDir, 'README.md');
    fs.writeFileSync(readmePath, `# Title\n\nbefore\n${START}\nstale table\n${END}\nafter\n`, 'utf8');
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('prints the block it would write and changes no file', () => {
    const before = fs.readFileSync(readmePath, 'utf8');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    let printed;
    try {
      main(['--summary', FIXTURE_PATH, '--readme', readmePath, '--drop-id', 'drop_synthetic', '--dry-run']);
    } finally {
      printed = log.mock.calls.map((call) => call.join(' ')).join('\n');
      log.mockRestore();
    }

    expect(printed).toMatch(/dry run/i);
    expect(printed).toContain(START);
    expect(printed).toContain('| accepted (202) | 11111 |');
    expect(printed).toContain('| throttled (429) | 22222 |');
    // The file is byte-for-byte unchanged.
    expect(fs.readFileSync(readmePath, 'utf8')).toBe(before);
  });

  it('would have changed the file without --dry-run (sanity check)', () => {
    const before = fs.readFileSync(readmePath, 'utf8');
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      main(['--summary', FIXTURE_PATH, '--readme', readmePath, '--drop-id', 'drop_synthetic']);
    } finally {
      log.mockRestore();
    }
    expect(fs.readFileSync(readmePath, 'utf8')).not.toBe(before);
  });
});
