"""Definitions written in the developer's language (src/jowgik/define.py, typed.py; ADR 0005 section 5): the text they make is the front's text byte for
byte, the same text every time and the same bytes as the TypeScript SDK makes (both are held to the one fixture, sdk/typescript/test/fixtures/lang-defs.json);
the typed client calls the by-name client with the values the kind's types name; and a program that names a fact the kind has not, gives a value of another
type, or leaves out a required fact is refused by mypy strict (the checker is run on it here). That the front's own parser reads the text is held by the same
fixture, which a front-backed run reads with `Definitions::parse` (see the report of this lane); here the SDK's own reader reads it too.
"""

from __future__ import annotations

import os
import subprocess
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Annotated, Literal

import pytest

from sysregister.client import Applied
from sysregister.define import (
    Amount,
    Bytes,
    DefinitionNotWritable,
    Decimal,
    KindNotDefined,
    Number,
    StateText,
    Text,
    Time,
    YesNo,
    definitions,
    kind,
)
from sysregister.definitions import compile_definitions
from sysregister.developer import ListedUnit, StartedUnit
from sysregister.ids import Id
from sysregister.named import Amount as AmountValue
from sysregister.named import Decimal as DecimalValue
from sysregister.named import FactInput, NamedUnit
from sysregister.named import Time as TimeValue
from sysregister.names import attribute_of
from sysregister.typed import ByName, ByNameKind, FactNotOfKind, FactValueNotOfType, typed

PACKAGE = Path(__file__).resolve().parents[1]
FIXTURE = (PACKAGE.parent / "typescript" / "test" / "fixtures" / "lang-defs.json").read_text(encoding="utf-8")


@kind(atom="entity", access="open")
class Note:
    status: Annotated[
        Literal["draft", "published"],
        StateText(shortest=1, longest=20, first="draft", steps=(("draft", "published"), ("published", "draft"))),
    ]
    title: Annotated[str, Text(shortest=1, longest=100)]
    price: Annotated[int | None, Amount(least=0, most=100_000_000)] = None
    published_at: Annotated[int | None, Time(earliest=0, latest=4_102_444_800_000_000)] = None


@kind(atom="entity", access="open")
class Customer:
    stage: Annotated[Literal["lead", "won"], StateText(shortest=1, longest=10, format=("letter",), first="lead", steps=(("lead", "won"),))]
    email: Annotated[str, Text(shortest=3, longest=120, format=("punctuation", "letter", "digit"), sensitive=True)]
    subscribed: Annotated[bool, YesNo()]
    score: Annotated[int | None, Number(least=-100, most=100)] = None
    balance: Annotated[str | None, Decimal(scale=2, least=0, most=1_000_000)] = None
    avatar: Annotated[bytes | None, Bytes(longest=65536)] = None


@kind(atom="agent", access="closed")
class Robot:
    mode: Annotated[Literal["idle", "busy"], StateText(shortest=1, longest=10, format=("letter",), first="idle", steps=(("idle", "busy"), ("busy", "idle")))]
    title: Annotated[str, Text(shortest=1, longest=100)]
    armed: Annotated[bool | None, YesNo(allowed="yes")] = None


def test_three_kinds_covering_every_type_of_fact_make_the_fixtures_text_byte_for_byte() -> None:
    assert definitions(Note, Customer, Robot).encode("utf-8") == FIXTURE.encode("utf-8")


def test_the_sdks_own_reader_reads_the_made_text_each_fact_two_kinds_share_declared_once() -> None:
    defined = compile_definitions(Id("01950000-0000-7000-8000-000000000001"), definitions(Note, Customer, Robot))
    assert [each.name for each in defined.kinds] == ["Note", "Customer", "Robot"]
    assert len(defined.declarations) == 12
    assert attribute_of(Id("01950000-0000-7000-8000-000000000001"), "title") in [each.attribute for each in defined.declarations]


def test_the_same_definitions_make_the_same_bytes_every_time_whatever_order_the_classes_were_listed_in() -> None:
    assert definitions(Note, Customer, Robot) == definitions(Note, Customer, Robot)

    @kind(atom="entity", access="open")
    class One:
        s: Annotated[Literal["x"], StateText(longest=5, first="x", steps=(), format=("space", "digit"))]

    @kind(atom="entity", access="open")
    class Other:
        s: Annotated[Literal["x"], StateText(longest=5, first="x", steps=(), format=("digit", "space", "digit"))]

    assert definitions(One).replace('"One"', '"Other"') == definitions(Other)


def test_a_kind_with_no_state_two_states_or_no_limits_is_refused_when_the_class_is_made_and_a_class_that_is_no_kind_is_refused() -> None:
    with pytest.raises(DefinitionNotWritable):

        @kind(atom="entity", access="open")
        class NoState:
            title: Annotated[str, Text(longest=5)]

    with pytest.raises(DefinitionNotWritable):

        @kind(atom="entity", access="open")
        class NoLimits:
            title: str

    with pytest.raises(DefinitionNotWritable):

        @kind(atom="entity", access="open")
        class TwoStates:
            a: Annotated[str, StateText(longest=5, first="x", steps=())]
            b: Annotated[str, StateText(longest=5, first="x", steps=())]

    class Plain:
        pass

    with pytest.raises(KindNotDefined):
        definitions(Plain)


class Recorder:
    """A by-name client that records the calls and answers with units of its own: what the typed client sends is what is asserted."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, Mapping[str, FactInput] | Sequence[str] | None]] = []

    def kind(self, name: str) -> ByNameKind:
        return Named(self, name)


class Named:
    def __init__(self, recorder: Recorder, name: str) -> None:
        self._recorder = recorder
        self._name = name

    def start(self, facts: Mapping[str, FactInput], reason: str | None = None) -> StartedUnit:
        self._recorder.calls.append((self._name, "start", dict(facts)))
        return StartedUnit(Id("t"), 1, Id("u"))

    def change(self, unit: Id, facts: Mapping[str, FactInput], reason: str | None = None) -> Applied:
        self._recorder.calls.append((self._name, "change", dict(facts)))
        return Applied(Id("t"), 1)

    def list(self, facts: Sequence[str] | None = None) -> tuple[ListedUnit, ...]:
        self._recorder.calls.append((self._name, "list", None if facts is None else list(facts)))
        return ()

    def get(self, unit: Id, names: Sequence[str] | None = None) -> NamedUnit:
        raise RuntimeError("recorded")


def test_the_typed_client_calls_the_by_name_client_with_each_value_named_by_its_facts_type() -> None:
    recorder = Recorder()
    db: ByName = recorder
    customers = typed(db).kind(Customer)
    customers.start(Customer(stage="lead", email="a@b.c", subscribed=True, balance="12.50", score=7, avatar=b"\x01\x02"))
    customers.change(Id("u"), Customer(stage="won", email="x", subscribed=False, balance="3.00"), only=["stage", "balance"])
    customers.list(["stage", "email"])
    notes = typed(db).kind(Note)
    notes.start(Note(status="draft", title="t", price=500, published_at=5))
    assert recorder.calls == [
        ("Customer", "start", {"stage": "lead", "email": "a@b.c", "subscribed": True, "balance": DecimalValue("12.50"), "score": 7, "avatar": b"\x01\x02"}),
        ("Customer", "change", {"stage": "won", "balance": DecimalValue("3.00")}),
        ("Customer", "list", ["stage", "email"]),
        ("Note", "start", {"status": "draft", "title": "t", "price": AmountValue(500), "published_at": TimeValue(5)}),
    ]


def test_a_call_that_did_not_go_through_the_checker_is_refused_by_the_typed_client_before_it_is_sent() -> None:
    recorder = Recorder()
    notes = typed(recorder).kind(Note)
    with pytest.raises(FactNotOfKind):
        notes.list(["prize"])
    with pytest.raises(FactNotOfKind):
        notes.change(Id("u"), Note(status="draft", title="t"), only=["prize"])
    loose = Note(status="draft", title="t")
    object.__setattr__(loose, "price", "five")
    with pytest.raises(FactValueNotOfType):
        notes.start(loose)
    assert recorder.calls == []


PRELUDE = """from __future__ import annotations

from typing import Annotated, Literal

from sysregister.define import Amount, StateText, Text, kind
from sysregister.ids import Id
from sysregister.typed import ByName, typed

db: ByName
unit: Id


@kind(atom="entity", access="open")
class Note:
    status: Annotated[Literal["draft", "published"], StateText(longest=20, first="draft", steps=(("draft", "published"),))]
    price: Annotated[int | None, Amount(least=0, most=100_000_000)] = None


@kind(atom="entity", access="open")
class Task:
    name: Annotated[str, Text(longest=20)]
    done: Annotated[Literal["no", "yes"], StateText(longest=3, first="no", steps=())]


notes = typed(db).kind(Note)
"""

# Each program is refused by mypy strict with the code beside it, except the first, which is held to compile.
PROGRAMS: list[tuple[str, str, str | None]] = [
    (
        "compiles",
        'notes.start(Note(status="draft", price=500))\nnotes.start(Note(status="published"))\nnotes.change(unit, Note(status="draft"), only=["status"])\n',
        None,
    ),
    ("wrong_name", 'notes.start(Note(status="draft", prize=500))\n', "call-arg"),
    ("wrong_type", 'notes.start(Note(status="draft", price="500"))\n', "arg-type"),
    ("wrong_value_not_listed", 'notes.start(Note(status="archived"))\n', "arg-type"),
    ("missing_required", "notes.start(Note(price=500))\n", "call-arg"),
    ("another_kinds_record", 'notes.start(Task(name="a", done="no"))\n', "arg-type"),
]


def test_a_wrong_fact_name_a_wrong_value_type_and_a_missing_required_fact_are_refused_by_mypy_strict_and_the_right_program_is_not(tmp_path: Path) -> None:
    for name, body, _code in PROGRAMS:
        (tmp_path / f"{name}.py").write_text(PRELUDE + body, encoding="utf-8")
    checked = subprocess.run(
        [sys.executable, "-m", "mypy", "--strict", "--python-version", "3.11", "--cache-dir", str(tmp_path / ".cache"), *[str(tmp_path / f"{name}.py") for name, _body, _code in PROGRAMS]],
        capture_output=True,
        text=True,
        env={**os.environ, "MYPYPATH": str(PACKAGE / "src")},
        check=False,
    )
    lines = checked.stdout.splitlines()
    wrong: list[str] = []
    for name, _body, code in PROGRAMS:
        mine = [line for line in lines if line.startswith(f"{tmp_path / name}.py:") and ": error:" in line]
        if code is None:
            if mine:
                wrong.append(f"{name} must compile; mypy said {mine}")
        elif not any(line.endswith(f"[{code}]") for line in mine):
            wrong.append(f"{name} must fail with [{code}]; mypy said {mine}")
    assert wrong == []
    assert checked.returncode != 0
