"""The units of a kind held to a query (crates/front/src/query.rs): a filter by fact name, an order by one fact and a page.

`db.kind("Car").list(where={"price": {"gte": 1000, "lt": 5000}, "color": "red"}, order={"price": "desc"}, limit=20, after=cursor)` builds the
query's exact JSON text here, each value typed by its fact's declaration; the front signs and reads that text, so the proof names this
query and no other.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Literal

from .base import SregError
from .body import print_body
from .declaration import limits_name
from .definitions import Defined, DefinedKind, kind_of
from .fields import Fields
from .ids import Id
from .leaf import Domain, f_id, f_int, f_text, leaf
from .named import FactInput, KindUnits, body_value_of, kind_units_of
from .wire import READ_TAG, Asked

MOST_PER_PAGE = 100
"""The most units one page holds (`MOST` in crates/front/src/query.rs)."""

QUERY = "query"
"""The query pair that carries the query's JSON, after the kind's."""

Range = Mapping[str, FactInput]
"""A bound on a fact: `gt`, `gte`, `lt` or `lte`, each a value of the fact's type; a range is only for number, amount and time facts."""

Condition = FactInput | Range
"""What a fact must hold: a value it equals, or a range it lies in."""

Order = Literal["asc", "desc"]

_BOUNDS = ("gt", "gte", "lt", "lte")


class QueryFactNotInKind(SregError):
    """The query names a fact the kind's definitions do not list."""

    def __init__(self, kind: str, fact: str) -> None:
        super().__init__(f"the kind {kind} lists no fact {fact} in the definitions the client holds")
        self.kind = kind
        self.fact = fact


class QueryFactSensitive(SregError):
    """The query names a sensitive fact: its value is ciphertext, so it is never filtered or ordered by."""

    def __init__(self, kind: str, fact: str) -> None:
        super().__init__(f"the fact {fact} of {kind} is sensitive and is never filtered or ordered by")
        self.kind = kind
        self.fact = fact


class QueryOrderNotOne(SregError):
    """The query orders by more than one fact."""

    def __init__(self, facts: list[str]) -> None:
        super().__init__(f"a query orders by one fact, and {len(facts)} were named")
        self.facts = facts


class QueryLimitOutside(SregError):
    """The page's limit is not a whole number from 1 to the most a page holds."""

    def __init__(self, limit: int) -> None:
        super().__init__(f"the limit {limit} is not a whole number from 1 to {MOST_PER_PAGE}")
        self.limit = limit


@dataclass(frozen=True)
class Page(KindUnits):
    """One page: the units, and the cursor to send as `after` for the next page, none on the last."""

    next: str | None


def _declared(kind: DefinedKind | None, kind_name: str, name: str) -> str | None:
    """The declared type of the fact `name` of the kind, none when the client holds no definitions of the kind."""
    if kind is None:
        return None
    for each in kind.facts:
        if each.name == name:
            if each.sensitive:
                raise QueryFactSensitive(kind_name, name)
            return limits_name(each.declaration.limits)
    raise QueryFactNotInKind(kind_name, name)


def query_text(
    project: Id,
    kind_name: str,
    defined: Defined | None,
    where: Mapping[str, Condition] | None = None,
    order: Mapping[str, Order] | None = None,
    limit: int | None = None,
    after: str | None = None,
) -> str:
    """The query's exact JSON text for `kind_name` in `project`: every value typed by its fact's declaration when the client holds the definitions."""
    kind = None if defined is None else kind_of(defined, kind_name)
    conditions: list[dict[str, object]] = []
    for name, given in (where or {}).items():
        declared = _declared(kind, kind_name, name)
        if isinstance(given, Mapping):
            for op in _BOUNDS:
                if op in given:
                    conditions.append({"fact": name, "op": op, "value": body_value_of(name, given[op], declared)})
        else:
            conditions.append({"fact": name, "op": "eq", "value": body_value_of(name, given, declared)})
    body: dict[str, object] = {"project": project, "where": conditions}
    ordered = list((order or {}).items())
    if len(ordered) > 1:
        raise QueryOrderNotOne([name for name, _way in ordered])
    if ordered:
        name, way = ordered[0]
        _declared(kind, kind_name, name)
        body["order"] = {"fact": name, "desc": way == "desc"}
    if limit is not None:
        if isinstance(limit, bool) or not 1 <= limit <= MOST_PER_PAGE:
            raise QueryLimitOutside(limit)
        body["limit"] = limit
    if after is not None:
        body["after"] = after
    return print_body(body)


def query_hash(wall: Id, kind: str, text: str) -> bytes:
    """The hash the proof of a read of a kind's units held to a query signs: the wall, the kind's name and the query's exact text (`Asked::Query.listing`)."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(Asked.QUERY)), f_id(wall), f_text(kind), f_text(text)])


def page_of(fields: Fields) -> Page:
    """The page the front answered."""
    units = kind_units_of(fields)
    cursor = fields.text("next")
    return Page(units.kind, units.units, None if cursor == "" else cursor)
