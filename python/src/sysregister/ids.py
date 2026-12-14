"""An id is a uuid version 7 (crates/base/src/id.rs): lower-case hyphenated text, never any other uuid."""

from __future__ import annotations

import os
import time
from typing import NewType

from .base import SregError
from .octets import from_hex, to_hex

Id = NewType("Id", str)
"""A uuid version 7 as lower-case hyphenated text. Made only by `parse_id`, `issue_id`, `id_at` and `id_from_bytes`."""

_HEX = "0123456789abcdef"
_DASHES = (8, 13, 18, 23)
_MILLIS_MOST = 0xFFFF_FFFF_FFFF


class IdMalformed(SregError):
    """Text or bytes that are no id, with the reason."""

    def __init__(self, text: str, why: str) -> None:
        super().__init__(f"the id {text!r} is refused: {why}")
        self.text = text
        self.why = why


def parse_id(text: str) -> Id:
    """Outside text naming an id: refused unless a uuid of version 7 and variant RFC 4122."""
    lower = text.lower()
    if len(lower) != 36:
        raise IdMalformed(text, "not a uuid")
    for at, char in enumerate(lower):
        if at in _DASHES:
            if char != "-":
                raise IdMalformed(text, "not a uuid")
        elif char not in _HEX:
            raise IdMalformed(text, "not a uuid")
    if lower[14] != "7" or lower[19] not in "89ab":
        raise IdMalformed(text, "not version 7 of RFC 9562")
    return Id(lower)


def id_bytes(identity: Id) -> bytes:
    """The sixteen bytes of an id."""
    return from_hex(identity.replace("-", ""))


def id_from_bytes(content: bytes) -> Id:
    """The id sixteen bytes hold: refused unless version 7."""
    if len(content) != 16:
        raise IdMalformed(to_hex(content), "not a uuid")
    hexed = to_hex(content)
    return parse_id(f"{hexed[:8]}-{hexed[8:12]}-{hexed[12:16]}-{hexed[16:20]}-{hexed[20:]}")


def id_at(millis: int, random: bytes) -> Id:
    """The id the ten bytes `random` give at `millis`, as the uuid crate's `Builder::from_unix_timestamp_millis` lays it out."""
    if len(random) != 10 or millis < 0 or millis > _MILLIS_MOST:
        raise IdMalformed(to_hex(random), "not a uuid")
    out = bytearray(16)
    out[0:6] = millis.to_bytes(6, "big")
    out[6] = 0x70 | (random[0] & 0x0F)
    out[7] = random[1]
    out[8] = (random[2] & 0x3F) | 0x80
    out[9:16] = random[3:10]
    return id_from_bytes(bytes(out))


def issue_id() -> Id:
    """A new id, made now from the system's randomness."""
    return id_at(time.time_ns() // 1_000_000, os.urandom(10))


def id_micros(identity: Id) -> int:
    """The time an id's time field holds, in microseconds."""
    return int.from_bytes(id_bytes(identity)[:6], "big") * 1000
