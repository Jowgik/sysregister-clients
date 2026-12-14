// The TypeScript SDK's acts of several parts and node kind client (design.md 3 and 4.2; src/acts.ts, src/nodes.ts), held to the Python SDK's
// builders and to the engine's body: each builder writes one operation and one act, a change with expect writes its read, a retract writes its
// stance, and a node kind's client reads its state fact, first state and member kinds from the definitions the client holds.

import assert from "node:assert/strict";
import { test } from "node:test";
import { ActEmpty, ActHost, Applied, Acts, begunNodeId, BegunNode, compileDefinitions, Defined, Id, issueId, MembersByKind, Move, NodeClient, NodeDefinitionsNeeded, NodeHost, NotAMembershipKind, Operation, StartedUnitsMissing, WrittenBody } from "../src/index.js";

const DEFINITIONS = `{"kinds":[
  {"name":"Deal","atom":"membership","access":"open","state":"stage","first":"open","steps":[],"facts":[],
   "membership":{"node_states":["open"],"member_states":["active"],"member_kinds":["Sale","Vehicle","Buyer"],
   "counts":[{"node_state":"open","member_state":"active","per_node":{"type":"at_most","n":3},"per_member":{"type":"any"}}],
   "pairs":"once","duplicates":"refused","direction":"flat"}},
  {"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[]}
]}`;

class FakeHost implements ActHost, NodeHost {
  readonly written: WrittenBody[] = [];
  readonly moves: { readonly reason: string; readonly count: number }[] = [];
  readonly begun: { readonly kind: string; readonly stateFact: string; readonly state: string; readonly first: Id; readonly others: readonly Id[] }[] = [];
  readonly joined: { readonly member: Id; readonly node: Id }[] = [];
  readonly left: Id[] = [];
  #next = 0;

  constructor(readonly defined: Defined | null) {}

  definitions(): Defined | null {
    return this.defined;
  }

  #applied(): Applied {
    this.#next += 1;
    return { transaction: issueId(), time: BigInt(1_700_000_000_000_000 + this.#next) };
  }

  write(written: WrittenBody): Promise<Applied> {
    this.written.push(written);
    return Promise.resolve(this.#applied());
  }

  startedIn(kind: string): Promise<readonly Id[]> {
    if (kind === "Note") {
      return Promise.resolve([issueId(), issueId()]);
    }
    return Promise.resolve([issueId()]);
  }

  sendMoves(reason: string, moves: readonly Move[]): Promise<Applied> {
    this.moves.push({ reason, count: moves.length });
    return Promise.resolve(this.#applied());
  }

  beginNode(_reason: string, kind: string, stateFact: string, state: string, first: Id, others: readonly Id[]): Promise<BegunNode> {
    this.begun.push({ kind, stateFact, state, first, others });
    const made = this.#applied();
    return Promise.resolve({ ...made, node: begunNodeId(issueId(), made.transaction, 0) });
  }

  joinNode(_reason: string, member: Id, node: Id): Promise<Applied> {
    this.joined.push({ member, node });
    return Promise.resolve(this.#applied());
  }

  leaveNode(_reason: string, member: Id): Promise<Applied> {
    this.left.push(member);
    return Promise.resolve(this.#applied());
  }

  nodeMembers(_node: Id): Promise<readonly Id[]> {
    return Promise.resolve([]);
  }

  nodeMembersByKind(_node: Id, _kinds: readonly string[]): Promise<MembersByKind> {
    return Promise.resolve({});
  }
}

test("the definitions carry a membership kind's atom, state fact, first state and member kinds", () => {
  const defined = compileDefinitions(issueId(), DEFINITIONS);
  const deal = defined.kinds.find((each) => each.name === "Deal");
  assert.notEqual(deal, undefined);
  assert.equal(deal?.atom, "membership");
  assert.equal(deal?.state, "stage");
  assert.equal(deal?.first, "open");
  assert.deepEqual(deal?.memberKinds, ["Sale", "Vehicle", "Buyer"]);
  const note = defined.kinds.find((each) => each.name === "Note");
  assert.equal(note?.atom, "entity");
  assert.deepEqual(note?.memberKinds, []);
});

test("acts of several parts write one body of one operation, with reads for expectations and retract stance", async () => {
  const defined = compileDefinitions(issueId(), DEFINITIONS);
  const fake = new FakeHost(defined);
  const acts = new Acts(fake);
  const started = await acts.starting().add("Note", { status: "draft" }).add("Note", { status: "draft" }).send();
  assert.equal(started.units.length, 2);
  assert.equal(fake.written[0]?.operation, Operation.Start);
  assert.equal(fake.written[0]?.text.includes('"starts"'), true);
  const first = issueId();
  const second = issueId();
  await acts.changing().add(first, { status: "published" }, 2).add(second, { status: "published" }).send();
  assert.equal(fake.written[1]?.operation, Operation.State);
  assert.equal(fake.written[1]?.text.includes(`"reads":[{"unit":"${first}","version":2}]`), true);
  await acts.retracting().add(first, { status: "published" }).send();
  assert.equal(fake.written[2]?.operation, Operation.Retract);
  assert.equal(fake.written[2]?.text.includes('"stance":"retract"'), true);
  const node = issueId();
  await acts.joining().add(first, node).add(second, node).send();
  assert.equal(fake.written[3]?.operation, Operation.Join);
  assert.equal(fake.written[3]?.text.includes(`"joins":[{"member":{"unit":"${first}"},"node":"${node}"}`), true);
  await acts.leaving().add(first, node).send();
  assert.equal(fake.written[4]?.operation, Operation.Leave);
  await acts.transferring().add({ currency: "KRW", amount: 1000n, from: first, to: second }).send();
  assert.deepEqual(fake.moves, [{ reason: "moves value in 1 move", count: 1 }]);
  await assert.rejects(async () => acts.starting().send(), ActEmpty);
  await assert.rejects(async () => acts.changing().send(), ActEmpty);
  await assert.rejects(async () => acts.retracting().send(), ActEmpty);
  await assert.rejects(async () => acts.joining().send(), ActEmpty);
  await assert.rejects(async () => acts.leaving().send(), ActEmpty);
  await assert.rejects(async () => acts.transferring().send(), ActEmpty);
});

test("a start builder reads back one unit per part and refuses a transaction that started another count", async () => {
  const fake = new FakeHost(null);
  const acts = new Acts(fake);
  await assert.rejects(async () => acts.starting().add("Note", { status: "draft" }).add("Note", { status: "draft" }).add("Note", { status: "draft" }).send(), StartedUnitsMissing);
  const units = await new Acts(new FakeHost(null)).starting().add("Deal", {}).send();
  assert.equal(units.units.length, 1);
});

test("a node kind's client reads the kind's state fact, first state and member kinds from the definitions", async () => {
  const defined = compileDefinitions(issueId(), DEFINITIONS);
  const fake = new FakeHost(defined);
  const client = new NodeClient(fake, "Deal");
  const [sale, vehicle] = [issueId(), issueId()];
  const begun = await client.begin(sale, [vehicle]);
  assert.equal(typeof begun.node, "string");
  assert.deepEqual(fake.begun, [{ kind: "Deal", stateFact: "stage", state: "open", first: sale, others: [vehicle] }]);
  const node = issueId();
  await client.join(node, sale);
  assert.deepEqual(fake.joined, [{ member: sale, node }]);
  await client.leave(node, sale);
  assert.deepEqual(fake.left, [sale]);
  assert.deepEqual(await client.members(node), []);
  await assert.rejects(async () => new NodeClient(fake, "Note").begin(sale), NotAMembershipKind);
  await assert.rejects(async () => new NodeClient(new FakeHost(null), "Deal").begin(sale), NodeDefinitionsNeeded);
});

test("a begun node's id is derived from the wall, the transaction and the position", () => {
  const wall = issueId();
  const transaction = issueId();
  const one = begunNodeId(wall, transaction, 0);
  const two = begunNodeId(wall, transaction, 1);
  assert.notEqual(one, two);
  assert.equal(begunNodeId(wall, transaction, 0), one);
});
