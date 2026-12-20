# Load test: procedure and how to read the numbers

The load test fires **5,000 entry attempts** at an OPEN drop and measures three
things: **correctness** (every accepted response carries a well-formed 64-hex
receipt), **latency** (a p95 budget) and **throttling** (the `429`s the API
Gateway usage plan produces). `5xx` responses are always failures.

The script is [`load-test/enter.js`](../load-test/enter.js); the numbers land in
the README's load-test table via [`scripts/fill-results.js`](../scripts/fill-results.js).

> **Never estimate or invent these numbers.** If you have not run the test, the
> README cells stay `_pending_`. Run it once or twice — it costs a few thousand
> Lambda invocations and DynamoDB writes, which is cheap but not free.

Region: `ap-southeast-2`. Prerequisite tools: the AWS CLI, the AWS SAM CLI,
Node.js, and [k6](https://k6.io/docs/get-started/installation/).

---

## 1. Create a drop whose window outlasts the run

The drop must be `OPEN` for the whole test, so give it a comfortable window
(30 minutes) and create it **just before** you start k6:

```bash
node backend/scripts/create-drop.js \
  --name "Load test" --capacity 100 \
  --opens-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --closes-at "$(date -u -d '+30 minutes' +%Y-%m-%dT%H:%M:%SZ)" \
  --table FairDraw-prod --secrets-table FairDrawSecrets-prod
```

Note the **drop id** it prints. `capacity` is the number of winners, not the
number of entries — the drop accepts far more entries than it has prizes.

(On Windows PowerShell compute the timestamps with
`(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')` and
`(Get-Date).ToUniversalTime().AddMinutes(30).ToString('yyyy-MM-ddTHH:mm:ssZ')`.)

---

## 2. Temporarily raise the usage-plan throttle

The default usage plan is small on purpose (`ThrottleRate=50`,
`ThrottleBurst=100`), so a 5,000-entry burst at 50 VUs is throttled hard. To
measure the stack's own capacity rather than the plan's, raise the throttle for
the duration of the run:

```bash
sam deploy \
  --parameter-overrides \
    StageName=prod \
    EntryPepper='<THE SAME PEPPER AS EVERY OTHER DEPLOY>' \
    CorsOrigin="'*'" \
    ThrottleRate=1000 \
    ThrottleBurst=2000 \
    TickReservedConcurrency=0
```

Rules:

- **The pepper must be re-entered identically.** It is mixed into every receipt,
  and changing it would invalidate already-issued receipts. Re-type the exact
  same value; **never commit it** or paste it anywhere it could be stored.
- This is a **temporary** change. Step 5 puts the throttle back. If you forget,
  the deployed API stays wide open.

---

## 3. Run k6 with a summary export

```bash
k6 run load-test/enter.js \
  --summary-export=load-test/summary.json \
  -e BASE_URL=https://<api-id>.execute-api.ap-southeast-2.amazonaws.com/prod \
  -e API_KEY=<api key value> \
  -e DROP_ID=drop_xxxxxxxxxxxx
```

`--summary-export` writes `load-test/summary.json` (git-ignored). The script
also prints a human summary to stdout. The thresholds in the script are
`enter_server_errors == 0`, `enter_latency_ms p(95) < 3000` and
`checks rate > 0.99`; a threshold breach makes k6 exit non-zero, which is the
signal to investigate — not to edit the script.

---

## 4. Write the numbers into the README

```bash
node scripts/fill-results.js \
  --summary load-test/summary.json \
  --drop-id drop_xxxxxxxxxxxx
```

It reads the summary export and rewrites only the block between the
`<!-- LOADTEST:START -->` and `<!-- LOADTEST:END -->` markers in `README.md`.
The drop id is not in the k6 summary, so it is passed with `--drop-id`; the test
date defaults to the summary file's timestamp and can be overridden with
`--date YYYY-MM-DD`. Preview it first with `--dry-run`, which prints the block it
would write and changes nothing. The latency trend is required — if it is missing
the script exits with a clear error and changes nothing. Counters are different:
k6 omits a custom metric that never received a sample, so a status counter the
summary lacks is recorded as a truthful `0` (a run with no `429`s means
`throttled 0`); `enter.js` also thresholds each status counter so it is always
exported explicitly.

Commit the README as its own change so the number's provenance is obvious.

---

## 5. Put the throttle back

Re-deploy with the defaults (re-enter the pepper identically again):

```bash
sam deploy \
  --parameter-overrides \
    StageName=prod \
    EntryPepper='<THE SAME PEPPER AS EVERY OTHER DEPLOY>' \
    CorsOrigin="'*'" \
    ThrottleRate=50 \
    ThrottleBurst=100 \
    TickReservedConcurrency=0
```

---

## How to read `429`s honestly

- A `429` is **not an error**. It is the usage plan refusing extra load — the
  behaviour the plan exists for. The script counts `429`s separately from `5xx`
  and only `5xx` counts as a failure.
- With the throttle raised (step 2) you are measuring **the stack**; a clean run
  with `0` throttled and `0` server errors is the honest "the stack handled it"
  result.
- To show **the plan** working, run a second short burst at the **default**
  throttle and report the `429`s it produces. That is a different, equally valid
  claim — the point is that the table states which run produced which numbers.
- Do **not** quietly drop the load or lower the VU count to make the numbers look
  better. Report what the run actually did, including any `429`s or `5xx`s.
- Any non-`2xx`/`429` status (e.g. `400`, `404`, `409`) is an "other" response
  and should be `0`; if it is not, the run is misconfigured (wrong drop id,
  closed window, bad key).

---

## 6. Verify the drawn result

After the drop's window closes, the one-minute tick publishes `entries.json`
and then `result.json`. Compare the accepted count with the published list and
run the verifier (on Windows, [`scripts/verify-draw.ps1`](../scripts/verify-draw.ps1)
does both downloads and the verification):

```bash
python verifier/verify.py --result result.json --entries entries.json
```

See [DEPLOY.md](./DEPLOY.md) step (e) for the exact download commands.
