"""The act builders and the version check of a change, against a fake front (the real one is met in live/test_acts.py).

The fake front checks what a real one checks of the SDK's requests: every proof is the key's signature over the claim naming the wall the path
names, the hash of the body's exact text and the action of the one operation the body calls (crates/engine/src/command.rs `called_under`).
"""

from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

import httpx
import pytest

import sysregister
from sysregister.acts import ActEmpty, StartedUnitsMissing
from sysregister.body import body_hash
from sysregister.command import Operation, action_of
from sysregister.errors import EngineRefused, SregRefusal
from sysregister.ids import Id, issue_id
from sysregister.money import Move
from sysregister.named import Amount
from sysregister.octets import to_base64
from sysregister.wire import Asked, looked_hash, read_named_hash, written_hash
from tests.test_developer import ENV_AGENT, ENV_WALL, KEY, SECRET_TEXT, WALL, header_proof, json_of, list_of, place_answer, proof_holds, proofs

NOTE = issue_id()
OTHER = issue_id()
NODE = issue_id()
OPERATION_OF_PART = (
    ("starts", Operation.START),
    ("changes", Operation.STATE),
    ("joins", Operation.JOIN),
    ("leaves", Operation.LEAVE),
)


def operation_of(body: dict[str, object]) -> Operation:
    """The one operation a body calls: what it states, and a change that takes facts back is Retract (`Content::used`)."""
    used: list[Operation] = []
    for part, operation in OPERATION_OF_PART:
        entries = body[part]
        if not isinstance(entries, list) or not entries:
            continue
        if part == "changes":
            stances = {fact["stance"] for each in entries for fact in each["facts"]}
            used.extend([Operation.STATE] if "assert" in stances else [])
            used.extend([Operation.RETRACT] if "retract" in stances else [])
        else:
            used.append(operation)
    assert len(used) == 1, f"a body must call one operation, this one calls {used}"
    return used[0]


@dataclass
class ActFront:
    """A fake front that applies every act, starting a unit for each start, and refuses when told to."""

    refuse: str | None = None
    version: int = 3
    seen: list[httpx.Request] = field(default_factory=list)
    acts: list[dict[str, object]] = field(default_factory=list)
    commands: list[str] = field(default_factory=list)
    units: list[dict[str, object]] = field(default_factory=list)
    transactions: list[Id] = field(default_factory=list)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{KEY}/place":
            return httpx.Response(200, json=place_answer())
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts/named":
            body = json_of(request)
            text = str(body["body"])
            proof_holds(proofs(body["proof"]), ENV_WALL, written_hash(ENV_WALL, text), agent=ENV_AGENT)
            return httpx.Response(200, json={"body": text, "hash": to_base64(body_hash(text))})
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts":
            sent = json_of(request)
            transaction = issue_id()
            self.transactions.append(transaction)
            if "command" in sent:
                self.commands.append(str(sent["command"]))
            else:
                text = str(sent["body"])
                applied_body: dict[str, object] = json.loads(text)
                digest = body_hash(text)
                proof_holds(proofs(sent["proof"]), ENV_WALL, digest, agent=ENV_AGENT, action=action_of(operation_of(applied_body)))
                self.acts.append(applied_body)
                for start in list_of(applied_body["starts"]):
                    assert isinstance(start, dict)
                    self.units.append({"unit": issue_id(), "kind": start["kind"], "version": 1, "transaction": transaction})
            if self.refuse is not None:
                return httpx.Response(409, json={"outcome": "refused", "code": self.refuse, "transaction": transaction, "time": 5})
            return httpx.Response(200, json={"outcome": "applied", "transaction": transaction, "time": 1_700_000_000_000_000})
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/units":
            kind = request.url.params["kind"]
            proof_holds(header_proof(request), ENV_WALL, read_named_hash(Asked.UNITS, ENV_WALL, kind), agent=ENV_AGENT)
            return httpx.Response(200, json={"kind": kind, "units": [each for each in self.units if each["kind"] == kind]})
        if request.method == "POST" and "/units/" in path and path.endswith("/named"):
            unit = path.split("/")[5]
            body = json_of(request)
            proof_holds(proofs(body["proof"]), ENV_WALL, looked_hash(sysregister.ids.parse_id(unit), [str(each) for each in list_of(body["names"])]), agent=ENV_AGENT)
            versions = [{"version": number, "transaction": issue_id(), "time": number, "facts": []} for number in range(1, self.version + 1)]
            return httpx.Response(200, json={"unit": unit, "kind": "Note", "kind_version": 1, "facts": [], "versions": versions})
        return httpx.Response(404, json={"code": "JG0404"})


def connect(front: ActFront) -> sysregister.Sreg:
    return sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, client=httpx.Client(transport=httpx.MockTransport(front)))


def test_several_units_started_in_one_act_are_read_back_in_the_order_the_parts_asked_by_kind() -> None:
    front = ActFront()
    started = connect(front).acts().starting().add("Note", {"status": "draft"}).add("Other", {"status": "open"}).add("Note", {"status": "later"}).send()
    assert len(front.acts) == 1 and [each["kind"] for each in list_of(front.acts[0]["starts"]) if isinstance(each, dict)] == ["Note", "Other", "Note"]
    notes = [each["unit"] for each in front.units if each["kind"] == "Note"]
    others = [each["unit"] for each in front.units if each["kind"] == "Other"]
    assert started.units == (notes[0], others[0], notes[1])
    assert started.transaction == front.transactions[0] and started.time == 1_700_000_000_000_000


def test_a_start_whose_units_the_kind_does_not_list_is_an_error_naming_the_kind_after_the_act_was_applied() -> None:
    class Hidden(ActFront):
        def __call__(self, request: httpx.Request) -> httpx.Response:
            answered = super().__call__(request)
            if request.method == "GET" and request.url.path.endswith("/units"):
                return httpx.Response(200, json={"kind": request.url.params["kind"], "units": []})
            return answered

    with pytest.raises(StartedUnitsMissing) as missing:
        connect(Hidden()).acts().starting().add("Note", {"status": "draft"}).send()
    assert missing.value.kind == "Note"


def test_several_changes_are_one_act_and_each_that_names_a_version_reads_it() -> None:
    front = ActFront()
    connect(front).acts().changing().add(NOTE, {"status": "published"}, expect=2).add(OTHER, {"status": "published"}).add(issue_id(), {"price": Amount(5)}, expect=7).send()
    assert len(front.acts) == 1
    body = front.acts[0]
    assert len(list_of(body["changes"])) == 3
    reads = list_of(body["reads"])
    assert reads[0] == {"unit": NOTE, "version": 2} and isinstance(reads[1], dict) and reads[1]["version"] == 7 and len(reads) == 2


def test_a_change_with_no_expected_version_reads_nothing() -> None:
    front = ActFront()
    connect(front).kind("Note").change(NOTE, {"status": "published"})
    assert front.acts[0]["reads"] == []


def test_a_change_that_names_the_version_it_read_carries_it_and_the_version_read_is_the_units_latest() -> None:
    front = ActFront(version=3)
    kind = connect(front).kind("Note")
    version = kind.version_of(NOTE)
    assert version == 3
    kind.change(NOTE, {"status": "published"}, expect=version)
    assert front.acts[0]["reads"] == [{"unit": NOTE, "version": 3}]


def test_the_engines_refusal_of_a_unit_that_moved_is_its_own_code_and_the_act_is_sent_once() -> None:
    front = ActFront(refuse="JG1390")
    with pytest.raises(SregRefusal) as refused:
        connect(front).kind("Note").change(NOTE, {"status": "published"}, expect=1)
    assert refused.value.code == "JG1390" and isinstance(refused.value.came, EngineRefused)
    assert len(front.acts) == 1


def test_facts_taken_back_are_one_act_of_the_operation_retract_each_naming_the_value_taken_back() -> None:
    front = ActFront()
    connect(front).acts().retracting().add(NOTE, {"price": Amount(500)}).add(OTHER, {"price": Amount(7)}).send()
    changes = list_of(front.acts[0]["changes"])
    assert len(changes) == 2
    first = changes[0]
    assert isinstance(first, dict) and first["facts"] == [{"name": "price", "value": {"type": "amount", "value": 500}, "stance": "retract"}]


def test_joins_and_leaves_are_each_one_act_of_their_own_operation() -> None:
    front = ActFront()
    acts = connect(front).acts()
    acts.joining().add(NOTE, NODE).add(OTHER, NODE).send()
    acts.leaving().add(NOTE, NODE).send()
    assert front.acts[0]["joins"] == [{"member": {"unit": NOTE}, "node": NODE}, {"member": {"unit": OTHER}, "node": NODE}] and front.acts[0]["leaves"] == []
    assert front.acts[1]["leaves"] == [{"member": {"unit": NOTE}, "node": NODE}] and front.acts[1]["joins"] == []


def test_moves_are_one_signed_command_and_no_body() -> None:
    front = ActFront()
    connect(front).acts().transferring().add(Move("KRW", 1000, NOTE, OTHER)).add(Move("USD", 5, OTHER, NOTE)).send()
    assert len(front.commands) == 1 and front.acts == []


def test_a_builder_with_no_part_is_refused_before_any_request_and_adding_leaves_the_builder_it_was_added_to_as_it_was() -> None:
    front = ActFront()
    acts = connect(front).acts()
    for builder in (acts.starting(), acts.changing(), acts.retracting(), acts.joining(), acts.leaving(), acts.transferring()):
        with pytest.raises(ActEmpty):
            builder.send()
    assert front.seen == []
    one = acts.joining()
    two = one.add(NOTE, NODE)
    assert one.parts == () and two.parts == ((NOTE, NODE),)


PROGRAM = '''\
import sysregister
from sysregister.ids import Id

def mixed(db: sysregister.Sreg, unit: Id, node: Id) -> None:
    db.acts().starting().add("Note", {}).join(unit, node)
    db.acts().joining().add(unit, node).add("Note", {})
    db.acts().changing().add(unit, {}, expect="two")
'''


def test_an_act_of_two_operations_is_refused_by_mypy_strict_and_not_at_run_time(tmp_path: Path) -> None:
    program = tmp_path / "mixed.py"
    program.write_text(PROGRAM, encoding="utf-8")
    package = Path(__file__).resolve().parents[1]
    done = subprocess.run(
        [sys.executable, "-m", "mypy", "--strict", "--python-version", "3.11", "--cache-dir", str(tmp_path / ".cache"), str(program)],
        capture_output=True,
        text=True,
        check=False,
        env={"MYPYPATH": str(package / "src"), "PATH": ""},
    )
    shown = done.stdout
    assert "[attr-defined]" in shown and "[arg-type]" in shown
    assert shown.count("error") >= 3
