"""What the tests that meet a front share: the front's URL and the portal's key file from the environment of scripts/test.sh (a run without
them fails, naming the variable), and one product made once for the module that asks for it."""

from __future__ import annotations

import os
import time
from dataclasses import dataclass
from pathlib import Path

import jowgik
from jowgik.ids import Id
from jowgik.platform import MemberJoined, Platform, ProductKeys

SALE = (
    '{"kinds":[{"name":"Sale","atom":"entity","access":"open","state":"status","first":"open","steps":[{"from":"open","to":"paid"}],'
    '"facts":[{"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":8,"format":["letter"],"choices":"any"}}]}]}'
)


def need(name: str) -> str:
    """The environment variable `name`; a run without it fails, naming the variable."""
    found = os.environ.get(name)
    if found is None or found == "":
        raise RuntimeError(f"{name} is not set: run these tests with sdk/python/scripts/test.sh, which starts the front they meet")
    return found


def pause() -> None:
    """A sandbox key may make 25 requests a second (JG1508 past it, crates/front/src/wire.rs `requests_a_second`): one call of the client is several
    requests, so a test lets a second pass between calls and meets the limit by waiting, not by a retry the client does not make."""
    time.sleep(1.2)


def front_url() -> str:
    return need("JOWGIK_FRONT_URL")


def portal() -> Platform:
    """The platform of the front under test, signed by the portal's key the run made."""
    text = Path(need("JOWGIK_PORTAL_KEY_FILE")).read_text(encoding="utf-8")
    return jowgik.platform(front_url(), jowgik.KeyFile.parse("the portal's key file", text))


@dataclass(frozen=True)
class Product:
    """A product made through the front: its developer, its keys, its project and its sandbox wall."""

    platform: Platform
    developer: Id
    organization: Id
    product: Id
    project: Id
    sandbox_wall: Id
    keys: ProductKeys


def made_product(account: str) -> Product:
    """A developer started and a product made with its project wall and its sandbox wall, the front founding both and showing the keys once."""
    platform = portal()
    started = platform.start_developer(account, "Live Inc")
    project = platform.issue_wall("live")
    sandbox = platform.issue_wall("sandbox")
    made = platform.add_product(started.developer, started.organization, "Live", project)
    if made.keys is None:
        raise RuntimeError("the front showed no keys for a project it founded")
    joined = platform.add_member_when_sealed(made.product, started.developer, sandbox)
    if not isinstance(joined, MemberJoined):
        raise RuntimeError(f"the sandbox wall was not founded: {joined.refusal.code}")
    return Product(platform, started.developer, started.organization, made.product, project, sandbox, made.keys)
