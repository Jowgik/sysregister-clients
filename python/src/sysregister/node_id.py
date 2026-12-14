"""The id of a node an act begins (crates/node/src/link.rs `Beginning::derived`), derived and never chosen.

The engine refuses a node whose id is not the one its wall, its transaction and its position give (`Asked::admit`), so a developer who begins a
node learns its id from the act's transaction: the node is the one begun at `position` among those the transaction begins, from 0. This is the
one home of the derivation; the creation act's grant nodes and a developer's nodes both call it.
"""

from __future__ import annotations

from .ids import Id, id_at, id_micros
from .leaf import Domain, f_count, f_id, f_text, leaf

BEGUN_TAG = "node.begun"


def begun_node_id(wall: Id, transaction: Id, position: int) -> Id:
    """The id of the node begun at `position` by `transaction` on `wall`: a version 7 whose time is the transaction's."""
    seed = leaf(Domain.ACTION, [f_text(BEGUN_TAG), f_id(wall), f_id(transaction), f_count(position)])
    return id_at(id_micros(transaction) // 1000, seed[:10])
