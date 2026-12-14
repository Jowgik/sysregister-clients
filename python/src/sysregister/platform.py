"""The platform: a developer, their product and the product's keys (ADR 0005 sections 2 and 4; crates/front/src/platform.rs, keys.rs).

    portal = sysregister.platform(url, KeyFile.parse("portal", text))
    started = portal.start_developer("dev@example.test", "Acme")
    project = portal.issue_wall("live")
    made = portal.add_product(started.developer, started.organization, "Shop", project)
    keys = made.keys            # None when the project was founded with the developer's own key
    db = sysregister.sreg(url, keys.sandbox.secret)

A platform request is signed by the portal's key over its method, its path with its query and its body, never by a developer's secret key
(the secret is what the product's creation returns). The front shows each secret once: this module returns it as a `SecretKey` whose `repr`
shows none, and keeps no copy. An answer that holds no `keys` gives `keys = None`; no default stands in for them.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Literal

import httpx

from .claim import Signer
from .client import Front, PlatformIds
from .errors import SregRefusal, WireError
from .fields import Fields
from .ids import Id, parse_id
from .key import Place
from .keyfile import KeyFile
from .octets import from_base64
from .publishable import PublishableKey
from .secretkey import SecretKey
from .wire import DEVELOPER, ORGANIZATION_QUERY, PRODUCT_LIVE, PRODUCT_MEMBERS, PRODUCTS, PRODUCTS_OF, WALLS, Target, path_of


@dataclass(frozen=True)
class IssuedKey:
    """A developer's key of one environment: its id, its name and its secret, shown once."""

    key: Id
    name: str
    environment: Target
    secret: SecretKey


@dataclass(frozen=True)
class IssuedPublishable:
    """A publishable key of one environment, the key a browser holds."""

    key: Id
    name: str
    environment: Target
    publishable: PublishableKey


@dataclass(frozen=True)
class ProductKeys:
    """The keys a product's creation shows once: the developer's two secret keys and the two publishable keys."""

    sandbox: IssuedKey
    production: IssuedKey
    publishable_sandbox: IssuedPublishable
    publishable_production: IssuedPublishable


@dataclass(frozen=True)
class Foundings:
    """The transaction that founded each wall of a product, none for a wall the request did not found."""

    project: Id
    live: Id | None
    sandbox: Id | None


@dataclass(frozen=True)
class ProductMade:
    """A product made: its walls, their foundings and, when the front founded the project, the developer's keys."""

    product: Id
    name: str
    project_wall: Id
    live_wall: Id | None
    sandbox_wall: Id | None
    foundings: Foundings
    keys: ProductKeys | None


@dataclass(frozen=True)
class DeveloperStarted:
    """A developer started: their organization and its membership node."""

    developer: Id
    organization: Id
    membership: Id


@dataclass(frozen=True)
class LiveAdded:
    """A product's live wall founded under its project."""

    product: Id
    live_wall: Id
    founding: Id


@dataclass(frozen=True)
class MemberAdded:
    """A developer joined a product: their sandbox wall founded under its project."""

    product: Id
    developer: Id
    sandbox_wall: Id
    founding: Id


@dataclass(frozen=True)
class MemberJoined:
    """The sealer had signed the project's Agent kind and the developer joined, after `calls` calls."""

    added: MemberAdded
    calls: int


@dataclass(frozen=True)
class MemberRefusedAfterWaiting:
    """The front refused every call until the wait ran out: the last refusal, after `calls` calls."""

    refusal: SregRefusal
    calls: int


MemberOutcome = MemberJoined | MemberRefusedAfterWaiting
"""How a join that waits for the sealer ended: every alternative is a case."""


@dataclass(frozen=True)
class ProductListed:
    """A product of an organization; a fact is its stored bytes, or None when the product states none."""

    product: Id
    name: bytes | None
    project_wall: bytes | None
    live_wall: bytes | None


@dataclass(frozen=True)
class ProductList:
    organization: Id
    products: tuple[ProductListed, ...]


def _optional_id(fields: Fields, name: str) -> Id | None:
    return None if fields.is_null(name) else parse_id(fields.text(name))


def _environment_of(fields: Fields) -> Target:
    word = fields.text("environment")
    match word:
        case "sandbox" | "production":
            return word
    raise WireError(fields.where, f"environment {word!r} is neither sandbox nor production")


def issued_key_of(fields: Fields) -> IssuedKey:
    """A key of the `keys` object, its secret read once."""
    return IssuedKey(parse_id(fields.text("key")), fields.text("name"), _environment_of(fields), SecretKey.parse(fields.text("secret")))


def issued_publishable_of(fields: Fields) -> IssuedPublishable:
    """A publishable key of the `keys.publishable` object."""
    return IssuedPublishable(parse_id(fields.text("key")), fields.text("name"), _environment_of(fields), PublishableKey.parse(fields.text("publishable")))


def product_keys_of(fields: Fields) -> ProductKeys:
    """The `keys` object a product's creation shows once."""
    publishable = fields.object("publishable")
    return ProductKeys(
        issued_key_of(fields.object("sandbox")),
        issued_key_of(fields.object("production")),
        issued_publishable_of(publishable.object("sandbox")),
        issued_publishable_of(publishable.object("production")),
    )


def product_made_of(fields: Fields) -> ProductMade:
    """The answer of `POST /v1/platform/products`; `keys` is None only when the answer has no `keys` field."""
    founded = fields.object("foundings")
    return ProductMade(
        product=parse_id(fields.text("product")),
        name=fields.text("name"),
        project_wall=parse_id(fields.text("project_wall")),
        live_wall=_optional_id(fields, "live_wall"),
        sandbox_wall=_optional_id(fields, "sandbox_wall"),
        foundings=Foundings(parse_id(founded.text("project")), _optional_id(founded, "live"), _optional_id(founded, "sandbox")),
        keys=product_keys_of(fields.object("keys")) if fields.has("keys") else None,
    )


def _stated(fact: Fields) -> bytes | None:
    return from_base64(fact.text("stated")) if fact.has("stated") else None


class Platform:
    """The platform's routes, signed by the portal's key."""

    def __init__(self, front: Front, portal: Signer, ids: PlatformIds) -> None:
        self._front = front
        self._portal = portal
        self._ids = ids

    def issue_wall(self, environment: Literal["sandbox", "live"]) -> Id:
        """`POST /v1/walls`: a wall of `environment` issued on the portal's order, to be founded by a product's creation."""
        fields = self._front.portal(WALLS, path_of(WALLS, {}), self._portal, self._ids.action, json.dumps({"environment": environment}))
        return parse_id(fields.text("wall"))

    def start_developer(self, account: str, organization: str) -> DeveloperStarted:
        """`POST /v1/platform/developer`: a verified developer names their organization."""
        body = json.dumps({"account": account, "organization": organization})
        fields = self._front.portal(DEVELOPER, path_of(DEVELOPER, {}), self._portal, self._ids.action, body)
        return DeveloperStarted(parse_id(fields.text("developer")), parse_id(fields.text("organization")), parse_id(fields.text("membership")))

    def add_product(self, developer: Id, organization: Id, name: str, project: Id, live: Id | None = None, sandbox: Id | None = None) -> ProductMade:
        """`POST /v1/platform/products`: a product with its project wall, and its live and sandbox walls when given.

        Each wall is sent with no key, so the front founds it and shows the developer's keys once in this answer.
        """
        body: dict[str, object] = {"developer": developer, "organization": organization, "name": name, "project": {"wall": project}}
        if live is not None:
            body["live"] = {"wall": live}
        if sandbox is not None:
            body["sandbox"] = {"wall": sandbox}
        return product_made_of(self._front.portal(PRODUCTS, path_of(PRODUCTS, {}), self._portal, self._ids.action, json.dumps(body)))

    def add_live(self, product: Id, developer: Id, wall: Id) -> LiveAdded:
        """`POST /v1/platform/products/{product}/live`: the live wall of a product made without one."""
        body = json.dumps({"developer": developer, "live": {"wall": wall}})
        fields = self._front.portal(PRODUCT_LIVE, path_of(PRODUCT_LIVE, {"product": product}), self._portal, self._ids.action, body)
        return LiveAdded(parse_id(fields.text("product")), parse_id(fields.text("live_wall")), parse_id(fields.text("founding")))

    def add_member(self, product: Id, developer: Id, sandbox: Id) -> MemberAdded:
        """`POST /v1/platform/products/{product}/members`: a developer joins a product and their sandbox wall is founded."""
        body = json.dumps({"developer": developer, "sandbox": {"wall": sandbox}})
        fields = self._front.portal(PRODUCT_MEMBERS, path_of(PRODUCT_MEMBERS, {"product": product}), self._portal, self._ids.action, body)
        return MemberAdded(
            parse_id(fields.text("product")), parse_id(fields.text("developer")), parse_id(fields.text("sandbox_wall")), parse_id(fields.text("founding"))
        )

    def add_member_when_sealed(self, product: Id, developer: Id, sandbox: Id, interval: float = 1.0, timeout: float = 60.0) -> MemberOutcome:
        """Joins a developer, asking again every `interval` seconds, at most `timeout / interval` times, while the front refuses.

        A sandbox wall is founded under the project once the sealer has signed the project's Agent kind, so a first call can be refused for
        that alone. Every refusal is retried and the last one is the outcome's: nothing here decides which refusal is the sealer's.
        """
        calls = max(1, round(timeout / interval))
        for call in range(1, calls):
            try:
                return MemberJoined(self.add_member(product, developer, sandbox), call)
            except SregRefusal:
                time.sleep(interval)
        try:
            return MemberJoined(self.add_member(product, developer, sandbox), calls)
        except SregRefusal as refusal:
            return MemberRefusedAfterWaiting(refusal, calls)

    def products_of(self, organization: Id) -> ProductList:
        """`GET /v1/platform/products?organization={id}`: every product the organization holds."""
        target = f"{path_of(PRODUCTS_OF, {})}?{ORGANIZATION_QUERY}={organization}"
        fields = self._front.portal(PRODUCTS_OF, target, self._portal, self._ids.action, None)
        listed = tuple(
            ProductListed(
                parse_id(each.text("product")),
                _stated(each.object("name")),
                _stated(each.object("project_wall")),
                _stated(each.object("live_wall")),
            )
            for each in fields.entries("products")
        )
        return ProductList(parse_id(fields.text("organization")), listed)


def platform(url: str, portal_key: KeyFile, client: httpx.Client | None = None) -> Platform:
    """The platform of the front at `url`, signed by the portal's key; the platform's ids are asked of the front once."""
    front = Front(url, client)
    ids = front.platform_ids()
    return Platform(front, Signer(portal_key.key, Place(ids.wall, ids.origin, ids.key, ids.agent)), ids)
