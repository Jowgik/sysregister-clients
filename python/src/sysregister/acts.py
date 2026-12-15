"""An act of several parts, written by a typed builder (design.md 4.2: "One operation at any level is one act"; crates/engine/src/body.rs).

    db.acts().starting().add("Note", {"status": "draft"}).add("Note", {"status": "draft"}).send()
    db.acts().changing().add(note, {"status": "published"}, expect=2).add(other, {"status": "published"}).send()
    db.acts().retracting().add(note, {"price": amount(500)}).send()
    db.acts().joining().add(vehicle, node).add(buyer, node).send()
    db.acts().leaving().add(vehicle, node).send()
    db.acts().transferring().add(Move("KRW", 1000, source, alice)).add(Move("KRW", 300, alice, bob)).send()

Every part of one builder is one operation, so the whole is one act, applied whole or refused whole with the engine's code. The engine's
one-operation rule stays: a body that starts and changes, or joins and transfers, uses two operations and is refused OperationNotOne, so the
builders are one type each and none has a method of another's part: mixing two is a type error, not a refusal at run time. The client states
no rule the engine decides: a part that breaks a rule is the engine's refusal of the act, with every part unwritten.

A change names with `expect` the version of the unit it read; the engine refuses the act JG1390 when the unit has moved past it, writing
nothing (design.md section 2: "an act names what it reads and writes").
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Protocol

from .base import SregError
from .body import Written, empty_body, print_body
from .client import Applied
from .command import Operation
from .definitions import Defined
from .ids import Id
from .moves import Move
from .named import FactInput, change_part, read_part, start_part


class ActEmpty(SregError):
    """A builder with no part: an act that does nothing is no act."""

    def __init__(self, what: str) -> None:
        super().__init__(f"an act of {what} names no part: add at least one")
        self.what = what


class StartedUnitsMissing(SregError):
    """The act that started units was applied and the kind's units do not hold as many started by its transaction as the act asked."""

    def __init__(self, kind: str, transaction: Id, asked: int, found: int) -> None:
        super().__init__(f"the act {transaction} was applied and started {found} units of {kind} where {asked} were asked")
        self.kind = kind
        self.transaction = transaction


@dataclass(frozen=True)
class StartedUnits:
    """The units one act started, in the order the parts asked, and the act that started them."""

    transaction: Id
    time: int
    units: tuple[Id, ...]


class ActHost(Protocol):
    """What the builders ask of the developer's client."""

    def definitions(self) -> Defined | None: ...

    def write_written(self, written: Written, idempotency_key: str | None = None) -> Applied: ...

    def started_in(self, kind: str, transaction: Id) -> tuple[Id, ...]: ...

    def send_moves(self, reason: str, moves: Sequence[Move], idempotency_key: str | None = None) -> Applied: ...


@dataclass(frozen=True)
class StartAct:
    """An act that starts units, each of a kind with its facts by name."""

    host: ActHost
    parts: tuple[tuple[str, Mapping[str, FactInput]], ...] = ()

    def add(self, kind: str, facts: Mapping[str, FactInput]) -> StartAct:
        """The act with one more unit of `kind` started stating `facts`."""
        return StartAct(self.host, (*self.parts, (kind, facts)))

    def send(self, reason: str | None = None, idempotency_key: str | None = None) -> StartedUnits:
        """Sends the act; its units are read back from the kinds' units by the transaction that made them, in the order the parts asked."""
        if not self.parts:
            raise ActEmpty("starts")
        body = empty_body(f"starts {len(self.parts)} units" if reason is None else reason)
        body["starts"] = [start_part(kind, facts, self.host.definitions()) for kind, facts in self.parts]
        applied = self.host.write_written(Written(print_body(body), Operation.START), idempotency_key)
        found: dict[str, tuple[Id, ...]] = {}
        taken: dict[str, int] = {}
        units: list[Id] = []
        for kind, _facts in self.parts:
            if kind not in found:
                found[kind] = self.host.started_in(kind, applied.transaction)
                taken[kind] = 0
            asked = sum(1 for each, _ in self.parts if each == kind)
            if len(found[kind]) != asked:
                raise StartedUnitsMissing(kind, applied.transaction, asked, len(found[kind]))
            units.append(found[kind][taken[kind]])
            taken[kind] += 1
        return StartedUnits(applied.transaction, applied.time, tuple(units))


@dataclass(frozen=True)
class ChangeAct:
    """An act that states facts of existing units, each change with the version of the unit it read when it names one."""

    host: ActHost
    parts: tuple[tuple[Id, Mapping[str, FactInput], int | None], ...] = ()

    def add(self, unit: Id, facts: Mapping[str, FactInput], expect: int | None = None) -> ChangeAct:
        """The act with one more unit stating `facts`; `expect` is the version of the unit the caller read."""
        return ChangeAct(self.host, (*self.parts, (unit, facts, expect)))

    def send(self, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """Sends the act: every change applied, or the engine's refusal of the whole."""
        if not self.parts:
            raise ActEmpty("changes")
        body = empty_body(f"changes {len(self.parts)} units" if reason is None else reason)
        defined = self.host.definitions()
        body["changes"] = [change_part(unit, facts, defined) for unit, facts, _ in self.parts]
        body["reads"] = [read_part(unit, expect) for unit, _, expect in self.parts if expect is not None]
        return self.host.write_written(Written(print_body(body), Operation.STATE), idempotency_key)


@dataclass(frozen=True)
class RetractAct:
    """An act that takes facts back: each names the value it takes back, and takes back the value the unit holds only when they are equal."""

    host: ActHost
    parts: tuple[tuple[Id, Mapping[str, FactInput]], ...] = ()

    def add(self, unit: Id, facts: Mapping[str, FactInput]) -> RetractAct:
        """The act with one more unit taking back `facts`, each by name with the value taken back."""
        return RetractAct(self.host, (*self.parts, (unit, facts)))

    def send(self, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """Sends the act: every fact taken back, or the engine's refusal of the whole."""
        if not self.parts:
            raise ActEmpty("retracts")
        body = empty_body(f"takes back facts of {len(self.parts)} units" if reason is None else reason)
        defined = self.host.definitions()
        body["changes"] = [change_part(unit, facts, defined, "retract") for unit, facts in self.parts]
        return self.host.write_written(Written(print_body(body), Operation.RETRACT), idempotency_key)


def _link(member: Id, node: Id) -> dict[str, object]:
    return {"member": {"unit": member}, "node": node}


@dataclass(frozen=True)
class JoinAct:
    """An act that joins units to nodes."""

    host: ActHost
    parts: tuple[tuple[Id, Id], ...] = ()

    def add(self, member: Id, node: Id) -> JoinAct:
        """The act with `member` also joining `node`."""
        return JoinAct(self.host, (*self.parts, (member, node)))

    def send(self, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """Sends the act: every join applied, or the engine's refusal of the whole."""
        if not self.parts:
            raise ActEmpty("joins")
        body = empty_body(f"joins {len(self.parts)} members" if reason is None else reason)
        body["joins"] = [_link(member, node) for member, node in self.parts]
        return self.host.write_written(Written(print_body(body), Operation.JOIN), idempotency_key)


@dataclass(frozen=True)
class LeaveAct:
    """An act that takes units out of nodes."""

    host: ActHost
    parts: tuple[tuple[Id, Id], ...] = ()

    def add(self, member: Id, node: Id) -> LeaveAct:
        """The act with `member` also leaving `node`."""
        return LeaveAct(self.host, (*self.parts, (member, node)))

    def send(self, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """Sends the act: every leave applied, or the engine's refusal of the whole."""
        if not self.parts:
            raise ActEmpty("leaves")
        body = empty_body(f"takes {len(self.parts)} members out" if reason is None else reason)
        body["leaves"] = [_link(member, node) for member, node in self.parts]
        return self.host.write_written(Written(print_body(body), Operation.LEAVE), idempotency_key)


@dataclass(frozen=True)
class TransferAct:
    """An act that moves value, each move an amount in a currency from one account to another."""

    host: ActHost
    parts: tuple[Move, ...] = ()

    def add(self, move: Move) -> TransferAct:
        """The act with one more move."""
        return TransferAct(self.host, (*self.parts, move))

    def send(self, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """Sends the act as a signed command (a body cannot carry a move, JG414): every move applied, or the engine's refusal of the whole."""
        if not self.parts:
            raise ActEmpty("transfers")
        said = f"moves value in {len(self.parts)} move{'' if len(self.parts) == 1 else 's'}" if reason is None else reason
        return self.host.send_moves(said, self.parts, idempotency_key)


class Acts:
    """The builders of an environment's acts: one method for each operation an act may hold."""

    def __init__(self, host: ActHost) -> None:
        self._host = host

    def starting(self) -> StartAct:
        return StartAct(self._host)

    def changing(self) -> ChangeAct:
        return ChangeAct(self._host)

    def retracting(self) -> RetractAct:
        return RetractAct(self._host)

    def joining(self) -> JoinAct:
        return JoinAct(self._host)

    def leaving(self) -> LeaveAct:
        return LeaveAct(self._host)

    def transferring(self) -> TransferAct:
        return TransferAct(self._host)
