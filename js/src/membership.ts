// The membership atom as a developer writes it (design.md section 3; founder, 2026-11-27: "yes. how would they connect otherwise?"). A unit
// holds no relation fact (founder-rulings.md:224), so a Sale names its Vehicle and its Buyer by being joined with them in a node of a kind
// that names those member kinds in the definitions file. A membership holds no role (founder-rulings.md:141): who may join, leave or begin a
// node is a grant on the operation, and the engine's own refusal says when a caller holds none. This module writes the bodies of a node
// begun, a join and a leave, and reads a node's current members by the name of their kind. The front and the engine judge every one.

import { DeveloperBody, emptyBody } from "./body.js";
import { Applied, Front } from "./client.js";
import { Operation } from "./command.js";
import { Signer } from "./claim.js";
import { DefinitionsUnreadable } from "./definitions.js";
import { Exact, parseExact } from "./exactjson.js";
import { Id } from "./id.js";
import { attributeOf } from "./names.js";

/** The kind a node is begun under: its name and the version the wall holds. */
export interface NodeKind {
  readonly name: string;
  readonly version: number;
}

/** A member by its unit's id. */
export interface Member {
  readonly unit: Id;
}

/** The member kinds a kind of the definitions file names, in the file's order; a kind that is no membership names none. */
export function memberKindsOf(text: string, kind: string): readonly string[] {
  const file = parseExact(text);
  if (file === null || typeof file !== "object" || Array.isArray(file)) {
    throw new DefinitionsUnreadable("file", "is not an object");
  }
  const kinds = Object.entries(file).find(([name]) => name === "kinds");
  if (kinds === undefined || !Array.isArray(kinds[1])) {
    throw new DefinitionsUnreadable("file.kinds", "is not a list");
  }
  for (const each of kinds[1]) {
    const held = objectOf(each, "kinds[]");
    if (valueOf(held, "name") === kind) {
      const part = valueOf(held, "membership");
      if (part === undefined) {
        return [];
      }
      const named = valueOf(objectOf(part, `kinds.${kind}.membership`), "member_kinds");
      if (named === undefined) {
        return [];
      }
      if (!Array.isArray(named)) {
        throw new DefinitionsUnreadable(`kinds.${kind}.membership.member_kinds`, "is not a list");
      }
      return named.map((one) => {
        if (typeof one !== "string") {
          throw new DefinitionsUnreadable(`kinds.${kind}.membership.member_kinds`, "names a kind that is not text");
        }
        return one;
      });
    }
  }
  throw new DefinitionsUnreadable("file.kinds", `holds no kind named ${kind}`);
}

function objectOf(value: Exact, where: string): { readonly [name: string]: Exact } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new DefinitionsUnreadable(where, "is not an object");
  }
  return value as { readonly [name: string]: Exact };
}

function valueOf(held: { readonly [name: string]: Exact }, name: string): Exact | undefined {
  const found = Object.entries(held).find(([each]) => each === name);
  return found === undefined ? undefined : found[1];
}

/** A node begun: `first` joins it as it begins and `others` join with it, and it states `stateFact` (the name of the kind's state fact) as `state`. */
export function beginNodeBody(project: Id, reason: string, kind: NodeKind, stateFact: string, state: string, first: Member, others: readonly Member[]): DeveloperBody {
  return {
    ...emptyBody(reason),
    nodes_begun: [
      {
        first: { unit: first.unit },
        others: others.map((each) => ({ unit: each.unit })),
        facts: [{ attribute: attributeOf(project, stateFact), value: { type: "text", value: state } }],
        kind: { name: kind.name, version: kind.version },
      },
    ],
  };
}

/** `member` joins `node`. */
export function joinBody(reason: string, member: Member, node: Id): DeveloperBody {
  return { ...emptyBody(reason), joins: [{ member: { unit: member.unit }, node }] };
}

/** `member` leaves `node`. */
export function leaveBody(reason: string, member: Member, node: Id): DeveloperBody {
  return { ...emptyBody(reason), leaves: [{ member: { unit: member.unit }, node }] };
}

/** Begins a node: one act, the operation join. */
export async function beginNode(front: Front, signer: Signer, body: DeveloperBody, idempotencyKey?: string): Promise<Applied> {
  return front.actText(signer, JSON.stringify(body), Operation.Join, idempotencyKey);
}

/** A join or a leave: one act, its one operation read from the body. */
export async function writeLink(front: Front, signer: Signer, body: DeveloperBody, idempotencyKey?: string): Promise<Applied> {
  return front.actBody(signer, body, idempotencyKey);
}

/** The units that are members of `node` now, from the node's rows. */
export async function currentMembers(front: Front, signer: Signer, node: Id): Promise<readonly Id[]> {
  const read = await front.nodeMembers(signer, node);
  return read.members.filter((each) => each.current).map((each) => each.member);
}

/** The current members of a node, each by the name of the kind asked. */
export interface MembersByKind {
  readonly [kind: string]: readonly Id[];
}

/** The current members of `node` named by the kind of each: the kinds asked, each with its units that are in the node. */
export async function membersByKind(front: Front, signer: Signer, node: Id, kinds: readonly string[]): Promise<MembersByKind> {
  const current = new Set(await currentMembers(front, signer, node));
  const named: { [kind: string]: readonly Id[] } = {};
  for (const kind of kinds) {
    const units = await front.unitsOf(signer, kind);
    named[kind] = units.units.filter((each) => current.has(each.unit)).map((each) => each.unit);
  }
  return named;
}
