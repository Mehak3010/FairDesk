# 60-second demo script

A tight walkthrough of the whole trust story: **create → commitment → enter →
close → reveal → verify**. The narration is ~60 seconds; the system's own clock
(the one-minute tick) runs alongside it, so the visible status change lands
partway through. Read the narration in *italics*; run the commands as written.

Region for every AWS command below: `ap-southeast-2`. Stack name: `fairdraw`.
Admin actions run locally with your **own** credentials — there is no public
admin endpoint. All `$API_URL` / `$API_KEY` / `$DROP_ID` values are placeholders.

> Never commit the pepper, the seed, or the API key. The commands here print only
> public values (commitment, receipts, winners). Do not run `--show-seed` on a
> shared screen.

---

## Step 1 — Create a drop (commitment only)

*"I make a drop: it generates a 32-byte seed, stores it privately and prints only
`SHA-256(seed)` — the commitment. Nobody, including me, can change the seed
after this without breaking that hash."*

```bash
DROP_ID=$(node backend/scripts/create-drop.js \
  --name "Demo drop" --capacity 3 \
  --opens-at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  --closes-at "$(date -u -d '+3 minutes' +%Y-%m-%dT%H:%M:%SZ)" \
  --table FairDraw-prod --secrets-table FairDrawSecrets-prod \
  | awk '/^ *id/{print $3}')

echo "drop id:    $DROP_ID"
```

The script prints the **commitment**; the seed stays in `FairDrawSecrets`. (On
Windows PowerShell, compute the two timestamps with
`(Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')` and
`(Get-Date).ToUniversalTime().AddMinutes(3).ToString('yyyy-MM-ddTHH:mm:ssZ')`,
and read the drop id from the printed output.)

*"Show it on the public API — the commitment is visible, the seed is not."*

```bash
curl -s -H "x-api-key: $API_KEY" "$API_URL/drops/$DROP_ID"
```

## Step 2 — Enter a few times

*"Each entry returns a receipt: `SHA-256(dropId:userId:pepper)`. The receipt is
deterministic, so a double click yields the same receipt and the database rejects
the duplicate."*

```bash
for i in 1 2 3 4 5; do
  curl -s -H "x-api-key: $API_KEY" -H "content-type: application/json" \
    -X POST "$API_URL/drops/$DROP_ID/enter" \
    -d "{\"userId\":\"00000000-0000-4000-8000-00000000000$i\"}"
  echo
done
```

Each `202` body is `{ "receipt": "<64 hex>" }`. (The API returns `202` because the
write is queued and completed asynchronously by the consumer.)

*"While the drop is open, the seed is still hidden behind the commitment."*

## Step 3 — Close (the tick freezes the list)

*"At `closesAt` plus a short grace, and once the queue is empty, the system sorts
all receipts, hashes the list — and only then reveals anything."*

Watch the status flip on its own (poll it):

```bash
while true; do
  curl -s -H "x-api-key: $API_KEY" "$API_URL/drops/$DROP_ID" | grep -o '"status":"[A-Z]*"'
  sleep 20
done
```

The status moves `OPEN → CLOSED → DRAWN`, driven entirely by the one-minute tick.
Stop the loop once it is `DRAWN`.

*"The published list is frozen before the seed is revealed. That ordering is the
whole point."*

## Step 4 — Inspect the published list, then the reveal

*"First the list — the receipts and the `listHash`. Its hash matches the list, so
the order can't be changed after the fact."*

```bash
curl -s -H "x-api-key: $API_KEY" "$API_URL/drops/$DROP_ID/entries" -o entries.json
```

*"Now the reveal: the seed appears, and it hashes back to the commitment from
step 1 — so the seed provably existed before entries opened."*

```bash
curl -s -H "x-api-key: $API_KEY" "$API_URL/drops/$DROP_ID/result"  -o result.json
```

## Step 5 — Verify it myself (independent verifier)

*"I recompute everything from the public documents with a different
implementation. If the operator lied, this fails."*

```bash
python verifier/verify.py --result result.json --entries entries.json
```

It checks that the seed hashes to the commitment, the receipts hash to the
`listHash`, and the winners recompute exactly. `RESULT: PASS` and exit `0` on
success.

On Windows, one command does both downloads **and** the verification, saving the
documents under the git-ignored `artifacts/<drop id>/`:

```powershell
powershell -File scripts/verify-draw.ps1 -Api "$API_URL" -Key "$API_KEY" -DropId "$DROP_ID"
```

*"Not a single number here came from the operator's claim — it all came from public
data I recomputed myself. That is the guarantee: the draw is provably fair. What it
does **not** prove is that the entrants are real people — a bot can still enter.
That is a stated non-goal, not a hidden one."*

---

## The 60-second narration, condensed

1. **Create** — a drop publishes a `SHA-256` commitment to a secret seed.
2. **Commitment** — the seed is hidden; only the hash is public.
3. **Enter** — each entrant gets a deterministic receipt.
4. **Close** — the tick freezes and publishes the sorted list (`listHash`).
5. **Reveal** — the seed is published; it matches the commitment.
6. **Verify** — you recompute the winners with an independent verifier.

See [DEPLOY.md](./DEPLOY.md) for the full deploy and hosting path, and the
[README](../README.md#how-to-verify-a-draw-yourself) for all three verifiers
(browser, Node, Python).
