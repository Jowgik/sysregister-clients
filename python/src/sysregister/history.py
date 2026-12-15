"""The answers of the history reads (crates/contract/src/answer.rs, crates/contract/src/anchored.rs, crates/serve/src/reading.rs).

`GET /v1/walls/{wall}/outcomes/{transaction}`, `GET /v1/walls/{wall}/replay`, `GET /v1/walls/{wall}/heads/{number}`,
`GET /v1/walls/{wall}/units/{unit}/versions` and `GET /v1/walls/{wall}/kinds/{kind}/declaring`, each read by its fields; a field
the answer lacks or types otherwise is a `WireError`.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from .errors import WireError, checked_code
from .fact import FactValue, Stance, decode_value, stance_of
from .fields import Fields, Json
from .ids import Id, parse_id
from .octets import from_base64

HASH_BYTES = 32
SIGNATURE_BYTES = 64


def _sized(fields: Fields, name: str, length: int) -> bytes:
    """Bytes of exactly `length` that an answer's field holds as base64."""
    content = from_base64(fields.text(name))
    if len(content) != length:
        raise WireError(fields.where, f"field {name} is {len(content)} bytes, not {length}")
    return content


@dataclass(frozen=True)
class TransactionOutcome:
    """`GET /v1/walls/{wall}/outcomes/{transaction}`: one transaction as the record holds it."""

    transaction: Id
    outcome: Literal["applied", "refused"]
    code: str | None
    reason: str
    time: int
    trigger: Id
    agent: Id
    action: Id


def outcome_of(fields: Fields) -> TransactionOutcome:
    """The outcome answer, its status either applied or refused and its code a JG code when not null."""
    said = fields.text("outcome")
    if said == "applied":
        outcome: Literal["applied", "refused"] = "applied"
    elif said == "refused":
        outcome = "refused"
    else:
        raise WireError(fields.where, f"outcome {said!r} is neither applied nor refused")
    code = None if fields.is_null("code") else checked_code(fields.text("code"), fields.where)
    return TransactionOutcome(
        transaction=parse_id(fields.text("transaction")),
        outcome=outcome,
        code=code,
        reason=fields.text("reason"),
        time=fields.number("time"),
        trigger=parse_id(fields.text("trigger")),
        agent=parse_id(fields.text("agent")),
        action=parse_id(fields.text("action")),
    )


@dataclass(frozen=True)
class Finding:
    """One difference a replay found between the stored record and the record run again."""

    act: Id
    sequence: int
    difference: Json


@dataclass(frozen=True)
class Replay:
    """`GET /v1/walls/{wall}/replay`: the wall run again, each difference named."""

    organization: Id
    acts: int
    findings: tuple[Finding, ...]


def replay_of(fields: Fields) -> Replay:
    """The replay answer: the wall, the acts run and each finding's act, sequence and difference."""
    return Replay(
        organization=parse_id(fields.text("wall")),
        acts=fields.number("acts"),
        findings=tuple(
            Finding(parse_id(each.text("act")), each.number("sequence"), each.object("difference").to_json())
            for each in fields.entries("findings")
        ),
    )


@dataclass(frozen=True)
class SignedHead:
    """`GET /v1/walls/{wall}/heads/{number}`: the head of the block of one commit, with the sealer's signature of it."""

    wall: Id
    number: int
    head: bytes
    """The head of the commit's block: 32 bytes."""
    signature: bytes
    """The sealer's Ed25519 signature over the head's message: 64 bytes."""


def signed_head_of(fields: Fields) -> SignedHead:
    """The signed head answer, its head 32 bytes and its signature 64."""
    return SignedHead(
        wall=parse_id(fields.text("wall")),
        number=fields.number("number"),
        head=_sized(fields, "head", HASH_BYTES),
        signature=_sized(fields, "signature", SIGNATURE_BYTES),
    )


@dataclass(frozen=True)
class VersionFact:
    """One fact a version of a unit states or takes back."""

    name: str | None
    attribute: Id
    line: int
    value_type: int
    value: FactValue
    stance: Stance


@dataclass(frozen=True)
class UnitVersion:
    """One version of a unit: its number, the transaction that made it, its time and the facts it stated."""

    version: int
    transaction: Id
    time: int
    facts: tuple[VersionFact, ...]


@dataclass(frozen=True)
class UnitVersions:
    """`GET /v1/walls/{wall}/units/{unit}/versions`: the unit, its kind and kind version, and every version it has had."""

    unit: Id
    kind: str
    kind_version: int
    versions: tuple[UnitVersion, ...]


def _version_fact_of(fields: Fields) -> VersionFact:
    value_type = fields.number("value_type")
    return VersionFact(
        name=None if fields.is_null("name") else fields.text("name"),
        attribute=parse_id(fields.text("attribute")),
        line=fields.number("line"),
        value_type=value_type,
        value=decode_value(value_type, from_base64(fields.text("value"))),
        stance=stance_of(fields.number("stance")),
    )


def unit_versions_of(fields: Fields) -> UnitVersions:
    """The versions answer, each fact's value decoded by its type and its name null when the form carries none."""
    return UnitVersions(
        unit=parse_id(fields.text("unit")),
        kind=fields.text("kind"),
        kind_version=fields.number("kind_version"),
        versions=tuple(
            UnitVersion(
                version=each.number("version"),
                transaction=parse_id(each.text("transaction")),
                time=each.number("time"),
                facts=tuple(_version_fact_of(fact) for fact in each.entries("facts")),
            )
            for each in fields.entries("versions")
        ),
    )


@dataclass(frozen=True)
class SealedFact:
    """One fact of a sealed action."""

    attribute: Id
    value_type: int
    value: bytes


@dataclass(frozen=True)
class SealedAction:
    """The action of a sealed act: its fields and facts, which its leaf covers."""

    id: Id
    trigger: Id
    node: Id
    time: int
    kind: str
    kind_version: int
    leaf: bytes
    facts: tuple[SealedFact, ...]


@dataclass(frozen=True)
class BlockEntry:
    """What a commit wrote in one table: how many leaves and their Merkle root."""

    table: str
    count: int
    root: bytes


@dataclass(frozen=True)
class SealedBlock:
    """The block of the commit: the seal of the act; previous is None for the wall's first block."""

    wall: Id
    sequence: int
    previous: bytes | None
    wall_root: bytes
    entries: tuple[BlockEntry, ...]
    head: bytes


@dataclass(frozen=True)
class LeafProof:
    """The proof of the action's leaf among the leaves the commit wrote in the actions table."""

    index: int
    size: int
    path: tuple[bytes, ...]


@dataclass(frozen=True)
class KindDeclaring:
    """`GET /v1/walls/{wall}/kinds/{kind}/declaring`: the act that carried the kind in force, as the wall sealed it."""

    wall: Id
    kind: str
    version: int
    transaction: Id
    action: SealedAction
    block: SealedBlock
    proof: LeafProof
    signature: bytes
    encoded: bytes


def _sealed_action_of(fields: Fields) -> SealedAction:
    return SealedAction(
        id=parse_id(fields.text("id")),
        trigger=parse_id(fields.text("trigger")),
        node=parse_id(fields.text("node")),
        time=fields.number("time"),
        kind=fields.text("kind"),
        kind_version=fields.number("kind_version"),
        leaf=_sized(fields, "leaf", HASH_BYTES),
        facts=tuple(
            SealedFact(parse_id(fact.text("attribute")), fact.number("value_type"), from_base64(fact.text("value")))
            for fact in fields.entries("facts")
        ),
    )


def _entry_of(fields: Fields) -> BlockEntry:
    return BlockEntry(fields.text("table"), fields.number("count"), _sized(fields, "root", HASH_BYTES))


def _sealed_block_of(fields: Fields) -> SealedBlock:
    return SealedBlock(
        wall=parse_id(fields.text("wall")),
        sequence=fields.number("sequence"),
        previous=_sized(fields, "previous", HASH_BYTES) if fields.has("previous") else None,
        wall_root=_sized(fields, "wall_root", HASH_BYTES),
        entries=tuple(_entry_of(entry) for entry in fields.entries("entries")),
        head=_sized(fields, "head", HASH_BYTES),
    )


def _leaf_proof_of(fields: Fields) -> LeafProof:
    path: list[bytes] = []
    for sibling in fields.texts("path"):
        content = from_base64(sibling)
        if len(content) != HASH_BYTES:
            raise WireError(fields.where, f"a sibling of path is {len(content)} bytes, not {HASH_BYTES}")
        path.append(content)
    return LeafProof(fields.number("index"), fields.number("size"), tuple(path))


def kind_declaring_of(fields: Fields) -> KindDeclaring:
    """The declaring answer: the action, the block, the proof of the action's leaf, the signature and the sealed act's bytes."""
    return KindDeclaring(
        wall=parse_id(fields.text("wall")),
        kind=fields.text("kind"),
        version=fields.number("version"),
        transaction=parse_id(fields.text("transaction")),
        action=_sealed_action_of(fields.object("action")),
        block=_sealed_block_of(fields.object("block")),
        proof=_leaf_proof_of(fields.object("proof")),
        signature=_sized(fields, "signature", SIGNATURE_BYTES),
        encoded=from_base64(fields.text("encoded")),
    )
