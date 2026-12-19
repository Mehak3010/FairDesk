# CV text and interview notes

Fill every `{PLACEHOLDER}` with a **real measured value**. The measured sources are:

| Placeholder | Where the real value comes from |
| --- | --- |
| `{TESTS}` | Backend Jest total (e.g. the "X passed, X total" line) |
| `{COVERAGE}` | Jest line coverage % from `npx jest --coverage` |
| `{P95_MS}` | Load-test latency p95 from the README table (a real k6 run) |
| `{ENTRIES}` | Entries accepted (`enter_accepted`) in the same k6 run |

Never guess these. If you have not run the test, leave `_pending_`.

---

## Project entry

**FairDraw — a provably fair drop draw** · *AWS SAM · Node.js · React · Python*
*Personal project — one-week serverless system-design exploration*

A serverless limited-release draw where anyone can independently recompute the
winners from public data. The seed is committed (`SHA-256`) before entries open,
the entry list is frozen and published before the seed is revealed, and an
independent Python verifier (plus Node and browser verifiers) recomputes the
commitment, the `listHash` and the winners from the public documents. Built on
AWS SAM (Lambda, DynamoDB, SQS, EventBridge, S3, API Gateway) with a React + Vite
front end and a GitHub Actions CI/CD pipeline using OIDC (no long-lived keys).

### Bullet drafts

- Built a serverless, provably-fair draw on AWS SAM (Lambda, DynamoDB, SQS,
  EventBridge, S3, API Gateway) using a **commit–reveal** scheme — the seed is
  committed with `SHA-256` before entries open and the frozen entry list is
  published before the seed is revealed — so winners are recomputable from public
  data rather than trusted.
- Implemented the fairness algorithm **three times** (Node.js reference, Python
  verifier, browser Web Crypto) against **frozen cross-language test vectors**,
  and backed it with **{TESTS} automated tests at {COVERAGE} line coverage**;
  validated throughput with a k6 load test (**p95 {P95_MS} ms across {ENTRIES}
  entries**).

### One-line variant (for a summary section)

Designed and shipped FairDraw, a provably-fair drop draw on AWS SAM whose winners
anyone can recompute from public data (commit–reveal + HMAC scoring, three pinned
implementations, {TESTS} tests / {COVERAGE} coverage).

---

## Interview notes

### Why the design is trustworthy

| Question | Answer |
| --- | --- |
| **Why commit to the seed *first*?** | Publishing `SHA-256(seed)` before entries open means the seed is locked in: the operator cannot pick a "lucky" seed afterwards without breaking the commitment. It turns a promise ("we picked a random seed") into a checkable fact. |
| **Why publish the list *before* revealing the seed?** | If the seed came first, the operator could keep adding or dropping entries and recompute until the winner they wanted. Freezing and publishing the `listHash` first removes that degree of freedom — the list is fixed, *then* the randomness is exposed. |
| **Why HMAC instead of `hash(seed + data)`?** | A keyed PRF (HMAC-SHA256 with the seed as key) avoids the length-extension weakness of plain concatenated hashing, where `hash(seed \|\| m)` lets someone compute `hash(seed \|\| m \|\| suffix)` without knowing the seed. |
| **What can the operator still cheat on?** | It can **withhold or delay** — never reveal the seed, never publish, or drag its feet. FairDraw makes a dishonest draw *detectable*, it does not force publication on time. It also says nothing about *who* is on the list: a bot can still enter. Both are stated non-goals of v1. |

### Bugs found in review and how each was fixed

| Bug (found in review) | Why it mattered | Fix |
| --- | --- | --- |
| **Lost entries on non-throttle errors** | The queue consumer swallowed *every* failure, so a transient `5xx`/timeout silently dropped an entrant who already held a receipt. | Drop a message **only** when it is malformed (bad JSON, missing/invalid field). Every other failure is returned in `batchItemFailures` so SQS redelivers it, with a **dead-letter queue** after `maxReceiveCount`. |
| **Eventually consistent reads when freezing the list** | The receipt query before closing used an eventually-consistent read, so the frozen `listHash` could miss entries written moments earlier — silently excluding an entrant. | Read with `ConsistentRead: true` before computing and freezing `listHash`. |
| **Overwritable published list** | A second tick sweep could rewrite `entries.json` after entrants had already archived it, breaking the "the list I checked is the list that was drawn" guarantee. | Write `entries.json` with an S3 create-only condition (`IfNoneMatch: '*'`) and run the tick with `ReservedConcurrentExecutions: 1`. If the object exists, proceed using the published list instead of overwriting. |
| **CORS quoting** | `CorsOrigin` was passed without its surrounding quotes, so the value reached the template mangled and CORS broke (or failed the deploy). | Pass `CorsOrigin` **with its quotes** (`"'https://…'"` / `"'*'"`), and use a shell fallback (`${CORS_ORIGIN:-*}`) in workflows. |
| **Usage-plan stage dependency** | The usage plan's throttle only applies once the key is attached to the **deployed stage**; a plan not bound to the stage limits nothing, so every `429` guarantee was silently absent. | Bind the API key/usage plan to the stage in the template so throttling and quota are actually enforced on live traffic. |
| **Missing `s3:ListBucket`** | Object-level `s3:GetObject`/`PutObject` are not enough when a call needs a **bucket-level** listing; the function failed at runtime with `AccessDenied`. | Add the bucket-level `s3:ListBucket` action to the function's policy (resource scoped to the bucket) alongside the object-level actions. |

### Quick-talk prompts

- **One sentence:** "Commit–reveal turns 'trust us, we drew fairly' into 'here is
  the receipt; recompute it yourself.'"
- **If asked about scale:** "Reference scale — thousands of entries on one region,
  not millions; the design is on-demand and the queue absorbs bursts."
- **If asked about botting:** "Out of scope on purpose. FairDraw closes the
  transparency gap in the *award* step, not the botting gap in the *entry* step —
  and saying so is part of the point."
