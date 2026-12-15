"""The proof of origin (crates/trigger/src/claim.rs; ADR 0005 section 5).

A claim names its organization (the engine's wall), id, origin, agent and action, the hash of what it asks and its custom key; the
origin signs the leaf of a fixed list of every field of the claim and the key that signs it, with Ed25519 over the 32 bytes of that
leaf. The claim holds no time of its own: the front reads its time from its id.
"""

from __future__ import annotations

from dataclasses import dataclass

from .ids import Id, issue_id
from .key import OriginKey, Place
from .leaf import Domain, Field, f_absent, f_id, f_leaf, f_text, leaf
from .put import Put

MESSAGE_TAG = "sysregister.trigger.proof.3"


@dataclass(frozen=True)
class NoCustomKey:
    """The act has no custom key."""


@dataclass(frozen=True)
class CustomKey:
    """The origin's own key for one act, so a retry with it is the same trigger."""

    text: str


Custom = NoCustomKey | CustomKey


@dataclass(frozen=True)
class Claim:
    organization: Id
    id: Id
    origin: Id
    agent: Id
    action: Id
    payload: bytes
    """The hash of what the claim asks: 32 bytes."""
    custom: Custom


@dataclass(frozen=True)
class Received:
    """A claim and its proof: the key that made it and the 64-byte Ed25519 signature."""

    claim: Claim
    key: Id
    signature: bytes


def _custom_field(custom: Custom) -> Field:
    match custom:
        case NoCustomKey():
            return f_absent()
        case CustomKey(text):
            return f_text(text)


def message(claim: Claim, key: Id) -> bytes:
    """The leaf of every field of the claim and the key that signs it: the message the proof is over."""
    return leaf(
        Domain.TRIGGER,
        [
            f_text(MESSAGE_TAG),
            f_id(claim.organization),
            f_id(claim.id),
            f_id(claim.origin),
            f_id(key),
            f_id(claim.agent),
            f_id(claim.action),
            f_leaf(claim.payload),
            _custom_field(claim.custom),
        ],
    )


def sign_claim(key: OriginKey, key_id: Id, claim: Claim) -> Received:
    """The origin signs its claim with one of its keys."""
    return Received(claim, key_id, key.sign(message(claim, key_id)))


def put_received(put: Put, received: Received) -> None:
    """A claim delivered with its proof, as a stored command holds it."""
    claim = received.claim
    put.id(claim.organization).id(claim.id).id(claim.origin).id(claim.agent).id(claim.action).raw(claim.payload)
    match claim.custom:
        case NoCustomKey():
            put.number(1)
        case CustomKey(text):
            put.number(2).text(text)
    put.id(received.key).raw(received.signature)


class Signer:
    """A key's signing side on one wall: the key, and the place whose ids its claims name."""

    __slots__ = ("key", "place")

    def __init__(self, key: OriginKey, place: Place) -> None:
        self.key = key
        self.place = place

    def proof(self, payload: bytes) -> Received:
        """The proof of a read or a platform request over `payload`: a fresh action id and a claim id issued now."""
        return self.proof_of_claim(issue_id(), issue_id(), payload)

    def proof_of_claim(self, claim_id: Id, action: Id, payload: bytes) -> Received:
        """The same proof under the claim id `claim_id` and the action `action`: the same input signs the same bytes."""
        place = self.place
        claim = Claim(place.organization, claim_id, place.origin, place.agent, action, payload, NoCustomKey())
        return sign_claim(self.key, place.key_id, claim)

    def prove_command(self, payload: bytes, action: Id) -> Received:
        """The proof of a command: its hash, the action of the one operation it calls, and a claim id issued now as the custom key."""
        return self.prove_command_under(issue_id(), payload, action)

    def prove_command_under(self, claim_id: Id, payload: bytes, action: Id) -> Received:
        """The same proof under the claim id `claim_id`, which is also its custom key."""
        return self.prove_command_keyed(claim_id, payload, action, claim_id)

    def prove_command_keyed(self, claim_id: Id, payload: bytes, action: Id, key: str) -> Received:
        """The proof of a command under the caller's custom key (its idempotency key): the claim id `claim_id` and the custom key `key`, so a retry with the same key and the same ask answers its recorded outcome."""
        place = self.place
        claim = Claim(place.organization, claim_id, place.origin, place.agent, action, payload, CustomKey(key))
        return sign_claim(self.key, place.key_id, claim)
