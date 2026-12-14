"""Leaf (crates/base/src/leaf.rs): the one hash formula.

A leaf is the sha256 of its domain's tag, then each field as its tag and its bytes: fixed width for an id (16), a time or an integer
(8, big-endian), a leaf (32) and a flag (1); a length of 4 bytes, big-endian, before text and bytes.
"""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from enum import IntEnum

from .ids import Id, id_bytes
from .octets import i64, u32


class Domain(IntEnum):
    """The domains the SDK hashes in (crates/base/src/leaf.rs `Domain`)."""

    TRIGGER = 0x11
    ACTION = 0x12
    COMMAND = 0x14


@dataclass(frozen=True)
class IdField:
    identity: Id


@dataclass(frozen=True)
class TimeField:
    micros: int


@dataclass(frozen=True)
class LeafField:
    digest: bytes


@dataclass(frozen=True)
class IntField:
    number: int


@dataclass(frozen=True)
class FlagField:
    flag: bool


@dataclass(frozen=True)
class TextField:
    text: str


@dataclass(frozen=True)
class BytesField:
    content: bytes


@dataclass(frozen=True)
class AbsentField:
    pass


Field = IdField | TimeField | LeafField | IntField | FlagField | TextField | BytesField | AbsentField


def f_id(identity: Id) -> Field:
    return IdField(identity)


def f_time(micros: int) -> Field:
    return TimeField(micros)


def f_leaf(digest: bytes) -> Field:
    return LeafField(digest)


def f_int(number: int) -> Field:
    return IntField(number)


def f_count(length: int) -> Field:
    """The field that counts a list of `length` entries (`Field::count`)."""
    return IntField(length)


def f_flag(flag: bool) -> Field:
    return FlagField(flag)


def f_text(text: str) -> Field:
    return TextField(text)


def f_bytes(content: bytes) -> Field:
    return BytesField(content)


def f_absent() -> Field:
    return AbsentField()


def _sized(content: bytes) -> bytes:
    return u32(len(content)) + content


def _feed(each: Field) -> bytes:
    match each:
        case IdField(identity):
            return b"\x01" + id_bytes(identity)
        case TimeField(micros):
            return b"\x02" + i64(micros)
        case LeafField(digest):
            return b"\x03" + digest
        case IntField(number):
            return b"\x04" + i64(number)
        case FlagField(flag):
            return b"\x05" + (b"\x01" if flag else b"\x00")
        case TextField(text):
            return b"\x06" + _sized(text.encode("utf-8"))
        case BytesField(content):
            return b"\x07" + _sized(content)
        case AbsentField():
            return b"\x08"


def leaf(domain: Domain, fields: list[Field]) -> bytes:
    """The leaf of `fields` in `domain`: a sha256 digest made by the one formula."""
    return hashlib.sha256(bytes([domain]) + b"".join(_feed(each) for each in fields)).digest()
