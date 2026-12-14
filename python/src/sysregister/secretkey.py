"""The developer's secret key, behind one type (ADR 0005 section 4; crates/front/src/keys.rs `Secret`).

The front returns each environment's secret once, at a product's creation, and keeps only its public half. As text it is `sreg_secret_` (or the older `jk_secret_`)
then the base64url, without padding, of these 80 bytes in this order: the seed (32), the wall the key was made on (16), the origin (16)
and the key id (16). The agent is not in it: the front gives it with the key's place, which `Front.place` asks once.

The secret is never printed: no error here holds the text it was given, and the key's own `repr` shows none.
"""

from __future__ import annotations

import os
from collections.abc import Mapping

from .base import SregError
from .ids import Id, IdMalformed, id_from_bytes
from .key import KEY_BYTES, OriginKey
from .octets import Base64Malformed, from_base64url_unpadded

SECRET_PREFIX = "sreg_secret_"
"""What every secret starts with (crates/serve/src/keys.rs `SECRET_PREFIX`)."""

SECRET_PREFIX_BEFORE = "jk_secret_"
"""What secrets started with before 2026-12-14: read, never made."""
SECRET_KEY_VARIABLE = "SREG_SECRET_KEY"
_ID_BYTES = 16
_SECRET_BYTES = KEY_BYTES + 3 * _ID_BYTES


class SecretKeyUnreadable(SregError):
    """The key's text cannot be read as a secret key; the reason names the part, never the text."""

    def __init__(self, why: str) -> None:
        super().__init__(f"the secret key cannot be read: {why}")
        self.why = why


class SecretKeyAbsent(SregError):
    """The variable that holds the secret key is not set."""

    def __init__(self) -> None:
        super().__init__(f"{SECRET_KEY_VARIABLE} is not set: set it to the secret key the front returned when the product was created")


class SecretKey:
    """A secret key: the key itself, the wall it was made on (the product's project wall), its origin and its key id."""

    __slots__ = ("_key", "wall", "origin", "key_id")

    def __init__(self, key: OriginKey, wall: Id, origin: Id, key_id: Id) -> None:
        self._key = key
        self.wall = wall
        self.origin = origin
        self.key_id = key_id

    @staticmethod
    def parse(text: str) -> SecretKey:
        """The secret key `text` holds: `jk_secret_` and the base64url, without padding, of exactly 80 bytes whose last three groups of 16 are ids."""
        prefix = SECRET_PREFIX if text.startswith(SECRET_PREFIX) else SECRET_PREFIX_BEFORE if text.startswith(SECRET_PREFIX_BEFORE) else None
        if prefix is None:
            raise SecretKeyUnreadable(f"it does not start with {SECRET_PREFIX}")
        try:
            content = from_base64url_unpadded(text[len(prefix) :])
        except Base64Malformed as failure:
            raise SecretKeyUnreadable("what follows the prefix is not base64url without padding") from failure
        if len(content) != _SECRET_BYTES:
            raise SecretKeyUnreadable(f"it holds {len(content)} bytes, not {_SECRET_BYTES}")
        try:
            wall = id_from_bytes(content[KEY_BYTES : KEY_BYTES + _ID_BYTES])
            origin = id_from_bytes(content[KEY_BYTES + _ID_BYTES : KEY_BYTES + 2 * _ID_BYTES])
            key_id = id_from_bytes(content[KEY_BYTES + 2 * _ID_BYTES :])
        except IdMalformed as failure:
            raise SecretKeyUnreadable("the wall, the origin or the key id it holds is not an id") from failure
        return SecretKey(OriginKey(content[:KEY_BYTES]), wall, origin, key_id)

    @staticmethod
    def in_environment(variables: Mapping[str, str] | None = None) -> SecretKey:
        """The secret key the variable `SREG_SECRET_KEY` holds in `variables` (`os.environ` when none are given)."""
        held = os.environ if variables is None else variables
        text = held.get(SECRET_KEY_VARIABLE)
        if text is None or text == "":
            raise SecretKeyAbsent()
        return SecretKey.parse(text)

    @property
    def key(self) -> OriginKey:
        """The key that signs."""
        return self._key

    def __repr__(self) -> str:
        return "SecretKey(secret redacted)"
