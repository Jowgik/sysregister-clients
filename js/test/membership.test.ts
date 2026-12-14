// The membership atom in the TypeScript SDK (design.md section 3): the member kinds read from the definitions file by name, and the bodies
// of a node begun, a join and a leave, with the one operation each calls. That the front and the engine accept them, a unit of a kind the
// node does not name is refused JG1348 and the members are read back by kind is proved against a running front (crates/front/tests/def_membership).

import assert from "node:assert/strict";
import { test } from "node:test";
import { attributeOf, beginNodeBody, bodyOperation, DefinitionsUnreadable, issueId, joinBody, leaveBody, memberKindsOf, Operation } from "../src/index.js";

const DEFINITIONS = `{"kinds":[
  {"name":"Deal","atom":"membership","access":"open","state":"stage","first":"open","steps":[],"facts":[],
   "membership":{"node_states":["open"],"member_states":["active"],"member_kinds":["Sale","Vehicle","Buyer"],
   "counts":[{"node_state":"open","member_state":"active","per_node":{"type":"at_most","n":3},"per_member":{"type":"any"}}],
   "pairs":"once","duplicates":"refused","direction":"flat"}},
  {"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[]}
]}`;

test("a kind's member kinds are read by name in the file's order, and a kind that is no membership names none", () => {
  assert.deepEqual(memberKindsOf(DEFINITIONS, "Deal"), ["Sale", "Vehicle", "Buyer"]);
  assert.deepEqual(memberKindsOf(DEFINITIONS, "Note"), []);
  assert.throws(() => memberKindsOf(DEFINITIONS, "Invoice"), DefinitionsUnreadable);
  assert.throws(() => memberKindsOf('{"kinds":[{"name":"Deal","membership":{"member_kinds":"Sale"}}]}', "Deal"), DefinitionsUnreadable);
});

test("a node begun, a join and a leave are each one act of one operation", () => {
  const project = issueId();
  const [sale, vehicle, buyer, node] = [issueId(), issueId(), issueId(), issueId()];
  const begun = beginNodeBody(project, "begins a deal", { name: "Deal", version: 1 }, "stage", "open", { unit: sale }, [{ unit: vehicle }, { unit: buyer }]);
  assert.deepEqual(begun.nodes_begun, [
    {
      first: { unit: sale },
      others: [{ unit: vehicle }, { unit: buyer }],
      facts: [{ attribute: attributeOf(project, "stage"), value: { type: "text", value: "open" } }],
      kind: { name: "Deal", version: 1 },
    },
  ]);
  assert.equal(begun.joins.length + begun.leaves.length + begun.starts.length, 0, "a node begun names no other part");
  assert.equal(bodyOperation(joinBody("joins", { unit: vehicle }, node)), Operation.Join);
  assert.equal(bodyOperation(leaveBody("leaves", { unit: vehicle }, node)), Operation.Leave);
  assert.deepEqual(joinBody("joins", { unit: vehicle }, node).joins, [{ member: { unit: vehicle }, node }]);
});

test("a membership holds no role: no body part of the SDK names one", () => {
  const body = JSON.stringify(joinBody("joins", { unit: issueId() }, issueId()));
  assert.equal(body.includes("role"), false);
});
