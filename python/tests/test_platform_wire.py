"""The wire of the platform routes: a platform request's hash, the routes, and the key file the `jowgik` command writes (crates/cli/src/key.rs)."""

from __future__ import annotations

import hashlib
import json
import struct

import pytest

from sysregister.ids import issue_id
from sysregister.key import OriginKey
from sysregister.keyfile import KeyFile, KeyFileUnreadable
from sysregister.octets import to_base64
from sysregister.wire import PLATFORM, PLATFORM_TAG, PRODUCT_LIVE, PRODUCT_MEMBERS, PRODUCTS, PRODUCTS_OF, WALLS, path_of, request_hash

SEED = bytes(range(1, 33))


def text_field(text: str) -> bytes:
    raw = text.encode("utf-8")
    return b"\x06" + struct.pack(">I", len(raw)) + raw


def test_a_platform_requests_hash_is_the_sha256_of_its_tag_method_target_and_body() -> None:
    target = "/v1/platform/products?organization=x"
    body = b'{"name":"Gate"}'
    by_hand = bytes([0x14]) + text_field(PLATFORM_TAG) + text_field("GET") + text_field(target) + b"\x07" + struct.pack(">I", len(body)) + body
    assert request_hash("GET", target, body) == hashlib.sha256(by_hand).digest()
    assert PLATFORM_TAG == "sysregister.front.platform.1"


def test_a_request_signed_for_one_method_target_or_body_is_no_request_for_another() -> None:
    made = request_hash("POST", "/v1/platform/developer", b"{}")
    assert made != request_hash("GET", "/v1/platform/developer", b"{}")
    assert made != request_hash("POST", "/v1/platform/products", b"{}")
    assert made != request_hash("POST", "/v1/platform/developer", b"{ }")


def test_the_platform_routes_are_the_fronts() -> None:
    assert (WALLS.method, WALLS.path) == ("POST", "/v1/walls")
    assert (PLATFORM.method, PLATFORM.path) == ("GET", "/v1/platform")
    assert (PRODUCTS.method, PRODUCTS.path) == ("POST", "/v1/platform/products")
    assert (PRODUCTS_OF.method, PRODUCTS_OF.path) == ("GET", "/v1/platform/products")
    product = issue_id()
    assert path_of(PRODUCT_MEMBERS, {"product": product}) == f"/v1/platform/products/{product}/members"
    assert path_of(PRODUCT_LIVE, {"product": product}) == f"/v1/platform/products/{product}/live"


def key_file_text(public: bytes | None = None, secret: bytes = SEED, placed: dict[str, dict[str, str]] | None = None) -> str:
    made = OriginKey(SEED)
    return json.dumps(
        {
            "secret": to_base64(secret),
            "public": to_base64(made.public_bytes if public is None else public),
            "origin": issue_id(),
            "id": issue_id(),
            "walls": {} if placed is None else placed,
        }
    )


def test_a_key_file_is_read_with_its_key_and_the_walls_it_is_placed_on() -> None:
    wall = issue_id()
    ids: dict[str, str] = {"origin": issue_id(), "id": issue_id(), "agent": issue_id(), "action": issue_id()}
    file = KeyFile.parse("portal", key_file_text(placed={str(wall): ids}))
    assert file.key.public_bytes == OriginKey(SEED).public_bytes
    place = file.place_on(wall)
    assert place is not None and place.agent == ids["agent"] and place.action == ids["action"]
    assert file.place_on(issue_id()) is None
    assert KeyFile.parse("portal", key_file_text()).places == ()


def test_a_key_file_whose_public_half_is_not_its_secrets_or_whose_secret_is_short_is_refused_without_showing_the_secret() -> None:
    with pytest.raises(KeyFileUnreadable, match="public half"):
        KeyFile.parse("portal", key_file_text(public=bytes(32)))
    with pytest.raises(KeyFileUnreadable, match="not 32"):
        KeyFile.parse("portal", key_file_text(secret=SEED[:16]))
    shown = repr(KeyFile.parse("portal", key_file_text()))
    assert to_base64(SEED) not in shown and "redacted" in shown
