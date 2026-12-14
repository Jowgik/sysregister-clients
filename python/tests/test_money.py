"""Money by currency name against a fake front (no live front exists for these tests: httpx's mock transport stands in for it).

The fake checks what a real front checks of the SDK's requests: every proof is an Ed25519 signature of the key's public half over the leaf
of the claim, naming the wall the path names and the hash of what is asked. A transfer is written by the currency's name, translated by
the front, signed over the text it answered under the action of Transfer, and the holdings of a unit's read are exact whole numbers.
"""

from __future__ import annotations

import base64
import json

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from sysregister.claim import Claim, NoCustomKey, message
from sysregister.command import Operation, Transfer, called
from sysregister.definitions import DefinitionsUnreadable, compile_definitions, measure_in
from sysregister.errors import SregRefusal
from sysregister.ids import Id, id_bytes, issue_id, parse_id
from sysregister.measures import MeasureNameMalformed, is_measure_name, measure_of
from sysregister.money import EntryEmpty, Holding, Ledger, Move, MoveAmountUnwritable, entry_content, ledger
from sysregister.names import attribute_of
from sysregister.octets import from_base64
from sysregister.secretkey import SECRET_PREFIX, SecretKey
from sysregister.wire import Asked, looked_hash, read_hash

SEED = bytes(range(1, 33))
WALL, ORIGIN, KEY, ENV_WALL = issue_id(), issue_id(), issue_id(), issue_id()
PROJECT_AGENT, ENV_AGENT = issue_id(), issue_id()
SECRET_TEXT = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(WALL) + id_bytes(ORIGIN) + id_bytes(KEY)).decode("ascii").rstrip("=")
PUBLIC = SecretKey.parse(SECRET_TEXT).key.public_bytes

# Held equal to the front's `Names::measure` by crates/front/tests/def_transaction/definitions.rs, which asserts the same two ids.
VECTOR_PROJECT = parse_id("01950000-0000-7000-8000-000000000a11")
VECTOR_KRW = parse_id("00000000-0000-7d15-90ab-633aa7c2a891")
VECTOR_USD = parse_id("00000000-0000-7299-810f-5d52022ccda7")

BANK = (
    '{"kinds":[{"name":"Account","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":['
    '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":"any"}}],'
    '"value":{"owe":false,"hold":true,"measures":["KRW","USD"]}},'
    '{"name":"Plain","atom":"entity","access":"open","state":"status","first":"open","steps":[],"facts":['
    '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":"any"}}]}]}'
)


def test_a_currency_is_one_id_in_a_project_and_the_vectors_are_the_fronts() -> None:
    assert measure_of(VECTOR_PROJECT, "KRW") == VECTOR_KRW
    assert measure_of(VECTOR_PROJECT, "USD") == VECTOR_USD
    assert measure_of(VECTOR_PROJECT, "KRW") != measure_of(issue_id(), "KRW")
    assert measure_of(VECTOR_PROJECT, "KRW") != attribute_of(VECTOR_PROJECT, "krw")


def test_a_currency_name_is_capitals_digits_and_underscores_the_first_a_letter() -> None:
    assert all(is_measure_name(each) for each in ["KRW", "USD", "A1", "X_Y"])
    assert not any(is_measure_name(each) for each in ["", "krw", "1KRW", "_KRW", "K RW", "K" * 65])
    with pytest.raises(MeasureNameMalformed):
        measure_of(VECTOR_PROJECT, "krw")


def test_the_definitions_file_names_each_kinds_currencies_and_each_currency_once() -> None:
    defined = compile_definitions(VECTOR_PROJECT, BANK)
    assert [(each.name, each.measure) for each in defined.measures] == [("KRW", VECTOR_KRW), ("USD", VECTOR_USD)]
    assert [(each.name, [m.name for m in each.measures]) for each in defined.kinds] == [("Account", ["KRW", "USD"]), ("Plain", [])]
    assert measure_in(defined, "USD") == VECTOR_USD and measure_in(defined, "EUR") is None


def test_a_currency_written_in_lowercase_or_a_value_with_no_sides_is_refused_naming_the_field() -> None:
    lower = BANK.replace('"KRW","USD"', '"krw"')
    with pytest.raises(DefinitionsUnreadable, match=r"kinds\[0\]\.value\.measures\[0\]"):
        compile_definitions(VECTOR_PROJECT, lower)
    no_sides = BANK.replace('"owe":false,"hold":true,', "")
    with pytest.raises(DefinitionsUnreadable, match=r"kinds\[0\]\.value\.owe"):
        compile_definitions(VECTOR_PROJECT, no_sides)


def test_an_entry_is_one_content_of_transfers_each_currency_its_measure_and_calls_transfer() -> None:
    source, alice = issue_id(), issue_id()
    content = entry_content("pays", VECTOR_PROJECT, [Move("KRW", 1000, source, alice), Move("USD", 2**62, source, alice)])
    assert content.reason == "pays"
    assert content.transfers == (Transfer(VECTOR_KRW, 1000, source, alice), Transfer(VECTOR_USD, 2**62, source, alice))
    assert called(content) == Operation.TRANSFER


def test_an_entry_with_no_move_a_malformed_currency_and_an_unwritable_amount_are_refused_before_anything_is_sent() -> None:
    source, alice = issue_id(), issue_id()
    with pytest.raises(EntryEmpty):
        entry_content("nothing", VECTOR_PROJECT, [])
    with pytest.raises(MeasureNameMalformed):
        entry_content("pays", VECTOR_PROJECT, [Move("won", 1, source, alice)])
    with pytest.raises(MoveAmountUnwritable):
        entry_content("pays", VECTOR_PROJECT, [Move("KRW", 2**63, source, alice)])
    with pytest.raises(MoveAmountUnwritable):
        entry_content("pays", VECTOR_PROJECT, [Move("KRW", True, source, alice)])


class Front:
    """A fake front: place, translate, act and a unit's read, each as the contract says."""

    def __init__(self, refuse: str | None = None) -> None:
        self.seen: list[httpx.Request] = []
        self.acted: list[bytes] = []
        self.refuse = refuse
        self.held: dict[Id, list[dict[str, object]]] = {}

    def proof_holds(self, proof: dict[str, str], wall: Id, payload: bytes, action: Id | None = None) -> None:
        claim = Claim(wall, parse_id(proof["id"]), parse_id(proof["origin"]), parse_id(proof["agent"]), parse_id(proof["action"]), payload, NoCustomKey())
        assert claim.origin == ORIGIN and parse_id(proof["key"]) == KEY
        if action is not None:
            assert claim.action == action
        Ed25519PublicKey.from_public_bytes(PUBLIC).verify(from_base64(proof["signature"]), message(claim, KEY))

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{KEY}/place":
            self.proof_holds(json.loads(request.headers["jowgik-proof"]), WALL, read_hash(Asked.PLACE, KEY))
            return httpx.Response(
                200,
                json={"key": KEY, "name": "jk_key_test_abcdefghijklmnopqrstuvwx", "environment": "sandbox", "origin": ORIGIN, "project": {"wall": WALL, "agent": PROJECT_AGENT}, "environment_wall": {"wall": ENV_WALL, "agent": ENV_AGENT}},
            )
        sent = json.loads(request.content)
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts":
            self.acted.append(from_base64(str(sent["command"])))
            if self.refuse is not None:
                return httpx.Response(409, json={"outcome": "refused", "code": self.refuse, "transaction": issue_id(), "time": 5})
            return httpx.Response(200, json={"outcome": "applied", "transaction": issue_id(), "time": 1_700_000_000_000_000, "units": []})
        if request.method == "POST" and path.startswith(f"/v1/walls/{ENV_WALL}/units/") and path.endswith("/named"):
            unit = parse_id(path.split("/")[5])
            self.proof_holds(sent["proof"], ENV_WALL, looked_hash(unit, []))
            assert sent["names"] == [] and sent["project"] == WALL
            return httpx.Response(200, json={"unit": unit, "kind": "Account", "kind_version": 1, "facts": [], "versions": [], "holdings": self.held.get(unit, [])})
        return httpx.Response(404, json={"code": "JG0404"})


def bank(front: Front) -> Ledger:
    return ledger("http://front.test", SECRET_TEXT, client=httpx.Client(transport=httpx.MockTransport(front)))


def test_a_transfer_is_one_signed_command_posted_to_the_acts_route_naming_the_measure_the_projects_names_give_the_currency() -> None:
    front = Front()
    source, alice = issue_id(), issue_id()
    applied = bank(front).transfer([Move("KRW", 1000, source, alice)])
    assert applied.time == 1_700_000_000_000_000
    assert [(each.method, each.url.path) for each in front.seen] == [
        ("GET", f"/v1/keys/{KEY}/place"),
        ("POST", f"/v1/walls/{ENV_WALL}/acts"),
    ]
    command = front.acted[0]
    for wanted in (measure_of(WALL, "KRW"), source, alice):
        assert id_bytes(wanted) in command, f"the command names {wanted}"
    assert b"moves value in 1 move" in command, "the command states its reason"


def test_the_engines_refusal_of_a_move_is_a_refusal_with_its_code() -> None:
    front = Front(refuse="JG312")
    with pytest.raises(SregRefusal) as refused:
        bank(front).transfer([Move("KRW", 5, issue_id(), issue_id())], reason="pays")
    assert refused.value.code == "JG312" and refused.value.status == 409


def test_the_holdings_of_a_unit_are_read_exactly_and_a_balance_is_asked_by_currency() -> None:
    front = Front()
    alice, never = issue_id(), issue_id()
    front.held[alice] = [
        {"measure": measure_of(WALL, "KRW"), "balance": 2**62 + 1, "transaction": issue_id()},
        {"measure": measure_of(WALL, "USD"), "balance": -7, "transaction": issue_id()},
    ]
    money = bank(front)
    holdings = money.holdings(alice)
    assert [each.balance for each in holdings] == [2**62 + 1, -7] and all(isinstance(each, Holding) for each in holdings)
    assert money.balance(alice, "KRW") == 2**62 + 1 and money.balance(alice, "USD") == -7
    assert money.balance(alice, "EUR") is None and money.balance(never, "KRW") is None
    assert sum(1 for each in front.seen if each.url.path.endswith("/place")) == 1, "the place is read once"
