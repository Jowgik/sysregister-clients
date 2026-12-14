"""The one place bytes are made and read (crates/base/src/codec.rs): whole numbers are big-endian, as the engine writes them."""

from __future__ import annotations

import base64
import binascii
import struct

from .base import SregError

I64_LEAST = -(2**63)
I64_MOST = 2**63 - 1
U64_MOST = 2**64 - 1
U32_MOST = 2**32 - 1

_HEX_DIGITS = frozenset("0123456789abcdefABCDEF")
_BASE64_ALPHABET = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/")


class NumberOutOfRange(SregError):
    """A number does not fit the width the engine stores it in."""

    def __init__(self, number: int, width: str) -> None:
        super().__init__(f"{number} does not fit {width}")
        self.number = number
        self.width = width


class Base64Malformed(SregError):
    """Text that is not base64 (RFC 4648, with padding)."""

    def __init__(self, text: str) -> None:
        super().__init__(f"{text[:40]!r} is not base64")
        self.text = text


class HexMalformed(SregError):
    """Text that is not whole hexadecimal bytes."""

    def __init__(self, text: str) -> None:
        super().__init__(f"{text[:40]!r} is not hexadecimal bytes")
        self.text = text


def i64(value: int) -> bytes:
    """A whole number as its 8 bytes, big-endian two's complement."""
    if value < I64_LEAST or value > I64_MOST:
        raise NumberOutOfRange(value, "i64")
    return struct.pack(">q", value)


def u64(value: int) -> bytes:
    """A count as its 8 bytes, big-endian."""
    if value < 0 or value > U64_MOST:
        raise NumberOutOfRange(value, "u64")
    return struct.pack(">Q", value)


def u32(value: int) -> bytes:
    """A length as 4 bytes, big-endian."""
    if value < 0 or value > U32_MOST:
        raise NumberOutOfRange(value, "u32")
    return struct.pack(">I", value)


def read_i64(content: bytes, at: int) -> int:
    """The i64 held at `at`."""
    result: int = struct.unpack_from(">q", content, at)[0]
    return result


def to_hex(content: bytes) -> str:
    return content.hex()


def from_hex(text: str) -> bytes:
    if len(text) % 2 != 0 or not all(char in _HEX_DIGITS for char in text):
        raise HexMalformed(text)
    return bytes.fromhex(text)


def to_base64(content: bytes) -> str:
    return base64.b64encode(content).decode("ascii")


def from_base64(text: str) -> bytes:
    """Bytes from standard base64 with padding; any other text is refused."""
    body = text.rstrip("=")
    if len(text) % 4 != 0 or len(text) - len(body) > 2 or not all(char in _BASE64_ALPHABET for char in body):
        raise Base64Malformed(text)
    try:
        return base64.b64decode(text, validate=True)
    except binascii.Error as failure:
        raise Base64Malformed(text) from failure


def from_base64url_unpadded(text: str) -> bytes:
    """Bytes from base64url without padding (the secret key's text); anything else is refused."""
    alphabet = _BASE64_ALPHABET - {"+", "/"} | {"-", "_"}
    if not all(char in alphabet for char in text) or len(text) % 4 == 1:
        raise Base64Malformed(text)
    padded = text + "=" * (-len(text) % 4)
    try:
        content = base64.urlsafe_b64decode(padded)
    except binascii.Error as failure:
        raise Base64Malformed(text) from failure
    # The engine refuses non-zero trailing bits: only the canonical text of the bytes is read.
    if base64.urlsafe_b64encode(content).decode("ascii").rstrip("=") != text:
        raise Base64Malformed(text)
    return content
