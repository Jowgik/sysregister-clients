"""The developer's API against a fake front (no live front exists for these tests: httpx's mock transport stands in for it).

The fake front checks what a real one checks of the SDK's requests: every proof is an Ed25519 signature of the key's public half over the
leaf of the claim, naming the wall the path names, the hash of what is asked, and the key's own origin and id. The bodies and answers
are the contract's (crates/front/src/keys.rs, byname.rs, deploy.rs).
"""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

import sysregister
from sysregister.body import body_hash
from sysregister.claim import Claim, NoCustomKey, message
from sysregister.command import Operation, action_of
from sysregister.deploy import StepWallForeign
from sysregister.developer import Done, Refused, DeployTimedOut, Unfinished
from sysregister.errors import (
    AtLine,
    CauseRowsUnreadable,
    CauseWriterStopped,
    EngineRefused,
    FrontRefused,
    SregRefusal,
    SregTransportError,
    Repeated,
    Unproven,
    WireError,
)
from sysregister.fact import AmountValue, TextValue
from sysregister.ids import Id, id_bytes, issue_id, parse_id
from sysregister.named import FactInput, FactNamesNeeded, FactValueMismatch, FactValueUnwritable, TranslationHashWrong
from sysregister.octets import from_base64, to_base64
from sysregister.secretkey import SECRET_PREFIX, SecretKey
from sysregister.wire import Asked, deploy_hash, looked_hash, read_hash, read_named_hash, written_hash

SEED = bytes(range(1, 33))
WALL, ORIGIN, KEY, ENV_WALL = issue_id(), issue_id(), issue_id(), issue_id()
PROJECT_AGENT, ENV_AGENT = issue_id(), issue_id()
SECRET_TEXT = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(WALL) + id_bytes(ORIGIN) + id_bytes(KEY)).decode("ascii").rstrip("=")
PUBLIC = SecretKey.parse(SECRET_TEXT).key.public_bytes

DEFINITIONS = (
    '{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":['
    '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":"any"}},'
    '{"name":"price","sensitive":false,"required":false,"limits":{"type":"amount","least":0,"most":9223372036854775807}}]}]}'
)


def place_answer(environment: str = "sandbox", founded: bool = True) -> dict[str, object]:
    answer: dict[str, object] = {
        "key": KEY,
        "name": "jk_key_test_abcdefghijklmnopqrstuvwx",
        "environment": environment,
        "origin": ORIGIN,
        "project": {"wall": WALL, "agent": PROJECT_AGENT},
    }
    if founded:
        answer["environment_wall"] = {"wall": ENV_WALL, "agent": ENV_AGENT}
    return answer


def proof_holds(proof: dict[str, str], wall: Id, payload: bytes, agent: Id | None, action: Id | None = None) -> None:
    """The proof is the key's: its claim names `wall`, the key's origin and id, and `payload`; its signature verifies under the key's public half."""
    claim = Claim(wall, parse_id(proof["id"]), parse_id(proof["origin"]), parse_id(proof["agent"]), parse_id(proof["action"]), payload, NoCustomKey())
    assert claim.origin == ORIGIN and parse_id(proof["key"]) == KEY
    if agent is not None:
        assert claim.agent == agent
    if action is not None:
        assert claim.action == action
    Ed25519PublicKey.from_public_bytes(PUBLIC).verify(from_base64(proof["signature"]), message(claim, KEY))


def json_of(request: httpx.Request) -> dict[str, object]:
    parsed: dict[str, object] = json.loads(request.content)
    return parsed


def proofs(value: object) -> dict[str, str]:
    assert isinstance(value, dict)
    return {str(name): str(each) for name, each in value.items()}


def header_proof(request: httpx.Request) -> dict[str, str]:
    return proofs(json.loads(request.headers["jowgik-proof"]))


@dataclass
class Front:
    """A fake front: it answers each route as the contract says and records what it was asked."""

    environment: str = "sandbox"
    founded: bool = True
    seen: list[httpx.Request] = field(default_factory=list)
    units: list[dict[str, object]] = field(default_factory=list)
    applied_text: list[str] = field(default_factory=list)
    translate_wrong_hash: bool = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{KEY}/place":
            proof_holds(header_proof(request), WALL, read_hash(Asked.PLACE, KEY), agent=KEY)
            return httpx.Response(200, json=place_answer(self.environment, self.founded))
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts/named":
            body = json_of(request)
            text = str(body["body"])
            proof_holds(proofs(body["proof"]), ENV_WALL, written_hash(ENV_WALL, text), agent=ENV_AGENT)
            assert body["project"] == WALL
            translated = text.replace('"kind":"Note"', '"kind":"Note","version":1') if '"starts":[{' in text else text
            digest = body_hash("not what was said") if self.translate_wrong_hash else body_hash(translated)
            return httpx.Response(200, json={"body": translated, "hash": to_base64(digest)})
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts":
            sent = json_of(request)
            text = str(sent["body"])
            digest = body_hash(text)
            assert sent["hash"] == to_base64(digest)
            operation = Operation.START if '"starts":[{' in text else Operation.STATE
            proof_holds(proofs(sent["proof"]), ENV_WALL, digest, agent=ENV_AGENT, action=action_of(operation))
            self.applied_text.append(text)
            transaction = issue_id()
            if operation == Operation.START:
                self.units.append({"unit": issue_id(), "kind": "Note", "version": 1, "transaction": transaction})
            return httpx.Response(200, json={"outcome": "applied", "transaction": transaction, "time": 1_700_000_000_000_000})
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/units":
            assert request.url.params["kind"] == "Note"
            proof_holds(header_proof(request), ENV_WALL, read_named_hash(Asked.UNITS, ENV_WALL, "Note"), agent=ENV_AGENT)
            return httpx.Response(200, json={"kind": "Note", "units": self.units})
        if request.method == "POST" and "/units/" in path and path.endswith("/named"):
            unit = parse_id(path.split("/")[5])
            body = json_of(request)
            names = [str(each) for each in list_of(body["names"])]
            proof_holds(proofs(body["proof"]), ENV_WALL, looked_hash(unit, names), agent=ENV_AGENT)
            return httpx.Response(200, json=named_answer(unit, names))
        return httpx.Response(404, json={"code": "JG0404"})


def list_of(value: object) -> list[object]:
    assert isinstance(value, list)
    return value


def named_answer(unit: Id, names: list[str]) -> dict[str, object]:
    facts: list[dict[str, object]] = []
    for name in names:
        if name == "status":
            facts.append({"name": name, "stated": True, "value_type": 4, "value": to_base64(b"draft"), "transaction": issue_id()})
        elif name == "price":
            facts.append({"name": name, "stated": True, "value_type": 2, "value": to_base64((500).to_bytes(8, "big")), "transaction": issue_id()})
        else:
            facts.append({"name": name, "stated": False, "value_type": 0, "value": "", "transaction": ""})
    version = {"version": 1, "transaction": issue_id(), "time": 5, "facts": [{"name": "status", "value_type": 4, "value": to_base64(b"draft"), "stance": 1, "line": 1}]}
    return {"unit": unit, "kind": "Note", "kind_version": 1, "facts": facts, "versions": [version]}


def connect(front: Callable[[httpx.Request], httpx.Response], definitions: str | None = None) -> sysregister.Sreg:
    return sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, definitions=definitions, client=httpx.Client(transport=httpx.MockTransport(front)))


def test_the_place_is_read_once_before_the_first_signed_call_and_signed_by_the_key() -> None:
    front = Front()
    db = connect(front)
    assert front.seen == [], "connecting makes no call"
    db.kind("Note").start({"status": "draft"})
    assert [(each.method, each.url.path) for each in front.seen][0] == ("GET", f"/v1/keys/{KEY}/place")
    db.kind("Note").list()
    assert sum(1 for each in front.seen if each.url.path.endswith("/place")) == 1


def test_a_start_by_names_is_translated_by_the_front_signed_over_the_text_it_answered_applied_and_its_unit_found() -> None:
    front = Front()
    started = connect(front).kind("Note").start({"status": "draft", "price": 500})
    assert [(each.method, each.url.path) for each in front.seen] == [
        ("GET", f"/v1/keys/{KEY}/place"),
        ("POST", f"/v1/walls/{ENV_WALL}/acts/named"),
        ("POST", f"/v1/walls/{ENV_WALL}/acts"),
        ("GET", f"/v1/walls/{ENV_WALL}/units"),
    ]
    assert started.unit == front.units[0]["unit"] and started.time == 1_700_000_000_000_000
    sent = json_of(front.seen[1])
    body = json.loads(str(sent["body"]))
    assert json.loads(front.applied_text[0])["starts"][0]["version"] == 1, "the act is signed over the text the front answered"
    assert body["reason"] == "starts a Note"
    assert body["starts"] == [
        {"kind": "Note", "facts": [{"name": "status", "value": {"type": "text", "value": "draft"}, "stance": "assert"}, {"name": "price", "value": {"type": "number", "value": 500}, "stance": "assert"}]}
    ]
    assert list(body)[:4] == ["declarations", "kinds_declared", "nodes_begun", "reason"]
    assert body["call"] == "nothing" and body["trigger_under"] == "generic"


def test_a_change_states_facts_of_a_unit_by_name_and_calls_the_operation_state() -> None:
    front = Front()
    unit = issue_id()
    applied = connect(front).kind("Note").change(unit, {"status": "published"}, reason="publishes it")
    assert applied.time == 1_700_000_000_000_000
    body = json.loads(front.applied_text[0])
    assert body["reason"] == "publishes it"
    assert body["changes"] == [{"target": {"unit": unit}, "facts": [{"name": "status", "value": {"type": "text", "value": "published"}, "stance": "assert"}]}]


def test_with_no_definitions_a_plain_number_is_a_number_a_typed_value_is_what_it_says_and_a_value_of_another_type_is_refused_before_it_is_sent() -> None:
    open_front = Front()
    connect(open_front).kind("Note").start({"a": 1, "b": True, "c": "x", "d": b"\x01\x02", "e": sysregister.amount(5), "f": sysregister.time(7), "g": sysregister.decimal("12.50")})
    written = [each["value"] for each in json.loads(open_front.applied_text[0])["starts"][0]["facts"]]
    assert written == [
        {"type": "number", "value": 1},
        {"type": "yes_no", "value": True},
        {"type": "text", "value": "x"},
        {"type": "bytes", "value": [1, 2]},
        {"type": "amount", "value": 5},
        {"type": "time", "value": 7},
        {"type": "decimal", "value": "12.50"},
    ]
    front = Front()
    held = connect(front, DEFINITIONS)
    held.kind("Note").start({"price": 500})
    assert json.loads(front.applied_text[0])["starts"][0]["facts"][0]["value"] == {"type": "amount", "value": 500}
    cases: list[tuple[dict[str, FactInput], type[Exception]]] = [
        ({"price": "cheap"}, FactValueMismatch),
        ({"status": 3}, FactValueMismatch),
        ({"status": True}, FactValueMismatch),
        ({"price": sysregister.time(3)}, FactValueMismatch),
        ({"price": 2**63}, FactValueUnwritable),
    ]
    for facts, refusal in cases:
        before = len(front.seen)
        with pytest.raises(refusal):
            held.kind("Note").start(facts)
        assert len(front.seen) == before, "nothing is sent for a value refused here"


def test_a_translation_whose_text_is_not_the_hash_it_answers_is_not_signed() -> None:
    front = Front(translate_wrong_hash=True)
    with pytest.raises(TranslationHashWrong):
        connect(front).kind("Note").start({"status": "draft"})
    assert not [each for each in front.seen if each.url.path.endswith("/acts")]


def test_a_list_and_a_get_read_units_by_the_names_asked_and_the_kinds_own_names_when_the_file_is_held() -> None:
    front = Front()
    db = connect(front, DEFINITIONS)
    started = db.kind("Note").start({"status": "draft"})
    listed = db.kind("Note").list(facts=["status", "other"])
    assert len(listed) == 1 and listed[0].unit == started.unit and listed[0].version == 1
    assert [type(each).__name__ for each in listed[0].facts] == ["StatedFact", "UnstatedFact"]
    assert db.kind("Note").list()[0].facts == ()
    one = db.kind("Note").get(started.unit, ["status", "price"])
    assert one.kind == "Note" and one.kind_version == 1
    assert [each.name for each in one.facts] == ["status", "price"]
    assert one.facts[0].value == TextValue("draft") and one.facts[1].value == AmountValue(500)  # type: ignore[union-attr]
    assert one.versions[0].facts[0].stance == "assert"
    by_file = db.kind("Note").get(started.unit)
    assert [each.name for each in by_file.facts] == ["status", "price"]
    with pytest.raises(FactNamesNeeded):
        connect(Front()).kind("Note").get(started.unit)


def test_a_refusal_carries_the_engines_code_its_words_its_cause_and_the_line_of_the_definitions() -> None:
    def refuse(status: int, answer: dict[str, object]) -> Callable[[httpx.Request], httpx.Response]:
        def front(request: httpx.Request) -> httpx.Response:
            if request.url.path.endswith("/place"):
                return httpx.Response(200, json=place_answer())
            return httpx.Response(status, json=answer)

        return front

    words = {"code": "JG1500", "says": "the file is wrong", "next": "fix line 3", "line": 3, "field": "kinds[0].name"}
    with pytest.raises(SregRefusal) as definitions:
        connect(refuse(422, words)).kind("Note").list()
    assert definitions.value.code == "JG1500" and definitions.value.status == 422
    assert isinstance(definitions.value.came, FrontRefused)
    assert definitions.value.words is not None and definitions.value.words.says == "the file is wrong" and definitions.value.words.next == "fix line 3"
    assert definitions.value.place == AtLine(3, "kinds[0].name")
    stopped: dict[str, object] = {"code": "JG0042", "cause": {"kind": "writer_stopped", "code": "JG0007", "cause": {"kind": "rows_unreadable", "rows": [{"code": "JG0100"}, {"code": "JG0101"}]}}}
    with pytest.raises(SregRefusal) as caused:
        connect(refuse(500, stopped)).kind("Note").list()
    assert caused.value.cause == CauseWriterStopped("JG0007", CauseRowsUnreadable(("JG0100", "JG0101")))
    decided = {"outcome": "refused", "code": "JG0300", "transaction": issue_id(), "time": 9}
    with pytest.raises(SregRefusal) as engine:
        connect(refuse(409, decided)).kind("Note").list()
    assert engine.value.came == EngineRefused(parse_id(str(decided["transaction"])), 9) and "recorded it as transaction" in str(engine.value)
    repeated = {"outcome": "repeated", "code": "JG0301", "transaction": issue_id(), "time": 9}
    with pytest.raises(SregRefusal) as again:
        connect(refuse(409, repeated)).kind("Note").list()
    assert isinstance(again.value.came, Repeated)
    with pytest.raises(SregRefusal) as unproven:
        connect(refuse(401, {"outcome": "unproven", "code": "JG0200"})).kind("Note").list()
    assert isinstance(unproven.value.came, Unproven)


def test_an_answer_outside_the_contract_is_a_wire_error_naming_it_and_a_lost_connection_is_a_transport_error() -> None:
    def malformed(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/place"):
            return httpx.Response(200, json=place_answer())
        return httpx.Response(200, json={"kind": "Note", "units": [{"unit": issue_id()}]})

    with pytest.raises(WireError, match="no field kind"):
        connect(malformed).kind("Note").list()
    with pytest.raises(WireError):
        connect(lambda request: httpx.Response(200, json={"key": KEY})).kind("Note").list()
    with pytest.raises(WireError, match="not JSON"):
        connect(lambda request: httpx.Response(200, text="<html>")).kind("Note").list()
    with pytest.raises(WireError, match="not a JG code"):
        connect(lambda request: httpx.Response(400, json={"code": "oops"})).kind("Note").list()

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    with pytest.raises(SregTransportError):
        connect(down).kind("Note").list()


def test_a_key_whose_environment_wall_is_not_founded_cannot_write_or_read_units() -> None:
    from sysregister.developer import EnvironmentWallNotFounded

    with pytest.raises(EnvironmentWallNotFounded):
        connect(Front(founded=False)).kind("Note").list()


@dataclass
class DeployFront:
    """A fake front for the deploy route: it answers each call with the next answer of its script and records the bodies."""

    answers: list[tuple[int, dict[str, object]]]
    bodies: list[dict[str, object]] = field(default_factory=list)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/place"):
            return httpx.Response(200, json=place_answer())
        assert request.url.path == f"/v1/walls/{WALL}/deploy"
        self.bodies.append(json_of(request))
        status, answer = self.answers[len(self.bodies) - 1]
        return httpx.Response(status, json=answer)


def deploy_answer(**changes: object) -> dict[str, object]:
    answer: dict[str, object] = {"project": WALL, "wall": ENV_WALL, "environment": "sandbox", "applied": [], "sealing": [], "next": [], "done": False}
    answer.update(changes)
    return answer


def test_a_deploy_posts_the_file_signs_the_steps_each_answer_asks_for_and_posts_again_until_the_wall_holds_the_file() -> None:
    from sysregister.names import attribute_of

    status = attribute_of(WALL, "status")
    tx = issue_id()
    front = DeployFront(
        [
            (200, deploy_answer(next=[{"act": "declare_facts", "wall": ENV_WALL, "project": WALL, "reason": "declares the facts", "attributes": [status]}])),
            (200, deploy_answer(applied=[{"wall": ENV_WALL, "transaction": tx}], done=True)),
        ]
    )
    outcome = connect(front).deploy(DEFINITIONS, "sandbox")
    assert isinstance(outcome, Done) and outcome.calls == 2 and outcome.applied[0].transaction == tx
    first, second = front.bodies
    assert first["definitions"] == DEFINITIONS and first["environment"] == "sandbox" and first["wall"] == ENV_WALL and first["acts"] == []
    proof_holds(proofs(first["project_proof"]), WALL, deploy_hash(WALL, "sandbox"), agent=PROJECT_AGENT)
    proof_holds(proofs(first["wall_proof"]), ENV_WALL, deploy_hash(ENV_WALL, "sandbox"), agent=ENV_AGENT)
    acts = list_of(second["acts"])
    assert len(acts) == 1
    act = acts[0]
    assert isinstance(act, dict) and act["wall"] == ENV_WALL
    command = from_base64(str(act["command"]))
    assert id_bytes(status) in command and b"declares the facts" in command
    assert id_bytes(ENV_WALL) in command and id_bytes(ENV_AGENT) in command and id_bytes(KEY) in command


def test_a_move_the_engine_refused_is_the_outcome_with_its_code_its_transaction_and_every_unit_that_breaks_it_named() -> None:
    unit, tx = issue_id(), issue_id()
    refused = {"wall": ENV_WALL, "code": "JG0900", "transaction": tx, "units": [unit]}
    outcome = connect(DeployFront([(409, deploy_answer(refused=refused))])).deploy(DEFINITIONS, "sandbox")
    assert isinstance(outcome, Refused) and outcome.refusal.code == "JG0900" and outcome.refusal.units == (unit,) and outcome.calls == 1


def test_kinds_that_wait_for_the_sealer_are_the_outcome_and_a_deploy_that_never_finishes_ends_after_its_calls() -> None:
    sealing = connect(DeployFront([(200, deploy_answer(sealing=["Note"])) for _ in range(50)])).deploy(DEFINITIONS, "sandbox", interval=0.001, timeout=0.005)
    assert isinstance(sealing, DeployTimedOut) and sealing.kinds == ("Note",)
    from sysregister.names import attribute_of

    step = {"act": "declare_facts", "wall": ENV_WALL, "project": WALL, "reason": "again", "attributes": [attribute_of(WALL, "status")]}
    never = connect(DeployFront([(200, deploy_answer(next=[step])) for _ in range(8)])).deploy(DEFINITIONS, "sandbox")
    assert isinstance(never, Unfinished) and never.calls == 8


def test_a_deploy_to_the_environment_the_key_is_not_of_is_refused_before_a_deploy_call_and_a_step_for_another_wall_is_never_signed() -> None:
    front = DeployFront([])
    with pytest.raises(sysregister.KeyIsOfAnotherEnvironment):
        connect(front).deploy(DEFINITIONS, "production")
    assert front.bodies == []
    foreign = {"act": "declare_facts", "wall": issue_id(), "project": WALL, "reason": "x", "attributes": []}
    with pytest.raises(StepWallForeign):
        connect(DeployFront([(200, deploy_answer(next=[foreign]))])).deploy(DEFINITIONS, "sandbox")


def test_a_step_is_one_of_three_acts_each_read_by_its_own_fields_and_one_outside_the_contract_is_a_wire_error() -> None:
    with pytest.raises(WireError, match="none of declare_facts, declare_kind or move"):
        connect(DeployFront([(200, deploy_answer(next=[{"act": "burn", "wall": ENV_WALL, "project": WALL, "reason": "x"}]))])).deploy(DEFINITIONS, "sandbox")
    with pytest.raises(WireError, match="no field kind"):
        connect(DeployFront([(200, deploy_answer(next=[{"act": "declare_kind", "wall": WALL, "project": WALL, "reason": "x"}]))])).deploy(DEFINITIONS, "sandbox")
    with pytest.raises(WireError, match="neither sandbox nor production"):
        connect(DeployFront([(200, deploy_answer(environment="staging"))])).deploy(DEFINITIONS, "sandbox")
    kind_step = {"act": "declare_kind", "wall": WALL, "project": WALL, "reason": "declares Note", "kind": "Note", "version": 1, "class": 1, "body": to_base64(b"\x01\x02")}
    move_step = {**kind_step, "act": "move", "wall": ENV_WALL, "declaring": to_base64(b"\x09")}
    outcome = connect(DeployFront([(200, deploy_answer(next=[kind_step, move_step])), (200, deploy_answer(done=True))])).deploy(DEFINITIONS, "sandbox")
    assert isinstance(outcome, Done) and outcome.calls == 2


def test_an_unreadable_secret_is_refused_when_connecting_before_any_call() -> None:
    with pytest.raises(sysregister.SecretKeyUnreadable):
        sysregister.sreg(url="http://front.test", secret_key="jk_secret_nope")


def test_the_definitions_a_client_is_given_must_be_readable_when_connecting() -> None:
    from sysregister.definitions import DefinitionsUnreadable

    with pytest.raises(DefinitionsUnreadable):
        sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, definitions="[]")


def test_the_command_a_deploy_signs_names_the_action_of_its_operation() -> None:
    from sysregister.names import attribute_of

    step = {"act": "declare_facts", "wall": WALL, "project": WALL, "reason": "declares", "attributes": [attribute_of(WALL, "status")]}
    front = DeployFront([(200, deploy_answer(next=[step])), (200, deploy_answer(done=True))])
    connect(front).deploy(DEFINITIONS, "sandbox")
    command = from_base64(str(proofs_acts(front.bodies[1])[0]["command"]))
    assert id_bytes(action_of(Operation.DECLARE)) in command


def proofs_acts(body: dict[str, object]) -> list[dict[str, object]]:
    acts = list_of(body["acts"])
    result: list[dict[str, object]] = []
    for each in acts:
        assert isinstance(each, dict)
        result.append({str(name): value for name, value in each.items()})
    return result
