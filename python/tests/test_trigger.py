"""The trigger kind as the SDK writes and reads it: the text the front's file holds for each origin, read back as written, whole numbers
exact, and a kind that is not the shape refused naming its field."""

from __future__ import annotations

import pytest

from sysregister.trigger import (
    DueFact,
    DuePeriod,
    Reacting,
    Scheduled,
    Signed,
    TriggerCall,
    TriggerFact,
    TriggerKind,
    TriggerKindUnreadable,
    TriggerSource,
    read_trigger_kind,
    write_trigger_kind,
)

CALL = TriggerCall("settle", "balance", "amount", (TriggerSource("amount", "amount"),))

KINDS = [
    TriggerKind("Sale", Signed(), (TriggerFact("amount", False), TriggerFact("note", True))),
    TriggerKind("Late", Scheduled("Invoice", DueFact("due_at"), CALL), ()),
    TriggerKind("Weekly", Scheduled("Invoice", DuePeriod(4102444800000000, 9223372036854775807), CALL), ()),
    TriggerKind("Settle", Reacting("Invoice", CALL), (TriggerFact("note", False),)),
]


@pytest.mark.parametrize("kind", KINDS)
def test_a_kind_of_each_origin_is_read_back_as_it_was_written(kind: TriggerKind) -> None:
    assert read_trigger_kind(write_trigger_kind(kind)) == kind


def test_a_whole_number_of_a_period_is_written_exactly() -> None:
    assert "9223372036854775807" in write_trigger_kind(KINDS[2])


def test_the_text_is_the_files_shape() -> None:
    assert write_trigger_kind(KINDS[3]) == (
        '{"name":"Settle","origin":{"type":"reacting","follows":"Invoice","calls":{"operation":"settle","target":"balance",'
        '"stated":"amount","sources":[{"parameter":"amount","fact":"amount"}]}},"facts":[{"name":"note","sensitive":false}]}'
    )


def test_an_origin_of_another_word_and_a_missing_field_are_refused_naming_the_field() -> None:
    with pytest.raises(TriggerKindUnreadable) as word:
        read_trigger_kind('{"name":"A","origin":{"type":"timed"},"facts":[]}')
    assert word.value.field == "kind.origin.type"
    with pytest.raises(TriggerKindUnreadable) as missing:
        read_trigger_kind('{"name":"A","origin":{"type":"signed"}}')
    assert missing.value.field == "kind.facts"
