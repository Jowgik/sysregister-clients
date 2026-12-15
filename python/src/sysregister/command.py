"""A command (crates/engine/src/command.rs, command/bytes.rs; ADR 0005 section 5): what an organization's writer is asked to apply.

The origin signs the command's hash (the leaf of every field of the command) in its trigger, and the front takes the command as the
bytes the engine stores, base64 in JSON. The two are written here from the engine's own two functions, field for field.

What a command holds that this SDK states: the transfers, the starts, the changes of units' facts, the declarations of facts and
measures, the key changes, the facts of the action, the membership changes and begun nodes with their grants. Every other list of the
engine's command is written empty: a list that is empty is the same bytes the engine writes for an empty list.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import IntEnum
from typing import Literal

from . import carried
from .base import SregError
from .claim import Received, Signer, put_received
from .declaration import FactDeclaration, declaration_fields, put_declaration
from .fact import ActFactAsk, FactAsk, FactValue, YesNoValue, encode_value, fact_type_number, stance_number
from .ids import Id, id_at, issue_id
from .node_id import begun_node_id
from .leaf import Domain, Field, f_absent, f_bytes, f_count, f_id, f_int, f_text, leaf
from .octets import i64
from .put import Put

COMMAND_TAG = "jowgik.command.hash.1"


class Operation(IntEnum):
    """The unit primitives, numbered once (crates/action/src/operation.rs `Operation`)."""

    START = 1
    STATE = 2
    RETRACT = 3
    JOIN = 4
    LEAVE = 5
    TRANSFER = 6
    DECLARE = 7
    END = 8
    CREATE = 9
    BEGIN_KEY = 10
    END_KEY = 11
    GRANT = 12
    READ = 13


def action_of(operation: Operation) -> Id:
    """The id of the action that calls the operation, derived from its number alone (`Operation::action`)."""
    return id_at(0, i64(int(operation)) + bytes(2))


@dataclass(frozen=True)
class Sides:
    """Whether a unit may owe (below zero) and whether it may hold (above zero): set once at its start."""

    owe: bool
    hold: bool


@dataclass(frozen=True)
class Transfer:
    measure: Id
    amount: int
    source: Id
    target: Id


@dataclass(frozen=True)
class KindVersion:
    name: str
    version: int


@dataclass(frozen=True)
class Start:
    """A unit the act starts: its id, its sides, its kind and version, the attribute the kind states its state by, and its facts."""

    unit: Id
    sides: Sides
    kind: KindVersion
    state_attribute: Id
    facts: tuple[FactAsk, ...]


@dataclass(frozen=True)
class Change:
    unit: Id
    facts: tuple[FactAsk, ...]


@dataclass(frozen=True)
class FactDeclared:
    declaration: FactDeclaration


@dataclass(frozen=True)
class MeasureDeclared:
    measure: Id


Declaration = FactDeclared | MeasureDeclared


@dataclass(frozen=True)
class KeyBegun:
    origin: Id
    id: Id
    agent: Id
    public_bytes: bytes


@dataclass(frozen=True)
class KeyEnded:
    key: Id


Keying = KeyBegun | KeyEnded


class Atom(IntEnum):
    """The atom a node member realizes (`node::member::Atom`), numbered once."""

    RECORD = 1
    TRIGGER = 2
    ACTION = 3
    TRANSACTION = 4
    NODE = 5


@dataclass(frozen=True)
class AtomMember:
    """A unit of a node (`node::member::Member`): the atom it realizes and its issued id."""

    atom: Atom
    id: Id


LinkStepKind = Literal["join", "leave"]


@dataclass(frozen=True)
class LinkStep:
    """A membership change: a member, the node and whether it joins or leaves (`Asked::steps`)."""

    member: AtomMember
    node: Id
    step: LinkStepKind


@dataclass(frozen=True)
class NodeFactAsk:
    """A fact a node begun is asked to state (`node::fact::Ask`)."""

    attribute: Id
    value: FactValue


@dataclass(frozen=True)
class NodeApprovalAsk:
    """The decision of the deciding act, stated under an attribute."""

    attribute: Id
    decision: Literal["approved", "rejected"]


NodeAsk = NodeFactAsk | NodeApprovalAsk


@dataclass(frozen=True)
class Beginning:
    """A structural node a command begins (`node::link::Beginning`): its wall, transaction, position, first members, facts and kind."""

    wall: Id
    transaction: Id
    position: int
    members: tuple[AtomMember, ...]
    facts: tuple[NodeAsk, ...]
    kind: KindVersion


@dataclass(frozen=True)
class Links:
    """The membership part of a content (`Asked`): joins and leaves, and the nodes it begins."""

    steps: tuple[LinkStep, ...] = ()
    begun: tuple[Beginning, ...] = ()


@dataclass(frozen=True)
class GrantNode:
    """A grant node a command begins (`Content::grants`): the node, the operation it grants and its encoded scope bytes."""

    node: Id
    operation: Operation
    scope_bytes: bytes


@dataclass(frozen=True)
class Argument:
    """One argument of a call: the parameter's name and its value."""

    parameter: str
    value: FactValue


@dataclass(frozen=True)
class UnitHanded:
    """One existing unit handed to a call as the argument of a unit parameter."""

    parameter: str
    unit: Id


@dataclass(frozen=True)
class Call:
    """The call of an operation kind an act makes (`Naming`).

    The kind's name and the version in force, the one operation its claim is signed under (the kind's grant), each argument by its
    parameter's name and each existing unit handed to a unit parameter. The wall's writer expands the call from the kind it holds, so
    the act's transfers, starts and changes are the kind's own steps.
    """

    name: str
    version: int
    grant: Operation
    arguments: tuple[Argument, ...]
    units: tuple[UnitHanded, ...]


@dataclass(frozen=True)
class Content:
    """One content of an act: its transaction's id, its reason, and what it does."""

    transaction: Id
    reason: str
    transfers: tuple[Transfer, ...] = ()
    starts: tuple[Start, ...] = ()
    changes: tuple[Change, ...] = ()
    declarations: tuple[Declaration, ...] = ()
    keyings: tuple[Keying, ...] = ()
    action_facts: tuple[ActFactAsk, ...] = field(default=())
    """The facts the act's action states: the kind version an act that declares one or moves to one carries."""
    call: Call | None = None
    """The operation kind the act calls, or none: a call carries no other part, the writer expands it."""
    links: Links = field(default_factory=Links)
    """The joins, leaves and begun nodes (`Asked`)."""
    grants: tuple[GrantNode, ...] = ()
    """The grant nodes this content begins, each by the node it begins (`Content::grants`)."""


class NoSingleOperation(SregError):
    """The content does the work of no one operation or of several: an act is one operation."""

    def __init__(self, used_operations: list[Operation]) -> None:
        names = ", ".join(each.name for each in used_operations) if used_operations else "none"
        super().__init__(f"an act calls exactly one operation; this one uses {names}")
        self.used = used_operations


def used(content: Content) -> list[Operation]:
    """The unit primitives the content uses, derived from the content (`Content::used`)."""
    found: set[Operation] = set()
    if content.starts:
        found.add(Operation.START)
    for change in content.changes:
        for fact in change.facts:
            found.add(Operation.STATE if fact.stance == "assert" else Operation.RETRACT)
    if content.transfers:
        found.add(Operation.TRANSFER)
    if content.declarations:
        found.add(Operation.DECLARE)
    if any(each.attribute == carried.ACT for each in content.action_facts):
        found.add(Operation.DECLARE)
    for step in content.links.steps:
        found.add(Operation.JOIN if step.step == "join" else Operation.LEAVE)
    # A node a start's link expands to is the start's own; written here no start expands one, so every begun node is a join (`Content::used`).
    if content.links.begun:
        found.add(Operation.JOIN)
    for keying in content.keyings:
        match keying:
            case KeyBegun():
                found.add(Operation.BEGIN_KEY)
            case KeyEnded():
                found.add(Operation.END_KEY)
    # A call of an operation kind is the one operation its grant names (`Content::called`); the writer expands the rest.
    if content.call is not None:
        found.add(content.call.grant)
    return sorted(found)


def called(content: Content) -> Operation:
    """The one operation the content calls (`Content::called`)."""
    if content.grants:
        # A grant command calls Grant when it does nothing else: its grant nodes and, for each read grant, one record unit (`grant_call`).
        reads = sum(1 for grant in content.grants if grant.operation == Operation.READ)
        alone = (
            not content.changes
            and not content.transfers
            and not content.declarations
            and not content.keyings
            and not content.links.steps
            and len(content.starts) == reads
        )
        if not alone:
            raise NoSingleOperation(sorted(set(used(content)) | {Operation.GRANT}))
        return Operation.GRANT
    operations = used(content)
    if len(operations) != 1:
        raise NoSingleOperation(operations)
    return operations[0]


def _fact_fields(fact: FactAsk) -> list[Field]:
    return [f_id(fact.attribute), f_int(fact_type_number(fact.value)), f_bytes(encode_value(fact.value)), f_int(stance_number(fact.stance))]


def _act_fact_fields(fact: ActFactAsk) -> list[Field]:
    return [f_id(fact.attribute), f_int(fact_type_number(fact.value)), f_bytes(encode_value(fact.value))]


def _node_ask_fields(ask: NodeAsk) -> list[Field]:
    """A node's asked fact as fields of the command's hash (`Ask::fields`): its case, its attribute, its type's number and its value's bytes."""
    match ask:
        case NodeFactAsk(attribute, value):
            return [f_int(1), f_id(attribute), f_int(fact_type_number(value)), f_bytes(encode_value(value))]
        case NodeApprovalAsk(attribute, decision):
            decided = YesNoValue(decision == "approved")
            return [f_int(2), f_id(attribute), f_int(fact_type_number(decided)), f_bytes(encode_value(decided))]


def _step_number(step: LinkStepKind) -> int:
    return 1 if step == "join" else 2


def _links_fields(content: Content) -> list[Field]:
    """The links part of a command's hash (`Asked::fields`): the steps, then the begun nodes with their grants."""
    fields: list[Field] = [f_count(len(content.links.steps))]
    for step in content.links.steps:
        fields += [f_int(int(step.member.atom)), f_id(step.member.id), f_id(step.node), f_int(_step_number(step.step))]
    fields.append(f_count(len(content.links.begun)))
    for node in content.links.begun:
        identity = begun_node_id(node.wall, node.transaction, node.position)
        fields += [f_id(identity), f_count(len(node.facts))]
        for fact in node.facts:
            fields += _node_ask_fields(fact)
        fields.append(f_count(len(node.members)))
        for member in node.members:
            fields += [f_int(int(member.atom)), f_id(member.id)]
        grant = next((each for each in content.grants if each.node == identity), None)
        fields.append(f_absent() if grant is None else f_int(int(grant.operation)))
    return fields


def _grant_fields(content: Content) -> list[Field]:
    """The grants part of a command's hash (`Content::fields`): the count, then the scope bytes of each grant in node order."""
    ordered = sorted(content.grants, key=lambda grant: grant.node)
    fields: list[Field] = [f_count(len(ordered))]
    for grant in ordered:
        fields += [f_id(grant.node), f_bytes(grant.scope_bytes)]
    return fields


def _permit(allowed: bool) -> int:
    return 1 if allowed else 2


def command_hash(content: Content) -> bytes:
    """The hash of the whole command, in one fixed encoding (`Command::hash`): the leaf of every field but its trigger's own."""
    fields: list[Field] = [
        f_text(COMMAND_TAG),
        # The trigger's facts: none. Its kind: the generic one. The node's facts: none.
        f_count(0),
        f_absent(),
        f_count(0),
        f_id(content.transaction),
        f_text(content.reason),
        f_count(len(content.transfers)),
    ]
    for transfer in content.transfers:
        fields += [f_id(transfer.measure), f_int(transfer.amount), f_id(transfer.source), f_id(transfer.target)]
    fields.append(f_count(len(content.starts)))
    for start in content.starts:
        fields += [
            f_id(start.unit),
            f_int(_permit(start.sides.owe)),
            f_int(_permit(start.sides.hold)),
            f_text(start.kind.name),
            f_int(start.kind.version),
            f_absent(),
            f_absent(),
            f_count(len(start.facts)),
        ]
        for fact in start.facts:
            fields += _fact_fields(fact)
    fields.append(f_count(len(content.changes)))
    for change in content.changes:
        fields += [f_int(1), f_id(change.unit), f_count(len(change.facts))]
        for fact in change.facts:
            fields += _fact_fields(fact)
    fields.append(f_count(len(content.declarations)))
    for declaration in content.declarations:
        match declaration:
            case FactDeclared(declared):
                fields += [f_int(1), *declaration_fields(declared)]
            case MeasureDeclared(measure):
                fields += [f_int(2), f_id(measure)]
    # The endings: none.
    fields.append(f_count(0))
    fields.append(f_count(len(content.keyings)))
    for keying in content.keyings:
        match keying:
            case KeyBegun(origin, key_id, agent, public_bytes):
                fields += [f_int(1), f_id(origin), f_id(key_id), f_id(agent), f_bytes(public_bytes)]
            case KeyEnded(key):
                fields += [f_int(2), f_id(key)]
    fields.append(f_count(len(content.action_facts)))
    for action_fact in content.action_facts:
        fields += _act_fact_fields(action_fact)
    # The transaction's facts: none.
    fields.append(f_count(0))
    fields += _links_fields(content)
    fields += _grant_fields(content)
    fields += [
        # What the act is to its organization: an act of a created organization (case 1), no automation agent.
        f_int(1),
        f_absent(),
    ]
    # The call of an operation kind (`Naming::fields`): its name, version and grant, each argument, each unit handed; none is one absent field.
    if content.call is None:
        fields.append(f_absent())
    else:
        fields += [f_text(content.call.name), f_int(content.call.version), f_int(int(content.call.grant)), f_count(len(content.call.arguments))]
        for argument in content.call.arguments:
            fields += [f_text(argument.parameter), f_int(fact_type_number(argument.value)), f_bytes(encode_value(argument.value))]
        fields.append(f_count(len(content.call.units)))
        for handed in content.call.units:
            fields += [f_text(handed.parameter), f_id(handed.unit)]
    # The reads: none. The transaction's kind: the generic one.
    fields += [f_count(0), f_absent()]
    return leaf(Domain.COMMAND, fields)


def _put_fact(put: Put, fact: FactAsk) -> None:
    put.id(fact.attribute).number(fact_type_number(fact.value)).bytes(encode_value(fact.value)).number(stance_number(fact.stance))


def _put_member(put: Put, member: AtomMember) -> None:
    put.number(int(member.atom)).id(member.id)


def _put_node_ask(put: Put, ask: NodeAsk) -> None:
    match ask:
        case NodeFactAsk(attribute, value):
            put.number(1).id(attribute).number(fact_type_number(value)).bytes(encode_value(value))
        case NodeApprovalAsk(attribute, decision):
            put.number(2).id(attribute).number(1 if decision == "approved" else 2)


def _put_beginning(put: Put, node: Beginning) -> None:
    put.id(node.wall).id(node.transaction).count(node.position)
    put.count(len(node.members))
    for member in node.members:
        _put_member(put, member)
    put.count(len(node.facts))
    for fact in node.facts:
        _put_node_ask(put, fact)
    # The kind pinned at its version (`Pinned::put`): its name and version; the pinned form carries no modding case.
    put.text(node.kind.name).number(node.kind.version)


def _put_begun(put: Put, node: Beginning, grants: tuple[GrantNode, ...]) -> None:
    _put_beginning(put, node)
    identity = begun_node_id(node.wall, node.transaction, node.position)
    grant = next((each for each in grants if each.node == identity), None)
    if grant is None:
        put.number(1)
    else:
        # A grant node (`BegunCase::Granting`): its operation number and its encoded scope bytes with their count.
        put.number(2).number(int(grant.operation)).bytes(grant.scope_bytes)


def encode(content: Content, received: Received) -> bytes:
    """The bytes a signed command is stored as (`Command::encode`), which the front takes in base64."""
    put = Put()
    # The trigger: signed by an origin, the claim and its signature whole (case 1).
    put.number(1)
    put_received(put, received)
    # The trigger's facts: none; its kind: generic (case 1); the node's facts: none.
    put.count(0).number(1).count(0)
    put.id(content.transaction).text(content.reason)
    put.count(len(content.transfers))
    for transfer in content.transfers:
        put.id(transfer.measure).number(transfer.amount).id(transfer.source).id(transfer.target)
    put.count(len(content.starts))
    for start in content.starts:
        put.id(start.unit).number(_permit(start.sides.owe)).number(_permit(start.sides.hold))
        # What the unit is realized under: the kind's name and version, no mod (case 1).
        put.text(start.kind.name).number(start.kind.version).number(1)
        put.count(len(start.facts))
        for fact in start.facts:
            _put_fact(put, fact)
        put.id(start.state_attribute)
    put.count(len(content.changes))
    for change in content.changes:
        put.number(1).id(change.unit).count(len(change.facts))
        for fact in change.facts:
            _put_fact(put, fact)
    put.count(len(content.declarations))
    for declaration in content.declarations:
        match declaration:
            case FactDeclared(declared):
                put.number(1)
                put_declaration(put, declared)
            case MeasureDeclared(measure):
                put.number(2).id(measure)
    # The endings: none.
    put.count(0)
    put.count(len(content.keyings))
    for keying in content.keyings:
        match keying:
            case KeyBegun(origin, key_id, agent, public_bytes):
                put.number(1).id(origin).id(key_id).id(agent).raw(public_bytes)
            case KeyEnded(key):
                put.number(2).id(key)
    # The action's facts, each its attribute, its type's number and its bytes (`ActFacts::put`).
    put.count(len(content.action_facts))
    for action_fact in content.action_facts:
        put.id(action_fact.attribute).number(fact_type_number(action_fact.value)).bytes(encode_value(action_fact.value))
    # The transaction's facts: none. The links: each step, then each begun node with its grant. An act of a created organization (case 1).
    put.count(0)
    put.count(len(content.links.steps))
    for step in content.links.steps:
        _put_member(put, step.member)
        put.id(step.node).number(_step_number(step.step))
    put.count(len(content.links.begun))
    for node in content.links.begun:
        _put_begun(put, node, content.grants)
    put.number(1)
    # The call of an operation kind: none (generic, case 1) or one (case 2: its name, version, grant, each argument by parameter, type and
    # bytes, each unit handed by parameter and id); the reads: none; the transaction's kind: generic (case 1).
    if content.call is None:
        put.number(1)
    else:
        put.number(2).text(content.call.name).number(content.call.version).number(int(content.call.grant)).count(len(content.call.arguments))
        for argument in content.call.arguments:
            put.text(argument.parameter).number(fact_type_number(argument.value)).bytes(encode_value(argument.value))
        put.count(len(content.call.units))
        for handed in content.call.units:
            put.text(handed.parameter).id(handed.unit)
    put.count(0).number(1)
    return put.done()


@dataclass(frozen=True)
class SignedCommand:
    """A command made and signed: its bytes, the transaction it asks for and the operation it calls."""

    data: bytes
    transaction: Id
    operation: Operation


def sign_command(signer: Signer, content: Content, idempotency_key: str | None = None) -> SignedCommand:
    """The command `content` names, signed by `signer` over its hash, naming the action of the one operation it calls. With `idempotency_key`, the claim carries it as its custom key: a retry with the same key and the same command answers its recorded outcome."""
    claim = issue_id()
    operation = called(content)
    received = signer.prove_command_under(claim, command_hash(content), action_of(operation)) if idempotency_key is None else signer.prove_command_keyed(claim, command_hash(content), action_of(operation), idempotency_key)
    return SignedCommand(encode(content, received), content.transaction, operation)


def sign_command_under(signer: Signer, content: Content, claim: Id) -> SignedCommand:
    """The same command under the claim id `claim`: its id names when the claim was made, and is the claim's custom key."""
    operation = called(content)
    received = signer.prove_command_under(claim, command_hash(content), action_of(operation))
    return SignedCommand(encode(content, received), content.transaction, operation)


def empty_content_at(transaction: Id, reason: str) -> Content:
    """A content under the transaction id `transaction`, for `reason`, doing nothing yet."""
    return Content(transaction=transaction, reason=reason)


def empty_content(reason: str) -> Content:
    """A new content under a fresh transaction id, for `reason`, doing nothing yet."""
    return Content(transaction=issue_id(), reason=reason)
