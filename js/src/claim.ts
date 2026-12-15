// The proof of origin (crates/trigger/src/claim.rs; ADR 0005 section 5): a claim names its organization (the engine's wall), id, origin, agent and action, the
// hash of what it asks and its custom key; the origin signs the leaf of a fixed list of every field of the claim and the key that
// signs it, with Ed25519 over the 32 bytes of that leaf. The claim holds no time of its own: the front reads its time from its id.

import { Put } from "./bytes.js";
import { Id, issueId } from "./id.js";
import { Domain, field, Field, leaf } from "./leaf.js";
import { OriginKey, Place } from "./key.js";

/** Names this encoding, so a proof of another purpose or version can never be read as this one. */
const MESSAGE_TAG = "jowgik.trigger.proof.3";

/** The custom key of an act: the origin's own key for one act, so a retry with it is the same trigger, or that it has none. */
export type Custom = { readonly case: "absent" } | { readonly case: "key"; readonly text: string };

export interface Claim {
  readonly organization: Id;
  readonly id: Id;
  readonly origin: Id;
  readonly agent: Id;
  readonly action: Id;
  /** The hash of what the claim asks: 32 bytes. */
  readonly payload: Uint8Array;
  readonly custom: Custom;
}

/** A claim and its proof, not yet proven: the key that made it and the 64-byte Ed25519 signature. */
export interface Received {
  readonly claim: Claim;
  readonly key: Id;
  readonly signature: Uint8Array;
}

function customField(custom: Custom): Field {
  switch (custom.case) {
    case "absent":
      return field.absent();
    case "key":
      return field.text(custom.text);
  }
}

/** The leaf of every field of the claim and the key that signs it: the message the proof is over. */
export function message(claim: Claim, key: Id): Uint8Array {
  return leaf(Domain.Trigger, [
    field.text(MESSAGE_TAG),
    field.id(claim.organization),
    field.id(claim.id),
    field.id(claim.origin),
    field.id(key),
    field.id(claim.agent),
    field.id(claim.action),
    field.leaf(claim.payload),
    customField(claim.custom),
  ]);
}

/** The origin signs its claim with one of its keys. */
export function signClaim(key: OriginKey, keyId: Id, claim: Claim): Received {
  return { claim, key: keyId, signature: key.sign(message(claim, keyId)) };
}

/** A claim delivered with its proof, as a stored command holds it (crates/trigger/src/claim.rs `Part for Received`). */
export function putReceived(put: Put, received: Received): void {
  const { claim } = received;
  put.id(claim.organization).id(claim.id).id(claim.origin).id(claim.agent).id(claim.action).raw(claim.payload);
  switch (claim.custom.case) {
    case "absent":
      put.number(1n);
      break;
    case "key":
      put.number(2n).text(claim.custom.text);
      break;
  }
  put.id(received.key).raw(received.signature);
}

/** A key's signing side on one organization: the key, and the place whose ids its claims name. */
export class Signer {
  constructor(readonly key: OriginKey, readonly place: Place) {}

  /** The proof of a read or a platform request over `hash`: the place's own action, no custom key, a claim id issued now. */
  proof(hash: Uint8Array): Received {
    return this.proofOfClaim(issueId(), hash);
  }

  /** The same proof under the claim id `id`: the same input signs the same bytes, as the `jowgik` command's `--claim` does. */
  proofOfClaim(id: Id, hash: Uint8Array): Received {
    const claim: Claim = { organization: this.place.organization, id, origin: this.place.origin, agent: this.place.agent, action: this.place.action, payload: hash, custom: { case: "absent" } };
    return signClaim(this.key, this.place.keyId, claim);
  }

  /** The proof of a command: its hash, the action of the one operation it calls, and a claim id issued now as the custom key (`Custom::claimed`). */
  proveCommand(hash: Uint8Array, action: Id): Received {
    return this.proveCommandUnder(issueId(), hash, action);
  }

  /** The same proof under the claim id `id`, which is also its custom key. */
  proveCommandUnder(id: Id, hash: Uint8Array, action: Id): Received {
    return this.proveCommandKeyed(id, hash, action, id);
  }

  /** The proof of a command under the caller's custom key (its idempotency key): a claim id issued now, and the custom key `key`, so a retry with the same key and the same ask answers its recorded outcome. */
  proveCommandKeyed(id: Id, hash: Uint8Array, action: Id, key: string): Received {
    return signClaim(this.key, this.place.keyId, { organization: this.place.organization, id, origin: this.place.origin, agent: this.place.agent, action, payload: hash, custom: { case: "key", text: key } });
  }
}
