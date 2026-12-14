"""A fact marked unique on the fact itself (crates/front/src/definitions.rs, commit 394e40c8): `"unique": "exact"` or `"ignoring_case"`.

The file's per-fact word is read into the fact and into the kind's unique names, in the file's order; a word that is neither is refused here,
naming the field, and the kind-level list is no longer read.
"""

from __future__ import annotations

import pytest

from sysregister.definitions import DefinitionsUnreadable, compile_definitions
from sysregister.ids import issue_id
from sysregister.unique import unique_facts_of

PROJECT = issue_id()
TEXT = '{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":"any"}'


def _fact(name: str, unique: str | None) -> str:
    word = "" if unique is None else f',"unique":{unique}'
    return f'{{"name":"{name}","sensitive":false,"required":false,"limits":{TEXT}{word}}}'


def _file(title: str | None, code: str | None) -> str:
    return (
        '{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":['
        f'{_fact("status", None)},{_fact("title", title)},{_fact("code", code)}]}}]}}'
    )


def test_a_fact_that_writes_no_unique_is_not_unique() -> None:
    defined = compile_definitions(PROJECT, _file(None, None))
    assert defined.kinds[0].unique == ()
    assert unique_facts_of(defined, "Note") == ()


def test_a_fact_that_writes_exact_or_ignoring_case_is_unique_by_it_in_the_files_order() -> None:
    defined = compile_definitions(PROJECT, _file('"ignoring_case"', '"exact"'))
    assert defined.kinds[0].unique == ("title", "code")
    assert [(each.name, each.unique) for each in unique_facts_of(defined, "Note")] == [("title", "ignoring_case"), ("code", "exact")]


def test_a_unique_word_that_is_neither_is_refused_naming_the_field() -> None:
    with pytest.raises(DefinitionsUnreadable) as refused:
        compile_definitions(PROJECT, _file('"folded"', None))
    assert refused.value.field == "kinds[0].facts[1].unique"
    with pytest.raises(DefinitionsUnreadable):
        compile_definitions(PROJECT, _file("true", None))
