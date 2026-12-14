"""A kind's unique facts (crates/front/src/unique.rs; design.md 4.3).

"The kind marks an attribute unique and the writer refuses two of its units that hold one value (JG1213)." A kind of the definitions file
writes `"unique": "exact"` or `"unique": "ignoring_case"` on a fact (crates/front/src/definitions.rs, commit 394e40c8): the fact is unique on
its own among its kind's units, compared as written. The front judges the word (JG1558) and the engine judges the values: a start or a
change that gives a unit a value another unit of the kind holds is refused JG1213, recorded, and never names a value. A key over several
facts and the holder's name are not built.
"""

from __future__ import annotations

from .base import SregError
from .definitions import Defined, DefinedFact, kind_of
from .errors import SregRefusal

FACT_VALUE_REPEATED = "JG1213"
"""The engine's code of a value another unit of the kind already holds (crates/unit/src/refusal.rs `FactValueRepeated`)."""

UNIQUE_FACT_UNLISTED = "JG1558"
"""The front's code of a kind's `unique` that names a fact the kind does not list, or its state."""

UNIQUE_FACT_REPEATED = "JG1559"
"""The front's code of a kind's `unique` that names one fact twice."""


def is_value_held(error: SregError) -> bool:
    """Whether `error` is the refusal of a value another unit of the kind holds."""
    return isinstance(error, SregRefusal) and error.code == FACT_VALUE_REPEATED


def is_unique_list_refused(error: SregError) -> bool:
    """Whether `error` is the front's refusal of a kind's `unique` list."""
    return isinstance(error, SregRefusal) and error.code in (UNIQUE_FACT_UNLISTED, UNIQUE_FACT_REPEATED)


def unique_facts_of(defined: Defined, kind: str) -> tuple[DefinedFact, ...]:
    """The facts of the kind `kind` that it marks unique, in the order the file lists them; none when the file holds no such kind."""
    held = kind_of(defined, kind)
    if held is None:
        return ()
    return tuple(fact for name in held.unique for fact in held.facts if fact.name == name)
