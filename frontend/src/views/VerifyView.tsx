import { useCallback, useState } from 'react';
import { ApiError, getResult, ResultDoc } from '../api';
import { ALGORITHM_VERSION, commitmentOf, draw, listHashOf } from '../lib/fairdraw';

interface Check {
  name: string;
  ok: boolean;
  detail?: string;
}

/** Recomputes every published claim locally with Web Crypto. */
async function runChecks(result: ResultDoc): Promise<Check[]> {
  const checks: Check[] = [];

  checks.push({
    name: 'algorithm version',
    ok: result.algorithm === ALGORITHM_VERSION,
    detail: result.algorithm,
  });

  const commitment = await commitmentOf(result.seed);
  checks.push({
    name: 'seed hashes to commitment',
    ok: commitment === result.commitment,
    detail: result.commitment,
  });

  const listHash = await listHashOf(result.receipts);
  checks.push({
    name: 'receipts hash to listHash',
    ok: listHash === result.listHash,
    detail: result.listHash,
  });

  const recomputed = await draw(result.seed, result.receipts, result.capacity);
  const sameWinners =
    recomputed.winners.length === result.winners.length &&
    recomputed.winners.every((winner, index) => winner === result.winners[index]);
  checks.push({
    name: 'winners recompute exactly',
    ok: sameWinners,
    detail: `${recomputed.winners.length} winner(s) of ${result.count} entries`,
  });

  return checks;
}

export default function VerifyView({ initialDropId }: { initialDropId: string }) {
  const [dropId, setDropId] = useState(initialDropId);
  const [result, setResult] = useState<ResultDoc | null>(null);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [error, setError] = useState('');
  const [paste, setPaste] = useState('');
  const [mine, setMine] = useState('');

  const apply = useCallback(async (doc: ResultDoc) => {
    setError('');
    setResult(doc);
    setChecks(await runChecks(doc));
  }, []);

  const loadFromApi = async () => {
    setError('');
    try {
      await apply(await getResult(dropId.trim()));
    } catch (err) {
      setError(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
      setResult(null);
      setChecks(null);
    }
  };

  const loadFromPaste = async () => {
    try {
      await apply(JSON.parse(paste) as ResultDoc);
    } catch (err) {
      setError(`Could not parse the pasted JSON: ${String(err)}`);
    }
  };

  const allPass = checks !== null && checks.every((c) => c.ok);
  const receipt = mine.trim().toLowerCase();
  const receiptStatus: 'winner' | 'listed' | 'missing' | null =
    result === null || receipt === ''
      ? null
      : result.winners.includes(receipt)
      ? 'winner'
      : result.receipts.includes(receipt)
      ? 'listed'
      : 'missing';

  return (
    <section>
      <h2>Verify a draw</h2>
      <p className="muted">
        Everything below is recomputed in your browser from the published seed, the receipt list and
        the algorithm. If it says PASS, the operator got the same answer your machine just did.
      </p>

      <div className="row gap wrap">
        <input
          className="grow"
          value={dropId}
          onChange={(e) => setDropId(e.target.value)}
          placeholder="drop id (e.g. drop_summer_01)"
        />
        <button onClick={() => void loadFromApi()}>Load result</button>
      </div>

      <details className="paste">
        <summary>Or paste a result.json instead of calling the API</summary>
        <textarea
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          placeholder='{ "seed": "...", "receipts": [...], "winners": [...], ... }'
          rows={6}
        />
        <button className="ghost" onClick={() => void loadFromPaste()}>
          Verify pasted JSON
        </button>
      </details>

      {error && <p className="error">{error}</p>}

      {checks && result && (
        <>
          <div className={allPass ? 'verdict pass' : 'verdict fail'}>
            {allPass ? 'PASS: the published result is reproducible' : 'FAIL: the published result does not reproduce'}
          </div>

          <table className="checks">
            <tbody>
              {checks.map((check) => (
                <tr key={check.name}>
                  <td className={check.ok ? 'ok' : 'bad'}>{check.ok ? 'PASS' : 'FAIL'}</td>
                  <td>{check.name}</td>
                  <td className="mono small break">{check.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Winners ({result.winners.length})</h3>
          <ol className="winners">
            {result.winners.map((winner) => (
              <li key={winner}>
                <code className="mono break">{winner}</code>
              </li>
            ))}
          </ol>

          <h3>Did your receipt win?</h3>
          <div className="row gap wrap">
            <input
              className="grow"
              value={mine}
              onChange={(e) => setMine(e.target.value)}
              placeholder="paste your receipt"
            />
          </div>
          {receiptStatus !== null && (
            <p className={receiptStatus === 'winner' ? 'win' : 'muted'}>
              {receiptStatus === 'winner'
                ? 'This receipt is a winner.'
                : receiptStatus === 'listed'
                ? 'Your entry is in the published list, but it was not selected.'
                : 'This receipt is not in the published entry list. Check that you copied it correctly.'}
            </p>
          )}
        </>
      )}
    </section>
  );
}
