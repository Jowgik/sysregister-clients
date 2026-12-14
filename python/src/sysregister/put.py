"""The one encoding of the engine's bytes (crates/base/src/codec.rs).

A whole number is its 8 bytes big-endian, a count its 8 bytes big-endian, an id its 16 bytes, a yes or no one byte, and a name or
bytes a count then the content. `Put` writes them in the order a stored command holds them.
"""

from __future__ import annotations

from .ids import Id, id_bytes

Octets = bytes
"""The type of bytes, named here because `Put.bytes` shadows the builtin inside the class."""
from .octets import i64, u64


class Put:
    def __init__(self) -> None:
        self._parts: list[Octets] = []

    def number(self, value: int) -> Put:
        """A whole number (i64)."""
        self._parts.append(i64(value))
        return self

    def count(self, value: int) -> Put:
        """A count of what follows (u64)."""
        self._parts.append(u64(value))
        return self

    def id(self, value: Id) -> Put:
        self._parts.append(id_bytes(value))
        return self

    def yes_no(self, value: bool) -> Put:
        self._parts.append(b"\x01" if value else b"\x00")
        return self

    def bytes(self, content: Octets) -> Put:
        """Bytes with their count."""
        self.count(len(content))
        self._parts.append(content)
        return self

    def text(self, value: str) -> Put:
        """A name, as its UTF-8 bytes with their count."""
        return self.bytes(value.encode("utf-8"))

    def raw(self, content: Octets) -> Put:
        """Bytes with no count: a fixed width the reader knows."""
        self._parts.append(content)
        return self

    def done(self) -> Octets:
        return b"".join(self._parts)
