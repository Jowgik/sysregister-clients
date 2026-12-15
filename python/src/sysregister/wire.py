"""The wire form of every request this SDK makes (crates/front/src/wire.rs, route.rs): the paths, the hashes a proof signs, and the proof's body.

The routes are listed once, as the front lists them; the client builds every path from that listing.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import IntEnum
from typing import Literal
from urllib.parse import quote

from .base import SregError
from .claim import CustomKey, Received
from .ids import Id
from .leaf import Domain, f_bytes, f_id, f_int, f_text, leaf
from .octets import to_base64

CONTRACT_VERSION = 13
"""The version of the routes' contract this SDK is written against (crates/contract/src/lib.rs `CONTRACT_VERSION`): the SDK's one place for it."""


class ContractVersionMismatch(SregError):
    """The product's `GET /v1/contract` answers a version other than the one this SDK is written against (`CONTRACT_VERSION`)."""

    def __init__(self, held: int, served: int) -> None:
        super().__init__(f"the SDK is written against contract version {held} and the product serves contract version {served}")
        self.held = held
        self.served = served


def contract_version_held(served: int) -> int:
    """The version the product serves, when it is the one this SDK is written against; any other is a `ContractVersionMismatch`."""
    if served != CONTRACT_VERSION:
        raise ContractVersionMismatch(CONTRACT_VERSION, served)
    return served


PROOF_HEADER = "jowgik-proof"
"""The header a read or a platform request carries its proof in."""

KIND_QUERY = "kind"
"""The one query of the read of a kind's units: the kind's name."""

READ_TAG = "jowgik.front.read.1"

PLATFORM_TAG = "jowgik.front.platform.1"
"""The tag of the hash a portal signs for a platform request (`request_hash`)."""

ORGANIZATION_QUERY = "organization"
"""The one query of the products listing: the organization whose products are listed."""

Target = Literal["sandbox", "production"]
"""The environment a deploy moves, as the developer names it: the sandbox wall or the product's live wall."""


class Asked(IntEnum):
    """What a signed read asks, each by its own number in the read's hash."""

    FACTS = 1
    OUTCOME = 2
    REPLAY = 3
    MEMBERS = 4
    VERSIONS = 5
    UNITS = 6
    KINDS = 7
    HEADS = 8
    DECLARING = 9
    DEPLOY = 10
    WRITTEN = 11
    LOOKED = 12
    PLACE = 13
    QUERY = 14
    USAGE = 15


@dataclass(frozen=True)
class Route:
    method: Literal["GET", "POST"]
    path: str
    """The path, each id the route names written `{name}`, as the contract shows it."""


PLACE = Route("GET", "/v1/keys/{key}/place")
ACTS = Route("POST", "/v1/walls/{wall}/acts")
DEPLOY = Route("POST", "/v1/walls/{wall}/deploy")
NAMED_ACT = Route("POST", "/v1/walls/{wall}/acts/named")
NAMED_UNIT = Route("POST", "/v1/walls/{wall}/units/{unit}/named")
UNITS_OF = Route("GET", "/v1/walls/{wall}/units")
READS = Route("POST", "/v1/walls/{wall}/reads")
UNIT_VERSIONS = Route("GET", "/v1/walls/{wall}/units/{unit}/versions")
OUTCOME = Route("GET", "/v1/walls/{wall}/outcomes/{transaction}")
REPLAY = Route("GET", "/v1/walls/{wall}/replay")
HEADS = Route("GET", "/v1/walls/{wall}/heads/{number}")
KINDS = Route("GET", "/v1/walls/{wall}/kinds")
KIND_DECLARING = Route("GET", "/v1/walls/{wall}/kinds/{kind}/declaring")
NODE_MEMBERS = Route("GET", "/v1/walls/{wall}/nodes/{node}/members")
CONTRACT = Route("GET", "/v1/contract")
WALLS = Route("POST", "/v1/walls")
PLATFORM = Route("GET", "/v1/platform")
DEVELOPER = Route("POST", "/v1/platform/developer")
PRODUCTS = Route("POST", "/v1/platform/products")
PRODUCTS_OF = Route("GET", "/v1/platform/products")
PRODUCT_MEMBERS = Route("POST", "/v1/platform/products/{product}/members")
PRODUCT_LIVE = Route("POST", "/v1/platform/products/{product}/live")


def path_of(route: Route, ids: dict[str, str]) -> str:
    """The path of a route with the ids it names filled in."""
    path = route.path
    for name, identity in ids.items():
        path = path.replace("{" + name + "}", identity)
    return path


def read_hash(asked: Asked, target: Id) -> bytes:
    """The hash a read's claim signs: the read tag, what it asks and the id it asks of (`Asked::hash`)."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(asked)), f_id(target)])


def read_named_hash(asked: Asked, target: Id, name: str) -> bytes:
    """The hash a read of a name signs: so a read signed for one name is no read of another (`Asked::named`)."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(asked)), f_id(target), f_text(name)])


def read_numbered_hash(asked: Asked, target: Id, number: int) -> bytes:
    """The hash a read of a number signs: the read tag, what it asks, the wall and the number, so a read signed for one number is no read of another (`Asked::numbered`)."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(asked)), f_id(target), f_int(number)])


def deploy_hash(wall: Id, target: Target) -> bytes:
    """The hash the proof of a deploy signs for `wall` (the project or the wall moved): the read tag, what is asked and the environment."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(Asked.DEPLOY)), f_id(wall), f_text(target)])


def written_hash(wall: Id, text: str) -> bytes:
    """The hash the proof of an act body written with names signs: the wall and the body's exact text."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(Asked.WRITTEN)), f_id(wall), f_text(text)])


def looked_hash(unit: Id, names: list[str]) -> bytes:
    """The hash the proof of a read of a unit by fact names signs: the unit and the names in the order asked."""
    return leaf(Domain.COMMAND, [f_text(READ_TAG), f_int(int(Asked.LOOKED)), f_id(unit), *[f_text(name) for name in names]])


def request_hash(method: str, target: str, body: bytes) -> bytes:
    """The hash the portal signs for a platform request: its method, its path with its query, and its body's bytes (`request_hash`)."""
    return leaf(Domain.COMMAND, [f_text(PLATFORM_TAG), f_text(method), f_text(target), f_bytes(body)])


def query_value(text: str) -> str:
    """A query value percent-encoded as the front reads it."""
    return quote(text, safe="")


def proof_body(received: Received) -> dict[str, str]:
    """A read's or an act's proof on the wire: the claim's ids, the key, the signature and the claim's custom key when it names one (`ProofBody`). Its wall is the path's."""
    body = {
        "id": received.claim.id,
        "origin": received.claim.origin,
        "agent": received.claim.agent,
        "action": received.claim.action,
        "key": received.key,
        "signature": to_base64(received.signature),
    }
    if isinstance(received.claim.custom, CustomKey):
        body["custom"] = received.claim.custom.text
    return body
