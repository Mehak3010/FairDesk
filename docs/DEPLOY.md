# Deploying FairDraw on a new AWS account

This walks through deploying the stack on a **new AWS Free plan account with ~$100 in credits**, in a specific order. Do the steps in sequence — the budget alert (a) comes first so nothing can surprise you, and the teardown (g) is the last thing to decide.

**Region:** `ap-southeast-2` (this project targets it; the event source mappings and the tick schedule are region-local).

**Prerequisites** (install before you start): Node.js 20+, Docker (for `sam build`), the AWS SAM CLI, the AWS CLI v2, and [k6](https://k6.io/docs/get-started/installation/). Then confirm your credentials work:

```bash
aws sts get-caller-identity
```

> Do your work as an IAM Identity Center or IAM user, **not** the root user. Turn on MFA for root.

---

## Optional: CI/CD bootstrap (GitHub Actions via OIDC)

Only needed if you want the [`Deploy`](../.github/workflows/deploy.yml) workflow to deploy for you. It authenticates with GitHub OIDC, so no long-lived AWS keys live in the repo. This is independent of the ordered steps below.

**1. Create the GitHub OIDC provider once** (skip if the account already has one — you can only have one per URL):

```bash
aws iam create-open-id-connect-provider \
  --url https://token.actions.githubusercontent.com \
  --client-id-list sts.amazonaws.com
```

Its ARN is `arn:aws:iam::<account-id>:oidc-provider/token.actions.githubusercontent.com`.

**2. Deploy the deploy role**, passing that ARN as `OidcProviderArn` (the template uses the existing provider; it does not create one):

```bash
sam deploy --template-file scripts/github-oidc-role.yaml \
  --stack-name fairdraw-github-oidc \
  --capabilities CAPABILITY_IAM \
  --parameter-overrides \
    GitHubOrg=<github-org> \
    GitHubRepo=<repo> \
    Branch=main \
    OidcProviderArn=arn:aws:iam::<account-id>:oidc-provider/token.actions.githubusercontent.com
```

**3. Set the repository secret `AWS_DEPLOY_ROLE_ARN`** to that stack's `RoleArn` output (and add `ENTRY_PEPPER`, optionally `CORS_ORIGIN`).

---

## a. Set a $1 AWS Budgets alert (console)

Do this **before** deploying anything.

1. In the AWS console, go to **Billing and Cost Management → Budgets → Create budget**.
2. Choose **Cost budget**, set the amount to **$1**, and add an alert at **100%** (and optionally 50%) to your email.
3. Create it.

This is also **credit activity 6** ("Set up a cost budget using AWS Budgets"). See the [Budget and credits](../README.md#budget-and-credits) section of the README for the full credit plan.

---

## b. `sam build`, then `sam deploy --guided`

From the repository root:

```bash
sam build
```

> If `sam build` reports `Cannot find esbuild`, either install esbuild on the host (`npm install -g esbuild`) or build in source, which uses the esbuild already in `backend/node_modules`: `sam build --build-in-source`. Docker is not required for this.

Then deploy. If you have not deployed this stack in this account/region before, use `--guided` (it prompts you and writes a `samconfig.toml`):

```bash
sam deploy --guided \
  --parameter-overrides \
    StageName=prod \
    EntryPepper='<at least 16 characters, never commit this>' \
    CorsOrigin="'*'" \
    TickReservedConcurrency=0
```

Notes:
- **`EntryPepper`** must be **≥ 16 characters** and must **never** be committed. It is the server secret mixed into every receipt. Keep it out of the repo, out of shell history you share, and out of logs.
- **`CorsOrigin`** keeps its surrounding quotes (`"'*'"`). You will change it to your real front-end URL in step (f).
- **`TickReservedConcurrency=0`** (the default) leaves the tick function unreserved. That is the safe choice on a new account, whose Lambda concurrency limit can be very low — reserving 1 can make the deploy fail. The published list is still protected by the S3 create-only write and the conditional DynamoDB status updates.
- **`TracingMode=PassThrough`** is the default: X-Ray tracing is **off**, so it adds no trace cost. Set `TracingMode=Active` only if you actually want traces (it is the one metered service that scales with traffic).
- Accept the changeset and let it create the IAM roles (`--capabilities CAPABILITY_IAM` if you are not using guided mode).

When it finishes, note the stack outputs — `ApiUrl`, `ApiKeyId`, `TableName`, `SecretsTableName`, `BucketName`, `QueueUrl`. Fetch the API key value (this is the only place you need it):

```bash
aws cloudformation describe-stacks --stack-name fairdraw --region ap-southeast-2 \
  --query "Stacks[0].Outputs" --output table
aws apigateway get-api-key --api-key <ApiKeyId> --include-value --region ap-southeast-2 \
  --query value --output text
```

---

## c. Create one drop with a 3-minute window and watch it go OPEN → CLOSED → DRAWN

Admin actions run locally with your own credentials — there is no public admin endpoint.

```bash
# opens now, closes 3 minutes from now
node backend/scripts/create-drop.js \
  --name "Demo drop" --capacity 5 \
  --opens-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --closes-at "$(date -u -d '+3 minutes' +%Y-%m-%dT%H:%M:%SZ)" \
  --table FairDraw-prod --secrets-table FairDrawSecrets-prod
```

(On Windows PowerShell, compute the two ISO timestamps with `(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')`.)

It prints **only the commitment** and the drop id. Then poll the API and watch the status change on its own:

```bash
curl -s -H "x-api-key: <api key>" "$API_URL/drops/<drop id>"
```

Expected timeline, driven entirely by the one-minute tick:

| Stage | When | How it gets there |
| --- | --- | --- |
| `OPEN` | immediately | created as `OPEN` |
| `CLOSED` | ~1 min after `closesAt` (+ 30 s grace, once the queue is empty) | tick publishes `entries.json`, flips status |
| `DRAWN` | ~1 min after `CLOSED` (+ 60 s reveal delay) | tick reads the seed, publishes `result.json`, flips status |

So the whole lifecycle is roughly **3–5 minutes** with no manual step.

---

## d. Run the k6 5,000-entry test once, then fill the README table

Create a drop whose window comfortably outlasts the run (e.g. 30 minutes), then:

```bash
k6 run load-test/enter.js \
  -e BASE_URL="$API_URL" \
  -e API_KEY="<api key>" \
  -e DROP_ID="<drop id>"
```

The `handleSummary` block prints attempts, accepted (202), throttled (429), server errors and the p95 latency. Copy the **real** values into the load-test table in the README.

> **Never estimate or invent these numbers.** If you have not run the test, leave the table cells as `_pending_`. Throttled `429`s are expected — that is the API usage plan doing its job.

Afterwards, compare `enter_accepted` against the published `entries.json` count and verify the drawn result (step e).

---

## e. Verify the result with the independent Python verifier

Download the two published documents, then run the verifier (no AWS account needed):

```bash
curl -s -H "x-api-key: <api key>" "$API_URL/drops/<drop id>/entries" -o entries.json
curl -s -H "x-api-key: <api key>" "$API_URL/drops/<drop id>/result"  -o result.json

python verifier/verify.py --result result.json --entries entries.json
```

It checks that the seed hashes to the commitment, the receipts hash to the `listHash`, the winners recompute exactly, and the two documents agree. It prints `RESULT: PASS` and exits `0` on success.

---

## f. Host the built front end, then restrict CORS

Build the front end:

```bash
npm --prefix frontend ci
npm --prefix frontend run build        # outputs frontend/dist
```

**Option 1 — AWS Amplify (console, manual deployment; also credit activity 1).**
In the Amplify console, create a new app and choose manual deployment, then upload the contents of `frontend/dist` (zip the folder). Note the Amplify URL it gives you.

**Option 2 — S3 + CloudFront.**
Upload `frontend/dist` to a bucket and serve it through a CloudFront distribution. Note the distribution URL.

Either way, point the API's CORS at that URL instead of `*` and redeploy:

```bash
sam deploy \
  --parameter-overrides \
    StageName=prod \
    EntryPepper='<same pepper as before>' \
    CorsOrigin="'https://<your-front-end-url>'" \
    TickReservedConcurrency=0
```

(For local development you can leave CORS at `*`. The front end stores the API URL and key in `localStorage` via the settings panel, so the same build can point at any deployment.)

---

## g. Tear down, or keep it for the demo link

**To stop ongoing cost:**

```bash
sam delete --stack-name fairdraw --region ap-southeast-2
```

That removes the API, functions, queues, schedule and the S3 bucket the stack owns. Then check the console for anything created by hand — CloudWatch log groups the stack created are deleted with it; any buckets or Amplify apps you made manually are not — and delete leftovers.

**To keep it up for a live demo link:** leave the stack in place. Everything is on-demand, so an idle stack costs close to nothing, and the log retention (14 days) caps the one thing that would otherwise grow.

> **Account expiry.** This Free plan account closes when the credits run out or on the expiry date shown in the console — **Jun 15, 2027** on this account. After that the account and everything in it (including the live demo link) are gone. Decide whether to tear down or let expiry handle it.
