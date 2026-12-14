"""A membership kind's nodes on the developer's client, against a fake front (the real one is met in live/test_nodes.py).

The fake front checks what a real one checks of the SDK's requests: every proof is the key's signature over the claim naming the wall the path
names, the hash of what is asked and, for an act, the action of its one operation (crates/front/src/keys.rs, reading.rs, lib.rs).
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field

import httpx
import pytest

import sysregister
from sysregister.body import body_hash
from sysregister.command import Operation, action_of
from sysregister.errors import EngineRefused, SregRefusal
from sysregister.ids import Id, id_micros, issue_id
from sysregister.names import attribute_of
from sysregister.node_id import begun_node_id
from sysregister.nodes import NodeDefinitionsNeeded, NodeKindNotHeld, NotAMembershipKind
from sysregister.octets import to_base64
from sysregister.wire import Asked, read_hash, read_named_hash
from tests.test_developer import ENV_AGENT, ENV_WALL, SECRET_TEXT, WALL, header_proof, json_of, place_answer, proof_holds, proofs

DEFINITIONS = """{"kinds":[
  {"name":"Deal","atom":"membership","access":"open","state":"stage","first":"open","steps":[],
   "facts":[{"name":"stage","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":6,"format":["letter"],"choices":{"only":["open","closed"]}}}],
   "membership":{"node_states":["open","closed"],"member_states":["active"],"member_kinds":["Sale","Vehicle","Buyer"],
   "counts":[{"node_state":"open","member_state":"active","per_node":{"type":"at_most","n":3},"per_member":{"type":"any"}}],
   "pairs":"once","duplicates":"refused","direction":"flat"}},
  {"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[]}
]}"""

SALE, VEHICLE, BUYER = issue_id(), issue_id(), issue_id()
NODE = issue_id()
OPERATIONS = {"nodes_begun": Operation.JOIN, "joins": Operation.JOIN, "leaves": Operation.LEAVE}


def operation_of(body: dict[str, object]) -> Operation:
    for part, operation in OPERATIONS.items():
        if body[part]:
            return operation
    raise AssertionError("the body names no part")


@dataclass
class NodeFront:
    """A fake front for a wall that holds the membership kind Deal at version 2, and answers what the test sets."""

    held: bool = True
    refuse: str | None = None
    units: dict[str, list[Id]] = field(default_factory=dict)
    members: list[tuple[Id, bool]] = field(default_factory=list)
    seen: list[httpx.Request] = field(default_factory=list)
    acts: list[dict[str, object]] = field(default_factory=list)
    transactions: list[Id] = field(default_factory=list)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{jowgik_key()}/place":
            return httpx.Response(200, json=place_answer())
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/kinds":
            proof_holds(header_proof(request), ENV_WALL, read_hash(Asked.KINDS, ENV_WALL), agent=ENV_AGENT)
            kinds = [{"name": "Deal", "class_name": "membership", "version": 2}] if self.held else [{"name": "Deal", "class_name": "entity", "version": 1}]
            return httpx.Response(200, json={"kinds": kinds})
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/acts":
            sent = json_of(request)
            text = str(sent["body"])
            body: dict[str, object] = json.loads(text)
            digest = body_hash(text)
            assert sent["hash"] == to_base64(digest)
            proof_holds(proofs(sent["proof"]), ENV_WALL, digest, agent=ENV_AGENT, action=action_of(operation_of(body)))
            self.acts.append(body)
            transaction = issue_id()
            self.transactions.append(transaction)
            if self.refuse is not None:
                return httpx.Response(409, json={"outcome": "refused", "code": self.refuse, "transaction": transaction, "time": 5})
            return httpx.Response(200, json={"outcome": "applied", "transaction": transaction, "time": 1_700_000_000_000_000})
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/nodes/{NODE}/members":
            proof_holds(header_proof(request), ENV_WALL, read_hash(Asked.MEMBERS, NODE), agent=ENV_AGENT)
            rows = [{"atom": "record", "member": unit, "current": current, "changes": []} for unit, current in self.members]
            return httpx.Response(200, json={"node": NODE, "kind": "Deal", "version": 2, "members": rows})
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/units":
            kind = request.url.params["kind"]
            proof_holds(header_proof(request), ENV_WALL, read_named_hash(Asked.UNITS, ENV_WALL, kind), agent=ENV_AGENT)
            listed = [{"unit": unit, "kind": kind, "version": 1, "transaction": issue_id()} for unit in self.units.get(kind, [])]
            return httpx.Response(200, json={"kind": kind, "units": listed})
        return httpx.Response(404, json={"code": "JG0404"})


def jowgik_key() -> Id:
    return sysregister.SecretKey.parse(SECRET_TEXT).key_id


def connect(front: NodeFront, definitions: str | None = DEFINITIONS) -> sysregister.Sreg:
    return sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, definitions=definitions, client=httpx.Client(transport=httpx.MockTransport(front)))


def test_a_node_is_begun_by_one_act_of_the_operation_join_at_the_version_the_wall_holds_in_the_kinds_first_state() -> None:
    front = NodeFront()
    begun = connect(front).node_kind("Deal").begin(SALE, [VEHICLE, BUYER])
    assert front.acts == [
        {
            **front.acts[0],
            "nodes_begun": [
                {
                    "first": {"unit": SALE},
                    "others": [{"unit": VEHICLE}, {"unit": BUYER}],
                    "facts": [{"attribute": attribute_of(WALL, "stage"), "value": {"type": "text", "value": "open"}}],
                    "kind": {"name": "Deal", "version": 2},
                }
            ],
        }
    ]
    assert front.acts[0]["starts"] == [] and front.acts[0]["joins"] == [] and front.acts[0]["reason"] == "begins a Deal"
    assert begun.transaction == front.transactions[0] and begun.time == 1_700_000_000_000_000


def test_the_nodes_id_is_the_one_its_wall_transaction_and_position_derive() -> None:
    front = NodeFront()
    begun = connect(front).node_kind("Deal").begin(SALE)
    assert begun.node == begun_node_id(ENV_WALL, begun.transaction, 0)
    assert begun.node != begun_node_id(ENV_WALL, begun.transaction, 1)
    assert begun.node != begun_node_id(WALL, begun.transaction, 0)
    assert id_micros(begun.node) == id_micros(begun.transaction)


def test_a_node_may_begin_in_a_state_the_caller_names_and_say_why() -> None:
    front = NodeFront()
    connect(front).node_kind("Deal").begin(SALE, state="closed", reason="the deal is closed from the start")
    nodes = front.acts[0]["nodes_begun"]
    assert isinstance(nodes, list) and nodes[0]["facts"][0]["value"] == {"type": "text", "value": "closed"}
    assert front.acts[0]["reason"] == "the deal is closed from the start"


def test_a_join_and_a_leave_are_each_one_act_of_their_own_operation() -> None:
    front = NodeFront()
    deal = connect(front).node_kind("Deal")
    joined = deal.join(NODE, VEHICLE)
    left = deal.leave(NODE, VEHICLE)
    assert front.acts[0]["joins"] == [{"member": {"unit": VEHICLE}, "node": NODE}] and front.acts[0]["leaves"] == []
    assert front.acts[1]["leaves"] == [{"member": {"unit": VEHICLE}, "node": NODE}] and front.acts[1]["joins"] == []
    assert (joined.transaction, left.transaction) == (front.transactions[0], front.transactions[1])


def test_the_members_now_are_the_current_rows_of_the_node_and_no_role_is_written() -> None:
    front = NodeFront(members=[(SALE, True), (VEHICLE, False), (BUYER, True)])
    deal = connect(front).node_kind("Deal")
    assert deal.members(NODE) == (SALE, BUYER)
    deal.join(NODE, VEHICLE)
    assert "role" not in json.dumps(front.acts)


def test_the_members_by_kind_are_asked_of_each_member_kind_the_file_names_for_the_node_kind() -> None:
    other = issue_id()
    front = NodeFront(members=[(SALE, True), (VEHICLE, True)], units={"Sale": [SALE, other], "Vehicle": [VEHICLE], "Buyer": [BUYER]})
    found = connect(front).node_kind("Deal").members_by_kind(NODE)
    assert found == {"Sale": (SALE,), "Vehicle": (VEHICLE,), "Buyer": ()}
    asked = [each.url.params["kind"] for each in front.seen if each.url.path.endswith("/units")]
    assert asked == ["Sale", "Vehicle", "Buyer"]


def test_a_kind_the_wall_holds_as_no_membership_is_not_begun_and_no_act_is_sent() -> None:
    front = NodeFront(held=False)
    with pytest.raises(NodeKindNotHeld):
        connect(front).node_kind("Deal").begin(SALE)
    assert front.acts == []


def test_a_client_without_definitions_or_a_kind_that_is_no_membership_is_refused_before_any_request() -> None:
    front = NodeFront()
    with pytest.raises(NodeDefinitionsNeeded):
        connect(front, definitions=None).node_kind("Deal").begin(SALE)
    with pytest.raises(NotAMembershipKind):
        connect(front).node_kind("Note").members_by_kind(NODE)
    with pytest.raises(NotAMembershipKind):
        connect(front).node_kind("Missing").begin(SALE)
    assert front.seen == []


def test_the_engines_refusal_of_a_unit_of_a_kind_the_node_does_not_name_is_its_own_code() -> None:
    front = NodeFront(refuse="JG1348")
    with pytest.raises(SregRefusal) as refused:
        connect(front).node_kind("Deal").begin(SALE, [issue_id()])
    assert refused.value.code == "JG1348" and isinstance(refused.value.came, EngineRefused)
    assert len(front.acts) == 1
