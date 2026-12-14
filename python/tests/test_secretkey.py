"""The secret key (ADR 0005 section 4): `sreg_secret_` (the older `jk_secret_` too) and the base64url, without padding, of 80 bytes; refused by a named error otherwise, never shown."""

from __future__ import annotations

import base64

import pytest

from sysregister.ids import Id, id_bytes, issue_id
from sysregister.secretkey import SECRET_KEY_VARIABLE, SECRET_PREFIX, SecretKey, SecretKeyAbsent, SecretKeyUnreadable

SEED = bytes(range(32))


def secret_text(seed: bytes, wall: Id, origin: Id, key_id: Id) -> str:
    content = seed + id_bytes(wall) + id_bytes(origin) + id_bytes(key_id)
    return SECRET_PREFIX + base64.urlsafe_b64encode(content).decode("ascii").rstrip("=")


def test_a_secret_is_read_as_its_seed_its_wall_its_origin_and_its_key_id() -> None:
    wall, origin, key_id = issue_id(), issue_id(), issue_id()
    secret = SecretKey.parse(secret_text(SEED, wall, origin, key_id))
    assert (secret.wall, secret.origin, secret.key_id) == (wall, origin, key_id)
    assert len(secret.key.public_bytes) == 32
    assert secret.key.public_bytes == SecretKey.parse(secret_text(SEED, wall, origin, key_id)).key.public_bytes


def test_a_text_that_is_not_the_secrets_form_is_refused_and_the_error_never_holds_the_text() -> None:
    wall, origin, key_id = issue_id(), issue_id(), issue_id()
    good = secret_text(SEED, wall, origin, key_id)
    short = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(wall) + id_bytes(origin) + id_bytes(key_id)[:15]).decode("ascii").rstrip("=")
    long = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(wall) + id_bytes(origin) + id_bytes(key_id) + b"\x00").decode("ascii").rstrip("=")
    not_ids = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + bytes(48)).decode("ascii").rstrip("=")
    padded = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(wall) + id_bytes(origin) + id_bytes(key_id)).decode("ascii") + "="
    refused = [
        "",
        "jk_secret_",
        good[len(SECRET_PREFIX) :],
        good.replace(SECRET_PREFIX, "jk_public_", 1),
        good + " ",
        good[:-1],
        good + "A",
        short,
        long,
        not_ids,
        padded,
        SECRET_PREFIX + good[len(SECRET_PREFIX) :].replace("-", "+").replace("_", "/") + "+",
    ]
    for text in refused:
        with pytest.raises(SecretKeyUnreadable) as failure:
            SecretKey.parse(text)
        assert text[len(SECRET_PREFIX) :] == "" or text[len(SECRET_PREFIX) :] not in str(failure.value), "the error holds no part of the key"


def test_the_last_base64_group_must_be_the_canonical_text_of_its_bytes() -> None:
    wall, origin, key_id = issue_id(), issue_id(), issue_id()
    good = secret_text(SEED, wall, origin, key_id)
    # 80 bytes end in two bytes of the last group: its final character carries 2 bits that must be zero.
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    last = alphabet.index(good[-1])
    tampered = good[:-1] + alphabet[last | 1]
    assert tampered != good
    with pytest.raises(SecretKeyUnreadable):
        SecretKey.parse(tampered)


def test_a_secret_is_never_shown() -> None:
    text = secret_text(SEED, issue_id(), issue_id(), issue_id())
    secret = SecretKey.parse(text)
    assert "redacted" in repr(secret) and text not in repr(secret) and "redacted" in repr(secret.key)
    assert text[len(SECRET_PREFIX) :] not in str(secret.wall)


def test_the_variable_that_holds_the_key_is_read_and_an_absent_one_is_its_own_error() -> None:
    text = secret_text(SEED, issue_id(), issue_id(), issue_id())
    assert SecretKey.in_environment({SECRET_KEY_VARIABLE: text}).key_id == SecretKey.parse(text).key_id
    for variables in ({}, {SECRET_KEY_VARIABLE: ""}):
        with pytest.raises(SecretKeyAbsent):
            SecretKey.in_environment(variables)
