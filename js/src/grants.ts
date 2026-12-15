// Grants after founding, a second agent, a grant revoke and an agent key rotation, as signed commands (ADR 0009; ADR 0005):
// crates/engine/src/command.rs `Command::creating_grant`, `Command::starting`, `Command::beginning_key`, `Command::ending_key`,
// `Command::leaving`, and crates/node/src/link.rs `Beginning::by`. The engine's rule that one act calls one operation stands:
// a start and a key begin, or a key end and a key begin, are two acts, each signed by the acting key.

import { Applied } from "./client.js";
import { Signer } from "./claim.js";
import { Atom, AtomMember, Content, emptyContentAt, Operation } from "./command.js";
import { AGENT_KIND, GRANT_KIND, GRANT_KIND_VERSION, OPEN_SCOPE, STATE_ATTRIBUTE, begunNodeId } from "./creation.js";
import { FactAsk, value } from "./fact.js";
import { Id, issueId } from "./id.js";
import type { Why } from "./jowgik.js";
import { OriginKey } from "./key.js";

/** A grant asks for at least its first holder (`NewGrant::new`). */
export class GrantWithoutHolder extends Error {
  constructor() {
    super("a grant names no holder: give at least one agent unit id");
    this.name = "GrantWithoutHolder";
  }
}

/** What the command host gives a builder: the acting signer and the act route. */
export interface CommandHost {
  signer(): Promise<Signer>;
  act(signer: Signer, content: Content, idempotencyKey?: string): Promise<Applied>;
}

/** A grant made: its act's transaction and time, and the grant node id the act began. */
export interface Granted extends Applied {
  readonly node: Id;
}

/** The public side of a key begun for an agent: its origin, its key id, its agent and its 32 public bytes. */
export interface KeyPlacement {
  readonly origin: Id;
  readonly id: Id;
  readonly agent: Id;
  readonly publicBytes: Uint8Array;
}

/** A new key made for an agent: its placement, its 32 secret bytes and its 32 public bytes. */
export interface AgentKey extends KeyPlacement {
  readonly secret: Uint8Array;
}

/** A second agent started: the start act, its Agent unit, and the key begun for it (its key act's transaction and time). */
export interface StartedAgent extends Applied {
  readonly unit: Id;
  readonly key: AgentKey;
  readonly keyTransaction: Id;
  readonly keyTime: bigint;
}

/** An agent's key rotated: the begin act of the new key, the ended key id and the end act's transaction and time. */
export interface RotatedKey extends Applied {
  readonly ended: Id;
  readonly key: AgentKey;
  readonly endedTransaction: Id;
  readonly endedTime: bigint;
}

/** The command that creates the grant of `operation` held by `holders`: one grant node begun at position 0 with the open scope. */
export function grantContent(wall: Id, transaction: Id, reason: string, operation: Operation, holders: readonly Id[]): { readonly content: Content; readonly node: Id } {
  if (holders.length === 0) {
    throw new GrantWithoutHolder();
  }
  const node = begunNodeId(wall, transaction, 0);
  const members: AtomMember[] = holders.map((id) => ({ atom: Atom.Record, id }));
  const content: Content = {
    ...emptyContentAt(transaction, reason),
    links: {
      steps: [],
      begun: [{ wall, transaction, position: 0, members, facts: [], kind: { name: GRANT_KIND, version: GRANT_KIND_VERSION } }],
    },
    grants: [{ node, operation, scopeBytes: Uint8Array.from(OPEN_SCOPE) }],
  };
  return { content, node };
}

/** The command that starts an Agent unit, closed on both sides, under the Agent kind at version 1, stating active by the state attribute. */
export function agentStartContent(transaction: Id, reason: string, unit: Id): Content {
  const state: FactAsk = { attribute: STATE_ATTRIBUTE, value: value.text("active"), stance: "assert" };
  return {
    ...emptyContentAt(transaction, reason),
    starts: [{ unit, sides: { owe: false, hold: false }, kind: { name: AGENT_KIND, version: 1n }, stateAttribute: STATE_ATTRIBUTE, facts: [state] }],
  };
}

/** The command that begins `key` for its agent (`Command::beginning_key`). */
export function agentKeyBeginContent(transaction: Id, reason: string, key: KeyPlacement): Content {
  return {
    ...emptyContentAt(transaction, reason),
    keyings: [{ case: "begin", origin: key.origin, id: key.id, agent: key.agent, publicBytes: key.publicBytes }],
  };
}

/** The command that ends the key `key` (`Command::ending_key`). */
export function agentKeyEndContent(transaction: Id, reason: string, key: Id): Content {
  return { ...emptyContentAt(transaction, reason), keyings: [{ case: "end", key }] };
}

/** The command that takes `agent` out of `grantNode` (`Command::leaving`): a revoke of the grant, a leave row. */
export function grantRevokeContent(transaction: Id, reason: string, agent: Id, grantNode: Id): Content {
  return {
    ...emptyContentAt(transaction, reason),
    links: { steps: [{ member: { atom: Atom.Record, id: agent }, node: grantNode, step: "leave" }], begun: [] },
  };
}

async function newAgentKey(agent: Id): Promise<AgentKey> {
  const key = await OriginKey.generate();
  return { origin: issueId(), id: issueId(), agent, secret: key.exportSecret(), publicBytes: Uint8Array.from(key.publicBytes) };
}

/** Grants on the acting agent's wall: create a grant and revoke one by leaving its holder. */
export class Grants {
  constructor(private readonly host: CommandHost) {}

  /** Creates one grant of `operation`, held by `holders` (the first and the others), signed as one Grant command; returns its act and grant node id. */
  async create(operation: Operation, holders: readonly Id[], why: Why = {}): Promise<Granted> {
    const signer = await this.host.signer();
    const reason = why.reason === undefined ? `grants ${Operation[operation]}` : why.reason;
    const { content, node } = grantContent(signer.place.organization, issueId(), reason, operation, holders);
    const applied = await this.host.act(signer, content, why.idempotencyKey);
    return { ...applied, node };
  }

  /** Revokes the grant `grantNode` from `agent`: one Leave command leaving the agent unit from the grant node. */
  async revoke(agent: Id, grantNode: Id, why: Why = {}): Promise<Applied> {
    const signer = await this.host.signer();
    const content = grantRevokeContent(issueId(), why.reason === undefined ? "revokes a grant" : why.reason, agent, grantNode);
    return this.host.act(signer, content, why.idempotencyKey);
  }
}

/** Agents on the acting agent's wall: start a second agent and rotate an agent's key. */
export class Agents {
  constructor(private readonly host: CommandHost) {}

  /**
   * Starts a second Agent unit with a new key: the engine calls one operation per act, so this sends the Start act and then
   * the BeginKey act for the new key, each signed by the acting agent. Returns the start act, the unit and the new key.
   */
  async start(why: Why = {}): Promise<StartedAgent> {
    const signer = await this.host.signer();
    const unit = issueId();
    const reason = why.reason === undefined ? "starts an agent" : why.reason;
    const started = await this.host.act(signer, agentStartContent(issueId(), reason, unit), why.idempotencyKey);
    const key = await newAgentKey(unit);
    const keyed = await this.host.act(signer, agentKeyBeginContent(issueId(), "begins the agent's key", key));
    return { ...started, unit, key, keyTransaction: keyed.transaction, keyTime: keyed.time };
  }

  /**
   * Rotates `agent`'s key `ended`: begins a new key naming the same agent and then ends the old key, each one act signed by the
   * acting agent. Returns the begin act, the new key and the end act.
   */
  async rotate(agent: Id, ended: Id, why: Why = {}): Promise<RotatedKey> {
    const signer = await this.host.signer();
    const key = await newAgentKey(agent);
    const reason = why.reason === undefined ? "rotates an agent's key" : why.reason;
    const begun = await this.host.act(signer, agentKeyBeginContent(issueId(), reason, key), why.idempotencyKey);
    const endedAct = await this.host.act(signer, agentKeyEndContent(issueId(), reason, ended));
    return { ...begun, ended, key, endedTransaction: endedAct.transaction, endedTime: endedAct.time };
  }
}
