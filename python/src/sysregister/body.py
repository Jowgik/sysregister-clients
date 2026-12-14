"""The developer's signed JSON body (ADR 0004, ADR 0005 section 5; crates/engine/src/body.rs).

An act written as JSON naming every part, each list present even when empty, and nothing else. The engine translates it once into the
command it runs, so the stored command's bytes have one owner, the engine's parser, and the SDK writes no binary form of them. The
claim signs the leaf of the body's exact bytes (`Written::hash_of`), and the act is sent as the same text.
"""

from __future__ import annotations

import json

from .command import Operation
from .leaf import Domain, f_bytes, f_text, leaf

BODY_TAG = "sysregister.body.hash.1"


def body_hash(text: str) -> bytes:
    """The hash a claim signs for a body's exact text: the leaf of its bytes under the body tag (`Written::hash_of`)."""
    return leaf(Domain.COMMAND, [f_text(BODY_TAG), f_bytes(text.encode("utf-8"))])


def empty_body(reason: str) -> dict[str, object]:
    """A body that asks for nothing: its reason and every part present, empty, in the order the engine's parser lists them."""
    return {
        "declarations": [],
        "kinds_declared": [],
        "nodes_begun": [],
        "reason": reason,
        "transfers": [],
        "starts": [],
        "changes": [],
        "reads": [],
        "joins": [],
        "leaves": [],
        "keys_begun": [],
        "keys_ended": [],
        "trigger_facts": [],
        "trigger_under": "generic",
        "action_facts": [],
        "transaction_facts": [],
        "transaction_under": "generic",
        "call": "nothing",
    }


def print_body(body: dict[str, object]) -> str:
    """The JSON text of a body: compact, whole numbers of any size written exactly."""
    return json.dumps(body, separators=(",", ":"), ensure_ascii=False)


class Written:
    """The text a body is written as, and the one operation it calls: what the proof of the act names."""

    __slots__ = ("text", "operation")

    def __init__(self, text: str, operation: Operation) -> None:
        self.text = text
        self.operation = operation
