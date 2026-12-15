"""The SDK's one contract version, held against the version the product's `GET /v1/contract` answers.

A product serving another version is a `ContractVersionMismatch` naming both; no front is needed to hold it (the answer is the transport's).
"""

from __future__ import annotations

import httpx
import pytest

from sysregister import CONTRACT_VERSION, ContractVersionMismatch, SregError
from sysregister.client import Front
from sysregister.wire import contract_version_held


def _front_serving(version: int, seen: list[str]) -> Front:
    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request.url.path)
        return httpx.Response(200, json={"version": version, "routes": [], "proof": {}})

    return Front("http://front.test", httpx.Client(transport=httpx.MockTransport(handler)))


def test_the_sdk_is_written_against_the_engines_contract_version_12() -> None:
    assert CONTRACT_VERSION == 13


def test_a_served_version_equal_to_the_sdks_is_held_and_any_other_is_a_mismatch_naming_both() -> None:
    assert contract_version_held(CONTRACT_VERSION) == CONTRACT_VERSION
    for served in (CONTRACT_VERSION - 1, CONTRACT_VERSION + 1):
        with pytest.raises(ContractVersionMismatch) as raised:
            contract_version_held(served)
        assert raised.value.held == CONTRACT_VERSION
        assert raised.value.served == served
        assert str(served) in str(raised.value)
        assert isinstance(raised.value, SregError)


def test_the_checked_contract_read_answers_the_version_from_one_read_of_the_contract() -> None:
    seen: list[str] = []
    assert _front_serving(CONTRACT_VERSION, seen).checked_contract_version() == CONTRACT_VERSION
    assert seen == ["/v1/contract"]


def test_the_checked_contract_read_refuses_a_product_serving_another_version() -> None:
    for served in (CONTRACT_VERSION - 1, CONTRACT_VERSION + 1):
        with pytest.raises(ContractVersionMismatch) as raised:
            _front_serving(served, []).checked_contract_version()
        assert (raised.value.held, raised.value.served) == (CONTRACT_VERSION, served)
