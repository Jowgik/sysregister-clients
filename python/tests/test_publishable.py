"""The publishable key (crates/front/src/keys.rs `KeyKind`): the secret's 80-byte layout under its own prefix, never accepted as a secret."""

from __future__ import annotations

import base64

import pytest

from sysregister.ids import Id, id_bytes, issue_id
from sysregister.publishable import PUBLISHABLE_PREFIX, PublishableKey, PublishableKeyUnreadable
from sysregister.secretkey import SECRET_PREFIX, SecretKey, SecretKeyUnreadable

SEED = bytes(range(32))


def encoded(wall: Id, origin: Id, key_id: Id) -> str:
    content = SEED + id_bytes(wall) + id_bytes(origin) + id_bytes(key_id)
    return base64.urlsafe_b64encode(content).decode("ascii").rstrip("=")


def test_a_publishable_key_is_read_to_its_fields_as_a_secret_of_the_same_bytes_is() -> None:
    wall, origin, key_id = issue_id(), issue_id(), issue_id()
    browser = PublishableKey.parse(PUBLISHABLE_PREFIX + encoded(wall, origin, key_id))
    backend = SecretKey.parse(SECRET_PREFIX + encoded(wall, origin, key_id))
    assert (browser.wall, browser.origin, browser.key_id) == (wall, origin, key_id)
    assert browser.key.public_bytes == backend.key.public_bytes


def test_a_publishable_key_is_not_a_secret_and_a_secret_is_not_a_publishable_key() -> None:
    body = encoded(issue_id(), issue_id(), issue_id())
    with pytest.raises(SecretKeyUnreadable):
        SecretKey.parse(PUBLISHABLE_PREFIX + body)
    with pytest.raises(PublishableKeyUnreadable):
        PublishableKey.parse(SECRET_PREFIX + body)


def test_a_malformed_publishable_key_is_refused_and_the_error_holds_none_of_the_text() -> None:
    body = encoded(issue_id(), issue_id(), issue_id())
    for text in (PUBLISHABLE_PREFIX + body[1:], PUBLISHABLE_PREFIX + body + "A", PUBLISHABLE_PREFIX + "!" * 107, PUBLISHABLE_PREFIX, ""):
        with pytest.raises(PublishableKeyUnreadable) as refused:
            PublishableKey.parse(text)
        assert body not in str(refused.value)
        assert SECRET_PREFIX not in str(refused.value)


def test_a_publishable_key_shows_no_seed_when_it_is_printed() -> None:
    body = encoded(issue_id(), issue_id(), issue_id())
    key = PublishableKey.parse(PUBLISHABLE_PREFIX + body)
    assert body not in repr(key)
    assert "redacted" in repr(key)
