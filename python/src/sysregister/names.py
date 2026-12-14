"""The attribute id of a fact name (crates/front/src/names.rs; ADR 0005 section 5).

A developer writes and reads facts by their names, the engine states them by attribute ids. One name in one project is one id, made by
the engine's one derivation of an id from what it holds (`base::id::derived`) over the project's wall and the name, so the same file
gives the same ids on every deploy and no table of names stands beside the record.
"""

from __future__ import annotations

from .base import SregError
from .ids import Id, id_at
from .leaf import Domain, f_id, f_text, leaf

_SEED = "fact name of a project"
LONGEST = 64

_LOWER = frozenset("abcdefghijklmnopqrstuvwxyz")
_REST = _LOWER | frozenset("0123456789_")


class FactNameMalformed(SregError):
    """A text that is no fact name."""

    def __init__(self, given: str) -> None:
        super().__init__(f"{given!r} is not a fact name: 1 to {LONGEST} characters of lowercase letters, digits and underscores, the first a letter")
        self.given = given


def is_fact_name(name: str) -> bool:
    """Whether `name` is a fact name: 1 to 64 characters, each a lowercase ASCII letter, a digit or an underscore, the first a letter."""
    return 1 <= len(name) <= LONGEST and name[0] in _LOWER and all(char in _REST for char in name)


def attribute_of(project: Id, name: str) -> Id:
    """The attribute id of the fact named `name` in the project whose wall is `project`: the same name always gives the same id."""
    if not is_fact_name(name):
        raise FactNameMalformed(name)
    seed = leaf(Domain.ACTION, [f_text(_SEED), f_id(project), f_text(name)])
    return id_at(0, seed[:10])
