// The id of a node an act begins (crates/node/src/link.rs `Beginning::derived`), derived and never chosen.
//
// The engine refuses a node whose id is not the one its wall, its transaction and its position give (`Asked::admit`), so a developer who
// begins a node learns its id from the act's transaction: the node is the one begun at `position` among those the transaction begins,
// from 0. This is the one home of the derivation; the creation act's grant nodes and a developer's nodes both call it.

import { Id, idAt, idMicros } from "./id.js";
import { Domain, field, leaf } from "./leaf.js";

export const BEGUN_TAG = "node.begun";

/** The id of the node begun at `position` by `transaction` on `wall`: a version 7 whose time is the transaction's. */
export function begunNodeId(wall: Id, transaction: Id, position: number): Id {
  const seed = leaf(Domain.Action, [field.text(BEGUN_TAG), field.id(wall), field.id(transaction), field.count(position)]);
  return idAt(idMicros(transaction) / 1000n, seed.subarray(0, 10));
}
