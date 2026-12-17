'use strict';

const { deriveStatus, isEnterable, STORED } = require('../src/lib/status');

const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

const base = {
  opensAt: iso(-3_600_000),
  closesAt: iso(3_600_000),
  status: STORED.OPEN,
};

describe('deriveStatus', () => {
  it('returns SCHEDULED before opensAt', () => {
    const drop = { ...base, opensAt: iso(60_000), closesAt: iso(3_600_000) };
    expect(deriveStatus(drop)).toBe('SCHEDULED');
    expect(isEnterable(drop)).toBe(false);
  });

  it('returns OPEN inside the window', () => {
    expect(deriveStatus(base)).toBe('OPEN');
    expect(isEnterable(base)).toBe(true);
  });

  it('returns CLOSING past closesAt while still OPEN', () => {
    const drop = { ...base, closesAt: iso(-1_000) };
    expect(deriveStatus(drop)).toBe('CLOSING');
    expect(isEnterable(drop)).toBe(false);
  });

  it('passes through stored CLOSED and DRAWN', () => {
    expect(deriveStatus({ ...base, status: STORED.CLOSED })).toBe('CLOSED');
    expect(deriveStatus({ ...base, status: STORED.DRAWN })).toBe('DRAWN');
  });

  it('returns undefined for a missing drop', () => {
    expect(deriveStatus(undefined)).toBeUndefined();
  });
});
