"""Tests for the independent Python verifier.

The draw vectors are the contract shared with the Node.js implementation. If both
suites pass, the two languages agree on every published value.
"""

from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fairdraw import (  # noqa: E402
    ALGORITHM_VERSION,
    commitment_of,
    draw,
    list_hash_of,
    receipt_of,
    score_of,
)

VECTORS_PATH = Path(__file__).resolve().parents[1] / "vectors" / "draw-vectors.json"
VECTORS = json.loads(VECTORS_PATH.read_text(encoding="utf-8"))


class CrossLanguageContract(unittest.TestCase):
    def test_algorithm_version_matches(self) -> None:
        self.assertEqual(VECTORS["algorithm"], ALGORITHM_VERSION)

    def test_draw_vectors(self) -> None:
        for vector in VECTORS["vectors"]:
            with self.subTest(vector=vector["name"]):
                result = draw(vector["seedHex"], vector["receipts"], vector["capacity"])
                self.assertEqual(result["commitment"], vector["expected"]["commitment"])
                self.assertEqual(result["listHash"], vector["expected"]["listHash"])
                self.assertEqual(result["winners"], vector["expected"]["winners"])

    def test_receipt_vectors(self) -> None:
        for vector in VECTORS["receiptVectors"]:
            with self.subTest(vector=vector["name"]):
                self.assertEqual(
                    receipt_of(vector["dropId"], vector["userId"], vector["pepper"]),
                    vector["expected"],
                )

    def test_error_vectors(self) -> None:
        for vector in VECTORS["errorVectors"]:
            with self.subTest(vector=vector["name"]):
                with self.assertRaises(ValueError) as ctx:
                    draw(vector["seedHex"], vector["receipts"], vector["capacity"])
                self.assertEqual(str(ctx.exception), vector["expectError"])


class Properties(unittest.TestCase):
    def test_commitment_is_sha256_of_bytes(self) -> None:
        import hashlib

        seed = "00" * 32
        self.assertEqual(commitment_of(seed), hashlib.sha256(bytes.fromhex(seed)).hexdigest())

    def test_list_hash_is_order_independent(self) -> None:
        self.assertEqual(list_hash_of(["cc", "aa", "bb"]), list_hash_of(["aa", "bb", "cc"]))

    def test_score_is_hmac(self) -> None:
        import hashlib
        import hmac

        seed = "11" * 32
        expected = hmac.new(bytes.fromhex(seed), b"lh:rc", hashlib.sha256).hexdigest()
        self.assertEqual(score_of(seed, "lh", "rc"), expected)

    def test_bool_capacity_is_rejected(self) -> None:
        with self.assertRaises(ValueError):
            draw("00" * 32, ["aa"], True)

    def test_winners_are_a_subset_of_receipts(self) -> None:
        receipts = [f"{i:064x}" for i in range(20)]
        winners = draw("ab" * 32, receipts, 5)["winners"]
        self.assertEqual(len(winners), 5)
        self.assertTrue(set(winners).issubset(set(receipts)))


if __name__ == "__main__":
    unittest.main(verbosity=2)
