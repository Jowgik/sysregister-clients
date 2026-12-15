"""Outside JSON enters through one reader: a text is parsed into `Json`, and every field a route's answer must hold is read by name.

A missing or mistyped field is a `WireError` naming it: no default stands for an absent field.
"""

from __future__ import annotations

import json
from typing import TypeAlias

from .errors import WireError

Json: TypeAlias = "None | bool | int | float | str | list[Json] | dict[str, Json]"


def parse_json(text: str) -> Json:
    """The JSON a text holds."""
    try:
        parsed: Json = json.loads(text)
    except ValueError as failure:
        raise WireError("the reply", f"not JSON ({failure}): {text[:200]!r}") from failure
    return parsed


class Fields:
    """A JSON object whose fields are read by name."""

    def __init__(self, where: str, value: Json) -> None:
        if not isinstance(value, dict):
            raise WireError(where, "not a JSON object")
        self.where = where
        self._object: dict[str, Json] = value

    def has(self, name: str) -> bool:
        return name in self._object

    def to_json(self) -> Json:
        """The object as JSON."""
        return self._object

    def names(self) -> list[str]:
        return list(self._object)

    def _get(self, name: str) -> Json:
        if name not in self._object:
            raise WireError(self.where, f"no field {name}")
        return self._object[name]

    def text(self, name: str) -> str:
        found = self._get(name)
        if not isinstance(found, str):
            raise WireError(self.where, f"field {name} is not text")
        return found

    def number(self, name: str) -> int:
        found = self._get(name)
        if isinstance(found, bool) or not isinstance(found, int):
            raise WireError(self.where, f"field {name} is not a whole number")
        return found

    def boolean(self, name: str) -> bool:
        found = self._get(name)
        if not isinstance(found, bool):
            raise WireError(self.where, f"field {name} is not a yes or no")
        return found

    def object(self, name: str) -> Fields:
        return Fields(f"{self.where}.{name}", self._get(name))

    def entries(self, name: str) -> list[Fields]:
        found = self._get(name)
        if not isinstance(found, list):
            raise WireError(self.where, f"field {name} is not a list")
        return [Fields(f"{self.where}.{name}[{at}]", each) for at, each in enumerate(found)]

    def texts(self, name: str) -> list[str]:
        """A list of texts: each element is text."""
        found = self._get(name)
        if not isinstance(found, list):
            raise WireError(self.where, f"field {name} is not a list")
        result: list[str] = []
        for at, each in enumerate(found):
            if not isinstance(each, str):
                raise WireError(f"{self.where}.{name}[{at}]", "not text")
            result.append(each)
        return result

    def is_null(self, name: str) -> bool:
        """The field is JSON null."""
        return self._get(name) is None
