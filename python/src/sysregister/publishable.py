"""The publishable key, the key a browser holds (ADR 0005 section 4; crates/front/src/keys.rs `KeyKind`).

The front makes one per environment beside the secret and shows it once in the product's creation. It has the secret's layout under its own
prefix: `jk_publishable_` then the base64url, without padding, of the same 80 bytes. The one parser of that layout is the secret's, so the
layout is held once. It is not a secret key and signs as no developer: no wall holds it until the founder rules the grants it carries
(design.md 4.5), so the engine refuses every act and read it signs with its own code. Its text is never kept and its `repr` shows none.
"""

from __future__ import annotations

from .ids import Id
from .key import OriginKey
from .secretkey import SECRET_PREFIX, SecretKey, SecretKeyUnreadable

PUBLISHABLE_PREFIX = "sreg_pub_"

PUBLISHABLE_PREFIX_BEFORE = "jk_publishable_"


class PublishableKeyUnreadable(SecretKeyUnreadable):
    """The key's text cannot be read as a publishable key; the reason names the part, never the text."""

    def __init__(self, why: str) -> None:
        super().__init__(why)
        self.args = (f"the publishable key cannot be read: {why}",)


class PublishableKey:
    """A publishable key: the key itself, the wall it was made on (the product's project wall), its origin and its key id."""

    __slots__ = ("_held",)

    def __init__(self, held: SecretKey) -> None:
        self._held = held

    @staticmethod
    def parse(text: str) -> PublishableKey:
        """The publishable key `text` holds: `sreg_pub_` (or the older `jk_publishable_`) and the layout of a secret, and no secret's text."""
        prefix = PUBLISHABLE_PREFIX if text.startswith(PUBLISHABLE_PREFIX) else PUBLISHABLE_PREFIX_BEFORE if text.startswith(PUBLISHABLE_PREFIX_BEFORE) else None
        if prefix is None:
            raise PublishableKeyUnreadable(f"it does not start with {PUBLISHABLE_PREFIX}")
        try:
            return PublishableKey(SecretKey.parse(SECRET_PREFIX + text[len(prefix) :]))
        except SecretKeyUnreadable as failure:
            raise PublishableKeyUnreadable(failure.why) from failure

    @property
    def wall(self) -> Id:
        """The wall the key was made on: the product's project wall."""
        return self._held.wall

    @property
    def origin(self) -> Id:
        """The origin the key signs for."""
        return self._held.origin

    @property
    def key_id(self) -> Id:
        """The key's id."""
        return self._held.key_id

    @property
    def key(self) -> OriginKey:
        """The key that signs."""
        return self._held.key

    def __repr__(self) -> str:
        return "PublishableKey(redacted)"
