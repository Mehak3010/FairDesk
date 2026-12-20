# FairDraw: a provably fair drop draw

_live link: pending_

**Summary.** FairDraw is a serverless, provably-fair drop draw: entrants join a one-entry-per-user list while the seed stays hidden behind a published `SHA-256` commitment, the list is frozen and published, and only then is the seed revealed — so anyone can recompute the winners from public data. It is a one-week system-design exploration built on AWS SAM (Lambda, DynamoDB, SQS, EventBridge, S3, API Gateway), a React + Vite front end and an independent Python verifier; three implementations of the same public algorithm are pinned to frozen cross-language test vectors.

A one-week serverless system-design exploration of a trust problem: **when a limited release draws far more entrants than there are pairs, how can an entrant check that the winners were chosen fairly?**

FairDraw lets anyone recompute the winners from public data. Whether the operator was honest or not, the entrant no longer has to take it on faith.

> **Scope note.** This is a *system-design exploration*, not a fix for any real company or launch. It uses generic, fictional drops and a neutral name. There are no brand logos or product photos, and the code makes no claim about any existing draw system.

---

## What the system proves — and what it does not

**It proves three things, each independently checkable after the fact:**

1. **The random seed was committed before entries opened.** At creation the system generates a 32-byte seed and publishes only `SHA-256(seed)` (the *commitment*). The seed itself stays private until the reveal.
2. **The entry list was fixed and published before the seed was revealed.** After a grace period, the system sorts all receipts, hashes the list (`listHash`) and publishes both. Only *then*, after a delay, is the seed revealed.
3. **Anyone can recompute the winners from public data.** The algorithm is public and versioned. The operator cannot pick a different seed afterwards, because it would no longer match the published commitment; it cannot swap the list afterwards, because it would no longer match the published `listHash`.

**What it does *not* prove: that entrants are real people.** The draw is fair with respect to *who gets picked from the list*. It says nothing about *how the list was built*: **a bot can still enter, and a human can still enter many times with different identities.** There is no personhood check, no CAPTCHA, no device fingerprinting — those are deliberate non-goals of v1. FairDraw closes the *transparency* gap in the award step; it does not close the *botting* gap in the entry step. Naming this limit is part of the point: a reviewer should trust a project that states where its guarantees stop.

---

## Limits and non-goals

- **The draw is provably fair; the entrant list is not verified.** A bot can still enter, and one person can enter many times with different `userId`s — there is no personhood check, CAPTCHA or duplicate-identity detection in v1.
- **One entry per `userId`, not per person.**
- **Timing granularity is one minute** — the tick is `rate(1 minute)`, so closes and reveals land within a minute of their floors.
- **The operator can still withhold or delay.** FairDraw makes a dishonest draw *detectable*; it cannot force publication or a timely reveal.
- **Not zero-knowledge.** Fairness rests on commit–reveal plus a published algorithm, which is verifiable but not a formal ZK construction.
- **Reference scale only** — thousands of entries on a single-region stack, not millions.

Full detail is in [Limitations and non-goals (v1)](#limitations-and-non-goals-v1) below.

---

## How a draw works

```
1. CREATE   operator makes a drop: capacity N, opensAt, closesAt.
            system generates a 32-byte seed -> stores it privately
            publishes only the commitment (SHA-256 of the seed bytes)

2. ENTER    while OPEN, a user posts an entry
            API returns a receipt and queues the write (202)
            a worker writes the entry with a conditional put (one per user per drop)

3. CLOSE    the API rejects entries after closesAt (derived status CLOSING)

4. FIX LIST after a grace period and an empty queue, the system sorts all receipts,
   (CLOSED) hashes the list, publishes entries.json and moves the drop to CLOSED

5. WAIT     at least 60 seconds: the entrant's window to check their receipt
            and archive the list before the seed is revealed

6. REVEAL   the system reveals the seed, computes winners with the public
   + DRAW   algorithm, publishes result.json and moves the drop to DRAWN

7. VERIFY   anyone checks the commitment, the list hash and the winners:
            in the browser, or with the Python script
```

---

## Architecture

```mermaid
flowchart TD
  Browser["Browser (React + Vite)"]
  Api["API Gateway REST<br/>API key + usage plan"]
  Drops["drops Lambda<br/>GET /drops, GET /drops/:id"]
  Enter["enterDrop Lambda<br/>POST /drops/:id/enter"]
  Published["getPublished Lambda<br/>GET /drops/:id/entries, /result"]
  Table[("DynamoDB FairDraw<br/>drops + entries")]
  Secrets[("DynamoDB FairDrawSecrets<br/>seedHex (tick only)")]
  Queue["SQS entry queue (standard)"]
  DLQ["SQS dead-letter queue"]
  Write["writeEntry Lambda<br/>conditional put"]
  Bucket[("S3 published bucket (private)<br/>entries.json, result.json")]
  Tick["tick Lambda<br/>rate(1 minute)"]
  Event["EventBridge schedule"]

  Browser -->|"x-api-key"| Api
  Api --> Drops --> Table
  Api --> Enter
  Enter --> Table
  Enter --> Queue
  Queue --> Write --> Table
  Queue -.->|"after maxReceiveCount"| DLQ
  Api --> Published
  Published --> Table
  Published --> Bucket
  Event --> Tick
  Tick --> Table
  Tick --> Secrets
  Tick --> Bucket
  Tick -->|"queue attributes"| Queue
```

<details>
<summary>Same topology as a text flow</summary>

```
Browser (React + Vite)  --build-->  S3 (private bucket)
        |                                   ^
        | HTTPS (x-api-key)                 | served through getPublished Lambda
        v                                   |
API Gateway (REST, API key + usage plan)
  |-- GET  /drops, /drops/{id}            -> drops Lambda         -> DynamoDB (FairDraw)
  |-- POST /drops/{id}/enter              -> enterDrop Lambda     -> SQS (standard)
  |-- GET  /drops/{id}/entries | /result  -> getPublished Lambda  -> S3 (published bucket)

SQS  ->  writeEntry Lambda  ->  DynamoDB conditional put (one entry per user per drop)

EventBridge  rate(1 minute)  ->  tick Lambda
    - close drops past closesAt + grace (once the queue is empty): publish entries.json
    - draw CLOSED drops after the reveal delay: read seed from FairDrawSecrets, publish result.json
```

</details>

The whole topology lives in [`template.yaml`](template.yaml) (AWS SAM). Each function is deployed independently and scoped to exactly the permissions it needs.

---

## The algorithm (v1)

Every rule is public and versioned. Once a version is published it never changes — new behaviour becomes v2, never an edit to v1. Conventions: **lowercase hex** everywhere, **UTF-8** for every string.

| Value | Rule |
| --- | --- |
| `seed` | 32 random bytes, stored as 64 hex characters |
| `commitment` | `SHA-256(seed bytes)` |
| `receipt` | `SHA-256(dropId:userId:pepper)`, where the pepper is a server secret |
| `listHash` | `SHA-256(sorted receipts joined with commas)` — order-independent |
| `score` | `HMAC-SHA256(key = seed bytes, message = listHash:receipt)` |
| `winners` | the N receipts with the lowest score, ascending; ties break by receipt |

The receipt is **deterministic**, so a double click returns the same receipt and the database rejects the duplicate. The score uses **HMAC** (a keyed PRF) rather than hashing `seed + data` directly, which avoids the length-extension weaknesses of a plain concatenation.

The reference implementation is [`backend/src/lib/fairdraw.js`](backend/src/lib/fairdraw.js). It is pure and deterministic: the same inputs always produce the same winners.

```js
const { createHash, createHmac } = require('node:crypto');

const sha256Hex = (input) => createHash('sha256').update(input).digest('hex');
const commitmentOf = (seedHex) => sha256Hex(Buffer.from(seedHex, 'hex'));
const receiptOf = (dropId, userId, pepper) => sha256Hex(`${dropId}:${userId}:${pepper}`);
const listHashOf = (receipts) => sha256Hex([...receipts].sort().join(','));
const scoreOf = (seedHex, listHash, receipt) =>
  createHmac('sha256', Buffer.from(seedHex, 'hex')).update(`${listHash}:${receipt}`).digest('hex');

function draw({ seedHex, receipts, capacity }) {
  if (!/^[0-9a-f]{64}$/.test(seedHex)) throw new Error('INVALID_SEED');
  if (!Number.isInteger(capacity) || capacity < 1) throw new Error('INVALID_CAPACITY');
  if (new Set(receipts).size !== receipts.length) throw new Error('DUPLICATE_RECEIPT');
  const listHash = listHashOf(receipts);
  const ranked = receipts
    .map((receipt) => ({ receipt, score: scoreOf(seedHex, listHash, receipt) }))
    .sort((a, b) => (a.score < b.score ? -1 : a.score > b.score ? 1 : a.receipt < b.receipt ? -1 : 1));
  return {
    commitment: commitmentOf(seedHex),
    listHash,
    winners: ranked.slice(0, capacity).map((r) => r.receipt),
  };
}
```

**Three independent implementations** exist so a bug in one does not silently "verify" itself:

- Node.js — [`backend/src/lib/fairdraw.js`](backend/src/lib/fairdraw.js) (the reference)
- Python — [`verifier/fairdraw.py`](verifier/fairdraw.py) (independent verifier)
- Browser — [`frontend/src/lib/fairdraw.ts`](frontend/src/lib/fairdraw.ts) (Web Crypto, runs on the verify page)

All three are pinned to the **frozen cross-language vectors** in [`vectors/draw-vectors.json`](vectors/draw-vectors.json). Those vectors are a contract: *do not regenerate them to make a failing test pass.* If a new implementation disagrees with the vectors, the implementation is wrong.

---

## Data model

**Table `FairDraw`** — single table, on-demand billing. Both entity types share one table, so a drop and its entries live under the same partition.

| Item | PK | SK | GSI1PK | GSI1SK | Attributes |
| --- | --- | --- | --- | --- | --- |
| Drop | `DROP#<id>` | `META` | `DROPS` | `opensAt` | `name`, `opensAt`, `closesAt`, `capacity`, `commitment`, `status`, `listHash`, `closedAt`, `drawnAt` |
| Entry | `DROP#<id>` | `USER#<userId>` | — | — | `receipt`, `enteredAt` |

**Table `FairDrawSecrets`** — partition key `DROP#<id>`, attribute `seedHex`. Only the admin script writes it; only the tick Lambda reads it.

**Published objects** in a private S3 bucket (served only through the `getPublished` Lambda):

- `drops/<id>/entries.json` — `listHash` and the sorted receipts
- `drops/<id>/result.json` — `seed`, `commitment`, `listHash`, `receipts`, `capacity`, `winners`, algorithm version

**Access patterns, designed before the table:**

1. List drops → query GSI1 where `GSI1PK = DROPS`.
2. Get one drop → get `DROP#id` / `META`.
3. Create one entry per user → conditional put on `DROP#id / USER#userId` with `attribute_not_exists(SK)`.
4. List all entries of a drop → query `DROP#id` with `begins_with(SK, 'USER#')`, paginated.

**Stored status values are only `OPEN`, `CLOSED` and `DRAWN`.** `SCHEDULED` (before `opensAt`) and `CLOSING` (past `closesAt` but still `OPEN`) are derived from the clock, so the table is never swept just to relabel a drop.

---

## API contract

All responses are JSON. Errors use a single consistent shape: `{ "error": "CODE", "message": "..." }`.

| Endpoint | Purpose | Success | Errors |
| --- | --- | --- | --- |
| `GET /drops` | List drops with derived status and commitment | `200` | `500` |
| `GET /drops/{id}` | One drop | `200` | `404` |
| `POST /drops/{id}/enter` with `{ "userId": "<uuid>" }` | Queue an entry, return the receipt | `202` with `{ "receipt": "..." }` | `400` invalid userId, `404` unknown drop, `409` `DROP_NOT_OPEN`, `429` throttled |
| `GET /drops/{id}/entries` | Published list and `listHash` | `200` | `404`, `409` `NOT_CLOSED` |
| `GET /drops/{id}/result` | Seed, winners and inputs | `200` | `404`, `409` `NOT_DRAWN` |

A `202` is correct for `enter` because the write completes asynchronously: the receipt is computed synchronously, but the entry is persisted by the queue consumer.

---

## Design decisions to explain in an interview

- **Standard SQS, not FIFO.** Fairness here comes from randomness, not arrival order, so ordering is unnecessary. The queue exists only to absorb bursts and decouple the fast API path from the write. A FIFO queue would add cost and throughput limits for no benefit.
- **One-minute tick instead of per-drop schedules.** An EventBridge `rate(1 minute)` rule sweeps for work that is due, rather than creating and deleting a schedule per drop. Fewer moving parts, trivially testable, and no orphaned schedule state. The cost is up to a minute of timing granularity — which is why the reveal delay and close grace are expressed as floors (`>= 60s`), not exact promises.
- **A separate secrets table.** Seeds live in their own table so IAM can grant *only* the tick Lambda read access to them. Every other function runs with zero ability to touch a seed. Least privilege is enforced by resource, not by discipline.
- **Conditional put for idempotency.** The receipt is deterministic and the write uses `attribute_not_exists(SK)`, so a double click is a harmless no-op instead of a second entry.
- **Retry everything except a malformed message.** The entry consumer only *drops* a message it can never process (bad JSON or a missing/invalid field). Every other failure — throttling, a transient `5xx`, anything — is returned in `batchItemFailures` so SQS redelivers it, and the **dead-letter queue** catches it after `maxReceiveCount` attempts. This matters because the entrant already holds a receipt by the time the worker runs: swallowing a transient error would leave them with a receipt that never reaches the list.
- **The published list is immutable once written.** `entries.json` is written with an S3 create-only condition (`IfNoneMatch: '*'`) and the tick function runs with `ReservedConcurrentExecutions: 1`, so an overlapping sweep can never replace a list entrants have already archived. If the object already exists, the close proceeds using the published list rather than overwriting it.
- **Confirmed reads when freezing the list.** The receipt query before closing uses `ConsistentRead: true`, so the frozen `listHash` cannot miss entries that were written moments earlier.
- **Derived statuses.** Only `OPEN`/`CLOSED`/`DRAWN` are stored; `SCHEDULED` and `CLOSING` are computed from the clock. No sweeper is needed just to keep labels fresh.
- **HMAC, not concatenated hashing.** A keyed PRF over `listHash:receipt` avoids the length-extension class of attacks that plain `hash(seed + data)` is exposed to.

---

## Testing strategy and measured results

Tests were written first for the pure draw function, then the implementation was made to pass them.

| Suite | What it covers | Result (measured) |
| --- | --- | --- |
| Backend — Jest | algorithm, handlers, status, SQS consumer, drop listing, load-test result writer | **69 passed, 69 total**, 7 suites |
| Backend — coverage | statements / branches / functions / lines | **96.29% / 78.34% / 98.27% / 98.47%** (line gate ≥ 80% enforced in `jest.config.js`) |
| Verifier — Python `unittest` | independent v1 implementation + vectors | **9 passed** |
| Verifier — CLI | end-to-end `verify.py` over the sample drop | **PASS** (commitment, listHash, winners, entries.json cross-check) |
| Frontend build | `tsc && vite build` | **clean** — `index.js` 152.94 kB (49.52 kB gzip), `index.css` 4.56 kB (1.44 kB gzip) |

Reproduce these numbers:

```bash
# backend
cd backend && npm ci && npm test          # or: npx jest --coverage

# verifier (no AWS account needed)
python -m unittest discover -s verifier -t verifier -v
python verifier/verify.py --result verifier/sample/result.json --entries verifier/sample/entries.json

# frontend
cd frontend && npm ci && npm run build
```

### Load test (5,000 entries)

The load test ([`load-test/enter.js`](load-test/enter.js), k6) fires 5,000 entry attempts at an OPEN drop and measures **correctness**, **latency** and **throttling**. Throttled `429`s are *expected* — that is the usage plan doing its job — and are counted, not treated as failures. `5xx` responses are always failures.

Run it with a summary export, then let [`scripts/fill-results.js`](scripts/fill-results.js) write the measured values into the table below:

```bash
k6 run load-test/enter.js \
  --summary-export=load-test/summary.json \
  -e BASE_URL=https://<api-id>.execute-api.ap-southeast-2.amazonaws.com/prod \
  -e API_KEY=<api key value> \
  -e DROP_ID=drop_xxxxxxxxxxxx

# writes only the block between the LOADTEST markers in this README
node scripts/fill-results.js \
  --summary load-test/summary.json --drop-id drop_xxxxxxxxxxxx
```

The full procedure — including how to raise the usage plan's throttle for the run and put it back afterwards — is in [docs/LOADTEST.md](docs/LOADTEST.md).

**Measured load-test numbers.** These come from a real k6 summary export, written by `scripts/fill-results.js`; anything not yet measured stays `_pending_`.

<!-- LOADTEST:START -->

| Metric | Value |
| --- | --- |
| requests sent | _pending_ |
| accepted (202) | _pending_ |
| throttled (429) | _pending_ |
| server errors (5xx) | _pending_ |
| latency p50 | _pending_ |
| latency p95 | _pending_ |
| test date | _pending_ |
| drop id | _pending_ |

<!-- LOADTEST:END -->

The thresholds in the script are `enter_server_errors == 0`, `enter_latency_ms p(95) < 3000` and `checks rate > 0.99`. `429`s are not failures: they show the usage plan shedding load as designed. After the run, also confirm `enter_accepted` matches the published `entries.json` count and that the Python verifier prints `PASS`.

---

## Repository layout

```
backend/        Node.js Lambdas, the reference algorithm, Jest tests, admin script
  src/lib/      fairdraw.js (algorithm), ddb.js, s3.js, sqs.js, status.js, config.js
  src/handlers/ drops.js, enterDrop.js, writeEntry.js, getPublished.js, tick.js
  scripts/      create-drop.js (admin), emit-vectors.js
  test/         Jest suites
frontend/       React + Vite app: entrant page and public verify page
verifier/       Independent Python implementation, CLI and sample data
vectors/        Frozen cross-language test vectors (the contract)
load-test/      k6 entry load test
scripts/        github-oidc-role.yaml (deploy role bootstrap), verify-draw.ps1, fill-results.js
docs/           DEPLOY.md (deploy + credit plan), LOADTEST.md, DEMO.md, CV.md, PREFLIGHT.md
template.yaml   AWS SAM template (the whole topology)
.github/        ci.yml (tests + build) and deploy.yml (SAM deploy via OIDC)
```

---

## Setup

### Prerequisites

- Node.js 20+, Python 3.11+, Docker, the AWS CLI, the AWS SAM CLI, and k6.
- An AWS account. **Do your work as an IAM Identity Center or IAM user, not root**, with MFA on root.

```bash
aws sts get-caller-identity      # confirm your credentials work
```

### Local (no AWS needed)

```bash
# backend tests + coverage
cd backend && npm ci && npm test

# verify the sample drop with the independent Python verifier
python -m unittest discover -s verifier -t verifier -v
python verifier/verify.py --result verifier/sample/result.json --entries verifier/sample/entries.json

# frontend against a local or deployed API
cd frontend && npm ci && npm run dev    # set VITE_API_URL / VITE_API_KEY (see frontend/.env.example)
```

### Deploy

```bash
sam build --parallel
sam deploy --guided \
  --parameter-overrides \
    StageName=prod \
    EntryPepper='<a secret >= 16 chars>' \
    CorsOrigin="'*'"
```

Stack outputs give you the `ApiUrl`, the `ApiKeyId` (fetch its value with `aws apigateway get-api-key --api-key <id> --include-value --query value --output text`), the table names, the bucket and the queue URL.

### CI/CD

- [`ci.yml`](.github/workflows/ci.yml) runs backend Jest (with coverage), the Python verifier tests + CLI, and a frontend build on every push and pull request.
- [`deploy.yml`](.github/workflows/deploy.yml) runs `sam build` / `sam deploy`, authenticating with **GitHub OIDC** — no long-lived AWS keys in the repo. It assumes a deploy role bootstrapped once with [`scripts/github-oidc-role.yaml`](scripts/github-oidc-role.yaml), which **uses an existing** GitHub OIDC provider rather than creating one. Create the provider once per account (you can only have one per URL):

  ```bash
  aws iam create-open-id-connect-provider \
    --url https://token.actions.githubusercontent.com \
    --client-id-list sts.amazonaws.com
  ```

  Then deploy the role, passing its ARN as the new `OidcProviderArn` parameter (placeholder shown):

  ```bash
  sam deploy --template-file scripts/github-oidc-role.yaml \
    --stack-name fairdraw-github-oidc --capabilities CAPABILITY_IAM \
    --parameter-overrides \
      GitHubOrg=<github-org> GitHubRepo=<repo> Branch=main \
      OidcProviderArn=arn:aws:iam::<account-id>:oidc-provider/token.actions.githubusercontent.com
  ```

  Finally set the repository secrets `AWS_DEPLOY_ROLE_ARN` (the stack's `RoleArn` output) and `ENTRY_PEPPER` (optionally `CORS_ORIGIN`). Front-end hosting is a manual step — see [docs/DEPLOY.md](docs/DEPLOY.md).

### Creating a drop (admin)

There is deliberately **no public admin endpoint**. Creating a drop runs locally with your own credentials:

```bash
node backend/scripts/create-drop.js \
  --name "Summer 01" --capacity 100 \
  --opens-at 2026-12-15T10:00:00Z --closes-at 2026-12-15T10:10:00Z \
  --table FairDraw-prod --secrets-table FairDrawSecrets-prod
```

It generates the seed, stores it privately, and prints **only the commitment**. (The seed can be printed with `--show-seed` for local testing — never on a shared screen.)

---

## How to verify a draw yourself

There are **three independent verifiers**, all recomputing the commitment, the `listHash` and the winners from the same public data, so a bug in one cannot silently "verify" itself.

**In the browser.** Open the verify page, enter the drop id (or paste a `result.json`). It recomputes, with Web Crypto, the commitment, the `listHash` and the winners, and compares each against the published values. `PASS` means the operator's published answer is exactly what your machine just reproduced.

**With the Python script** (no AWS account needed):

```bash
python verifier/verify.py --result result.json --entries entries.json \
  --commitment <the commitment you archived before entries opened>
```

It checks that the seed hashes to the commitment, the receipts hash to the `listHash`, and the winners recompute exactly, then exits `0` on success and `1` otherwise.

**With Node** — the reference module. The reference implementation is the pure `draw()` the Lambdas use; run it directly over a published `result.json`:

```bash
node -e '
const fs = require("node:fs");
const { draw } = require("./backend/src/lib/fairdraw");
const r = JSON.parse(fs.readFileSync("result.json", "utf8"));
const got = draw({ seedHex: r.seed, receipts: r.receipts, capacity: r.capacity });
const ok = got.commitment === r.commitment && got.listHash === r.listHash
  && JSON.stringify(got.winners) === JSON.stringify(r.winners);
console.log(ok ? "RESULT: PASS" : "RESULT: FAIL");
process.exit(ok ? 0 : 1);
'
```

On Windows, [`scripts/verify-draw.ps1`](scripts/verify-draw.ps1) downloads both published documents and runs the Python verifier in one step (see [docs/DEPLOY.md](docs/DEPLOY.md)).

---

## Security and IAM

- **Per-function least privilege.** `drops` reads `FairDraw`; `enterDrop` reads `FairDraw` and sends to SQS; `writeEntry` writes `FairDraw`; `getPublished` reads S3; `tick` reads/writes `FairDraw`, reads `FairDrawSecrets`, writes S3 and reads queue attributes. No function can do more than its job.
- **Secrets stay secret.** The seed and the receipt pepper never enter the repo, the logs, or an API response before the reveal. The pepper is a SAM parameter with `NoEcho: true` (production would resolve it from SSM Parameter Store `SecureString`). Seeds live in a table only the tick Lambda can read.
- **API protection.** API key + usage plan on every route (this is also where `429` comes from). CORS defaults to `*` for local work and should be restricted to the CloudFront domain in production.
- **Input validation.** `userId` must be a UUID and `dropId` must match a safe pattern.

---

## Cost and teardown (built to a $100 budget)

FairDraw is designed to sit comfortably inside a small AWS credit balance. Everything is on-demand or pay-per-request, and idle cost is close to zero:

- **Lambda** — arm64, 256 MB (tick 512 MB), billed per request and GB-second; a low-traffic demo stays within the free tier.
- **DynamoDB** — `PAY_PER_REQUEST`, so there is no provisioned capacity to pay for while idle.
- **SQS / EventBridge / S3** — standard queue, one `rate(1 minute)` schedule, a small private bucket. Pennies.
- **API Gateway / CloudWatch** — REST calls and logs are the main line items; keep log retention and traffic modest.

**Set a budget alert before you start** (Billing → Budgets), e.g. a $1 alert, so an unexpected resource is caught immediately.

**Teardown when you are done** removes the ongoing cost:

```bash
sam delete --stack-name fairdraw
```

That deletes the API, functions, queues, schedule, the log groups and the S3 bucket the stack owns. Check the console for anything you created by hand (an Amplify app, extra API keys) and delete leftovers. The k6 load test costs a few thousand Lambda invocations and DynamoDB writes — bounded and cheap, but run it once or twice, not in a loop.

> **Optional credit activities are out of scope for the core build.** The account offered extra credits for using Bedrock (a foundation model), Aurora/RDS, and an EC2 instance. Those three run real money (an always-on RDS instance or EC2 instance is the expensive part) and are **not** part of the core FairDraw stack. See [Budget and credits](#budget-and-credits) for the full plan.

---

## Budget and credits

This project is meant to be finished on a **new AWS Free plan account with ~$100 in credits** (183 days remaining, expiring **Jun 15, 2027** on this account). The console offers **7 optional activities worth $20 each**, and the reward **caps at $100 total — so any 5 of the 7 earn the full bonus.** FairDraw is arranged so you can reach the cap on the cheap activities and skip the expensive ones. The full step-by-step is in [docs/DEPLOY.md](docs/DEPLOY.md).

| # | Console activity | Covered by FairDraw? | Expected cost |
| --- | --- | --- | --- |
| 1 | Deploy a full-stack web app (Amplify) | Optional extra — host the built `frontend/dist` on Amplify | Hosting only; effectively free at this size |
| 2 | Create a web app using AWS Lambda | **Yes** — the SAM stack deploys 7 Lambdas | Covered, no extra cost |
| 3 | Use a foundation model in Amazon Bedrock | Optional — a single console playground prompt, by hand | A few cents |
| 4 | Create an Aurora or RDS database | **No — skip** (the riskiest for cost) | Skip |
| 5 | Create your first Amazon DynamoDB table | **Yes** — `FairDraw` and `FairDrawSecrets` | Covered, no extra cost |
| 6 | Set up a cost budget using AWS Budgets | **Yes** — do this first | No extra cost |
| 7 | Launch an instance using EC2 | **No — by hand only, and terminate immediately** | Only if you do it; terminate right away |

Because the bonus caps at $100, activities **2, 5 and 6** plus the two cheap extras (**1** Amplify and **3** Bedrock) reach the cap — no RDS and no EC2 required.

**Cost guards**
- A **$1 AWS Budgets alert**, set before anything else (this is also activity 6).
- **DynamoDB on-demand** (`PAY_PER_REQUEST`) on both tables — no provisioned throughput to pay for while idle.
- **14-day CloudWatch Logs retention** on every function (parameterised as `LogRetentionDays`), so logs do not accumulate cost.
- **No always-on paid resources**: no VPC or NAT gateway, no provisioned concurrency, no RDS, no long-running EC2.

**Estimated total spend: a few dollars at most.** This is an *estimate from AWS list prices*, **not a measurement** — FairDraw's own resources are on-demand and sit inside the free tier at demo scale, and the only metered extras are Amplify hosting and the single Bedrock prompt. Check the Billing console for real spend.

> Some activities (Amplify, Bedrock) may require the console's **guided flow**. Start them from the link in the **Explore AWS panel** rather than expecting the CLI to satisfy the check.

---

## Limitations and non-goals (v1)

- **A bot can still enter.** The system proves the *draw* is fair over the *list*; it does not prove the *list* contains only real people. No personhood check, CAPTCHA, or duplicate-identity detection. This is the single most important limitation to state plainly.
- **One entry per `userId`, not per person.** A user who controls many `userId`s gets many entries.
- **Timing granularity is up to one minute.** The tick is `rate(1 minute)`, so closing and drawing happen within a minute of their floors.
- **The operator could withhold or delay.** FairDraw makes a *dishonest draw* detectable; it cannot force the operator to publish, reveal or draw on time. It makes cheating *evident*, not impossible.
- **No formal ZK proof.** Fairness rests on commit-reveal plus a published algorithm, which is verifiable but not a zero-knowledge construction.
- **Reference scale.** The demo targets thousands of entries on a single-region stack; it is not tuned for millions.

---

## License

MIT. Fictional drops only; no real brand, product or launch is implied.
