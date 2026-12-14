"""The generated typed client (sdk/python/scripts/codegen.py): models that make the deployed text byte for byte, calls typed by the
kind's facts, results typed by the fact types, and one call for each operation and membership kind. The generator reads the same
definitions file the front parses, so this file's claim is the one home of a kind, not a second schema. The output is made in a
temporary folder: the generated files belong to the developer's app and are not committed here.
"""

from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from sysregister.client import Applied
from sysregister.developer import ListedUnit, StartedUnit
from sysregister.fact import BytesValue, DecimalValue, NumberValue, TextValue, YesNoValue
from sysregister.ids import Id
from sysregister.named import Amount as AmountValue
from sysregister.named import StatedFact

PACKAGE = Path(__file__).resolve().parents[1]
CODEGEN = PACKAGE / "scripts" / "codegen.py"
FIXTURE = (PACKAGE.parent / "typescript" / "test" / "fixtures" / "lang-defs.json").read_text(encoding="utf-8")


def generate(tmp_path: Path, language: str, text: str) -> Path:
    """The generated module for `text`, made by the generator at its one home."""
    definitions = tmp_path / "definitions.json"
    definitions.write_text(text, encoding="utf-8")
    out = tmp_path / language
    done = subprocess.run(
        [sys.executable, str(CODEGEN), "--definitions", str(definitions), "--language", language, "--out", str(out)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    return out / ("sysregister_models.py" if language == "py" else "sysregister_models.ts")


def load(path: Path, name: str) -> Any:
    """The generated Python module, loaded as `name` (a dataclass needs its module in sys.modules)."""
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class Recorder:
    """A host that records what the generated client sends and answers as the SDK does."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, str, object]] = []
        self.listed: tuple[ListedUnit, ...] = ()
        self.named: Any = None

    def kind(self, name: str) -> "Named":
        return Named(self, name)

    def call(self, operation: str, given: Any, reason: str | None = None) -> Applied:
        self.calls.append(("call", operation, dict(given)))
        return Applied(Id("t"), 1)

    def begin_node(self, reason: str, kind: str, state_fact: str, state: str, first: Id, others: Any) -> Any:
        self.calls.append(("begin", kind, (state_fact, state, first, tuple(others))))
        return ("node",)

    def join_node(self, reason: str, member: Id, node: Id) -> Applied:
        self.calls.append(("join", member, node))
        return Applied(Id("t"), 1)

    def leave_node(self, reason: str, member: Id, node: Id) -> Applied:
        self.calls.append(("leave", member, node))
        return Applied(Id("t"), 1)

    def node_members(self, node: Id) -> tuple[Id, ...]:
        self.calls.append(("members", node, ()))
        return ()


class Named:
    def __init__(self, recorder: Recorder, name: str) -> None:
        self._recorder = recorder
        self._name = name

    def start(self, facts: Any, reason: str | None = None) -> StartedUnit:
        self._recorder.calls.append(("start", self._name, dict(facts)))
        return StartedUnit(Id("t"), 1, Id("u"))

    def change(self, unit: Id, facts: Any, reason: str | None = None) -> Applied:
        self._recorder.calls.append(("change", self._name, dict(facts)))
        return Applied(Id("t"), 1)

    def list(self, facts: Any = None) -> tuple[ListedUnit, ...]:
        self._recorder.calls.append(("list", self._name, list(facts) if facts else None))
        return self._recorder.listed

    def get(self, unit: Id, names: Any = None) -> Any:
        self._recorder.calls.append(("get", self._name, list(names) if names else None))
        return self._recorder.named


def test_generated_models_make_the_deployed_text_byte_for_byte(tmp_path: Path) -> None:
    module = load(generate(tmp_path, "py", FIXTURE), "generated_models_fixture")
    from sysregister.define import definitions

    assert definitions(module.Note, module.Customer, module.Robot).encode("utf-8") == FIXTURE.encode("utf-8")


def test_generated_calls_reach_the_by_name_client_with_each_value_typed(tmp_path: Path) -> None:
    module = load(generate(tmp_path, "py", FIXTURE), "generated_models_calls")
    recorder = Recorder()
    app = module.Client(recorder)
    app.note.start(module.Note(status="draft", title="t", price=500))
    app.note.change(Id("u"), module.Note(status="published", title="t"), ["status"])
    app.note.list()
    assert recorder.calls == [
        ("start", "Note", {"status": "draft", "title": "t", "price": AmountValue(500)}),
        ("change", "Note", {"status": "published"}),
        ("list", "Note", ["status", "title", "price", "published_at"]),
    ]


def test_a_typed_result_decodes_every_fact_type_and_an_unstated_optional_fact_is_none(tmp_path: Path) -> None:
    module = load(generate(tmp_path, "py", FIXTURE), "generated_models_results")
    recorder = Recorder()
    recorder.listed = (
        ListedUnit(
            Id("u"),
            1,
            Id("t"),
            (
                StatedFact("stage", TextValue("won"), Id("t")),
                StatedFact("email", TextValue("a@b.c"), Id("t")),
                StatedFact("subscribed", YesNoValue(False), Id("t")),
                StatedFact("score", NumberValue(-7), Id("t")),
                StatedFact("balance", DecimalValue(1250, 2), Id("t")),
                StatedFact("avatar", BytesValue(b"\x01\x02"), Id("t")),
            ),
        ),
    )
    unit = module.Client(recorder).customer.list()[0]
    assert (unit.stage, unit.email, unit.subscribed, unit.score, unit.balance, unit.avatar) == ("won", "a@b.c", False, -7, "12.50", b"\x01\x02")


OPERATIONS = json.dumps(
    {
        "kinds": [
            {
                "name": "Note",
                "atom": "entity",
                "access": "open",
                "state": "status",
                "first": "draft",
                "steps": [{"from": "draft", "to": "published"}],
                "facts": [
                    {
                        "name": "status",
                        "sensitive": False,
                        "required": True,
                        "limits": {
                            "type": "text",
                            "shortest": 1,
                            "longest": 20,
                            "format": ["digit", "letter", "space", "punctuation"],
                            "choices": {"only": ["draft", "published"]},
                        },
                    }
                ],
            },
            {
                "name": "PaySale",
                "atom": "operation",
                "access": "closed",
                "state": "state",
                "first": "made",
                "steps": [],
                "facts": [],
                "operation": {
                    "name": "PaySale",
                    "grant": "start",
                    "parameters": [
                        {"name": "payer", "type": {"unit": "Note"}},
                        {"name": "till", "type": {"unit": "Note"}},
                        {"name": "price", "type": "amount"},
                        {"name": "label", "type": "text"},
                    ],
                    "steps": [],
                    "attributes": [],
                },
            },
        ]
    }
)


def test_one_generated_call_for_each_operation_kind_carries_its_typed_parameters(tmp_path: Path) -> None:
    module = load(generate(tmp_path, "py", OPERATIONS), "generated_models_operations")
    recorder = Recorder()
    module.Client(recorder).operations.pay_sale(payer=Id("p"), till=Id("t"), price=5, label="sale")
    assert recorder.calls == [("call", "PaySale", {"payer": Id("p"), "till": Id("t"), "price": 5, "label": "sale"})]


MEMBERSHIP = json.dumps(
    {
        "kinds": [
            {
                "name": "Team",
                "atom": "membership",
                "access": "open",
                "state": "stage",
                "first": "open",
                "steps": [],
                "facts": [
                    {
                        "name": "stage",
                        "sensitive": False,
                        "required": True,
                        "limits": {
                            "type": "text",
                            "shortest": 1,
                            "longest": 10,
                            "format": ["letter"],
                            "choices": {"only": ["open", "closed"]},
                        },
                    }
                ],
                "membership": {"member_kinds": ["Note"], "states": [], "counts": [], "pairs": []},
            }
        ]
    }
)


def test_a_membership_kind_gets_begin_join_leave_and_members(tmp_path: Path) -> None:
    module = load(generate(tmp_path, "py", MEMBERSHIP), "generated_models_membership")
    recorder = Recorder()
    app = module.Client(recorder)
    app.team.begin("starts a team", Id("a"))
    app.team.join("joins", Id("a"), Id("n"))
    app.team.leave("leaves", Id("a"), Id("n"))
    app.team.members(Id("n"))
    assert recorder.calls == [
        ("begin", "Team", ("stage", "open", Id("a"), ())),
        ("join", Id("a"), Id("n")),
        ("leave", Id("a"), Id("n")),
        ("members", Id("n"), ()),
    ]


def test_the_generated_python_compiles_under_mypy_strict_and_a_wrong_fact_name_is_refused(tmp_path: Path) -> None:
    path = generate(tmp_path, "py", FIXTURE)
    import shutil

    shutil.copy(path, tmp_path / "generated.py")
    (tmp_path / "wrong.py").write_text('from generated import Note\n\nNote(status="draft", prize=500)\n', encoding="utf-8")
    env = {**os.environ, "MYPYPATH": f"{PACKAGE / 'src'}{os.pathsep}{tmp_path}"}
    done = subprocess.run(
        [sys.executable, "-m", "mypy", "--strict", "--python-version", "3.11", "--cache-dir", str(tmp_path / ".cache"), str(tmp_path / "generated.py"), str(tmp_path / "wrong.py")],
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    lines = done.stdout.splitlines()
    assert not [line for line in lines if line.startswith(str(tmp_path / "generated.py")) and ": error:" in line], done.stdout
    assert any(line.startswith(str(tmp_path / "wrong.py")) and line.endswith("[call-arg]") for line in lines), done.stdout
    assert done.returncode != 0
