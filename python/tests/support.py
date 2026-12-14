"""What the tests share: the engine's bytes folder from the environment, and a byte comparison that names where two byte strings differ."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import TypeAlias

Json: TypeAlias = "None | bool | int | float | str | list[Json] | dict[str, Json]"


def need(name: str) -> str:
    """The environment variable `name`; a run without it fails, naming the variable."""
    found = os.environ.get(name)
    if found is None or found == "":
        raise RuntimeError(f"{name} is not set: run these tests with the engine's fixture writers' folder in {name}")
    return found


def written(name: str) -> Json:
    """The JSON the engine's fixture writer wrote to `name` in JOWGIK_BYTES_DIR."""
    parsed: Json = json.loads(Path(need("JOWGIK_BYTES_DIR"), name).read_text(encoding="utf-8"))
    return parsed


def same_bytes(made: bytes, wanted: bytes, what: str) -> None:
    """Holds `made` equal to `wanted` byte for byte; a difference names the first byte at which they differ."""
    if made == wanted:
        return
    at = next((index for index, (one, other) in enumerate(zip(made, wanted)) if one != other), min(len(made), len(wanted)))
    low = max(0, at - 8)
    raise AssertionError(
        f"{what}: the SDK wrote {len(made)} bytes, the engine {len(wanted)}; first difference at byte {at}\n"
        f"SDK    {made[low : at + 24].hex()}\nengine {wanted[low : at + 24].hex()}"
    )
