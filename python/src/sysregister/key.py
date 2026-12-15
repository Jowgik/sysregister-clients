"""An origin's key (ADR 0005 section 4; crates/trigger/src/key.rs): an Ed25519 key (RFC 8032) held by its 32-byte seed.

The signature is deterministic (RFC 8032). The private half is never printed: `repr` shows none.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from .base import SregError
from .ids import Id

KEY_BYTES = 32


class SecretNotThirtyTwoBytes(SregError):
    """A secret that is not 32 bytes."""

    def __init__(self, length: int) -> None:
        super().__init__(f"a secret is {KEY_BYTES} bytes, not {length}")
        self.length = length


class OriginKey:
    """The private half of an origin's key."""

    __slots__ = ("_seed", "_private", "public_bytes")

    def __init__(self, seed: bytes) -> None:
        if len(seed) != KEY_BYTES:
            raise SecretNotThirtyTwoBytes(len(seed))
        self._seed = bytes(seed)
        self._private = Ed25519PrivateKey.from_private_bytes(seed)
        self.public_bytes: bytes = self._private.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)

    @staticmethod
    def generate() -> OriginKey:
        """A new key from the system's randomness."""
        return OriginKey(os.urandom(KEY_BYTES))

    def export_secret(self) -> bytes:
        """The secret's 32 bytes: for a key file's writer or an agent key return only."""
        return self._seed

    def sign(self, message: bytes) -> bytes:
        """The signature of a message under this key (RFC 8032): 64 bytes."""
        return self._private.sign(message)

    def __repr__(self) -> str:
        return "OriginKey(secret redacted)"


@dataclass(frozen=True)
class Place:
    """Where a key signs: the wall and the key's ids there. Each claim names the action of its own call."""

    organization: Id
    origin: Id
    key_id: Id
    agent: Id
