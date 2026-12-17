#!/usr/bin/env python3
"""Independently verify a FairDraw draw from published data.

No AWS account needed: point it at the published JSON objects (or the sample).

    python verify.py --result sample/result.json
    python verify.py --result sample/result.json --entries sample/entries.json
    python verify.py --result sample/result.json --commitment <hash-you-archived>

It checks the three claims the system makes:

  1. The commitment you archived before entries opened equals SHA-256(seed).
  2. The published receipt list hashes to the published listHash.
  3. The winners are exactly what the public algorithm produces.

Exit code 0 when every check passes, 1 otherwise.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from fairdraw import ALGORITHM_VERSION, commitment_of, draw, list_hash_of


def load(path: str) -> dict:
    with open(path, "r", encoding="utf-8") as handle:
        return json.load(handle)


class Checks:
    def __init__(self) -> None:
        self.results: list[tuple[str, bool, str]] = []

    def record(self, name: str, ok: bool, detail: str = "") -> None:
        self.results.append((name, ok, detail))

    @property
    def ok(self) -> bool:
        return all(ok for _, ok, _ in self.results)

    def report(self) -> None:
        width = max(len(name) for name, _, _ in self.results)
        for name, ok, detail in self.results:
            mark = "PASS" if ok else "FAIL"
            line = f"  [{mark}] {name.ljust(width)}"
            if detail:
                line += f"  {detail}"
            print(line)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify a FairDraw result from public data.")
    parser.add_argument("--result", required=True, help="Path to result.json")
    parser.add_argument("--entries", help="Optional path to entries.json to cross-check")
    parser.add_argument(
        "--commitment",
        help="Optional commitment you archived before entries opened, to compare against",
    )
    args = parser.parse_args(argv)

    result = load(args.result)
    seed = result.get("seed")
    receipts = result.get("receipts", [])
    capacity = result.get("capacity")
    winners = result.get("winners", [])

    checks = Checks()

    version = result.get("algorithm", "v1")
    checks.record("algorithm version", version == ALGORITHM_VERSION, f"found {version}")

    # 1. Commitment.
    try:
        recomputed_commitment = commitment_of(seed)
        checks.record(
            "seed hashes to commitment",
            recomputed_commitment == result.get("commitment"),
            f"commitment={result.get('commitment')}",
        )
        if args.commitment:
            checks.record(
                "matches archived commitment",
                recomputed_commitment == args.commitment,
                f"archived={args.commitment}",
            )
    except Exception as err:  # noqa: BLE001 - surface any parsing failure as a failed check
        checks.record("seed hashes to commitment", False, f"error: {err}")

    # 2. List integrity.
    try:
        recomputed_list_hash = list_hash_of(receipts)
        checks.record(
            "receipts hash to listHash",
            recomputed_list_hash == result.get("listHash"),
            f"listHash={result.get('listHash')}",
        )
    except Exception as err:  # noqa: BLE001
        checks.record("receipts hash to listHash", False, f"error: {err}")

    # 3. Winners.
    try:
        recomputed = draw(seed, receipts, capacity)
        checks.record(
            "winners recompute exactly",
            recomputed["winners"] == winners,
            f"{len(winners)} winner(s)",
        )
    except Exception as err:  # noqa: BLE001
        checks.record("winners recompute exactly", False, f"error: {err}")

    # Optional: cross-check the separately published entries document.
    if args.entries:
        entries = load(args.entries)
        checks.record(
            "entries.json listHash agrees",
            entries.get("listHash") == result.get("listHash"),
            f"entries.listHash={entries.get('listHash')}",
        )
        checks.record(
            "entries.json receipts agree",
            sorted(entries.get("receipts", [])) == sorted(receipts),
            f"{len(entries.get('receipts', []))} vs {len(receipts)} receipts",
        )

    print(f"Verifying drop: {result.get('dropId', '<unknown>')}")
    checks.report()
    print("RESULT:", "PASS" if checks.ok else "FAIL")
    return 0 if checks.ok else 1


if __name__ == "__main__":
    sys.exit(main())
