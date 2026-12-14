"""A kind's unique facts, the parts that need no front: the file's `unique` list read into the kind, the facts it names, and the refusal the
engine answers a held value with, read as its own code. That the front and the engine judge the list and the values is proved over real
HTTP by crates/front/tests/def_unique.
"""

from __future__ import annotations

import pytest

from sysregister.definitions import DefinitionsUnreadable, compile_definitions
from sysregister.errors import EngineRefused, FrontRefused, SregRefusal
from sysregister.ids import issue_id
from sysregister.unique import FACT_VALUE_REPEATED, is_unique_list_refused, is_value_held, unique_facts_of

PROJECT = issue_id()

TEXT = '{"type":"text","shortest":1,"longest":40,"format":["letter","space"],"choices":"any"}'


def _fact(name: str) -> str:
    return f'{{"name":"{name}","sensitive":false,"required":false,"limits":{TEXT}}}'


def _file_of(unique: str | None) -> str:
    listed = "" if unique is None else f',"unique":{unique}'
    facts = ",".join([_fact("status"), _fact("title"), _fact("code")])
    return f'{{"kinds":[{{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[{facts}]{listed}}}]}}'


def test_a_kind_that_writes_no_unique_list_marks_no_fact_unique_and_an_empty_list_is_the_same() -> None:
    assert compile_definitions(PROJECT, _file_of(None)).kinds[0].unique == ()
    assert compile_definitions(PROJECT, _file_of("[]")).kinds[0].unique == ()
    assert unique_facts_of(compile_definitions(PROJECT, _file_of(None)), "Note") == ()


def _marked(name: str, unique: str | None) -> str:
    word = "" if unique is None else f',"unique":{unique}'
    return f'{{"name":"{name}","sensitive":false,"required":false,"limits":{TEXT}{word}}}'


def _file_marking(title: str | None, code: str | None) -> str:
    facts = ",".join([_marked("status", None), _marked("title", title), _marked("code", code)])
    return f'{{"kinds":[{{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[{facts}]}}]}}'


def test_a_kinds_unique_facts_are_read_in_the_files_order_and_name_the_facts_it_marks() -> None:
    defined = compile_definitions(PROJECT, _file_marking('"exact"', '"exact"'))
    assert defined.kinds[0].unique == ("title", "code")
    assert [each.name for each in unique_facts_of(defined, "Note")] == ["title", "code"]
    assert unique_facts_of(defined, "Absent") == ()


def test_a_unique_mark_that_is_not_a_comparison_word_is_refused_here_naming_the_field() -> None:
    with pytest.raises(DefinitionsUnreadable):
        compile_definitions(PROJECT, _file_marking("1", None))
    with pytest.raises(DefinitionsUnreadable) as refused:
        compile_definitions(PROJECT, _file_marking('"title"', None))
    assert refused.value.field == "kinds[0].facts[1].unique"


def test_the_engines_refusal_of_a_held_value_is_told_by_its_code_apart_from_every_other_refusal() -> None:
    held = SregRefusal(FACT_VALUE_REPEATED, 409, EngineRefused(issue_id(), 1))
    assert is_value_held(held)
    assert not is_unique_list_refused(held)
    other = SregRefusal("JG1205", 409, EngineRefused(issue_id(), 1))
    assert not is_value_held(other)
    assert is_unique_list_refused(SregRefusal("JG1558", 400, FrontRefused()))
    assert is_unique_list_refused(SregRefusal("JG1559", 400, FrontRefused()))
