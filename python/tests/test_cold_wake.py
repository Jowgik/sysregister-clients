"""The one retry of a waking product's gate answers: 503 with Retry-After and 403 {"refused":"unproven"}."""

from __future__ import annotations

import httpx
import pytest

from sysregister.client import CONTRACT, PLACE, Front, wake_delay_seconds
from sysregister.errors import SregTransportError


def test_wake_delay_seconds_reads_the_gate_answers():
    assert wake_delay_seconds(503, "", "1") == 1.0
    assert wake_delay_seconds(503, "", "9") == 5.0
    assert wake_delay_seconds(503, "", None) is None
    assert wake_delay_seconds(403, '{"refused":"unproven"}', None) == 1.0
    assert wake_delay_seconds(403, '{"code":"JG079"}', None) is None
    assert wake_delay_seconds(200, "", None) is None


def test_a_waking_product_answered_503_with_retry_after_is_retried_once():
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            return httpx.Response(503, headers={"retry-after": "0.01"})
        return httpx.Response(200, json={"ok": True})

    front = Front("http://front.test", httpx.Client(transport=httpx.MockTransport(handler)))
    sent = front._send(CONTRACT, "/v1/contract", {}, None)
    assert sent.status == 200
    assert calls["n"] == 2


def test_an_unproven_place_is_woken_through_the_contract_read_and_retried_to_the_cap():
    seen: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        return httpx.Response(403, json={"refused": "unproven"})

    front = Front("http://front.test", httpx.Client(transport=httpx.MockTransport(handler)), cold_start_ms=60)
    with pytest.raises(SregTransportError):
        front._send(PLACE, "/v1/keys/k/place", {}, None)
    assert seen[0] == "/v1/keys/k/place"
    assert seen[1] == "/v1/contract"
    assert seen[2] == "/v1/keys/k/place"
    assert seen.count("/v1/contract") == 1


def test_a_refusal_with_a_code_is_never_retried():
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(409, json={"code": "JG079", "outcome": "refused"})

    front = Front("http://front.test", httpx.Client(transport=httpx.MockTransport(handler)))
    sent = front._send(CONTRACT, "/v1/contract", {}, None)
    assert sent.status == 409
    assert calls["n"] == 1
