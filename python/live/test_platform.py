"""The platform against a running front (scripts/test.sh): a developer starts, a product is made with its project wall, its keys come back
once, the developer's sandbox wall is founded, and the sandbox key then deploys, starts a unit and is refused as the gate of the preview is
(portal-mvp.sh check 2 and 4, as a test). A forged portal proof is refused JG411."""

from __future__ import annotations

import json

import pytest

import jowgik
from jowgik.developer import Done
from jowgik.errors import JowgikRefusal
from jowgik.ids import issue_id
from jowgik.key import OriginKey
from jowgik.keyfile import KeyFile
from jowgik.octets import to_base64

from .env import SALE, Product, front_url, made_product


@pytest.fixture(scope="module")
def product() -> Product:
    return made_product("live-platform@example.test")


def test_a_product_made_with_no_key_shows_both_secret_keys_once_and_each_names_the_project_wall(product: Product) -> None:
    assert product.keys.sandbox.environment == "sandbox" and product.keys.production.environment == "production"
    assert product.keys.sandbox.secret.wall == product.project
    assert product.keys.production.secret.wall == product.project
    assert product.keys.sandbox.key != product.keys.production.key


def test_the_organizations_products_list_the_product_made(product: Product) -> None:
    listed = product.platform.products_of(product.organization)
    assert [each.product for each in listed.products] == [product.product]
    assert listed.products[0].name is not None and b"Live" in listed.products[0].name


def test_the_sandbox_key_deploys_a_kind_starts_a_unit_and_a_change_the_engine_refuses_is_refused_with_its_code(product: Product) -> None:
    db = jowgik.connect(front_url(), product.keys.sandbox.secret, definitions=SALE)
    outcome = db.deploy(SALE, "sandbox")
    assert isinstance(outcome, Done)
    sale = db.kind("Sale").start({"status": "open"})
    with pytest.raises(JowgikRefusal) as refused:
        db.kind("Sale").change(sale.unit, {"status": "void"})
    assert refused.value.code == "JG1250"


def test_the_production_key_is_refused_a_deploy_to_the_sandbox_before_any_call(product: Product) -> None:
    db = jowgik.connect(front_url(), product.keys.production.secret, definitions=SALE)
    with pytest.raises(jowgik.KeyIsOfAnotherEnvironment):
        db.deploy(SALE, "sandbox")


def test_a_portal_proof_of_another_key_is_refused_JG411() -> None:
    seed = bytes(range(9, 41))
    text = json.dumps({"secret": to_base64(seed), "public": to_base64(OriginKey(seed).public_bytes), "origin": issue_id(), "id": issue_id(), "walls": {}})
    forged = jowgik.platform(front_url(), KeyFile.parse("forged", text))
    with pytest.raises(JowgikRefusal) as refused:
        forged.start_developer("forged@example.test", "Forged Inc")
    assert refused.value.code == "JG411"
