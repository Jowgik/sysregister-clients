"""The history reads of the Sreg client against a fake front: outcome, replay, head, versions and declaring each sign the read hash of
their route on the environment wall and read the answer's fields."""

from __future__ import annotations

import base64
import json

import httpx
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

import sysregister
from sysregister.claim import Claim, NoCustomKey, message
from sysregister.errors import WireError
from sysregister.fields import Fields
from sysregister.fact import AmountValue, TextValue
from sysregister.history import (
    BlockEntry,
    Finding,
    KindDeclaring,
    LeafProof,
    Replay,
    SealedAction,
    SealedBlock,
    SealedFact,
    SignedHead,
    TransactionOutcome,
    UnitVersion,
    UnitVersions,
    VersionFact,
    kind_declaring_of,
)
from sysregister.ids import Id, id_bytes, issue_id, parse_id
from sysregister.leaf import Domain, f_id, f_int, f_text, leaf
from sysregister.octets import from_base64, to_base64
from sysregister.secretkey import SECRET_PREFIX, SecretKey
from sysregister.wire import (
    PROOF_HEADER,
    READ_TAG,
    Asked,
    read_hash,
    read_named_hash,
    read_numbered_hash,
)

SEED = bytes(range(1, 33))
WALL, ORIGIN, KEY, ENV_WALL = issue_id(), issue_id(), issue_id(), issue_id()
PROJECT_AGENT, ENV_AGENT = issue_id(), issue_id()
SECRET_TEXT = SECRET_PREFIX + base64.urlsafe_b64encode(SEED + id_bytes(WALL) + id_bytes(ORIGIN) + id_bytes(KEY)).decode("ascii").rstrip("=")
PUBLIC = SecretKey.parse(SECRET_TEXT).key.public_bytes


def place_answer() -> dict[str, object]:
    return {
        "key": KEY,
        "name": "jk_key_test_abcdefghijklmnopqrstuvwx",
        "environment": "sandbox",
        "origin": ORIGIN,
        "project": {"wall": WALL, "agent": PROJECT_AGENT},
        "environment_wall": {"wall": ENV_WALL, "agent": ENV_AGENT},
    }


def header_proof(request: httpx.Request) -> dict[str, str]:
    parsed = json.loads(request.headers[PROOF_HEADER])
    assert isinstance(parsed, dict)
    return {str(name): str(each) for name, each in parsed.items()}


def proof_holds(proof: dict[str, str], wall: Id, payload: bytes, agent: Id) -> None:
    claim = Claim(wall, parse_id(proof["id"]), parse_id(proof["origin"]), parse_id(proof["agent"]), parse_id(proof["action"]), payload, NoCustomKey())
    assert claim.origin == ORIGIN and parse_id(proof["key"]) == KEY and claim.agent == agent
    Ed25519PublicKey.from_public_bytes(PUBLIC).verify(from_base64(proof["signature"]), message(claim, KEY))


def connect(handler) -> sysregister.Sreg:
    return sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, client=httpx.Client(transport=httpx.MockTransport(handler)))


def test_a_numbered_read_hash_is_the_leaf_of_the_read_tag_what_it_asks_the_wall_and_the_number() -> None:
    wall = issue_id()
    assert read_numbered_hash(Asked.HEADS, wall, 5) == leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(Asked.HEADS)), f_id(wall), f_int(5)])
    assert read_numbered_hash(Asked.HEADS, wall, 5) != read_numbered_hash(Asked.HEADS, wall, 6)
    assert read_numbered_hash(Asked.HEADS, wall, 5) != read_hash(Asked.HEADS, wall)
    assert read_numbered_hash(Asked.HEADS, wall, 5) != read_named_hash(Asked.HEADS, wall, "5")


def test_the_sreg_history_calls_sign_the_read_hash_of_each_route_and_read_the_answer() -> None:
    transaction, trigger, action, unit, attribute, node, kind = issue_id(), issue_id(), issue_id(), issue_id(), issue_id(), issue_id(), "Note"
    sibling = bytes([5]) * 32
    outcome_answer = {
        "transaction": transaction,
        "outcome": "applied",
        "code": None,
        "reason": "starts a Note",
        "time": 1_700_000_000_000_000,
        "trigger": trigger,
        "agent": ENV_AGENT,
        "action": action,
    }
    replay_answer = {"wall": ENV_WALL, "acts": 3, "findings": [{"act": action, "sequence": 2, "difference": {"case": "no_act"}}]}
    head_answer = {"wall": ENV_WALL, "number": 5, "head": to_base64(bytes([1]) * 32), "signature": to_base64(bytes([2]) * 64)}
    versions_answer = {
        "unit": unit,
        "kind": "Note",
        "kind_version": 2,
        "versions": [
            {
                "version": 1,
                "transaction": transaction,
                "time": 1_700_000_000_000_000,
                "facts": [
                    {"name": "status", "attribute": attribute, "line": 1, "value_type": 4, "value": to_base64(b"draft"), "stance": 1},
                    {"name": None, "attribute": attribute, "line": 2, "value_type": 2, "value": to_base64((5).to_bytes(8, "big")), "stance": 2},
                ],
            }
        ],
    }
    declaring_answer = {
        "wall": ENV_WALL,
        "kind": kind,
        "version": 1,
        "transaction": transaction,
        "action": {
            "id": action,
            "trigger": trigger,
            "node": node,
            "time": 1_700_000_000_000_000,
            "kind": kind,
            "kind_version": 1,
            "leaf": to_base64(bytes([1]) * 32),
            "facts": [{"attribute": attribute, "value_type": 4, "value": to_base64(b"active")}],
        },
        "block": {
            "wall": ENV_WALL,
            "sequence": 1,
            "wall_root": to_base64(bytes([2]) * 32),
            "entries": [{"table": "actions", "count": 1, "root": to_base64(bytes([3]) * 32)}],
            "head": to_base64(bytes([4]) * 32),
        },
        "proof": {"index": 0, "size": 1, "path": [to_base64(sibling)]},
        "signature": to_base64(bytes([6]) * 64),
        "encoded": to_base64(b"sealed"),
    }
    seen: list[httpx.Request] = []

    def front(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{KEY}/place":
            proof_holds(header_proof(request), WALL, read_hash(Asked.PLACE, KEY), KEY)
            return httpx.Response(200, json=place_answer())
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/outcomes/{transaction}":
            proof_holds(header_proof(request), ENV_WALL, read_hash(Asked.OUTCOME, transaction), ENV_AGENT)
            return httpx.Response(200, json=outcome_answer)
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/replay":
            proof_holds(header_proof(request), ENV_WALL, read_hash(Asked.REPLAY, ENV_WALL), ENV_AGENT)
            return httpx.Response(200, json=replay_answer)
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/heads/5":
            proof_holds(header_proof(request), ENV_WALL, read_numbered_hash(Asked.HEADS, ENV_WALL, 5), ENV_AGENT)
            return httpx.Response(200, json=head_answer)
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/units/{unit}/versions":
            proof_holds(header_proof(request), ENV_WALL, read_hash(Asked.VERSIONS, unit), ENV_AGENT)
            return httpx.Response(200, json=versions_answer)
        if request.method == "GET" and path == f"/v1/walls/{ENV_WALL}/kinds/{kind}/declaring":
            proof_holds(header_proof(request), ENV_WALL, read_named_hash(Asked.DECLARING, ENV_WALL, kind), ENV_AGENT)
            return httpx.Response(200, json=declaring_answer)
        return httpx.Response(404, json={"code": "JG0404"})

    db = connect(front)
    outcome = db.outcome(transaction)
    replay = db.replay()
    head = db.head(5)
    versions = db.versions(unit)
    declaring = db.declaring(kind)

    assert [(each.method, each.url.path) for each in seen] == [
        ("GET", f"/v1/keys/{KEY}/place"),
        ("GET", f"/v1/walls/{ENV_WALL}/outcomes/{transaction}"),
        ("GET", f"/v1/walls/{ENV_WALL}/replay"),
        ("GET", f"/v1/walls/{ENV_WALL}/heads/5"),
        ("GET", f"/v1/walls/{ENV_WALL}/units/{unit}/versions"),
        ("GET", f"/v1/walls/{ENV_WALL}/kinds/{kind}/declaring"),
    ]
    assert outcome == TransactionOutcome(transaction, "applied", None, "starts a Note", 1_700_000_000_000_000, trigger, ENV_AGENT, action)
    assert replay == Replay(ENV_WALL, 3, (Finding(action, 2, {"case": "no_act"}),))
    assert head == SignedHead(ENV_WALL, 5, bytes([1]) * 32, bytes([2]) * 64)
    assert versions == UnitVersions(
        unit,
        "Note",
        2,
        (
            UnitVersion(
                1,
                transaction,
                1_700_000_000_000_000,
                (
                    VersionFact("status", attribute, 1, 4, TextValue("draft"), "assert"),
                    VersionFact(None, attribute, 2, 2, AmountValue(5), "retract"),
                ),
            ),
        ),
    )
    assert declaring == KindDeclaring(
        ENV_WALL,
        kind,
        1,
        transaction,
        SealedAction(
            action,
            trigger,
            node,
            1_700_000_000_000_000,
            kind,
            1,
            bytes([1]) * 32,
            (SealedFact(attribute, 4, b"active"),),
        ),
        SealedBlock(
            ENV_WALL,
            1,
            None,
            bytes([2]) * 32,
            (BlockEntry("actions", 1, bytes([3]) * 32),),
            bytes([4]) * 32,
        ),
        LeafProof(0, 1, (sibling,)),
        bytes([6]) * 64,
        b"sealed",
    )


def test_a_history_answer_outside_the_contract_is_a_wire_error_naming_it() -> None:
    transaction = issue_id()

    def front(request: httpx.Request) -> httpx.Response:
        if request.url.path == f"/v1/keys/{KEY}/place":
            return httpx.Response(200, json=place_answer())
        return httpx.Response(200, json={"transaction": transaction})

    with pytest.raises(WireError, match="no field outcome"):
        connect(front).outcome(transaction)


def test_a_signed_head_of_another_length_is_a_wire_error() -> None:
    def front(request: httpx.Request) -> httpx.Response:
        if request.url.path == f"/v1/keys/{KEY}/place":
            return httpx.Response(200, json=place_answer())
        return httpx.Response(200, json={"wall": ENV_WALL, "number": 5, "head": to_base64(bytes(31)), "signature": to_base64(bytes(64))})

    with pytest.raises(WireError, match="field head is 31 bytes, not 32"):
        connect(front).head(5)


def test_a_declaring_answer_with_a_previous_head_reads_it_and_refuses_a_short_sibling() -> None:
    wall, transaction, action, trigger, node, attribute = issue_id(), issue_id(), issue_id(), issue_id(), issue_id(), issue_id()

    def hashed(byte: int) -> str:
        return to_base64(bytes([byte]) * 32)

    answer = {
        "wall": wall,
        "kind": "Agent",
        "version": 1,
        "transaction": transaction,
        "action": {"id": action, "trigger": trigger, "node": node, "time": 1, "kind": "Agent", "kind_version": 1, "leaf": hashed(1), "facts": [{"attribute": attribute, "value_type": 4, "value": to_base64(b"active")}]},
        "block": {"wall": wall, "sequence": 2, "previous": hashed(9), "wall_root": hashed(2), "entries": [{"table": "actions", "count": 1, "root": hashed(3)}], "head": hashed(4)},
        "proof": {"index": 0, "size": 1, "path": [hashed(5)]},
        "signature": to_base64(bytes([6]) * 64),
        "encoded": to_base64(b"sealed"),
    }
    read = kind_declaring_of(Fields("a declaring", answer))
    assert read.block.previous == bytes([9]) * 32
    short = {**answer, "proof": {"index": 0, "size": 1, "path": [to_base64(bytes([5]) * 31)]}}
    with pytest.raises(WireError, match="a sibling of path is 31 bytes, not 32"):
        kind_declaring_of(Fields("a declaring", short))
