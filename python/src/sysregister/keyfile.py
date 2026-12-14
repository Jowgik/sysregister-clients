"""A key file (ADR 0005 section 4), in the form the `jowgik` command writes (crates/cli/src/key.rs): the Ed25519 secret and public half in
base64, the origin and id the key was made with, and for each wall the key is placed on, the ids its claims name there.

The SDK reads the file's text; where the text lives is the caller's, so the SDK holds no file system. The secret is never printed: no error
here holds a part of the text, and `repr` shows none.
"""

from __future__ import annotations

from dataclasses import dataclass

from .base import SregError
from .fields import Fields, parse_json
from .ids import Id, parse_id
from .key import KEY_BYTES, OriginKey
from .octets import from_base64


class KeyFileUnreadable(SregError):
    """The text cannot be read as a key file; the reason names the part, never the text."""

    def __init__(self, source: str, why: str) -> None:
        super().__init__(f"the key file {source} cannot be read as a key file: {why}")
        self.source = source
        self.why = why


@dataclass(frozen=True)
class KeyFilePlace:
    """The ids a key's claims name on one wall, as the file holds them."""

    wall: Id
    origin: Id
    key_id: Id
    agent: Id
    action: Id


class KeyFile:
    """A key file read once: its key, the origin and id it was made with, and each wall it is placed on."""

    __slots__ = ("key", "origin", "id", "places")

    def __init__(self, key: OriginKey, origin: Id, key_id: Id, places: tuple[KeyFilePlace, ...]) -> None:
        self.key = key
        self.origin = origin
        self.id = key_id
        self.places = places

    @staticmethod
    def parse(source: str, text: str) -> KeyFile:
        """The key file `text` holds; `source` is what an error calls it."""
        held = Fields(source, parse_json(text))
        secret = from_base64(held.text("secret"))
        if len(secret) != KEY_BYTES:
            raise KeyFileUnreadable(source, f"its secret is {len(secret)} bytes, not {KEY_BYTES}")
        key = OriginKey(secret)
        if key.public_bytes != from_base64(held.text("public")):
            raise KeyFileUnreadable(source, "its public half is not its secret's")
        walls = held.object("walls")
        places: list[KeyFilePlace] = []
        for name in walls.names():
            ids = walls.object(name)
            places.append(
                KeyFilePlace(parse_id(name), parse_id(ids.text("origin")), parse_id(ids.text("id")), parse_id(ids.text("agent")), parse_id(ids.text("action")))
            )
        return KeyFile(key, parse_id(held.text("origin")), parse_id(held.text("id")), tuple(places))

    def place_on(self, wall: Id) -> KeyFilePlace | None:
        """The ids the key's claims name on `wall`, or None when the file does not place it there."""
        for each in self.places:
            if each.wall == wall:
                return each
        return None

    def __repr__(self) -> str:
        return "KeyFile(secret redacted)"
