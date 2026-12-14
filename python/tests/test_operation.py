"""A call of an operation kind by its name (ADR 0004; founder, 2026-12-01: "yes. transfer is an act, no?").

Two kinds of check. The bytes of a call command are held equal, byte for byte, to what the engine writes for the same call
(crates/front/tests/bytes_call.rs writes the file this reads), so the SDK states the call as the engine reads it. The client's behaviour is
held against a fake front: the call is one signed command (never a body, which cannot carry the request key a value ask needs, JG414), it
carries the version the wall holds in force, a call with no amount is refused before anything is sent, and the engine's refusal of the act,
with its code, is the call's refusal. That the engine applies such an act whole, and refuses an unbalanced one writing nothing, is
crates/front/tests/call_transfer over real HTTP.
"""

from __future__ import annotations

import base64
import json
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx
import pytest

import sysregister
from sysregister.claim import Signer
from sysregister.command import Content, Operation, command_hash, sign_command_under
from sysregister.definitions import compile_definitions
from sysregister.errors import EngineRefused, SregRefusal
from sysregister.ids import Id, id_bytes, issue_id, parse_id
from sysregister.key import OriginKey, Place
from sysregister.named import Amount, Decimal, FactInput, FactValueMismatch
from sysregister.octets import from_base64
from sysregister.operation import (
    OperationArgumentMissing,
    OperationArgumentUnknown,
    OperationNotDefined,
    OperationNotHeld,
    call_content,
    call_of,
)
from sysregister.secretkey import SECRET_PREFIX

from .support import Json, written

SEED = bytes(range(1, 33))
WALL, ORIGIN, KEY, ENV_WALL = issue_id(), issue_id(), issue_id(), issue_id()
PROJECT_AGENT, ENV_AGENT = issue_id(), issue_id()
SECRET_TEXT = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(WALL) + id_bytes(ORIGIN) + id_bytes(KEY)).decode("ascii").rstrip("=")

STATUS = '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":"any"}}'

# A sale kind, an account kind that holds won, and the operation that starts a sale and moves its price from the payer to the till.
SHOP = (
    '{"kinds":['
    f'{{"name":"Sale","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":[{STATUS}]}},'
    f'{{"name":"Account","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":[{STATUS}],"value":{{"owe":true,"hold":true,"measures":["KRW"]}}}},'
    f'{{"name":"PaySale","atom":"operation","access":"open","state":"status","first":"open","steps":[],"facts":[{STATUS}],"operation":{{"name":"PaySale","grant":"start",'
    '"parameters":[{"name":"label","type":"text"},{"name":"price","type":"amount"},{"name":"ratio","type":"decimal"},{"name":"payer","type":{"unit":"Account"}},{"name":"till","type":{"unit":"Account"}}],'
    '"steps":[{"start":{"unit":"sale","kind":"Sale","facts":[{"fact":"title","parameter":"label"}]}},{"transfer":{"from":"payer","to":"till","currency":"KRW","amount":"price"}}],'
    '"attributes":[{"name":"title","sensitive":false}]}}]}'
)


def object_of(value: Json, what: str) -> dict[str, Json]:
    if not isinstance(value, dict):
        raise AssertionError(f"{what} is no object")
    return value


def text_of(engine: dict[str, Json], name: str) -> str:
    found = engine[name]
    if not isinstance(found, str):
        raise AssertionError(f"{name} is no text")
    return found


def number_of(engine: dict[str, Json], name: str) -> int:
    found = engine[name]
    if isinstance(found, bool) or not isinstance(found, int):
        raise AssertionError(f"{name} is no whole number")
    return found


def id_of(engine: dict[str, Json], name: str) -> Id:
    return parse_id(text_of(engine, name))


def test_a_call_command_is_the_bytes_the_engine_writes_for_the_same_call_key_and_ids_and_its_hash_is_the_engines() -> None:
    engine = object_of(written("call_command.json"), "call_command.json")
    key = OriginKey(from_base64(text_of(engine, "secret")))
    place = Place(id_of(engine, "wall"), id_of(engine, "origin"), id_of(engine, "key"), id_of(engine, "agent"))
    operation = compile_definitions(issue_id(), SHOP).operations[0]
    call = call_of(
        operation,
        number_of(engine, "version"),
        {"label": text_of(engine, "label"), "price": Amount(number_of(engine, "price")), "ratio": Decimal("12.50"), "payer": id_of(engine, "payer"), "till": id_of(engine, "till")},
    )
    assert int(call.grant) == number_of(engine, "grant")
    content = Content(id_of(engine, "transaction"), call_content(text_of(engine, "reason"), call).reason, call=call)
    assert command_hash(content) == from_base64(text_of(engine, "hash")), "the hash the claim signs is the engine's"
    made = sign_command_under(Signer(key, place), content, id_of(engine, "claim"))
    wanted = from_base64(text_of(engine, "command"))
    assert made.data == wanted, f"the SDK wrote {len(made.data)} bytes, the engine {len(wanted)}"
    assert made.operation == Operation.START


def test_the_definitions_name_each_operation_kind_with_its_grant_and_parameters_in_the_files_order() -> None:
    defined = compile_definitions(issue_id(), SHOP)
    assert [(each.name, each.grant, [parameter.name for parameter in each.parameters]) for each in defined.operations] == [("PaySale", "start", ["label", "price", "ratio", "payer", "till"])]


def json_of(request: httpx.Request) -> dict[str, object]:
    parsed: dict[str, object] = json.loads(request.content)
    return parsed


@dataclass
class Shop:
    """A fake front: it answers the place read, the kinds read and the acts route, and records what it was asked."""

    held: list[tuple[str, str, int]] = field(default_factory=lambda: [("PaySale", "operation", 3)])
    refuse_with: str | None = None
    seen: list[httpx.Request] = field(default_factory=list)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{KEY}/place":
            return httpx.Response(
                200,
                json={"key": KEY, "name": "jk_key_test_abcdefghijklmnopqrstuvwx", "environment": "sandbox", "origin": ORIGIN, "project": {"wall": WALL, "agent": PROJECT_AGENT}, "environment_wall": {"wall": ENV_WALL, "agent": ENV_AGENT}},
            )
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/kinds":
            kinds = [{"class": 3, "class_name": each[1], "name": each[0], "version": each[2], "transaction": issue_id(), "carried": "declared", "facts": []} for each in self.held]
            return httpx.Response(200, json={"wall": ENV_WALL, "kinds": kinds})
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts":
            if self.refuse_with is not None:
                return httpx.Response(409, json={"outcome": "refused", "code": self.refuse_with, "transaction": issue_id(), "time": 7})
            return httpx.Response(200, json={"outcome": "applied", "transaction": issue_id(), "time": 1})
        return httpx.Response(404, json={"code": "JG0404"})

    def posts(self) -> int:
        return sum(1 for each in self.seen if each.method == "POST")


def connect(front: Callable[[httpx.Request], httpx.Response]) -> sysregister.Sreg:
    return sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, definitions=SHOP, client=httpx.Client(transport=httpx.MockTransport(front)))


def arguments(payer: Id, till: Id) -> dict[str, FactInput | Id]:
    return {"label": "open", "price": sysregister.amount(25000), "ratio": sysregister.decimal("1.5"), "payer": payer, "till": till}


def test_a_call_is_one_signed_command_to_the_acts_route_at_the_version_the_wall_holds_with_the_payment_inside_it_and_no_body() -> None:
    front = Shop()
    payer, till = issue_id(), issue_id()
    applied = connect(front).call("PaySale", arguments(payer, till))
    assert applied.time == 1
    assert [(each.method, each.url.path) for each in front.seen] == [("GET", f"/v1/keys/{KEY}/place"), ("GET", f"/v1/walls/{ENV_WALL}/kinds"), ("POST", f"/v1/walls/{ENV_WALL}/acts")]
    posted = json_of(front.seen[2])
    assert list(posted) == ["command"], "a signed command, never a body"
    command = from_base64(str(posted["command"]))
    for held in [b"PaySale", id_bytes(payer), id_bytes(till), b"open"]:
        assert held in command, "the call names the kind, its argument and the units handed in"


def test_a_call_with_no_amount_is_refused_before_any_act_is_sent_and_so_is_a_name_the_kind_has_no_parameter_of_a_kind_the_definitions_lack_and_a_kind_the_wall_lacks() -> None:
    front = Shop()
    db = connect(front)
    payer, till = issue_id(), issue_id()
    complete = arguments(payer, till)
    without = {name: each for name, each in complete.items() if name != "price"}
    with pytest.raises(OperationArgumentMissing) as missing:
        db.call("PaySale", without)
    assert missing.value.parameter == "price"
    with pytest.raises(OperationArgumentUnknown):
        db.call("PaySale", {**complete, "extra": "x"})
    with pytest.raises(OperationNotDefined):
        db.call("Missing", {})
    with pytest.raises(FactValueMismatch):
        db.call("PaySale", {**complete, "price": "25000"})
    assert front.posts() == 0, "no act was sent for a call that was refused here"
    nothing_held = Shop(held=[])
    with pytest.raises(OperationNotHeld):
        connect(nothing_held).call("PaySale", complete)
    assert nothing_held.posts() == 0


def test_the_engines_refusal_of_the_act_with_its_code_is_the_calls_refusal_and_the_act_is_sent_once() -> None:
    front = Shop(refuse_with="JG1212")
    payer, till = issue_id(), issue_id()
    with pytest.raises(SregRefusal) as refused:
        connect(front).call("PaySale", arguments(payer, till))
    assert refused.value.code == "JG1212" and refused.value.status == 409 and isinstance(refused.value.came, EngineRefused)
    assert front.posts() == 1, "one act, sent once"
