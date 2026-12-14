// An organization's creation act (ADR 0005 sections 3 and 4; the engine's founding of a wall: crates/front/src/founding.rs, crates/engine/src/command.rs `Founding`):
// the act that creates an organization with its first key, written here as `jowgik found` writes it, so a browser creates an organization through
// `POST /v1/walls/{wall}/founding`. The act starts the organization's first agent under the Agent kind it carries, declares the attribute the
// kind states its state by, and begins one grant node for each operation, each granting the first agent the operation within no
// clause. The engine's encoder is the one owner of these bytes; this is written from it field for field, and held equal to the
// bytes it writes by the byte check (test/bytes.test.ts, fed by crates/cli/tests/bytes.rs).

import { Put } from "./bytes.js";
import { CARRIED } from "./carried.js";
import { putReceived, Signer } from "./claim.js";
import { actionOf, Operation } from "./command.js";
import { declarationFields, FactDeclaration, putDeclaration, TextClass } from "./declaration.js";
import { CreationBody } from "./wire.js";
import { encodeValue, factTypeNumber, value } from "./fact.js";
import { Id, idAt, idBytes, idMicros } from "./id.js";
import { Domain, field, Field, leaf } from "./leaf.js";
import { Place } from "./key.js";
import { toBase64 } from "./octets.js";
import { agentBody } from "./shelf.js";

const COMMAND_TAG = "jowgik.command.hash.1";
const BEGUN_TAG = "node.begun";
const GRANT_KIND = "grant";
const GRANT_KIND_VERSION = 1n;
const AGENT_KIND = "Agent";

/** The attribute every unit of a founded wall states its state by, the same on every wall (crates/front/src/state.rs `STATE`). */
export const STATE_ATTRIBUTE = "01950000-0000-7000-8000-000000000c01" as Id;

/** The operations a founding grants its first agent: every one the engine numbers (`engine::grant::operations`), in number order. */
const GRANTED: readonly Operation[] = [
  Operation.Start,
  Operation.State,
  Operation.Retract,
  Operation.Join,
  Operation.Leave,
  Operation.Transfer,
  Operation.Declare,
  Operation.End,
  Operation.Create,
  Operation.BeginKey,
  Operation.EndKey,
  Operation.Grant,
  Operation.Read,
];

/** The scope of an open grant: no clause (`Clauses::open().encode()`): a count of none. */
const OPEN_SCOPE = new Put().count(0).done();

/** What a creation is made from: the organization, the key's place on it, and the ids the act makes (the first agent's, the act's transaction and the claim's). */
export interface CreationInput {
  readonly place: Place;
  readonly signer: Signer;
  readonly transaction: Id;
  readonly claim: Id;
  readonly reason: string;
}

/** The text attribute the Agent kind states its state by, declared with the widest limits a text takes (crates/front/src/state.rs `declared`). */
export function stateDeclaration(): FactDeclaration {
  return { attribute: STATE_ATTRIBUTE, need: "optional", limits: { type: "text", shortest: 0n, longest: 1_048_576n, format: [TextClass.Digit, TextClass.Letter, TextClass.Space, TextClass.Punctuation] } };
}

/** The Agent kind a founding carries: open, stating `active` by the state attribute, no other fact (`Founder::agent_kind`). */
function agentKindBody(): Uint8Array {
  return agentBody({ access: "open", facets: { state: STATE_ATTRIBUTE, first: "active", attributes: [], steps: [] }, mark: "not_sensitive" });
}

/** The six facts that carry the Agent kind version on the act: its act, project, name, version, class and body, in this order (`Carried::facts`). */
function carriedFacts(wall: Id): { readonly attribute: Id; readonly type: bigint; readonly bytes: Uint8Array }[] {
  const facts = [
    { attribute: CARRIED.act as Id, value: value.number(1n) },
    { attribute: CARRIED.project as Id, value: value.bytes(idBytes(wall)) },
    { attribute: CARRIED.name as Id, value: value.text(AGENT_KIND) },
    { attribute: CARRIED.version as Id, value: value.number(1n) },
    { attribute: CARRIED.class as Id, value: value.number(5n) },
    { attribute: CARRIED.body as Id, value: value.bytes(agentKindBody()) },
  ];
  return facts.map((each) => ({ attribute: each.attribute, type: factTypeNumber(each.value), bytes: encodeValue(each.value) }));
}

/** The id of a node an act begins at `position` (crates/node/src/link.rs `Beginning::derived`, derived and never chosen): a version 7 whose time is the transaction's and whose other bits are the leaf of the wall, the transaction and the position. */
export function begunNodeId(wall: Id, transaction: Id, position: number): Id {
  const seed = leaf(Domain.Action, [field.text(BEGUN_TAG), field.id(wall), field.id(transaction), field.count(position)]);
  return idAt(idMicros(transaction) / 1000n, seed.subarray(0, 10));
}

/** The id of the grant node begun at `position`: the same derivation the creation act's grant nodes and a developer's nodes share. */
function grantNode(wall: Id, transaction: Id, position: number): Id {
  return begunNodeId(wall, transaction, position);
}

/** One grant node of the act: its id, and the operation it grants. */
function grants(wall: Id, transaction: Id): { readonly node: Id; readonly operation: Operation }[] {
  return GRANTED.map((operation, position) => ({ node: grantNode(wall, transaction, position), operation }));
}

/** The hash of the founding command (`Command::hash`): every field the act holds but its trigger's own. */
function creationHash(input: CreationInput): Uint8Array {
  const wall = input.place.organization;
  const agent = input.place.agent;
  const nodes = grants(wall, input.transaction);
  const fields: Field[] = [field.text(COMMAND_TAG), field.count(0), field.absent(), field.count(0)];
  fields.push(field.id(input.transaction), field.text(input.reason), field.count(0));
  // The one start: the first agent, closed on both sides, under the Agent kind at version 1, unmodded, stating no fact.
  fields.push(field.count(1), field.id(agent), field.int(2n), field.int(2n), field.text(AGENT_KIND), field.int(1n), field.absent(), field.absent(), field.count(0));
  fields.push(field.count(0), field.count(1), field.int(1n), ...declarationFields(stateDeclaration()), field.count(0), field.count(0));
  const carried = carriedFacts(wall);
  fields.push(field.count(carried.length));
  for (const fact of carried) {
    fields.push(field.id(fact.attribute), field.int(fact.type), field.bytes(fact.bytes));
  }
  fields.push(field.count(0), field.count(0), field.count(nodes.length));
  for (const each of nodes) {
    fields.push(field.id(each.node), field.count(0), field.count(1), field.int(1n), field.id(agent), field.int(BigInt(each.operation)));
  }
  const ordered = [...nodes].sort((one, other) => (one.node < other.node ? -1 : one.node > other.node ? 1 : 0));
  fields.push(field.count(ordered.length));
  for (const each of ordered) {
    fields.push(field.id(each.node), field.bytes(OPEN_SCOPE));
  }
  // What the act is to its wall: it founds it (case 2), no automation agent; no call; no reads; the transaction under the generic kind.
  fields.push(field.int(2n), field.absent(), field.absent(), field.count(0), field.absent());
  return leaf(Domain.Command, fields);
}

/** The creation command's stored bytes (`Command::encode`), signed by `input.signer` over the command's hash under the action of the operation Create. */
export function creationBytes(input: CreationInput): Uint8Array {
  const { agent } = input.place;
  const wall = input.place.organization;
  const received = input.signer.proveCommandUnder(input.claim, creationHash(input), actionOf(Operation.Create));
  const put = new Put();
  put.number(1n);
  putReceived(put, received);
  // The trigger's facts: none; the trigger under the generic kind (case 1); the node's facts: none.
  put.count(0).number(1n).count(0);
  put.id(input.transaction).text(input.reason).count(0);
  // The one start, then no change.
  put.count(1).id(agent).number(2n).number(2n).text(AGENT_KIND).number(1n).number(1n).count(0).id(STATE_ATTRIBUTE);
  put.count(0);
  put.count(1).number(1n);
  putDeclaration(put, stateDeclaration());
  put.count(0).count(0);
  const carried = carriedFacts(wall);
  put.count(carried.length);
  for (const fact of carried) {
    put.id(fact.attribute).number(fact.type).bytes(fact.bytes);
  }
  put.count(0).count(0);
  const nodes = grants(wall, input.transaction);
  put.count(nodes.length);
  for (const each of nodes) {
    // The node: its wall, transaction and position, its first member the agent (a record, atom 1), no fact, its kind; then its grant.
    put.id(wall).id(input.transaction).count(nodes.indexOf(each)).count(1).number(1n).id(agent).count(0).text(GRANT_KIND).number(GRANT_KIND_VERSION);
    put.number(2n).number(BigInt(each.operation)).bytes(OPEN_SCOPE);
  }
  // What the act is to its wall: it founds it (case 2); no call (generic, case 1); no reads; the transaction under the generic kind.
  put.number(2n).number(1n).count(0).number(1n);
  return put.done();
}

/** The body of `POST /v1/walls/{wall}/founding` for a key of this place: the signed creation and the organization's first key. */
export function creationBody(input: CreationInput): CreationBody {
  const place = input.place;
  return {
    command: toBase64(creationBytes(input)),
    key: { origin: place.origin, id: place.keyId, agent: place.agent, public: toBase64(input.signer.key.publicBytes) },
  };
}
