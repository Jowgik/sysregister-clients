"""A deploy's answer and the acts it asks the developer to sign (crates/front/src/deploy.rs; ADR 0005 section 5).

The front holds no developer's secret, so a deploy is a reconciliation the SDK drives: each call carries the file's text and the acts
signed so far, which the front applies in order, and its answer says what was applied, what the engine refused, which kinds wait for
the sealer and which acts are left to sign. Every alternative of the answer is a case of a type matched in full.
"""

from __future__ import annotations

from dataclasses import dataclass

from .carried import CarriedVersion, Declared, Moved, carried_facts
from .claim import Signer
from .command import Content, FactDeclared, SignedCommand, empty_content, sign_command
from .definitions import Defined, declaration_of
from .base import SregError
from .errors import WireError
from .fields import Fields
from .ids import Id, parse_id
from .octets import from_base64
from .wire import Target


@dataclass(frozen=True)
class AppliedAct:
    """An act of the deploy the front applied, with the wall it is of and the transaction that recorded it."""

    wall: Id
    transaction: Id


@dataclass(frozen=True)
class MoveRefused:
    """The act the engine refused: its code, the transaction that recorded it and, for a move, every unit and node that breaks the version."""

    wall: Id
    code: str
    transaction: Id
    units: tuple[Id, ...]


@dataclass(frozen=True)
class NoDeployRefusal:
    """The engine refused nothing in the call."""


DeployRefusal = NoDeployRefusal | MoveRefused


@dataclass(frozen=True)
class DeclareFacts:
    """An act that declares the facts of the file a wall does not hold."""

    wall: Id
    project: Id
    reason: str
    attributes: tuple[Id, ...]


@dataclass(frozen=True)
class DeclareKind:
    """The project's act that declares a kind version."""

    wall: Id
    project: Id
    reason: str
    kind: str
    version: int
    class_number: int
    body: bytes


@dataclass(frozen=True)
class Move:
    """The wall's act that moves to a kind version, carrying the project's sealed declaring act of it."""

    wall: Id
    project: Id
    reason: str
    kind: str
    version: int
    class_number: int
    body: bytes
    declaring: bytes


Step = DeclareFacts | DeclareKind | Move


@dataclass(frozen=True)
class DeployAnswer:
    """What the call applied, what the engine refused, which kinds wait for the sealer and what is left to sign."""

    project: Id
    wall: Id
    environment: Target
    applied: tuple[AppliedAct, ...]
    refusal: DeployRefusal
    sealing: tuple[str, ...]
    """Kinds whose declaring act the sealer has not signed yet: ask again shortly."""
    next: tuple[Step, ...]
    done: bool
    """True when the wall holds the file's version of every kind and nothing is left to sign."""


def _target_of(text: str, where: str) -> Target:
    match text:
        case "sandbox" | "production":
            return text
    raise WireError(where, f"environment {text!r} is neither sandbox nor production")


def _step_of(fields: Fields) -> Step:
    act = fields.text("act")
    wall, project, reason = parse_id(fields.text("wall")), parse_id(fields.text("project")), fields.text("reason")
    match act:
        case "declare_facts":
            return DeclareFacts(wall, project, reason, tuple(parse_id(each) for each in fields.texts("attributes")))
        case "declare_kind":
            return DeclareKind(wall, project, reason, fields.text("kind"), fields.number("version"), fields.number("class"), from_base64(fields.text("body")))
        case "move":
            return Move(
                wall,
                project,
                reason,
                fields.text("kind"),
                fields.number("version"),
                fields.number("class"),
                from_base64(fields.text("body")),
                from_base64(fields.text("declaring")),
            )
    raise WireError(fields.where, f"step {act!r} is none of declare_facts, declare_kind or move")


def _refusal_of(fields: Fields) -> MoveRefused:
    return MoveRefused(parse_id(fields.text("wall")), fields.text("code"), parse_id(fields.text("transaction")), tuple(parse_id(each) for each in fields.texts("units")))


def deploy_answer_of(fields: Fields) -> DeployAnswer:
    """The deploy's answer read by its fields: a field the contract names that is absent or of another type is a `WireError`."""
    return DeployAnswer(
        project=parse_id(fields.text("project")),
        wall=parse_id(fields.text("wall")),
        environment=_target_of(fields.text("environment"), fields.where),
        applied=tuple(AppliedAct(parse_id(each.text("wall")), parse_id(each.text("transaction"))) for each in fields.entries("applied")),
        refusal=_refusal_of(fields.object("refused")) if fields.has("refused") else NoDeployRefusal(),
        sealing=tuple(fields.texts("sealing")),
        next=tuple(_step_of(each) for each in fields.entries("next")),
        done=fields.boolean("done"),
    )


class StepAttributeUnknown(SregError):
    """A step names an attribute the definitions the deploy was asked of do not declare."""

    def __init__(self, attribute: Id) -> None:
        super().__init__(f"a deploy step asks to declare the attribute {attribute}, which the definitions do not declare")
        self.attribute = attribute


class StepWallForeign(SregError):
    """A step is for a wall that is neither the project nor the wall the deploy moves: it is not signed."""

    def __init__(self, wall: Id) -> None:
        super().__init__(f"a deploy step is for the wall {wall}, which is neither the project nor the wall the deploy moves")
        self.wall = wall


def step_command(step: Step, signer: Signer, defined: Defined) -> SignedCommand:
    """The act a step asks for, signed by `signer`, which signs for the step's wall (`StepAnswer::command`)."""
    content = empty_content(step.reason)
    match step:
        case DeclareFacts(_, _, _, attributes):
            declarations: list[FactDeclared] = []
            for attribute in attributes:
                declaration = declaration_of(defined, attribute)
                if declaration is None:
                    raise StepAttributeUnknown(attribute)
                declarations.append(FactDeclared(declaration))
            return sign_command(signer, Content(content.transaction, content.reason, declarations=tuple(declarations)))
        case DeclareKind(_, project, _, kind, version, class_number, body):
            facts = carried_facts(Declared(), CarriedVersion(project, kind, version, class_number, body))
            return sign_command(signer, Content(content.transaction, content.reason, action_facts=tuple(facts)))
        case Move(_, project, _, kind, version, class_number, body, declaring):
            facts = carried_facts(Moved(declaring), CarriedVersion(project, kind, version, class_number, body))
            return sign_command(signer, Content(content.transaction, content.reason, action_facts=tuple(facts)))
