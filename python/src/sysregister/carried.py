"""A kind version carried by an act (crates/engine/src/kind_rules/carried.rs).

The project's act that declares the version and a wall's act that moves to it state the same facts of their action, under attributes
the engine fixes. This is the one home of those attributes, written from `Carried::facts` in its order.
"""

from __future__ import annotations

from dataclasses import dataclass

from .fact import ActFactAsk, BytesValue, NumberValue, TextValue
from .ids import Id, id_bytes

ACT = Id("01950000-0000-7000-8000-000000000101")
PROJECT = Id("01950000-0000-7000-8000-000000000102")
NAME = Id("01950000-0000-7000-8000-000000000103")
VERSION = Id("01950000-0000-7000-8000-000000000104")
CLASS = Id("01950000-0000-7000-8000-000000000105")
BODY = Id("01950000-0000-7000-8000-000000000106")
DECLARING = Id("01950000-0000-7000-8000-000000000107")


@dataclass(frozen=True)
class Declared:
    """The project declares the version."""


@dataclass(frozen=True)
class Moved:
    """A wall moves to the version, carrying the project's declaring act of it as its wall sealed it, whole."""

    declaring: bytes


Carrying = Declared | Moved


@dataclass(frozen=True)
class CarriedVersion:
    """The version a carrying act names: the project, the kind's name and version, the body's class number and its bytes."""

    project: Id
    kind: str
    version: int
    class_number: int
    body: bytes


def carried_facts(carrying: Carrying, version: CarriedVersion) -> list[ActFactAsk]:
    """The facts the act states, in the order the engine reads them back (`Carried::facts`)."""
    facts = [
        ActFactAsk(ACT, NumberValue(1 if isinstance(carrying, Declared) else 2)),
        ActFactAsk(PROJECT, BytesValue(id_bytes(version.project))),
        ActFactAsk(NAME, TextValue(version.kind)),
        ActFactAsk(VERSION, NumberValue(version.version)),
        ActFactAsk(CLASS, NumberValue(version.class_number)),
        ActFactAsk(BODY, BytesValue(version.body)),
    ]
    match carrying:
        case Declared():
            pass
        case Moved(declaring):
            facts.append(ActFactAsk(DECLARING, BytesValue(declaring)))
    return facts
