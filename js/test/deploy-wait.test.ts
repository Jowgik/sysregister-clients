// The deploy waits for the sealer itself: while an answer names kinds that wait and nothing is left to sign, the same call is sent again, at most
// ceil(timeoutMs / intervalMs) times, so the count of calls reads the same on any machine.

import assert from "node:assert/strict";
import { createServer, IncomingMessage, Server } from "node:http";
import { test } from "node:test";
import { DeployOutcome, idBytes, issueId, sreg, KeyFile, keyNameOf, keyPlaceOf, Fields, PlaceNotOfTheKey, SecretKey, SECRET_PREFIX, toBase64, Id } from "../src/index.js";

const DEFINITIONS = `{"kinds":[{"name":"Note","atom":"entity","access":"open","state":"status","first":"draft","steps":[],"facts":[
  {"name":"status","sensitive":false,"required":true,"limits":{"type":"text","shortest":1,"longest":40,"format":["letter"],"choices":{"only":["draft","published"]}}}]}]}`;

interface Wait {
  readonly project: Id;
  readonly wall: Id;
  readonly text: string;
  readonly place: string;
}

async function waiting(): Promise<Wait> {
  const file = await KeyFile.made();
  const [project, wall] = [issueId(), issueId()];
  const bytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const text = `${SECRET_PREFIX}${toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("")}`;
  const place = JSON.stringify({
    key: file.id,
    name: keyNameOf("production", file.id),
    environment: "production",
    origin: file.origin,
    project: { wall: project, agent: issueId() },
    environment_wall: { wall, agent: issueId() },
  });
  return { project, wall, text, place };
}

function answer(held: Wait, parts: { readonly sealing?: readonly string[]; readonly done: boolean; readonly refused?: object }): string {
  const base = { project: held.project, wall: held.wall, environment: "production", applied: [], sealing: parts.sealing === undefined ? [] : parts.sealing, next: [], done: parts.done };
  return JSON.stringify(parts.refused === undefined ? base : { ...base, refused: parts.refused });
}

/** A front that answers the place read, and to the n-th deploy call (from 1) what `reply` says. Returns what `attempt` returns and the count of deploy calls. */
async function front(held: Wait, reply: (call: number) => { readonly status: number; readonly body: string }, attempt: (url: string) => Promise<DeployOutcome>): Promise<{ readonly outcome: DeployOutcome; readonly deploys: number }> {
  let deploys = 0;
  const server: Server = createServer((request: IncomingMessage, out) => {
    request.on("data", () => undefined);
    request.on("end", () => {
      const path = request.url === undefined ? "" : request.url;
      const place = request.method === "GET" && path.endsWith("/place");
      if (!place) {
        deploys += 1;
      }
      const given = place ? { status: 200, body: held.place } : reply(deploys);
      out.writeHead(given.status, { "content-type": "application/json" });
      out.end(given.body);
    });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = server.address();
  if (address === null || typeof address !== "object") {
    throw new Error("the script listens on no port");
  }
  try {
    const outcome = await attempt(`http://127.0.0.1:${address.port}`);
    return { outcome, deploys };
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

test("kinds that wait for the sealer and then are done end as done after two calls, and the progress is told once with the kinds", async () => {
  const held = await waiting();
  const told: string[][] = [];
  const { outcome, deploys } = await front(
    held,
    (call) => ({ status: 200, body: call === 1 ? answer(held, { sealing: ["Note"], done: false }) : answer(held, { done: true }) }),
    (url) => sreg({ url, secretKey: held.text }).deploy(DEFINITIONS, "production", { intervalMs: 1, timeoutMs: 50, onProgress: (progress) => told.push([progress.case, ...progress.kinds]) }),
  );
  assert.equal(outcome.case, "done");
  assert.equal(outcome.calls, 2);
  assert.equal(deploys, 2);
  assert.deepEqual(told, [["sealing", "Note"]]);
});

test("kinds that wait for the sealer and then a refusal end as refused", async () => {
  const held = await waiting();
  const refused = { wall: held.wall, code: "JG0900", transaction: issueId(), units: [issueId()] };
  const { outcome, deploys } = await front(
    held,
    (call) => (call === 1 ? { status: 200, body: answer(held, { sealing: ["Note"], done: false }) } : { status: 409, body: answer(held, { done: false, refused }) }),
    (url) => sreg({ url, secretKey: held.text }).deploy(DEFINITIONS, "production", { intervalMs: 1, timeoutMs: 50 }),
  );
  assert.equal(outcome.case, "refused");
  assert.equal(outcome.calls, 2);
  assert.equal(deploys, 2);
});

test("kinds that wait for the sealer for ever end as timed_out after exactly ceil(timeoutMs / intervalMs) calls", async () => {
  const held = await waiting();
  const { outcome, deploys } = await front(
    held,
    () => ({ status: 200, body: answer(held, { sealing: ["Note"], done: false }) }),
    (url) => sreg({ url, secretKey: held.text }).deploy(DEFINITIONS, "production", { intervalMs: 1, timeoutMs: 5 }),
  );
  assert.deepEqual(outcome, { case: "timed_out", kinds: ["Note"], applied: [], calls: 5 });
  assert.equal(deploys, 5);
});

test("a place named with the older jk_key_ prefix is accepted for the same key, and a jk_key_ name with other letters is refused", async () => {
  const file = await KeyFile.made();
  const [project, wall] = [issueId(), issueId()];
  const bytes = Uint8Array.from([...file.key.exportSecret(), ...idBytes(project), ...idBytes(file.origin), ...idBytes(file.id)]);
  const secret = SecretKey.parse(`${SECRET_PREFIX}${toBase64(bytes).split("+").join("-").split("/").join("_").split("=").join("")}`);
  const current = keyNameOf("production", file.id);
  const older = current.replace("sreg_key_live_", "jk_key_live_");
  const json = { key: file.id, name: older, environment: "production", origin: file.origin, project: { wall: project, agent: issueId() }, environment_wall: { wall, agent: issueId() } };
  assert.equal(keyPlaceOf(new Fields("place", json), secret).name, older);
  const unknown = new Fields("place", { ...json, name: older.slice(0, -1) + (older.endsWith("0") ? "1" : "0") });
  assert.throws(() => keyPlaceOf(unknown, secret), (failure: Error) => failure instanceof PlaceNotOfTheKey && failure.field === "name");
});
