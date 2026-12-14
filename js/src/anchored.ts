// The answers of the two routes that show what the sealer signed (contract version 5; crates/front/src/anchored.rs, each declared once in
// the front's `wire_types!` and shown by `GET /v1/contract`): a wall's signed head at a number, and a kind's declaring act as its wall
// sealed it. Every answer is read by its fields, and a hash or a signature of another length than the seal's is a `WireError`.

import { ed25519 } from "@noble/curves/ed25519";
import { Id, idBytes, parseId } from "./id.js";
import { Fields, WireError } from "./json.js";
import { concat, fromBase64, i64, utf8 } from "./octets.js";

const HASH_BYTES = 32;
const SIGNATURE_BYTES = 64;

/** The context a sealed head's message starts with (crates/seal/src/head.rs `CONTEXT`). */
const HEAD_CONTEXT = "jowgik.sealed-head.1";

/** `GET /v1/walls/{wall}/heads/{number}`: the head of the block of one commit, with the sealer's signature of it. */
export interface SignedHead {
  readonly organization: Id;
  readonly number: number;
  /** The head of the commit's block: 32 bytes. */
  readonly head: Uint8Array;
  /** The sealer's Ed25519 signature over the head's message: 64 bytes. */
  readonly signature: Uint8Array;
}

export interface SealedFact {
  readonly attribute: Id;
  readonly valueType: number;
  readonly value: Uint8Array;
}

/** The action of a sealed act: its fields and facts, which its leaf covers. */
export interface SealedAction {
  readonly id: Id;
  readonly trigger: Id;
  readonly node: Id;
  readonly time: bigint;
  readonly kind: string;
  readonly kindVersion: number;
  readonly leaf: Uint8Array;
  readonly facts: readonly SealedFact[];
}

export interface BlockEntry {
  readonly table: string;
  readonly count: number;
  readonly root: Uint8Array;
}

/** The block of the commit: the seal of the act. `previous` is null for the wall's first block. */
export interface SealedBlock {
  readonly organization: Id;
  readonly sequence: number;
  readonly previous: Uint8Array | null;
  readonly organizationRoot: Uint8Array;
  readonly entries: readonly BlockEntry[];
  readonly head: Uint8Array;
}

/** The proof of the action's leaf among the leaves the commit wrote in the actions table. */
export interface LeafProof {
  readonly index: number;
  readonly size: number;
  readonly path: readonly Uint8Array[];
}

/** `GET /v1/walls/{wall}/kinds/{kind}/declaring`: the act of the wall that carried the kind in force, as the wall sealed it. */
export interface KindDeclaring {
  readonly organization: Id;
  readonly kind: string;
  readonly version: number;
  readonly transaction: Id;
  readonly action: SealedAction;
  readonly block: SealedBlock;
  readonly proof: LeafProof;
  /** The sealer's Ed25519 signature of the block's head: 64 bytes. */
  readonly signature: Uint8Array;
}

/** Bytes of exactly `length` that an answer's field holds as base64. */
function sized(fields: Fields, name: string, length: number): Uint8Array {
  const bytes = fromBase64(fields.text(name));
  if (bytes.length !== length) {
    throw new WireError(fields.where, `field ${name} is ${bytes.length} bytes, not ${length}`);
  }
  return bytes;
}

export function signedHeadOf(fields: Fields): SignedHead {
  return {
    organization: parseId(fields.text("wall")),
    number: fields.number("number"),
    head: sized(fields, "head", HASH_BYTES),
    signature: sized(fields, "signature", SIGNATURE_BYTES),
  };
}

export function kindDeclaringOf(fields: Fields): KindDeclaring {
  const action = fields.object("action");
  const block = fields.object("block");
  const proof = fields.object("proof");
  return {
    organization: parseId(fields.text("wall")),
    kind: fields.text("kind"),
    version: fields.number("version"),
    transaction: parseId(fields.text("transaction")),
    action: {
      id: parseId(action.text("id")),
      trigger: parseId(action.text("trigger")),
      node: parseId(action.text("node")),
      time: BigInt(action.number("time")),
      kind: action.text("kind"),
      kindVersion: action.number("kind_version"),
      leaf: sized(action, "leaf", HASH_BYTES),
      facts: action.list("facts").map((fact) => ({ attribute: parseId(fact.text("attribute")), valueType: fact.number("value_type"), value: fromBase64(fact.text("value")) })),
    },
    block: {
      organization: parseId(block.text("wall")),
      sequence: block.number("sequence"),
      previous: block.has("previous") ? sized(block, "previous", HASH_BYTES) : null,
      organizationRoot: sized(block, "wall_root", HASH_BYTES),
      entries: block.list("entries").map((entry) => ({ table: entry.text("table"), count: entry.number("count"), root: sized(entry, "root", HASH_BYTES) })),
      head: sized(block, "head", HASH_BYTES),
    },
    proof: {
      index: proof.number("index"),
      size: proof.number("size"),
      path: proof.texts("path").map((sibling) => {
        const bytes = fromBase64(sibling);
        if (bytes.length !== HASH_BYTES) {
          throw new WireError(proof.where, `a sibling of path is ${bytes.length} bytes, not ${HASH_BYTES}`);
        }
        return bytes;
      }),
    },
    signature: sized(fields, "signature", SIGNATURE_BYTES),
  };
}

/** The message the sealer signs for the head `head` of `organization`'s commit `number`: the context, the organization's 16 bytes, the number as 8 big-endian bytes, the head (`Head::message`). */
export function headMessage(organization: Id, number: bigint, head: Uint8Array): Uint8Array {
  return concat([utf8(HEAD_CONTEXT), idBytes(organization), i64(number), head]);
}

/** Whether `signature` is the sealer's, under its public key `sealer`, over the head's message: strict Ed25519 as the seal checks it (`SignedHead::published`, `verify_strict`). */
export function headHolds(organization: Id, number: bigint, head: Uint8Array, signature: Uint8Array, sealer: Uint8Array): boolean {
  try {
    return ed25519.verify(signature, headMessage(organization, number, head), sealer, { zip215: false });
  } catch {
    return false;
  }
}
