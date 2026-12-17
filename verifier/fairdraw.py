"""FairDraw public algorithm v1, reimplemented in Python.

This is deliberately an independent implementation: it must reproduce the exact
same winners as the Node.js code from the same public data. Both languages are
tested against the frozen vectors in ../vectors/draw-vectors.json.

Conventions: lowercase hex everywhere, UTF-8 for text.
"""

from __future__ import annotations

import hashlib
import hmac
import re
from typing import Dict, Iterable, List

ALGORITHM_VERSION = "v1"

_SEED_RE = re.compile(r"^[0-9a-f]{64}$")


def sha256_hex(data: bytes) -> str:
    """SHA-256 of raw bytes, as lowercase hex."""
    return hashlib.sha256(data).hexdigest()


def commitment_of(seed_hex: str) -> str:
    """SHA-256 of the raw 32 seed bytes (the value published before entries open)."""
    return sha256_hex(bytes.fromhex(seed_hex))


def receipt_of(drop_id: str, user_id: str, pepper: str) -> str:
    """SHA-256 of `dropId:userId:pepper` (UTF-8). Deterministic per user and drop."""
    return sha256_hex(f"{drop_id}:{user_id}:{pepper}".encode("utf-8"))


def list_hash_of(receipts: Iterable[str]) -> str:
    """SHA-256 of the sorted receipts joined with commas. Order-independent."""
    return sha256_hex(",".join(sorted(receipts)).encode("utf-8"))


def score_of(seed_hex: str, list_hash: str, receipt: str) -> str:
    """HMAC-SHA256 keyed by the seed bytes over `listHash:receipt`."""
    return hmac.new(
        bytes.fromhex(seed_hex),
        f"{list_hash}:{receipt}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def draw(seed_hex: str, receipts: List[str], capacity: int) -> Dict[str, object]:
    """Return the commitment, listHash and winners for a drop.

    The `capacity` receipts with the lowest score win, ascending; ties break by
    receipt. Pure and deterministic.
    """
    if not isinstance(seed_hex, str) or not _SEED_RE.match(seed_hex):
        raise ValueError("INVALID_SEED")
    # bool is a subclass of int; a bool capacity is not a valid capacity.
    if isinstance(capacity, bool) or not isinstance(capacity, int) or capacity < 1:
        raise ValueError("INVALID_CAPACITY")
    if len(set(receipts)) != len(receipts):
        raise ValueError("DUPLICATE_RECEIPT")

    list_hash = list_hash_of(receipts)
    ranked = sorted(
        ((score_of(seed_hex, list_hash, receipt), receipt) for receipt in receipts),
        key=lambda pair: (pair[0], pair[1]),
    )
    return {
        "commitment": commitment_of(seed_hex),
        "listHash": list_hash,
        "winners": [receipt for _, receipt in ranked[:capacity]],
    }
