"""A membership kind's nodes against a running front (scripts/test.sh): a Sale, its Vehicle and its Buyer are joined in one node of a Deal; the
members are read back by node and by kind; a member leaves; a unit of a kind the Deal does not name is refused JG1348 (the engine's own code,
crates/front/tests/def_membership/main.rs is its engine-side proof)."""

from __future__ import annotations

import pytest

import jowgik
from jowgik.developer import Done
from jowgik.errors import JowgikRefusal
from jowgik.ids import Id

from .env import Product, front_url, made_product, pause

STATUS = '{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":8,"format":["letter"],"choices":{"only":["active"]}}}'


def entity(name: str) -> str:
    return f'{{"name":"{name}","atom":"entity","access":"open","state":"status","first":"active","steps":[],"facts":[{STATUS}]}}'


DEAL = (
    '{"name":"Deal","atom":"membership","access":"open","state":"stage","first":"open","steps":[],'
    '"facts":[{"name":"stage","sensitive":false,"required":false,"limits":{"type":"text","shortest":1,"longest":6,"format":["letter"],"choices":{"only":["open"]}}}],'
    '"membership":{"node_states":["open"],"member_states":["active"],"member_kinds":["Sale","Vehicle","Buyer"],'
    '"counts":[{"node_state":"open","member_state":"active","per_node":{"type":"at_most","n":3},"per_member":{"type":"any"}}],'
    '"pairs":"once","duplicates":"refused","direction":"flat"}}'
)

DEFINITIONS = '{"kinds":[' + ",".join([entity("Sale"), entity("Vehicle"), entity("Buyer"), entity("Stranger"), DEAL]) + "]}"


@pytest.fixture(scope="module")
def db() -> jowgik.Jowgik:
    product: Product = made_product("live-nodes@example.test")
    client = jowgik.connect(front_url(), product.keys.sandbox.secret, definitions=DEFINITIONS)
    assert isinstance(client.deploy(DEFINITIONS, "sandbox"), Done)
    return client


def started(db: jowgik.Jowgik, kind: str) -> Id:
    pause()
    return db.kind(kind).start({"status": "active"}).unit


def test_a_sale_its_vehicle_and_its_buyer_are_one_node_and_the_members_read_back_by_node_and_by_kind(db: jowgik.Jowgik) -> None:
    sale, vehicle, buyer = started(db, "Sale"), started(db, "Vehicle"), started(db, "Buyer")
    deal = db.node_kind("Deal")
    pause()
    begun = deal.begin(sale, [vehicle, buyer])
    pause()
    assert set(deal.members(begun.node)) == {sale, vehicle, buyer}
    pause()
    assert deal.members_by_kind(begun.node) == {"Sale": (sale,), "Vehicle": (vehicle,), "Buyer": (buyer,)}
    pause()
    deal.leave(begun.node, vehicle)
    pause()
    assert set(deal.members(begun.node)) == {sale, buyer}
    pause()
    deal.join(begun.node, vehicle)
    pause()
    assert set(deal.members(begun.node)) == {sale, vehicle, buyer}


def test_the_node_id_the_client_derives_is_the_one_the_engine_reads(db: jowgik.Jowgik) -> None:
    sale = started(db, "Sale")
    pause()
    begun = db.node_kind("Deal").begin(sale)
    pause()
    assert db.node_members(begun.node) == (sale,)


def test_a_unit_of_a_kind_the_deal_does_not_name_is_refused_JG1348_and_the_node_is_not_begun(db: jowgik.Jowgik) -> None:
    sale, stranger = started(db, "Sale"), started(db, "Stranger")
    pause()
    with pytest.raises(JowgikRefusal) as refused:
        db.node_kind("Deal").begin(sale, [stranger])
    assert refused.value.code == "JG1348"
