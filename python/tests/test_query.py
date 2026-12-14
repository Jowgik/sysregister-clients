"""The query of a kind's units (crates/front/src/query.rs): the exact JSON text the SDK builds from `where`, `order`, `limit` and `after`,
each value typed by its fact's declaration, the refusals the SDK makes before it asks, and the hash the proof signs. That the front reads
this text and answers pages is proved over real HTTP by crates/front/tests/units_query; these tests hold what is decided here."""

from __future__ import annotations

import pytest

import sysregister
from sysregister.definitions import compile_definitions
from sysregister.ids import issue_id
from sysregister.named import FactValueMismatch
from sysregister.query import (
    MOST_PER_PAGE,
    QueryFactNotInKind,
    QueryFactSensitive,
    QueryLimitOutside,
    QueryOrderNotOne,
    query_hash,
    query_text,
)
from sysregister.wire import Asked, read_named_hash

PROJECT = issue_id()


def _text(name: str, sensitive: bool) -> str:
    return f'{{"name":"{name}","sensitive":{str(sensitive).lower()},"required":false,"limits":{{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":"any"}}}}'


PRICE = '{"name":"price","sensitive":false,"required":false,"limits":{"type":"amount","least":0,"most":100000000}}'
YEAR = '{"name":"year","sensitive":false,"required":false,"limits":{"type":"number","least":1900,"most":2100}}'
DEFINED = compile_definitions(
    PROJECT,
    f'{{"kinds":[{{"name":"Car","atom":"entity","access":"open","state":"color","first":"red","steps":[],"facts":[{_text("color", False)},{PRICE},{YEAR},{_text("owner", True)}]}}]}}',
)


def test_a_filter_is_an_equals_or_a_range_each_value_typed_by_the_facts_declaration() -> None:
    built = query_text(
        PROJECT, "Car", DEFINED, where={"color": "red", "price": {"gte": 1000, "lt": 5000}, "year": 2005}, order={"price": "desc"}, limit=20
    )
    assert built == (
        f'{{"project":"{PROJECT}","where":['
        '{"fact":"color","op":"eq","value":{"type":"text","value":"red"}},'
        '{"fact":"price","op":"gte","value":{"type":"amount","value":1000}},'
        '{"fact":"price","op":"lt","value":{"type":"amount","value":5000}},'
        '{"fact":"year","op":"eq","value":{"type":"number","value":2005}}],'
        '"order":{"fact":"price","desc":true},"limit":20}'
    )
    assert query_text(PROJECT, "Car", DEFINED) == f'{{"project":"{PROJECT}","where":[]}}'
    assert query_text(PROJECT, "Car", DEFINED, after="abc") == f'{{"project":"{PROJECT}","where":[],"after":"abc"}}'


def test_a_query_the_sdk_can_see_is_wrong_is_refused_before_the_front_is_asked() -> None:
    with pytest.raises(FactValueMismatch):
        query_text(PROJECT, "Car", DEFINED, where={"year": sysregister.amount(1)})
    with pytest.raises(QueryFactNotInKind):
        query_text(PROJECT, "Car", DEFINED, where={"wheels": 2})
    with pytest.raises(QueryFactNotInKind):
        query_text(PROJECT, "Car", DEFINED, order={"wheels": "asc"})
    with pytest.raises(QueryFactSensitive):
        query_text(PROJECT, "Car", DEFINED, where={"owner": "sara"})
    with pytest.raises(QueryFactSensitive):
        query_text(PROJECT, "Car", DEFINED, order={"owner": "asc"})
    with pytest.raises(QueryOrderNotOne):
        query_text(PROJECT, "Car", DEFINED, order={"price": "asc", "year": "asc"})
    for limit in (0, -1, MOST_PER_PAGE + 1):
        with pytest.raises(QueryLimitOutside):
            query_text(PROJECT, "Car", DEFINED, limit=limit)


def test_the_proof_signs_the_wall_the_kind_and_the_exact_text_under_its_own_number() -> None:
    wall = issue_id()
    body = query_text(PROJECT, "Car", DEFINED, limit=5)
    assert int(Asked.QUERY) == 14
    assert query_hash(wall, "Car", body) == query_hash(wall, "Car", body)
    assert query_hash(wall, "Car", body) != query_hash(wall, "Car", query_text(PROJECT, "Car", DEFINED, limit=6))
    assert query_hash(wall, "Car", body) != query_hash(wall, "Bike", body)
    assert query_hash(wall, "Car", body) != read_named_hash(Asked.UNITS, wall, "Car")
