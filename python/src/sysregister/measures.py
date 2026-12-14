"""The measure id of a currency name (crates/front/src/names.rs `Names.measure`; ADR 0005 section 5; design.md section 5).

A currency is a measure. A developer writes a currency as `KRW` or `USD`; the engine holds a measure by its id. One name in one project is
one id, made by the engine's one derivation of an id from what it holds (`base::id::derived`) over the project's wall and the name, under a
seed of its own, so no measure's id is a fact's.
"""

from __future__ import annotations

from .base import SregError
from .ids import Id, id_at
from .leaf import Domain, f_id, f_text, leaf

_SEED = "measure name of a project"
LONGEST = 64

_CAPITAL = frozenset("ABCDEFGHIJKLMNOPQRSTUVWXYZ")
_REST = _CAPITAL | frozenset("0123456789_")


class MeasureNameMalformed(SregError):
    """A text that is no currency name."""

    def __init__(self, given: str) -> None:
        super().__init__(f"{given!r} is not a currency name: 1 to {LONGEST} characters of capital letters, digits and underscores, the first a letter")
        self.given = given


def is_measure_name(name: str) -> bool:
    """Whether `name` is a currency name: 1 to 64 characters, each a capital ASCII letter, a digit or an underscore, the first a letter."""
    return 1 <= len(name) <= LONGEST and name[0] in _CAPITAL and all(char in _REST for char in name)


def measure_of(project: Id, name: str) -> Id:
    """The measure id of the currency named `name` in the project whose wall is `project`: the same name always gives the same id."""
    if not is_measure_name(name):
        raise MeasureNameMalformed(name)
    seed = leaf(Domain.ACTION, [f_text(_SEED), f_id(project), f_text(name)])
    return id_at(0, seed[:10])
