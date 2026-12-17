# Preflight: local toolchain and template readiness

A record of the checks that were run **before** the first deploy, on a Windows machine.
Nothing here deploys anything, and no AWS credentials, account IDs, secrets or the receipt
pepper are recorded. Re-run the commands yourself and compare.

Date of run: 2026-12-16.

---

## 1. Tool versions found

| Tool | Version | Notes |
| --- | --- | --- |
| node | v24.15.0 | satisfies `engines.node >= 20` |
| npm | 11.12.1 | |
| python | 3.14.4 | runs the verifier and its tests |
| git | 2.53.0.windows.3 | |
| aws (AWS CLI v2) | aws-cli/2.44.1 | Python/3.14.10, Windows/11, exe/AMD64 |
| sam (AWS SAM CLI) | 1.175.0 | |
| k6 | v2.4.0 | load testing |
| docker | 29.7.2 | optional; not used for the build below |

Re-check any of them with:

```powershell
node -v; npm -v; python --version; git --version
aws --version; sam --version; k6 version; docker --version
```

> After installing a tool with `winget`, an already-open shell keeps the old `PATH`.
> Open a fresh shell (or refresh `PATH`) before re-checking versions.

---

## 2. Template validation

Command (from the repository root):

```powershell
sam validate --lint
```

Result:

```
C:\Users\lenovo\Documents\trae_projects\FairDesk\template.yaml is a valid SAM Template
```

Exit code 0. The lint pass originally reported three real problems that were fixed with
minimal edits to `template.yaml`:

- **Double-nested `SSESpecification`** on both DynamoDB tables (`SSESpecification: { SSESpecification: ... }`)
  produced `E3003 'SSEEnabled' is a required property` and
  `E3002 Additional properties are not allowed ('SSESpecification')`. Collapsed to a single
  `SSESpecification: { SSEEnabled: true }`.
- **Deprecated runtime**: `W2531 Runtime 'nodejs20.x' was deprecated on '2026-04-30'`. Updated
  `Globals.Function.Runtime` to `nodejs24.x`.

The `HasTickReservedConcurrency` condition compares the parameter against the **string** `"0"`
(`!Not [!Equals [!Ref TickReservedConcurrency, "0"]]`), because SAM/CloudFormation pass parameter
values as strings. `ReservedConcurrentExecutions` still receives a number when the condition is true.

Each function's `LoggingConfig.LogGroup` is `!Ref <X>LogGroup`, which already creates the
CloudFormation dependency on that log group. An explicit `DependsOn` is therefore unnecessary —
adding one makes lint fail with
`W3005 Check obsolete DependsOn configuration ... dependency already enforced by a 'Ref'` — so none
is used; the `!Ref` is the dependency.

The API Gateway events that were converted from flow to block style validate cleanly in this form:

```yaml
Events:
  Api:
    Type: Api
    Properties:
      RestApiId: !Ref FairDrawApi
      Path: /drops/{id}
      Method: get
```

---

## 3. Build check

Command (from the repository root):

```powershell
sam build
```

Result: **success** — all 7 functions bundle, and the artifacts are written to `.aws-sam/build/`
(`Build Succeeded`).

Windows note: SAM's esbuild bundler resolves esbuild with `npm root`, run against the scratch
build directory *before* dependencies are installed there, so a **locally installed** esbuild is
not found and the build fails with:

```
Cannot find esbuild. esbuild must be installed on the host machine to use this feature.
```

Two ways to satisfy it:

- `npm install -g esbuild` (put esbuild on the host `PATH`), then `sam build`; or
- build in source, which uses the already-installed `backend/node_modules/.bin/esbuild`:

  ```powershell
  sam build --build-in-source
  ```

Neither path needs `--use-container`, so Docker is not required. `esbuild` is listed under
`dependencies` (not `devDependencies`) in `backend/package.json` so a normal install keeps it.

---

## 4. Test results

Backend (Jest, with coverage) — `npm test` in `backend/`:

```
Test Suites: 6 passed, 6 total
Tests:       61 passed, 61 total
```

Coverage:

| Scope | % Stmts | % Branch | % Funcs | % Lines |
| --- | --- | --- | --- | --- |
| All files | 96.29 | 78.34 | 98.27 | 98.47 |

Python verifier — `python -m pytest -q` in `verifier/`:

```
9 passed, 10 subtests passed
```

The frozen vectors in `vectors/draw-vectors.json` were **not** changed; they are the
cross-language contract and must not be regenerated to make a test pass.

---

## 5. Cost guard: tracing is off by default

`template.yaml` exposes a `TracingMode` parameter (`AllowedValues: [PassThrough, Active]`,
`Default: PassThrough`) and uses it for `Globals.Function.Tracing`. The default, `PassThrough`,
records no traces, so X-Ray adds no metered cost. Set `TracingMode=Active` only when you actually
want traces. See `docs/DEPLOY.md` for how it is passed at deploy time.

---

## 6. Human checklist (do these by hand, before or during the first deploy)

- [ ] Turn on MFA for the **root** user, and do all work as an IAM Identity Center or IAM user — not root.
- [ ] Run `aws configure` (or an SSO login) with your own credentials. The automated preflight did **not**
      touch credentials; `aws sts get-caller-identity` did not work here, so it was skipped.
- [ ] Set a **$1** AWS Budgets alert in the console (Billing and Cost Management → Budgets), before deploying.
- [ ] Review the Lambda **concurrent executions** quota in the console (Service Quotas → Lambda →
      Concurrent executions). If it is **10**, keep `TickReservedConcurrency=0` — reserving 1 can make the
      deploy fail on a very low limit.
- [ ] Choose a pepper of **16+ characters**, store it in a password manager, and never change it after the
      first deploy (it is mixed into every receipt).

Unticked items have not been done yet. Do them before you rely on the deployment.
