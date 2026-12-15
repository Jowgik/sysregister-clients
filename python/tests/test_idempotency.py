"""The idempotency key of an act (contract version 11): the claim's custom key travels on the wire proof body as its optional `custom`."""

from __future__ import annotations

import json

import httpx

from sysregister.claim import CustomKey, NoCustomKey, Signer
from sysregister.client import Front
from sysregister.command import Content, Operation, Transfer, sign_command
from sysregister.ids import issue_id
from sysregister.key import OriginKey, Place
from sysregister.wire import proof_body


def signed() -> Signer:
    place = Place(issue_id(), issue_id(), issue_id(), issue_id())
    return Signer(OriginKey(bytes([9]) * 32), place)


def test_proof_body_carries_the_claim_custom_key_when_it_names_one() -> None:
    one = signed()
    payload = bytes(32)
    keyed = one.prove_command_keyed(issue_id(), payload, issue_id(), "order-42")
    assert isinstance(keyed.claim.custom, CustomKey)
    assert proof_body(keyed)["custom"] == "order-42"
    plain = one.proof_of_claim(issue_id(), issue_id(), payload)
    assert isinstance(plain.claim.custom, NoCustomKey)
    assert "custom" not in proof_body(plain)


def test_a_body_act_sent_with_an_idempotency_key_signs_it_into_the_proof_body() -> None:
    seen: list[dict[str, object]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, json={"outcome": "applied", "transaction": issue_id(), "time": 1})

    front = Front("http://front.test", httpx.Client(transport=httpx.MockTransport(handler)))
    one = signed()
    applied = front.act_text(one, '{"reason":"starts a note"}', Operation.START, "note-once")
    assert applied.transaction
    proof = seen[0]["proof"]
    assert isinstance(proof, dict) and proof.get("custom") == "note-once"
    front.act_text(one, '{"reason":"starts a note"}', Operation.START)
    plain = seen[1]["proof"]
    assert isinstance(plain, dict) and "custom" not in plain


def test_a_signed_command_with_an_idempotency_key_differs_from_one_without() -> None:
    one = signed()
    unit, measure = issue_id(), issue_id()
    content = Content(transaction=issue_id(), reason="moves value", transfers=(Transfer(measure, 1, unit, unit),))
    keyed = sign_command(one, content, "move-1")
    plain = sign_command(one, content)
    assert keyed.operation == Operation.TRANSFER
    assert plain.operation == Operation.TRANSFER
    assert keyed.data != plain.data
