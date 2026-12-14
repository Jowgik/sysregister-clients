#!/usr/bin/env python3
"""Generate a typed client for a product's kinds from its definitions file.

    python3 scripts/codegen.py --definitions defs.json --language py --out app/
    python3 scripts/codegen.py --definitions defs.json --language ts --out app/

One file per language is written: `sysregister_models.py` or `sysregister_models.ts`. It holds a model for every entity and agent kind, one typed
call for every operation kind, and a client whose start, change, list and get route to the SDK's by-name client. A membership kind gets
begin, join, leave and members in Python, whose client holds those calls. The generator reads the definitions text the front parses and
nothing else, so the deployed file stays the one home of a kind. No wire code, no signing and no SQL is written here.

This is a build tool (ban 15 allows Python for tooling). It is run by the two SDK test suites, which own it; the generated files belong
to the developer's app and are not committed to the engine's repository.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

MARK_TYPES = ("time", "amount", "yes_no", "text", "bytes", "number", "decimal")


class Unwritable(Exception):
    """The definitions hold a kind, a name or a fact the generator cannot write."""


def snake(name: str) -> str:
    """A kind or operation name as snake_case, by one pass of the characters (ban 4: no regular expressions)."""
    written: list[str] = []
    for at, word in enumerate(name):
        if word.isupper() and at > 0 and (not name[at - 1].isupper() or (at + 1 < len(name) and name[at + 1].islower())):
            written.append("_")
        written.append(word.lower())
    return "".join(written)


def camel(name: str) -> str:
    """A kind or operation name as camelCase, its first letter lowered and the rest kept."""
    if name == "":
        raise Unwritable("a kind has no name")
    return name[0].lower() + name[1:]


def quoted(text: str) -> str:
    """A string as both languages write it, JSON's escaping being the one both parse."""
    return json.dumps(text, ensure_ascii=False)


def whole(value: int) -> str:
    return str(value)


def only_of(limits: dict[str, object]) -> list[str] | None:
    """The values a text fact lists, or None when it takes any."""
    choices = limits.get("choices")
    if isinstance(choices, dict):
        values = choices.get("only")
        if not isinstance(values, list) or not all(isinstance(each, str) for each in values):
            raise Unwritable("a text fact's choices.only is a list of strings")
        return [str(each) for each in values]
    return None


def allowed_of(limits: dict[str, object]) -> str:
    low, high = int(limits["low"]), int(limits["high"])
    if (low, high) == (0, 0):
        return "no"
    if (low, high) == (1, 1):
        return "yes"
    if (low, high) == (0, 1):
        return "either"
    raise Unwritable("a yes or no is a span over no (0) and yes (1)")


def facts_of(kind: dict[str, object]) -> list[dict[str, object]]:
    facts = kind.get("facts")
    if not isinstance(facts, list):
        raise Unwritable(f"{kind.get('name')}: facts is a list")
    written: list[dict[str, object]] = []
    for each in facts:
        if not isinstance(each, dict):
            raise Unwritable(f"{kind.get('name')}: a fact is an object")
        written.append(each)
    return written


def model_kinds(data: dict[str, object]) -> list[dict[str, object]]:
    kinds = data.get("kinds")
    if not isinstance(kinds, list):
        raise Unwritable("the file holds no kinds list")
    kept: list[dict[str, object]] = []
    for each in kinds:
        if not isinstance(each, dict):
            raise Unwritable("a kind is an object")
        if each.get("atom") in ("entity", "agent"):
            kept.append(each)
    return kept


def operation_kinds(data: dict[str, object]) -> list[dict[str, object]]:
    kinds = data.get("kinds")
    if not isinstance(kinds, list):
        raise Unwritable("the file holds no kinds list")
    return [each for each in kinds if isinstance(each, dict) and isinstance(each.get("operation"), dict)]


def membership_kinds(data: dict[str, object]) -> list[dict[str, object]]:
    kinds = data.get("kinds")
    if not isinstance(kinds, list):
        raise Unwritable("the file holds no kinds list")
    return [each for each in kinds if isinstance(each, dict) and each.get("atom") == "membership"]


def python_type(limits: dict[str, object]) -> str:
    match limits.get("type"):
        case "amount" | "time" | "number":
            return "int"
        case "decimal" | "text":
            return "str"
        case "yes_no":
            return "bool"
        case "bytes":
            return "bytes"
    raise Unwritable(f"a fact type {limits.get('type')!r} is not one of the seven")


def python_inner(kind: dict[str, object], fact: dict[str, object]) -> str:
    limits = fact["limits"]
    if not isinstance(limits, dict):
        raise Unwritable("a fact's limits is an object")
    if fact.get("name") == kind.get("state"):
        values = only_of(limits)
        return "str" if values is None else "Literal[" + ", ".join(quoted(each) for each in values) + "]"
    if limits.get("type") == "text":
        values = only_of(limits)
        return "str" if values is None else "Literal[" + ", ".join(quoted(each) for each in values) + "]"
    return python_type(limits)


def python_mark(kind: dict[str, object], fact: dict[str, object]) -> str:
    limits = fact["limits"]
    if not isinstance(limits, dict):
        raise Unwritable("a fact's limits is an object")
    personal = "True" if fact.get("sensitive", False) else "False"
    match limits.get("type"):
        case "time":
            return f"Time(earliest={whole(int(limits['earliest']))}, latest={whole(int(limits['latest']))}, sensitive={personal})"
        case "amount":
            return f"Amount(least={whole(int(limits['least']))}, most={whole(int(limits['most']))}, sensitive={personal})"
        case "yes_no":
            return f"YesNo(allowed={quoted(allowed_of(limits))}, sensitive={personal})"
        case "bytes":
            return f"Bytes(shortest={whole(int(limits['shortest']))}, longest={whole(int(limits['longest']))}, sensitive={personal})"
        case "number":
            return f"Number(least={whole(int(limits['least']))}, most={whole(int(limits['most']))}, sensitive={personal})"
        case "decimal":
            return f"Decimal(scale={whole(int(limits['scale']))}, least={whole(int(limits['least']))}, most={whole(int(limits['most']))}, sensitive={personal})"
        case "text":
            classes = ", ".join(quoted(str(each)) for each in limits.get("format", []))
            if fact.get("name") == kind.get("state"):
                written = [f"({quoted(str(step['from']))}, {quoted(str(step['to']))})" for step in kind.get("steps", [])]
                steps = ", ".join(written) + ("," if len(written) == 1 else "")
                return (
                    f"StateText(shortest={whole(int(limits['shortest']))}, longest={whole(int(limits['longest']))}, "
                    f"format=({classes}), first={quoted(str(kind['first']))}, steps=({steps}), sensitive={personal})"
                )
            return f"Text(shortest={whole(int(limits['shortest']))}, longest={whole(int(limits['longest']))}, format=({classes}), sensitive={personal})"
    raise Unwritable(f"a fact type {limits.get('type')!r} is not one of the seven")


def python_models(kinds: list[dict[str, object]]) -> list[str]:
    lines: list[str] = []
    for kind in kinds:
        name = str(kind["name"])
        lines.append(f'@kind(atom={quoted(str(kind["atom"]))}, access={quoted(str(kind["access"]))})')
        lines.append(f"class {name}:")
        for fact in facts_of(kind):
            limits = fact["limits"]
            if not isinstance(limits, dict):
                raise Unwritable("a fact's limits is an object")
            optional = not bool(fact.get("required", False))
            inner = python_inner(kind, fact)
            if optional:
                inner = f"{inner} | None"
            annotation = f"Annotated[{inner}, {python_mark(kind, fact)}]"
            default = " = None" if optional else ""
            lines.append(f"    {fact['name']}: {annotation}{default}")
        lines.append("")
    return lines


def python_result(kind: dict[str, object]) -> list[str]:
    name = str(kind["name"])
    lines = [f"@dataclass(frozen=True)", f"class {name}Unit:", "    unit: Id", "    version: int", "    transaction: Id"]
    for fact in facts_of(kind):
        limits = fact["limits"]
        if not isinstance(limits, dict):
            raise Unwritable("a fact's limits is an object")
        base = python_inner(kind, fact)
        optional = not bool(fact.get("required", False))
        lines.append(f"    {fact['name']}: {base}{' | None' if optional else ''}")
    lines.append("")
    lines.append("    @classmethod")
    lines.append(f'    def of_listed(cls, each: ListedUnit) -> "{name}Unit":')
    lines.append("        held = _facts_held(each.facts)")
    lines.append("        return cls(")
    lines.append("            each.unit, each.version, each.transaction,")
    for fact in facts_of(kind):
        base = python_inner(kind, fact)
        optional = not bool(fact.get("required", False))
        target = f"{base} | None" if optional else base
        lines.append(f'            cast({target}, held.get({quoted(str(fact["name"]))})),')
    lines.append("        )")
    lines.append("")
    lines.append("    @classmethod")
    lines.append(f'    def of_named(cls, each: NamedUnit) -> "{name}Unit":')
    lines.append("        if not each.versions:")
    lines.append("            raise UnitHasNoVersion(each.unit)")
    lines.append("        latest = max(each.versions, key=lambda version: version.version)")
    lines.append("        held = _facts_held(each.facts)")
    lines.append("        return cls(")
    lines.append("            each.unit, latest.version, latest.transaction,")
    for fact in facts_of(kind):
        base = python_inner(kind, fact)
        optional = not bool(fact.get("required", False))
        target = f"{base} | None" if optional else base
        lines.append(f'            cast({target}, held.get({quoted(str(fact["name"]))})),')
    lines.append("        )")
    lines.append("")
    return lines


def python_client(kind: dict[str, object]) -> list[str]:
    name = str(kind["name"])
    accessor = snake(name)
    names = ", ".join(quoted(str(each["name"])) for each in facts_of(kind))
    lines = [
        f"class {name}Client:",
        f'    """One kind\'s units, the calls typed by its facts and its results typed."""',
        "",
        "    def __init__(self, db: Host) -> None:",
        "        self._db = db",
        f'        self._typed = typed(db).kind({name})',
        "",
        f"    def start(self, record: {name}, reason: str | None = None) -> StartedUnit:",
        "        return self._typed.start(record, reason)",
        "",
        f"    def change(self, unit: Id, record: {name}, only: Sequence[str], reason: str | None = None) -> Applied:",
        "        return self._typed.change(unit, record, only, reason)",
        "",
        f"    def list(self) -> tuple[{name}Unit, ...]:",
        f'        return tuple({name}Unit.of_listed(each) for each in self._typed.list([{names}]))',
        "",
        f"    def get(self, unit: Id) -> {name}Unit:",
        f'        return {name}Unit.of_named(self._typed.get(unit, [{names}]))',
        "",
        "",
    ]
    return lines


def python_operation(kind: dict[str, object]) -> list[str]:
    operation = kind["operation"]
    if not isinstance(operation, dict):
        raise Unwritable("an operation part is an object")
    name = str(operation["name"])
    parameters = operation.get("parameters", [])
    if not isinstance(parameters, list):
        raise Unwritable(f"{name}: parameters is a list")
    arguments: list[str] = []
    given: list[str] = []
    for parameter in parameters:
        if not isinstance(parameter, dict):
            raise Unwritable(f"{name}: a parameter is an object")
        written = parameter.get("type")
        if isinstance(written, dict):
            annotation = "Id"
        elif isinstance(written, str) and written in MARK_TYPES:
            annotation = python_type({"type": written})
        else:
            raise Unwritable(f"{name}: a parameter's type is a fact type or a unit")
        arguments.append(f"{parameter['name']}: {annotation}")
        given.append(f"{quoted(str(parameter['name']))}: {parameter['name']}")
    signature = ", ".join(["self", *arguments, "reason: str | None = None"])
    lines = [
        f"    def {snake(name)}({signature}) -> Applied:",
        f'        return self._db.call({quoted(name)}, {{{", ".join(given)}}}, reason)',
        "",
    ]
    return lines


def python_membership_client(kind: dict[str, object]) -> list[str]:
    name = str(kind["name"])
    state = str(kind.get("state", "state"))
    first = str(kind.get("first", ""))
    accessor = snake(name)
    lines = [
        f"class {name}Client:",
        f'    """One membership kind\'s nodes, begun, joined, left and read."""',
        "",
        "    def __init__(self, db: Host) -> None:",
        "        self._db = db",
        "",
        f"    def begin(self, reason: str, first: Id, others: Sequence[Id] = (), state: str = {quoted(first)}) -> BegunNode:",
        f'        return self._db.begin_node(reason, {quoted(name)}, {quoted(state)}, state, first, others)',
        "",
        "    def join(self, reason: str, member: Id, node: Id) -> Applied:",
        "        return self._db.join_node(reason, member, node)",
        "",
        "    def leave(self, reason: str, member: Id, node: Id) -> Applied:",
        "        return self._db.leave_node(reason, member, node)",
        "",
        "    def members(self, node: Id) -> tuple[Id, ...]:",
        "        return self._db.node_members(node)",
        "",
        "",
    ]
    return lines


def _python_file(models: list[dict[str, object]], operations: list[dict[str, object]], memberships: list[dict[str, object]]) -> str:
    parts: list[str] = [
        '"""The models and typed calls generated from a definitions file (sdk/python/scripts/codegen.py). Do not edit."""',
        "",
        "from __future__ import annotations",
        "",
        "from collections.abc import Sequence",
        "from dataclasses import dataclass",
        "from typing import Annotated, Literal, Protocol, assert_never, cast",
        "",
        "from sysregister.client import Applied",
        "from sysregister.developer import ListedUnit, StartedUnit, UnitHasNoVersion",
        "from sysregister.define import Amount, Bytes, Decimal, Number, StateText, Text, Time, YesNo, kind",
        "from sysregister.fact import AmountValue, BytesValue, DecimalValue, FactValue, NumberValue, TextValue, TimeValue, YesNoValue",
        "from sysregister.ids import Id",
        "from sysregister.named import NamedUnit, StatedFact",
        "from sysregister.nodes import BegunNode",
        "from sysregister.operation import OperationArguments",
        "from sysregister.typed import ByName, typed",
        "",
        "",
        "class Host(ByName, Protocol):",
        '    """What the generated client asks of the SDK: the by-name kind, an operation call and a membership call."""',
        "",
        "    def call(self, operation: str, given: OperationArguments, reason: str | None = None) -> Applied: ...",
        "",
        "    def begin_node(self, reason: str, kind: str, state_fact: str, state: str, first: Id, others: Sequence[Id]) -> BegunNode: ...",
        "",
        "    def join_node(self, reason: str, member: Id, node: Id) -> Applied: ...",
        "",
        "    def leave_node(self, reason: str, member: Id, node: Id) -> Applied: ...",
        "",
        "    def node_members(self, node: Id) -> tuple[Id, ...]: ...",
        "",
        "",
        "def _decimal_text(units: int, scale: int) -> str:",
        '    """A decimal as its text, the point at its scale."""',
        '    sign = "-" if units < 0 else ""',
        '    digits = str(abs(units)).rjust(scale + 1, "0")',
        "    if scale == 0:",
        "        return sign + digits",
        '    return sign + digits[:-scale] + "." + digits[-scale:]',
        "",
        "",
        "def _value(value: FactValue) -> object:",
        '    """A stored value as the model field\'s Python value."""',
        "    match value:",
        "        case TimeValue(micros):",
        "            return micros",
        "        case AmountValue(minor):",
        "            return minor",
        "        case YesNoValue(flag):",
        "            return flag",
        "        case TextValue(text):",
        "            return text",
        "        case BytesValue(content):",
        "            return content",
        "        case NumberValue(number):",
        "            return number",
        "        case DecimalValue(units, scale):",
        "            return _decimal_text(units, scale)",
        "        case _:",
        "            assert_never(value)",
        "",
        "",
        "def _facts_held(facts: Sequence[object]) -> dict[str, object]:",
        '    """The facts a read states now, by name."""',
        "    held: dict[str, object] = {}",
        "    for each in facts:",
        "        if isinstance(each, StatedFact):",
        "            held[each.name] = _value(each.value)",
        "    return held",
        "",
        "",
    ]
    parts.extend(python_models(models))
    for each in models:
        parts.extend(python_result(each))
    for each in models:
        parts.extend(python_client(each))
    parts.append("class Operations:")
    parts.append('    """One call for each operation kind, its parameters typed by the file."""')
    parts.append("")
    parts.append("    def __init__(self, db: Host) -> None:")
    parts.append("        self._db = db")
    parts.append("")
    for each in operations:
        parts.extend(python_operation(each))
    if not operations:
        parts.extend(["    pass", ""])
    for each in memberships:
        parts.extend(python_membership_client(each))
    parts.append("class Client:")
    parts.append('    """The client of a product\'s kinds, generated from its definitions."""')
    parts.append("")
    parts.append("    def __init__(self, db: Host) -> None:")
    for each in models:
        parts.append(f"        self.{snake(str(each['name']))} = {each['name']}Client(db)")
    parts.append("        self.operations = Operations(db)")
    for each in memberships:
        parts.append(f"        self.{snake(str(each['name']))} = {each['name']}Client(db)")
    parts.append("")
    return "\n".join(parts)


def ts_whole(value: int) -> str:
    if abs(value) > 9007199254740991:
        return f"{value}n"
    return str(value)


def ts_fact(fact: dict[str, object]) -> str:
    limits = fact["limits"]
    if not isinstance(limits, dict):
        raise Unwritable("a fact's limits is an object")
    options: list[str] = []
    if fact.get("required", False):
        options.append("required: true")
    if fact.get("sensitive", False):
        options.append("sensitive: true")
    written = str(limits.get("type"))
    if written == "time":
        return builders("fact.time", options + [f"earliest: {ts_whole(int(limits['earliest']))}", f"latest: {ts_whole(int(limits['latest']))}"])
    if written == "amount":
        return builders("fact.amount", options + [f"least: {ts_whole(int(limits['least']))}", f"most: {ts_whole(int(limits['most']))}"])
    if written == "yes_no":
        return builders("fact.yesNo", options + [f"allowed: {quoted(allowed_of(limits))}"])
    if written == "bytes":
        return builders("fact.bytes", options + [f"shortest: {ts_whole(int(limits['shortest']))}", f"longest: {ts_whole(int(limits['longest']))}"])
    if written == "number":
        return builders("fact.number", options + [f"least: {ts_whole(int(limits['least']))}", f"most: {ts_whole(int(limits['most']))}"])
    if written == "decimal":
        return builders(
            "fact.decimal",
            options
            + [f"scale: {ts_whole(int(limits['scale']))}", f"least: {ts_whole(int(limits['least']))}", f"most: {ts_whole(int(limits['most']))}"],
        )
    if written == "text":
        pieces = options + [f"shortest: {ts_whole(int(limits['shortest']))}", f"longest: {ts_whole(int(limits['longest']))}"]
        classes = limits.get("format")
        if isinstance(classes, list):
            pieces.append("format: [" + ", ".join(quoted(str(each)) for each in classes) + "]")
        values = only_of(limits)
        if values is not None:
            pieces.append("only: [" + ", ".join(quoted(each) for each in values) + "]")
        return builders("fact.text", pieces)
    raise Unwritable(f"a fact type {limits.get('type')!r} is not one of the seven")


def builders(name: str, pieces: list[str]) -> str:
    """A fact builder's call, its options in the order written."""
    return name + "({ " + ", ".join(pieces) + " })"


def ts_type(limits: dict[str, object]) -> str:
    match limits.get("type"):
        case "amount" | "time" | "number":
            return "bigint"
        case "decimal" | "text":
            return "string"
        case "yes_no":
            return "boolean"
        case "bytes":
            return "Uint8Array"
    raise Unwritable(f"a fact type {limits.get('type')!r} is not one of the seven")


def ts_inner(kind: dict[str, object], fact: dict[str, object]) -> str:
    limits = fact["limits"]
    if not isinstance(limits, dict):
        raise Unwritable("a fact's limits is an object")
    if limits.get("type") == "text" or fact.get("name") == kind.get("state"):
        values = only_of(limits)
        if values is not None:
            return " | ".join(quoted(each) for each in values)
    return ts_type(limits)


def ts_models(kinds: list[dict[str, object]]) -> list[str]:
    lines: list[str] = []
    for kind in kinds:
        name = str(kind["name"])
        steps = ", ".join(
            f"[{quoted(str(step['from']))}, {quoted(str(step['to']))}]" for step in kind.get("steps", [])
        )
        lines.append(f"export const {name} = kind({quoted(name)}, {{")
        lines.append(f"  atom: {quoted(str(kind['atom']))},")
        lines.append(f"  access: {quoted(str(kind['access']))},")
        lines.append(
            f"  state: {{ fact: {quoted(str(kind['state']))}, first: {quoted(str(kind['first']))}, steps: [{steps}] }},"
        )
        lines.append("  facts: {")
        for fact in facts_of(kind):
            lines.append(f"    {fact['name']}: {ts_fact(fact)},")
        lines.append("  },")
        lines.append("});")
        lines.append("")
        lines.append(f"export interface {name}Unit {{")
        lines.append("  readonly unit: Id;")
        lines.append("  readonly version: number;")
        lines.append("  readonly transaction: Id;")
        for fact in facts_of(kind):
            limits = fact["limits"]
            if not isinstance(limits, dict):
                raise Unwritable("a fact's limits is an object")
            base = ts_inner(kind, fact)
            optional = not bool(fact.get("required", False))
            lines.append(f"  readonly {fact['name']}: {base}{' | undefined' if optional else ''};")
        lines.append("}")
        lines.append("")
        lines.append(f"function {camel(name)}OfListed(each: ListedUnit): {name}Unit {{")
        lines.append("  const held = factsHeld(each.facts);")
        lines.append("  return {")
        lines.append("    unit: each.unit,")
        lines.append("    version: each.version,")
        lines.append("    transaction: each.transaction,")
        for fact in facts_of(kind):
            limits = fact["limits"]
            if not isinstance(limits, dict):
                raise Unwritable("a fact's limits is an object")
            base = ts_inner(kind, fact)
            optional = not bool(fact.get("required", False))
            target = f"{base} | undefined" if optional else base
            lines.append(f"    {fact['name']}: held.get({quoted(str(fact['name']))}) as {target},")
        lines.append("  };")
        lines.append("}")
        lines.append("")
        lines.append(f"function {camel(name)}OfNamed(each: NamedUnit): {name}Unit {{")
        lines.append("  if (each.versions.length === 0) {")
        lines.append("    throw new UnitHasNoVersion(each.unit);")
        lines.append("  }")
        lines.append("  const latest = each.versions.reduce((left, right) => (left.version > right.version ? left : right));")
        lines.append("  const held = factsHeld(each.facts);")
        lines.append("  return {")
        lines.append("    unit: each.unit,")
        lines.append("    version: latest.version,")
        lines.append("    transaction: latest.transaction,")
        for fact in facts_of(kind):
            limits = fact["limits"]
            if not isinstance(limits, dict):
                raise Unwritable("a fact's limits is an object")
            base = ts_inner(kind, fact)
            optional = not bool(fact.get("required", False))
            target = f"{base} | undefined" if optional else base
            lines.append(f"    {fact['name']}: held.get({quoted(str(fact['name']))}) as {target},")
        lines.append("  };")
        lines.append("}")
        lines.append("")
    return lines


def ts_client(kind: dict[str, object]) -> list[str]:
    name = str(kind["name"])
    names = ", ".join(quoted(str(each["name"])) for each in facts_of(kind))
    return [
        f"export class {name}Client {{",
        f'  readonly #typed: TypedKind<{quoted(name)}, typeof {name}.facts>;',
        "",
        f"  constructor(db: ByName) {{",
        f"    this.#typed = typed(db).kind({name});",
        "  }",
        "",
        f"  start(facts: StartFacts<typeof {name}.facts>, why?: Why): Promise<StartedUnit> {{",
        "    return this.#typed.start(facts, why);",
        "  }",
        "",
        f"  change(unit: Id, facts: ChangeFacts<typeof {name}.facts>, why?: Why): Promise<Applied> {{",
        "    return this.#typed.change(unit, facts, why);",
        "  }",
        "",
        f"  async list(): Promise<readonly {name}Unit[]> {{",
        f"    const units = await this.#typed.list({{ facts: [{names}] as const }});",
        f"    return units.map({camel(name)}OfListed);",
        "  }",
        "",
        f"  async get(unit: Id): Promise<{name}Unit> {{",
        f"    return {camel(name)}OfNamed(await this.#typed.get(unit, [{names}] as const));",
        "  }",
        "}",
        "",
    ]


def ts_operation(kind: dict[str, object]) -> list[str]:
    operation = kind["operation"]
    if not isinstance(operation, dict):
        raise Unwritable("an operation part is an object")
    name = str(operation["name"])
    parameters = operation.get("parameters", [])
    if not isinstance(parameters, list):
        raise Unwritable(f"{name}: parameters is a list")
    fields: list[str] = []
    given: list[str] = []
    for parameter in parameters:
        if not isinstance(parameter, dict):
            raise Unwritable(f"{name}: a parameter is an object")
        written = parameter.get("type")
        if isinstance(written, dict):
            annotation = "Id"
        elif isinstance(written, str) and written in MARK_TYPES:
            annotation = ts_type({"type": written})
        else:
            raise Unwritable(f"{name}: a parameter's type is a fact type or a unit")
        fields.append(f"readonly {parameter['name']}: {annotation};")
        given.append(f"{parameter['name']}: given.{parameter['name']}")
    if not fields:
        return [
            f"  {camel(name)}(why?: Why): Promise<Applied> {{",
            f"    return this.db.call({quoted(name)}, {{}}, why);",
            "  }",
            "",
        ]
    return [
        f"  {camel(name)}(given: {{ {(' '.join(fields))} }}, why?: Why): Promise<Applied> {{",
        f"    return this.db.call({quoted(name)}, {{ {', '.join(given)} }}, why);",
        "  }",
        "",
    ]


def _ts_file(models: list[dict[str, object]], operations: list[dict[str, object]]) -> str:
    parts: list[str] = [
        '// The models and typed calls generated from a definitions file (sdk/python/scripts/codegen.py). Do not edit.',
        "",
        "import {",
        "  type Applied,",
        "  type ByName,",
        "  type ChangeFacts,",
        "  fact,",
        "  type FactValue,",
        "  type Id,",
        "  kind,",
        "  type ListedUnit,",
        "  type NamedUnit,",
        "  type OperationArguments,",
        "  type StartFacts,",
        "  type TypedKind,",
        "  typed,",
        "  type StartedUnit,",
        "  type Why,",
        "} from \"@sysregister/sdk\";",
        "",
        "class UnitHasNoVersion extends Error {",
        "  constructor(readonly unit: Id) {",
        '    super(`the read of the unit ${unit} lists no version of it`);',
        '    this.name = "UnitHasNoVersion";',
        "  }",
        "}",
        "",
        "function decimalText(units: bigint, scale: bigint): string {",
        '  const sign = units < 0n ? "-" : "";',
        "  const digits = (units < 0n ? -units : units).toString().padStart(Number(scale) + 1, \"0\");",
        "  if (scale === 0n) {",
        "    return sign + digits;",
        "  }",
        "  const cut = digits.length - Number(scale);",
        '  return sign + digits.slice(0, cut) + "." + digits.slice(cut);',
        "}",
        "",
        "function valueOf(value: FactValue): string | bigint | boolean | Uint8Array {",
        "  switch (value.type) {",
        '    case "time":',
        "      return value.micros;",
        '    case "amount":',
        "      return value.minor;",
        '    case "yesNo":',
        "      return value.flag;",
        '    case "text":',
        "      return value.text;",
        '    case "bytes":',
        "      return value.bytes;",
        '    case "number":',
        "      return value.number;",
        '    case "decimal":',
        "      return decimalText(value.units, value.scale);",
        "  }",
        "}",
        "",
        "function factsHeld(facts: readonly { readonly case: string; readonly name: string; readonly value?: FactValue }[]): Map<string, string | bigint | boolean | Uint8Array> {",
        "  const held = new Map<string, string | bigint | boolean | Uint8Array>();",
        "  for (const each of facts) {",
        '    if (each.case === "stated" && each.value !== undefined) {',
        "      held.set(each.name, valueOf(each.value));",
        "    }",
        "  }",
        "  return held;",
        "}",
        "",
        "export interface Host extends ByName {",
        "  call(operation: string, given: OperationArguments, why?: Why): Promise<Applied>;",
        "}",
        "",
    ]
    parts.extend(ts_models(models))
    for each in models:
        parts.extend(ts_client(each))
    parts.append("export class Operations {")
    if operations:
        parts.append("  constructor(private readonly db: Host) {}")
    else:
        parts.append("  constructor(db: Host) { void db; }")
    parts.append("")
    for each in operations:
        parts.extend(ts_operation(each))
    parts.append("}")
    parts.append("")
    parts.append("export class Client {")
    for each in models:
        parts.append(f"  readonly {camel(str(each['name']))}: {each['name']}Client;")
    parts.append("  readonly operations: Operations;")
    parts.append("")
    parts.append("  constructor(db: Host) {")
    for each in models:
        parts.append(f"    this.{camel(str(each['name']))} = new {each['name']}Client(db);")
    parts.append("    this.operations = new Operations(db);")
    parts.append("  }")
    parts.append("}")
    parts.append("")
    return "\n".join(parts)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Generate a typed client from a definitions file.")
    parser.add_argument("--definitions", required=True, help="the definitions file's text")
    parser.add_argument("--language", required=True, choices=("py", "ts"), help="the language written")
    parser.add_argument("--out", required=True, help="the folder the generated file is written in")
    options = parser.parse_args(argv)
    text = Path(options.definitions).read_text(encoding="utf-8")
    data = json.loads(text)
    if not isinstance(data, dict):
        raise Unwritable("the definitions file is an object")
    out = Path(options.out)
    out.mkdir(parents=True, exist_ok=True)
    if options.language == "py":
        (out / "sysregister_models.py").write_text(_python_file(model_kinds(data), operation_kinds(data), membership_kinds(data)), encoding="utf-8")
    else:
        (out / "sysregister_models.ts").write_text(_ts_file(model_kinds(data), operation_kinds(data)), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
