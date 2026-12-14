// The generated typed client (sdk/python/scripts/codegen.py): the generated TypeScript compiles under this SDK's strict settings,
// its calls reach the by-name client with each value typed, its results are typed, and one call is made for each operation kind.
// The output is made in a temporary folder under dist: it belongs to the developer's app and is not committed here.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";

const ROOT = resolve(import.meta.dirname, "../..");
const CODEGEN = resolve(ROOT, "../python/scripts/codegen.py");
const FIXTURE = readFileSync(join(ROOT, "test", "fixtures", "lang-defs.json"), "utf8");

const OPERATIONS = JSON.stringify({
  kinds: [
    {
      name: "Note",
      atom: "entity",
      access: "open",
      state: "status",
      first: "draft",
      steps: [{ from: "draft", to: "published" }],
      facts: [
        {
          name: "status",
          sensitive: false,
          required: true,
          limits: { type: "text", shortest: 1, longest: 20, format: ["letter"], choices: { only: ["draft", "published"] } },
        },
      ],
    },
    {
      name: "PaySale",
      atom: "operation",
      access: "closed",
      state: "state",
      first: "made",
      steps: [],
      facts: [],
      operation: {
        name: "PaySale",
        grant: "start",
        parameters: [
          { name: "payer", type: { unit: "Note" } },
          { name: "till", type: { unit: "Note" } },
          { name: "price", type: "amount" },
          { name: "label", type: "text" },
        ],
        steps: [],
        attributes: [],
      },
    },
  ],
});

function generate(folder: string, name: string, definitions: string, out: string): void {
  const written = join(folder, `${name}-definitions.json`);
  writeFileSync(written, definitions);
  const done = spawnSync("python3", [CODEGEN, "--definitions", written, "--language", "ts", "--out", out], { encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
}

function setup(): { readonly folder: string; readonly app: string; readonly ops: string; readonly run: string; readonly wrong: string } {
  const folder = join(ROOT, "dist", `codegen-${process.pid}`);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  const app = join(folder, "app");
  const ops = join(folder, "ops");
  generate(folder, "app", FIXTURE, app);
  generate(folder, "ops", OPERATIONS, ops);
  // The generated files import `@sysregister/sdk` as a developer's app does; this package stands in for it.
  const nodeModules = join(folder, "node_modules", "@sysregister");
  mkdirSync(nodeModules, { recursive: true });
  symlinkSync(ROOT, join(nodeModules, "sdk"), "dir");
  return { folder, app, ops, run: join(folder, "run.ts"), wrong: join(folder, "wrong.ts") };
}

const HARNESS = `import assert from "node:assert/strict";
import { amount, issueId, value, type Applied, type FactInput, type Id, type ListedUnit, type NamedFactState, type OperationArguments, type StartedUnit, type Why } from "@sysregister/sdk";
import { Client as AppClient, type Host } from "./app/jowgik_models.js";
import { Client as OpsClient } from "./ops/jowgik_models.js";

type Recorded = readonly [string, string, object];
const calls: Recorded[] = [];
const id = issueId();
const stated = (name: string, held: string | bigint): NamedFactState =>
  typeof held === "bigint"
    ? { case: "stated", name, value: value.amount(held), transaction: id }
    : { case: "stated", name, value: value.text(held), transaction: id };
const listed: ListedUnit[] = [{ unit: id, version: 1, transaction: id, facts: [stated("status", "draft"), stated("title", "t"), stated("price", 500n)] }];
const db: Host = {
  kind(name: string) {
    return {
      start: (facts: { readonly [name: string]: FactInput }, _why?: Why): Promise<StartedUnit> => {
        calls.push(["start", name, facts]);
        return Promise.resolve({ transaction: id, time: 1n, unit: id });
      },
      change: (_unit: Id, facts: { readonly [name: string]: FactInput }, _why?: Why): Promise<Applied> => {
        calls.push(["change", name, facts]);
        return Promise.resolve({ transaction: id, time: 1n });
      },
      list: (): Promise<readonly ListedUnit[]> => Promise.resolve(listed),
      get: (): Promise<never> => Promise.reject(new Error("not asked")),
    };
  },
  call: (operation: string, given: OperationArguments, _why?: Why): Promise<Applied> => {
    calls.push(["call", operation, given]);
    return Promise.resolve({ transaction: id, time: 1n });
  },
};

const app = new AppClient(db);
await app.note.start({ status: "draft", title: "t", price: 500n });
assert.deepEqual(calls[0], ["start", "Note", { status: "draft", title: "t", price: amount(500n) }]);
const units = await app.note.list();
assert.equal(units[0]?.status, "draft");
assert.equal(units[0]?.title, "t");
assert.equal(units[0]?.price, 500n);
const ops = new OpsClient(db);
await ops.operations.paySale({ payer: id, till: id, price: 5n, label: "sale" });
assert.deepEqual(calls[1], ["call", "PaySale", { payer: id, till: id, price: 5n, label: "sale" }]);
console.log("ok");
`;

const WRONG = `import { Client, type Host } from "./app/jowgik_models.js";
declare const db: Host;
const app = new Client(db);
void app.note.start({ status: "draft", prize: 1n });
`;

function tsc(files: readonly string[], outDir: string | null): { readonly status: number | null; readonly stdout: string; readonly stderr: string } {
  const options = [
    join(ROOT, "node_modules", "typescript", "bin", "tsc"),
    "--target",
    "ES2022",
    "--module",
    "NodeNext",
    "--moduleResolution",
    "NodeNext",
    "--lib",
    "ES2022",
    "--strict",
    "--noUncheckedIndexedAccess",
    "--exactOptionalPropertyTypes",
    "--noImplicitReturns",
    "--noUnusedLocals",
    "--noUnusedParameters",
    "--skipLibCheck",
    "--types",
    "node",
    ...(outDir === null ? ["--noEmit"] : ["--outDir", outDir]),
    ...files,
  ];
  const done = spawnSync(process.execPath, options, { cwd: ROOT, encoding: "utf8" });
  return { status: done.status, stdout: String(done.stdout), stderr: String(done.stderr) };
}

test("the generated TypeScript compiles, runs against a recording host and refuses a wrong fact name", () => {
  const generated = setup();
  try {
    writeFileSync(generated.run, HARNESS);
    writeFileSync(generated.wrong, WRONG);
    const built = tsc([join(generated.app, "jowgik_models.ts"), join(generated.ops, "jowgik_models.ts"), generated.run], join(generated.folder, "out"));
    assert.equal(built.status, 0, built.stdout);
    const ran = spawnSync(process.execPath, [join(generated.folder, "out", "run.js")], { encoding: "utf8" });
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.stdout.trim(), "ok");

    const refused = tsc([join(generated.app, "jowgik_models.ts"), generated.wrong], null);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stdout, /error TS(2353|2561)/);
  } finally {
    rmSync(generated.folder, { recursive: true, force: true });
  }
});
