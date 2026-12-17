'use strict';

/**
 * Status handling.
 *
 * Only OPEN, CLOSED and DRAWN are ever stored. SCHEDULED (before opensAt) and
 * CLOSING (past closesAt but still OPEN) are derived from the clock so the table
 * never has to be swept just to show a label.
 */

const STORED = { OPEN: 'OPEN', CLOSED: 'CLOSED', DRAWN: 'DRAWN' };

function deriveStatus(drop, now = new Date()) {
  if (!drop) return undefined;
  if (drop.status === STORED.DRAWN || drop.status === STORED.CLOSED) return drop.status;
  const opensAt = new Date(drop.opensAt);
  const closesAt = new Date(drop.closesAt);
  if (now < opensAt) return 'SCHEDULED';
  if (now >= closesAt) return 'CLOSING';
  return 'OPEN';
}

/** Entries are accepted only while the drop is strictly OPEN. */
function isEnterable(drop, now = new Date()) {
  return deriveStatus(drop, now) === STORED.OPEN;
}

module.exports = { STORED, deriveStatus, isEnterable };
