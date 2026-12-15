"""The developer's API (ADR 0005 section 5): a developer's backend writes and reads by kind and fact name, and moves its definitions to an environment, with one client.

    db = sysregister.sreg(url="https://front.example", secret_key=os.environ["SREG_SECRET_KEY"])
    db.deploy(definitions_text, "sandbox")
    note = db.kind("Note").start({"status": "draft", "price": amount(500)})
    db.kind("Note").change(note.unit, {"status": "published"})
    notes = db.kind("Note").list(facts=["status", "price"])
    one = db.kind("Note").get(note.unit, ["status", "price"])

Every call is one act or one read signed by the developer's secret key on the environment's wall, as claim.rs signs: the front holds no
secret and signs nothing. Where the key signs is asked of the front once (`GET /v1/keys/{key}/place`), before the first signed call. A
refusal is a `SregRefusal` with the engine's code and, when the reply shows them, its words, its cause and the line of the definitions
it is on.
"""

from __future__ import annotations

import math
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from typing import overload

import httpx

from .claim import Signer
from .client import Applied, Front, Home, PlaceAnswer
from .acts import Acts
from .body import Written
from .command import Content, Operation, sign_command
from .moves import Move, entry_content
from .operation import OperationArguments, OperationNotDefined, OperationNotHeld, call_content, call_of
from .definitions import Defined, compile_definitions, kind_of
from .grants import Agents, Grants
from .deploy import AppliedAct, MoveRefused, NoDeployRefusal, StepWallForeign, step_command
from .base import SregError
from .history import KindDeclaring, Replay, SignedHead, TransactionOutcome, UnitVersions
from .ids import Id
from .key import Place
from .membership import NodeKind, begin_node, begin_node_body, current_members, join_body, leave_body, members_by_kind, write_link
from .named import FactInput, FactNamesNeeded, NamedFactState, NamedUnit, change_body, start_body
from .node_id import begun_node_id
from .nodes import BegunNode, NodeClient, NodeKindNotHeld
from .octets import to_base64
from .query import Condition, Order, query_text
from .reads import UnitFacts
from .secretkey import SecretKey
from .wire import Target, deploy_hash, proof_body

DEPLOY_CALLS = 8
"""How many calls of the deploy route one deploy makes: a project's facts, its kinds, the wall's facts and its moves, each asked by the answer before it."""


class KeyIsOfAnotherEnvironment(SregError):
    """The deploy's environment is not the one the key is of."""

    def __init__(self, asked: Target, held: Target) -> None:
        super().__init__(f"the secret key is of the {held} environment; a deploy to {asked} needs that environment's key")
        self.asked = asked
        self.held = held


class EnvironmentWallNotFounded(SregError):
    """The key's environment wall is not founded yet, so no unit can be written or read on it."""

    def __init__(self) -> None:
        super().__init__("the key's environment wall is not founded yet: the front answered the key's place without one")


class UnitHasNoVersion(SregError):
    """The front's read of the unit lists no version of it."""

    def __init__(self, unit: Id) -> None:
        super().__init__(f"the read of the unit {unit} lists no version of it")
        self.unit = unit


class UnitOfTransactionNotFound(SregError):
    """The act that started a unit was applied and no unit of the kind carries its transaction."""

    def __init__(self, kind: str, transaction: Id) -> None:
        super().__init__(f"the act {transaction} was applied but no unit of {kind} was started by it")
        self.kind = kind
        self.transaction = transaction


@dataclass(frozen=True)
class StartedUnit:
    """A unit started: the act that started it, and its id."""

    transaction: Id
    time: int
    unit: Id


@dataclass(frozen=True)
class ListedUnit:
    """A unit of a kind in a list, with the facts asked of it by name."""

    unit: Id
    version: int
    """The version of the kind the unit is pinned to."""
    transaction: Id
    facts: tuple[NamedFactState, ...]


@dataclass(frozen=True)
class ListedPage:
    """One page of a kind's units held to a query, each with the facts asked of it, and the cursor to send as `after` for the next page, none on the last."""

    units: tuple[ListedUnit, ...]
    next: str | None


@dataclass(frozen=True)
class Done:
    """The wall holds the file's version of every kind."""

    applied: tuple[AppliedAct, ...]
    calls: int


@dataclass(frozen=True)
class DeployTimedOut:
    """The wait for the sealer ran out: these kinds were still unsigned after every call the timeout allows."""

    kinds: tuple[str, ...]
    applied: tuple[AppliedAct, ...]
    calls: int


@dataclass(frozen=True)
class Refused:
    """The engine refused a move, with every unit that breaks it named."""

    refusal: MoveRefused
    applied: tuple[AppliedAct, ...]
    calls: int


@dataclass(frozen=True)
class Unfinished:
    """The calls were used up before the wall held the file."""

    applied: tuple[AppliedAct, ...]
    calls: int


DeployOutcome = Done | DeployTimedOut | Refused | Unfinished
"""How a deploy ended: every alternative is a case."""


@dataclass(frozen=True)
class DeployProgress:
    """What a deploy tells while it waits: the kinds the sealer has not signed yet."""

    kinds: tuple[str, ...]


class Sreg:
    """The client of a developer's environment."""

    def __init__(self, front: Front, secret: SecretKey, defined: Defined | None) -> None:
        self._front = front
        self._secret = secret
        self._defined = defined
        self._placed: PlaceAnswer | None = None

    def kind(self, name: str) -> KindClient:
        """The kind named `name`: its units are started, changed, listed and read by the names of its facts."""
        return KindClient(self, name)

    def node_kind(self, name: str) -> NodeClient:
        """The membership kind named `name`: its nodes are begun, joined, left and read by the units that are their members."""
        return NodeClient(self, name)

    def begin_node(self, reason: str, kind: str, state_fact: str, state: str, first: Id, others: Sequence[Id], idempotency_key: str | None = None) -> BegunNode:
        """The act that begins a node of the membership kind `kind` at the version the wall holds, signed here and applied."""
        signer = self._wall_signer()
        version = self._front.kind_version(signer, kind, "membership")
        if version is None:
            raise NodeKindNotHeld(kind)
        body = begin_node_body(self.place().project.wall, reason, NodeKind(kind, version), state_fact, state, first, list(others))
        applied = begin_node(self._front, signer, body, idempotency_key)
        return BegunNode(begun_node_id(signer.place.organization, applied.transaction, 0), applied.transaction, applied.time)

    def join_node(self, reason: str, member: Id, node: Id, idempotency_key: str | None = None) -> Applied:
        """The act that joins `member` to `node`, signed here and applied."""
        return write_link(self._front, self._wall_signer(), join_body(reason, member, node), Operation.JOIN, idempotency_key)

    def leave_node(self, reason: str, member: Id, node: Id, idempotency_key: str | None = None) -> Applied:
        """The act that takes `member` out of `node`, signed here and applied."""
        return write_link(self._front, self._wall_signer(), leave_body(reason, member, node), Operation.LEAVE, idempotency_key)

    def node_members(self, node: Id) -> tuple[Id, ...]:
        """The members of `node` now."""
        return tuple(current_members(self._front, self._wall_signer(), node))

    def node_members_by_kind(self, node: Id, kinds: Sequence[str]) -> dict[str, tuple[Id, ...]]:
        """The current members of `node` that are units of each kind asked."""
        found = members_by_kind(self._front, self._wall_signer(), node, list(kinds))
        return {kind: tuple(units) for kind, units in found.items()}

    def outcome(self, transaction: Id) -> TransactionOutcome:
        """The transaction `transaction` as the record holds it: applied or refused, with its code, reason, time, trigger, agent and action."""
        return self._front.outcome(self._wall_signer(), transaction)

    def replay(self) -> Replay:
        """Every stored act of the wall run again, each difference named."""
        return self._front.replay(self._wall_signer())

    def head(self, number: int) -> SignedHead:
        """The sealer's signed head of the wall at commit `number` (from 1)."""
        return self._front.head(self._wall_signer(), number)

    def facts(self, unit: Id) -> UnitFacts:
        """The facts the unit `unit` holds now, by the signed read (`POST /v1/walls/{wall}/reads`): each with its stance and the transaction that stated it; a retraction is a line of its own."""
        return self._front.read_facts(self._wall_signer(), unit)

    def versions(self, unit: Id) -> UnitVersions:
        """Every version of the unit `unit`, with its transaction, time and facts."""
        return self._front.unit_versions(self._wall_signer(), unit)

    def declaring(self, kind: str) -> KindDeclaring:
        """The act of the wall that carried the latest version of the kind `kind` in force, as the wall sealed it."""
        return self._front.kind_declaring(self._wall_signer(), kind)

    def place(self) -> PlaceAnswer:
        """Where the key signs, read from the front once, before the first signed call."""
        if self._placed is None:
            self._placed = self._front.place(self._secret)
        return self._placed

    def _signer(self, home: Home) -> Signer:
        return Signer(self._secret.key, Place(home.wall, self._secret.origin, self._secret.key_id, home.agent))

    def _wall_signer(self) -> Signer:
        wall = self.place().environment_wall
        if wall is None:
            raise EnvironmentWallNotFounded()
        return self._signer(wall)

    def definitions(self) -> Defined | None:
        """The definitions the client types values by, when it holds them."""
        return self._defined

    def call(self, operation: str, given: OperationArguments, reason: str | None = None, idempotency_key: str | None = None) -> Applied:
        """Calls the operation kind `operation` of the definitions the client holds, giving each parameter its value (a fact's value, or an
        existing unit's id for a unit parameter).

        Everything the operation kind's steps do, a transfer among them, is one act, applied whole or refused whole with the engine's code.
        The act is a signed command, as an act that moves value must be (JG414).
        """
        defined = None if self._defined is None else next((each for each in self._defined.operations if each.name == operation), None)
        if defined is None:
            raise OperationNotDefined(operation)
        signer = self._wall_signer()
        version = self._front.operation_version(signer, operation)
        if version is None:
            raise OperationNotHeld(operation)
        said = f"calls {operation}" if reason is None else reason
        command = sign_command(signer, call_content(said, call_of(defined, version, given)), idempotency_key)
        return self._front.act(signer.place.organization, command)

    def started(self, kind: str, transaction: Id) -> ListedUnit | None:
        """The unit the transaction `transaction` started in `kind`."""
        units = self._front.units_of(self._wall_signer(), kind)
        for each in units.units:
            if each.transaction == transaction:
                return ListedUnit(each.unit, each.version, each.transaction, ())
        return None

    def write_body(self, reason: str, kind: str, facts: Mapping[str, FactInput], idempotency_key: str | None = None) -> Applied:
        """The act that starts a unit of `kind`, translated by the front, signed here and applied, under `idempotency_key` when given."""
        return self.write_written(start_body(reason, kind, facts, self._defined), idempotency_key)

    def write_change(self, reason: str, unit: Id, facts: Mapping[str, FactInput], expect: int | None = None, idempotency_key: str | None = None) -> Applied:
        """The act that states `facts` of `unit`, translated by the front, signed here and applied; with `expect`, only if the unit is still at that version."""
        return self.write_written(change_body(reason, unit, facts, self._defined, expect), idempotency_key)

    def write_written(self, written: Written, idempotency_key: str | None = None) -> Applied:
        """The act whose body is `written`, translated by the front, signed here under its one operation and applied, under `idempotency_key` when given."""
        signer = self._wall_signer()
        translated = self._front.translate(signer, self.place().project.wall, written.text)
        return self._front.act_text(signer, translated.body, written.operation, idempotency_key)

    def started_in(self, kind: str, transaction: Id) -> tuple[Id, ...]:
        """The units of `kind` that the transaction `transaction` started, in the order they were started."""
        return tuple(each.unit for each in self._front.units_of(self._wall_signer(), kind).units if each.transaction == transaction)

    def send_moves(self, reason: str, moves: Sequence[Move], idempotency_key: str | None = None) -> Applied:
        """The act that moves `moves`, one signed command: every move applied, or the engine's refusal of the whole."""
        signer = self._wall_signer()
        command = sign_command(signer, entry_content(reason, self.place().project.wall, moves), idempotency_key)
        return self._front.act(signer.place.organization, command)

    def acts(self) -> Acts:
        """The builders of acts of several parts: starts, changes, retracts, joins, leaves or moves, each one act."""
        return Acts(self)

    def grants(self) -> Grants:
        """Grants on the environment's wall: create a grant and revoke one (ADR 0009)."""
        return Grants(self._wall_signer, self._send_command)

    def agents(self) -> Agents:
        """Agents on the environment's wall: start a second agent and rotate an agent's key (ADR 0009)."""
        return Agents(self._wall_signer, self._send_command)

    def _send_command(self, signer: Signer, content: Content, idempotency_key: str | None = None) -> Applied:
        return self._front.act(signer.place.organization, sign_command(signer, content, idempotency_key))

    def list(self, kind: str, names: Sequence[str]) -> tuple[ListedUnit, ...]:
        """The units of `kind`, each with the facts of `names` asked of it."""
        signer = self._wall_signer()
        project = self.place().project.wall
        listed: list[ListedUnit] = []
        for each in self._front.units_of(signer, kind).units:
            facts = self._front.named_unit(signer, project, each.unit, list(names)).facts if names else ()
            listed.append(ListedUnit(each.unit, each.version, each.transaction, facts))
        return tuple(listed)

    def list_query(
        self,
        kind: str,
        names: Sequence[str],
        where: Mapping[str, Condition] | None,
        order: Mapping[str, Order] | None,
        limit: int | None,
        after: str | None,
    ) -> ListedPage:
        """One page of the units of `kind` held to the query, each with the facts of `names` asked of it."""
        signer = self._wall_signer()
        project = self.place().project.wall
        text = query_text(project, kind, self._defined, where, order, limit, after)
        page = self._front.units_queried(signer, kind, text)
        listed: list[ListedUnit] = []
        for each in page.units:
            facts = self._front.named_unit(signer, project, each.unit, list(names)).facts if names else ()
            listed.append(ListedUnit(each.unit, each.version, each.transaction, facts))
        return ListedPage(tuple(listed), page.next)

    def get(self, unit: Id, names: Sequence[str]) -> NamedUnit:
        """The unit `unit` read by the fact names `names`."""
        return self._front.named_unit(self._wall_signer(), self.place().project.wall, unit, list(names))

    def deploy(
        self,
        definitions: str,
        target: Target,
        interval: float = 1.0,
        timeout: float = 60.0,
        on_progress: Callable[[DeployProgress], None] | None = None,
    ) -> DeployOutcome:
        """Moves the definitions to the environment the key is of: the reconciliation loop.

        Each call posts the file and the acts signed so far; the answer's next steps are signed here and posted again, until the wall holds
        the file's version of every kind (`Done`), the engine refuses a move (`Refused`, with every unit that breaks it named), the wait for
        the sealer runs out (`DeployTimedOut`), or the calls are used up (`Unfinished`). While kinds wait for the sealer, the same file and
        acts are posted again every `interval` seconds, at most ceil(timeout / interval) times.
        """
        wait_calls = math.ceil(round(timeout / interval, 9))
        placed = self.place()
        if target != placed.environment:
            raise KeyIsOfAnotherEnvironment(target, placed.environment)
        if placed.environment_wall is None:
            raise EnvironmentWallNotFounded()
        project, wall = placed.project, placed.environment_wall
        project_signer, wall_signer = self._signer(project), self._signer(wall)
        applied: list[AppliedAct] = []
        acts: list[dict[str, str]] = []
        defined: Defined | None = None
        call = 0
        moving = 0
        waiting = 0
        told = False
        while moving < DEPLOY_CALLS:
            call += 1
            body: dict[str, object] = {
                "definitions": definitions,
                "environment": target,
                "wall": wall.wall,
                "project_proof": proof_body(project_signer.proof(deploy_hash(project.wall, target))),
                "wall_proof": proof_body(wall_signer.proof(deploy_hash(wall.wall, target))),
                "acts": acts,
            }
            answer = self._front.deploy(project.wall, body)
            applied.extend(answer.applied)
            if defined is None:
                defined = compile_definitions(project.wall, definitions)
                self._defined = defined
            match answer.refusal:
                case MoveRefused() as refusal:
                    return Refused(refusal, tuple(applied), call)
                case NoDeployRefusal():
                    pass
            if answer.done:
                return Done(tuple(applied), call)
            if not answer.next:
                if not answer.sealing:
                    moving += 1
                    continue
                waiting += 1
                if not told:
                    told = True
                    if on_progress is not None:
                        on_progress(DeployProgress(tuple(answer.sealing)))
                if waiting >= wait_calls:
                    return DeployTimedOut(tuple(answer.sealing), tuple(applied), call)
                time.sleep(interval)
                continue
            moving += 1
            acts = []
            for step in answer.next:
                if step.wall == project.wall:
                    signer = project_signer
                elif step.wall == wall.wall:
                    signer = wall_signer
                else:
                    raise StepWallForeign(step.wall)
                acts.append({"wall": step.wall, "command": to_base64(step_command(step, signer, defined).data)})
        return Unfinished(tuple(applied), call)


class KindClient:
    """One kind's units, by the names of its facts."""

    def __init__(self, db: Sreg, name: str) -> None:
        self._db = db
        self.name = name

    def start(self, facts: Mapping[str, FactInput], reason: str | None = None, idempotency_key: str | None = None) -> StartedUnit:
        """Starts a unit of the kind stating `facts` by name; its id is read back from the kind's units by the transaction that made it."""
        applied = self._db.write_body(f"starts a {self.name}" if reason is None else reason, self.name, facts, idempotency_key)
        unit = self._db.started(self.name, applied.transaction)
        if unit is None:
            raise UnitOfTransactionNotFound(self.name, applied.transaction)
        return StartedUnit(applied.transaction, applied.time, unit.unit)

    def change(self, unit: Id, facts: Mapping[str, FactInput], reason: str | None = None, expect: int | None = None, idempotency_key: str | None = None) -> Applied:
        """States `facts` of the unit by name. With `expect`, the version of the unit the caller read (`version_of`): the engine refuses the act
        JG1390, writing nothing, when the unit has moved past it."""
        return self._db.write_change(f"changes a {self.name}" if reason is None else reason, unit, facts, expect, idempotency_key)

    def version_of(self, unit: Id) -> int:
        """The latest version of the unit now, to name as `expect` in a change."""
        read = self._db.get(unit, [])
        if not read.versions:
            raise UnitHasNoVersion(unit)
        return max(each.version for each in read.versions)

    @overload
    def list(self, facts: Sequence[str] | None = None) -> tuple[ListedUnit, ...]: ...

    @overload
    def list(
        self,
        facts: Sequence[str] | None = None,
        *,
        where: Mapping[str, Condition] | None = None,
        order: Mapping[str, Order] | None = None,
        limit: int | None = None,
        after: str | None = None,
    ) -> ListedPage: ...

    def list(
        self,
        facts: Sequence[str] | None = None,
        *,
        where: Mapping[str, Condition] | None = None,
        order: Mapping[str, Order] | None = None,
        limit: int | None = None,
        after: str | None = None,
    ) -> tuple[ListedUnit, ...] | ListedPage:
        """The kind's units, each with the facts of `facts` asked of it (none asked: the units only). With `where`, `order`, `limit` or `after`, one page held to that query, with the cursor of the next."""
        names = () if facts is None else facts
        if where is None and order is None and limit is None and after is None:
            return self._db.list(self.name, names)
        return self._db.list_query(self.name, names, where, order, limit, after)

    def get(self, unit: Id, names: Sequence[str] | None = None) -> NamedUnit:
        """One unit with the facts of `names` and every version. With no names, the facts the definitions the client holds list for the kind."""
        if names is not None:
            return self._db.get(unit, names)
        defined = self._db.definitions()
        kind = None if defined is None else kind_of(defined, self.name)
        if kind is None:
            raise FactNamesNeeded(self.name)
        return self._db.get(unit, [each.name for each in kind.facts])


def sreg(url: str, secret_key: str | SecretKey, definitions: str | None = None, client: httpx.Client | None = None, cold_start_ms: float | None = None) -> Sreg:
    """The client of the front at `url`, signing with `secret_key` (its text or the key read).

    With `definitions` (the definitions file's text) a plain number is an amount, a time or a number as the file declares the fact, and a
    read with no names asks the kind's facts. `client` is an `httpx.Client` to send the requests with, when the caller holds one;
    `cold_start_ms` caps the wait for a paused product to wake, 15000 by default.
    """
    secret = SecretKey.parse(secret_key) if isinstance(secret_key, str) else secret_key
    defined = None if definitions is None else compile_definitions(secret.wall, definitions)
    return Sreg(Front(url, client, cold_start_ms), secret, defined)
