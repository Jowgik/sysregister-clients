"""Money by currency name (crates/front/src/byname.rs, transaction_def.rs; ADR 0004, ADR 0005 section 5; design.md section 5).

An app moves value between accounts, each amount in a currency, and reads what an account holds::

    bank = sysregister.ledger(url, secret_key)
    bank.transfer([Move("KRW", 1000, source, alice)])
    bank.transfer([Move("KRW", 300, alice, bob), Move("USD", 50, source, bob)])
    won = bank.balance(alice, "KRW")

A currency is a measure: an account kind of the definitions file writes `"value": {"owe": false, "hold": true, "measures": ["KRW"]}`, and
the deploy declares each measure in the wall. A move lowers one account and raises another by one amount in one currency, so every currency
balances by construction (design.md section 5) and no balance is checked here; every refusal is the engine's, with the engine's code
(`SregRefusal`): JG312 and JG313 for a holding past what its kind's sides allow, JG1212 for a currency the account's kind does not
declare, JG1236 for an account whose kind declares no value, JG068 for a measure the wall does not declare, JG1558 for a currency name the
wall does not declare. Several moves in one act are applied whole or refused whole. The SDK states no rate, rounds nothing and exchanges
nothing (design-gates.md, gate 2): the caller states every amount.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass

import httpx

from .base import SregError
from .client import Applied, Front
from .command import sign_command
from .developer import Sreg, sreg
from .errors import WireError
from .fields import Fields
from .ids import Id, parse_id
from .measures import measure_of
from .moves import EntryEmpty, Move, MoveAmountUnwritable, entry_content
from .octets import to_base64
from .secretkey import SecretKey
from .wire import ACTS, NAMED_UNIT, looked_hash, path_of, proof_body


@dataclass(frozen=True)
class Holding:
    """What an account holds in one currency now: its balance after the last transaction that moved value in it."""

    measure: Id
    balance: int
    transaction: Id


def holdings_of(fields: Fields) -> tuple[Holding, ...]:
    """The holdings of a unit's read: the answer's `holdings`, each balance an exact whole number."""
    return tuple(Holding(parse_id(each.text("measure")), each.number("balance"), parse_id(each.text("transaction"))) for each in fields.entries("holdings"))


class Ledger:
    """The ledger of a developer's environment: moves of value by currency name, and what an account holds."""

    def __init__(self, db: Sreg) -> None:
        self._db = db
        self._front: Front = db._front

    def transfer(self, moves: Sequence[Move], reason: str | None = None) -> Applied:
        """Moves `moves` in one act: every move is applied, or the engine refuses the act whole with the code of the first it refuses."""
        said = f"moves value in {len(moves)} move{'' if len(moves) == 1 else 's'}" if reason is None else reason
        signer = self._db._wall_signer()
        command = sign_command(signer, entry_content(said, self._db.place().project.wall, moves))
        fields = self._front._answered(ACTS, path_of(ACTS, {"wall": signer.place.organization}), {}, json.dumps({"command": to_base64(command.data)}))
        if fields.text("outcome") != "applied":
            raise WireError(fields.where, f"a 200 answer whose outcome is {fields.text('outcome')!r}, not applied")
        return Applied(parse_id(fields.text("transaction")), fields.number("time"))

    def holdings(self, unit: Id) -> tuple[Holding, ...]:
        """What `unit` holds in each currency it has held value in, by the unit's read (`POST /v1/walls/{wall}/units/{unit}/named`)."""
        signer = self._db._wall_signer()
        wall = signer.place.organization
        body = {"project": self._db.place().project.wall, "names": [], "proof": proof_body(signer.proof(looked_hash(unit, [])))}
        return holdings_of(self._front._answered(NAMED_UNIT, path_of(NAMED_UNIT, {"wall": wall, "unit": unit}), {}, json.dumps(body)))

    def balance(self, unit: Id, currency: str) -> int | None:
        """What `unit` holds in `currency`, or None when it never held value in it."""
        measure = measure_of(self._db.place().project.wall, currency)
        for each in self.holdings(unit):
            if each.measure == measure:
                return each.balance
        return None


def ledger(url: str, secret_key: str | SecretKey, definitions: str | None = None, client: httpx.Client | None = None) -> Ledger:
    """The ledger of the front at `url`, signing with `secret_key` (its text or the key read)."""
    return Ledger(sreg(url, secret_key, definitions, client))


__all__ = [
    "EntryEmpty",
    "Holding",
    "Ledger",
    "Move",
    "MoveAmountUnwritable",
    "entry_content",
    "holdings_of",
    "ledger",
]
