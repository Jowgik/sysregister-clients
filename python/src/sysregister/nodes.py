"""A membership kind's nodes on the developer's client (design.md section 3; founder, 2026-11-27: "yes. how would they connect otherwise?").

    deal = db.node_kind("Deal").begin(sale, [vehicle, buyer])
    db.node_kind("Deal").join(deal.node, another)
    db.node_kind("Deal").leave(deal.node, another)
    now = db.node_kind("Deal").members(deal.node)
    by_kind = db.node_kind("Deal").members_by_kind(deal.node)

A unit holds no relation fact (founder-rulings.md:224), so a link between units is a node of a membership kind that names their kinds. A
membership holds no role: who may begin, join or leave is a grant on the operation, and the engine's own refusal says when a caller holds none
(JG1348 for a unit of a kind the node's kind does not name). Each call is one signed act or one signed read; the client checks nothing the
engine decides. It reads from the definitions the client holds only what the file states: the node kind's state fact, the first state a
node begins in and the member kinds a read is asked for.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from .base import SregError
from .client import Applied
from .definitions import Defined, DefinedKind, kind_of
from .ids import Id


@dataclass(frozen=True)
class BegunNode:
    """A node begun: the act that began it and its id, which the act's transaction gives (`begun_node_id`)."""

    node: Id
    transaction: Id
    time: int


class NodeDefinitionsNeeded(SregError):
    """The client holds no definitions, so the node kind's state fact and member kinds are unknown: connect with the definitions."""

    def __init__(self, kind: str) -> None:
        super().__init__(f"the client holds no definitions that name the membership kind {kind}: give them to connect")
        self.kind = kind


class NotAMembershipKind(SregError):
    """The definitions the client holds name no membership kind of this name."""

    def __init__(self, kind: str) -> None:
        super().__init__(f"the definitions the client holds name no membership kind {kind} with a state")
        self.kind = kind


class NodeKindNotHeld(SregError):
    """The wall holds no membership kind of this name in force: the definitions are not deployed to it yet."""

    def __init__(self, kind: str) -> None:
        super().__init__(f"the wall holds no membership kind {kind} in force: deploy the definitions first")
        self.kind = kind


class NodeHost(Protocol):
    """What a node kind's client asks of the developer's client."""

    def definitions(self) -> Defined | None: ...

    def begin_node(self, reason: str, kind: str, state_fact: str, state: str, first: Id, others: Sequence[Id], idempotency_key: str | None = None) -> BegunNode: ...

    def join_node(self, reason: str, member: Id, node: Id, idempotency_key: str | None = None) -> Applied: ...

    def leave_node(self, reason: str, member: Id, node: Id, idempotency_key: str | None = None) -> Applied: ...

    def node_members(self, node: Id) -> tuple[Id, ...]: ...

    def node_members_by_kind(self, node: Id, kinds: Sequence[str]) -> dict[str, tuple[Id, ...]]: ...


class NodeClient:
    """One membership kind's nodes."""

    def __init__(self, db: NodeHost, name: str) -> None:
        self._db = db
        self.name = name

    def _kind(self) -> DefinedKind:
        defined = self._db.definitions()
        if defined is None:
            raise NodeDefinitionsNeeded(self.name)
        found = kind_of(defined, self.name)
        if found is None or found.atom != "membership" or found.state is None or found.first is None:
            raise NotAMembershipKind(self.name)
        return found

    def begin(self, first: Id, others: Sequence[Id] = (), state: str | None = None, reason: str | None = None, idempotency_key: str | None = None) -> BegunNode:
        """Begins a node of the kind: `first` joins as it begins and `others` with it, and it states the kind's state fact as `state`
        (the kind's first state when none is given)."""
        kind = self._kind()
        stated = kind.first if state is None else state
        if kind.state is None or stated is None:
            raise NotAMembershipKind(self.name)
        return self._db.begin_node(f"begins a {self.name}" if reason is None else reason, self.name, kind.state, stated, first, others, idempotency_key)

    def join(self, node: Id, member: Id, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """`member` joins `node`."""
        return self._db.join_node(f"joins a {self.name}" if reason is None else reason, member, node, idempotency_key)

    def leave(self, node: Id, member: Id, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """`member` leaves `node`."""
        return self._db.leave_node(f"leaves a {self.name}" if reason is None else reason, member, node, idempotency_key)

    def members(self, node: Id) -> tuple[Id, ...]:
        """The members of `node` now, from the node's rows."""
        return self._db.node_members(node)

    def members_by_kind(self, node: Id) -> dict[str, tuple[Id, ...]]:
        """The current members of `node` by the kind of each, for each member kind the definitions name for this node kind."""
        return self._db.node_members_by_kind(node, self._kind().member_kinds)
