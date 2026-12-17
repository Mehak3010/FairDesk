import { useCallback, useEffect, useState } from 'react';
import { ApiError, Drop, enterDrop, getApiUrl, listDrops } from '../api';
import { getUserId, resetUserId } from '../lib/identity';

function format(iso: string): string {
  return new Date(iso).toLocaleString();
}

function Badge({ status }: { status: string }) {
  return <span className={`badge ${status.toLowerCase()}`}>{status}</span>;
}

export default function DropsView({ onVerify }: { onVerify: (dropId: string) => void }) {
  const [drops, setDrops] = useState<Drop[] | null>(null);
  const [error, setError] = useState('');
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [userId, setUserId] = useState(getUserId());

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await listDrops();
      setDrops(res.drops);
    } catch (err) {
      setDrops(null);
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const enter = async (drop: Drop) => {
    setBusy(drop.id);
    setError('');
    try {
      const { receipt } = await enterDrop(drop.id, userId);
      setReceipts((prev) => ({ ...prev, [drop.id]: receipt }));
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setBusy('');
    }
  };

  return (
    <section>
      <div className="row between">
        <h2>Open drops</h2>
        <button className="ghost" onClick={() => void load()}>
          Refresh
        </button>
      </div>

      {!getApiUrl() && (
        <p className="notice">Set the API URL and key (bottom right) to load drops from your deployment.</p>
      )}
      {error && <p className="error">{error}</p>}

      <div className="entrant-id">
        <span className="mono small">{userId}</span>
        <button
          className="ghost small"
          onClick={() => setUserId(resetUserId())}
          title="Generate a new local identity. Use this to enter again as someone else."
        >
          new identity
        </button>
      </div>

      {drops === null && !error && <p className="muted">Loading drops...</p>}
      {drops !== null && drops.length === 0 && <p className="muted">No drops yet.</p>}

      <div className="cards">
        {(drops ?? []).map((drop) => {
          const receipt = receipts[drop.id];
          return (
            <article className="card" key={drop.id}>
              <div className="row between">
                <h3>{drop.name}</h3>
                <Badge status={drop.status} />
              </div>
              <dl className="meta">
                <div>
                  <dt>Capacity</dt>
                  <dd>{drop.capacity}</dd>
                </div>
                <div>
                  <dt>Opens</dt>
                  <dd>{format(drop.opensAt)}</dd>
                </div>
                <div>
                  <dt>Closes</dt>
                  <dd>{format(drop.closesAt)}</dd>
                </div>
              </dl>
              <p className="commitment">
                <span className="label">Commitment</span>
                <code className="mono break">{drop.commitment}</code>
              </p>

              <div className="row gap">
                <button
                  disabled={drop.status !== 'OPEN' || busy === drop.id}
                  onClick={() => void enter(drop)}
                >
                  {busy === drop.id ? 'Entering...' : 'Enter'}
                </button>
                {drop.status === 'DRAWN' && (
                  <button className="ghost" onClick={() => onVerify(drop.id)}>
                    View result
                  </button>
                )}
              </div>

              {receipt && (
                <div className="receipt">
                  <p className="label">Your receipt</p>
                  <code className="mono break">{receipt}</code>
                  <p className="hint">
                    Save this. When the drop is drawn, check it on the Verify tab. A second click
                    returns the same receipt.
                  </p>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
