"""The signed read of the Sreg client (`POST /v1/walls/{wall}/reads`) against a fake front: `facts` posts the unit and a proof over
`read_hash(Asked.FACTS, unit)` signed on the environment wall, reads each fact's value by its type, and answers a refusal as a
`SregRefusal` and an answer that lacks a field as a `WireError`."""

from __future__ import annotations

import base64
import json

import httpx
import pytest
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

import sysregister
from sysregister.claim import Claim, NoCustomKey, message
from sysregister.errors import FrontRefused, SregRefusal, WireError
from sysregister.fact import AmountValue, TextValue
from sysregister.ids import Id, id_bytes, issue_id, parse_id
from sysregister.octets import from_base64, to_base64
from sysregister.reads import HeldFact, UnitFacts
from sysregister.secretkey import SECRET_PREFIX, SecretKey
from sysregister.wire import PROOF_HEADER, Asked, read_hash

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


def proof_holds(proof: dict[str, str], wall: Id, payload: bytes, agent: Id) -> None:
    claim = Claim(wall, parse_id(proof["id"]), parse_id(proof["origin"]), parse_id(proof["agent"]), parse_id(proof["action"]), payload, NoCustomKey())
    assert claim.origin == ORIGIN and parse_id(proof["key"]) == KEY and claim.agent == agent
    Ed25519PublicKey.from_public_bytes(PUBLIC).verify(from_base64(proof["signature"]), message(claim, KEY))


def connect(seen: list[httpx.Request], answer: httpx.Response) -> sysregister.Sreg:
    def front(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        path = request.url.path
        if request.method == "GET" and path == f"/v1/keys/{KEY}/place":
            parsed = json.loads(request.headers[PROOF_HEADER])
            proof_holds({str(name): str(each) for name, each in parsed.items()}, WALL, read_hash(Asked.PLACE, KEY), KEY)
            return httpx.Response(200, json=place_answer())
        if request.method == "POST" and path == f"/v1/walls/{ENV_WALL}/reads":
            return answer
        return httpx.Response(404, json={"code": "JG0404"})

    return sysregister.sreg(url="http://front.test", secret_key=SECRET_TEXT, client=httpx.Client(transport=httpx.MockTransport(front)))


def test_sreg_facts_posts_the_unit_and_a_proof_over_asked_facts_on_the_environment_wall_and_reads_each_fact_by_its_type() -> None:
    unit, status, price, stated, retracted = issue_id(), issue_id(), issue_id(), issue_id(), issue_id()
    answer = {
        "unit": unit,
        "facts": [
            {"attribute": status, "type": 4, "value": to_base64(b"draft"), "stance": 1, "transaction": stated},
            {"attribute": price, "type": 2, "value": to_base64((500).to_bytes(8, "big")), "stance": 1, "transaction": stated},
            {"attribute": status, "type": 4, "value": to_base64(b"draft"), "stance": 2, "transaction": retracted},
        ],
    }
    seen: list[httpx.Request] = []
    db = connect(seen, httpx.Response(200, json=answer))

    read = db.facts(unit)

    assert [(each.method, each.url.path) for each in seen] == [("GET", f"/v1/keys/{KEY}/place"), ("POST", f"/v1/walls/{ENV_WALL}/reads")]
    sent = json.loads(seen[1].content)
    assert sorted(sent) == ["proof", "unit"]
    assert sent["unit"] == unit
    proof = {str(name): str(each) for name, each in sent["proof"].items()}
    proof_holds(proof, ENV_WALL, read_hash(Asked.FACTS, unit), ENV_AGENT)
    with pytest.raises(InvalidSignature):
        proof_holds(proof, ENV_WALL, read_hash(Asked.FACTS, status), ENV_AGENT)
    assert read == UnitFacts(
        unit,
        (
            HeldFact(status, TextValue("draft"), "assert", stated),
            HeldFact(price, AmountValue(500), "assert", stated),
            HeldFact(status, TextValue("draft"), "retract", retracted),
        ),
    )


def test_sreg_facts_answers_the_fronts_refusal_as_a_sreg_refusal_with_its_code_and_status() -> None:
    db = connect([], httpx.Response(403, json={"code": "JG411"}))
    with pytest.raises(SregRefusal) as refused:
        db.facts(issue_id())
    assert (refused.value.code, refused.value.status, refused.value.came) == ("JG411", 403, FrontRefused())


def test_sreg_facts_answers_a_fact_that_lacks_its_transaction_as_a_wire_error() -> None:
    unit = issue_id()
    lacking = {"unit": unit, "facts": [{"attribute": issue_id(), "type": 4, "value": to_base64(b"draft"), "stance": 1}]}
    db = connect([], httpx.Response(200, json=lacking))
    with pytest.raises(WireError):
        db.facts(unit)
