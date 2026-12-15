// A membership kind's nodes on the developer's client (design.md section 3; founder, 2026-11-27: "yes. how would they connect otherwise?").
//
//   const deal = await db.nodeKind("Deal").begin(sale, [vehicle, buyer]);
//   await db.nodeKind("Deal").join(deal.node, another);
//   await db.nodeKind("Deal").leave(deal.node, another);
//   const now = await db.nodeKind("Deal").members(deal.node);
//   const byKind = await db.nodeKind("Deal").membersByKind(deal.node);
//
// A unit holds no relation fact (founder-rulings.md:224), so a link between units is a node of a membership kind that names their kinds. A
// membership holds no role: who may begin, join or leave is a grant on the operation, and the engine's own refusal says when a caller holds none
// (JG1348 for a unit of a kind the node's kind does not name). Each call is one signed act or one signed read; the client checks nothing the
// engine decides. It reads from the definitions the client holds only what the file states: the node kind's state fact, the first state a
// node begins in and the member kinds a read is asked for.

import { Applied } from "./client.js";
import { Defined, DefinedKind, kindOf } from "./definitions.js";
import { Id } from "./id.js";
import { MembersByKind } from "./membership.js";

/** A node begun: the act that began it and its id, which the act's transaction gives (`begunNodeId`). */
export interface BegunNode extends Applied {
  readonly node: Id;
}

/** The client holds no definitions, so the node kind's state fact and member kinds are unknown: connect with the definitions. */
export class NodeDefinitionsNeeded extends Error {
  constructor(readonly kind: string) {
    super(`the client holds no definitions that name the membership kind ${kind}: give them to connect`);
    this.name = "NodeDefinitionsNeeded";
  }
}

/** The definitions the client holds name no membership kind of this name. */
export class NotAMembershipKind extends Error {
  constructor(readonly kind: string) {
    super(`the definitions the client holds name no membership kind ${kind} with a state`);
    this.name = "NotAMembershipKind";
  }
}

/** The wall holds no membership kind of this name in force: the definitions are not deployed to it yet. */
export class NodeKindNotHeld extends Error {
  constructor(readonly kind: string) {
    super(`the wall holds no membership kind ${kind} in force: deploy the definitions first`);
    this.name = "NodeKindNotHeld";
  }
}

/** What a node kind's client asks of the developer's client. */
export interface NodeHost {
  definitions(): Defined | null;
  beginNode(reason: string, kind: string, stateFact: string, state: string, first: Id, others: readonly Id[], idempotencyKey?: string): Promise<BegunNode>;
  joinNode(reason: string, member: Id, node: Id, idempotencyKey?: string): Promise<Applied>;
  leaveNode(reason: string, member: Id, node: Id, idempotencyKey?: string): Promise<Applied>;
  nodeMembers(node: Id): Promise<readonly Id[]>;
  nodeMembersByKind(node: Id, kinds: readonly string[]): Promise<MembersByKind>;
}

/** One membership kind's nodes. */
export class NodeClient {
  constructor(private readonly db: NodeHost, readonly name: string) {}

  #kind(): DefinedKind {
    const defined = this.db.definitions();
    if (defined === null) {
      throw new NodeDefinitionsNeeded(this.name);
    }
    const found = kindOf(defined, this.name);
    if (found === null || found.atom !== "membership" || found.state === null || found.first === null) {
      throw new NotAMembershipKind(this.name);
    }
    return found;
  }

  /** Begins a node of the kind: `first` joins as it begins and `others` with it, and it states the kind's state fact as `state` (the kind's first state when none is given). */
  async begin(first: Id, others: readonly Id[] = [], state?: string, reason?: string, idempotencyKey?: string): Promise<BegunNode> {
    const kind = this.#kind();
    const stated = state === undefined ? kind.first : state;
    if (kind.state === null || stated === null) {
      throw new NotAMembershipKind(this.name);
    }
    return this.db.beginNode(reason === undefined ? `begins a ${this.name}` : reason, this.name, kind.state, stated, first, others, idempotencyKey);
  }

  /** `member` joins `node`. */
  async join(node: Id, member: Id, reason?: string, idempotencyKey?: string): Promise<Applied> {
    return this.db.joinNode(reason === undefined ? `joins a ${this.name}` : reason, member, node, idempotencyKey);
  }

  /** `member` leaves `node`. */
  async leave(node: Id, member: Id, reason?: string, idempotencyKey?: string): Promise<Applied> {
    return this.db.leaveNode(reason === undefined ? `leaves a ${this.name}` : reason, member, node, idempotencyKey);
  }

  /** The members of `node` now, from the node's rows. */
  async members(node: Id): Promise<readonly Id[]> {
    return this.db.nodeMembers(node);
  }

  /** The current members of `node` by the kind of each, for each member kind the definitions name for this node kind. */
  async membersByKind(node: Id): Promise<MembersByKind> {
    return this.db.nodeMembersByKind(node, this.#kind().memberKinds);
  }
}
