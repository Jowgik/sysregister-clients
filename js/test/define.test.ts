// Definitions written in the developer's language (src/define.ts, src/typed.ts; ADR 0005 section 5): the text they make is the front's text byte
// for byte, the same text every time; the typed client calls the by-name client with the values the kind's types name; and a program that names
// a fact the kind has not, gives a value of another type, or leaves out a required fact does not compile (the checker is run on it here).
// That the front's own parser reads the text is held by the same fixture (test/fixtures/lang-defs.json), which a front-backed run reads with
// `Definitions::parse` (see the report of this lane); here the SDK's own reader, which reads from the file what it signs, reads it too.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import {
  AnyKind,
  amount,
  ByName,
  ByNameKind,
  compileDefinitions,
  decimal,
  defineKinds,
  fact,
  FactInput,
  FactNotOfKind,
  FactValueNotOfType,
  issueId,
  kind,
  LimitNotWritable,
  time,
  typed,
} from "../src/index.js";

const ROOT = resolve(import.meta.dirname, "../..");
const FIXTURE = readFileSync(join(ROOT, "test", "fixtures", "lang-defs.json"), "utf8");

/** The three kinds of the fixture, written in the developer's language: every type of fact, both atoms, both accesses, one fact two kinds share. */
function threeKinds() {
  const Note = kind("Note", {
    atom: "entity",
    access: "open",
    state: {
      fact: "status",
      first: "draft",
      steps: [
        ["draft", "published"],
        ["published", "draft"],
      ],
    },
    facts: {
      status: fact.text({ required: true, shortest: 1, longest: 20, only: ["draft", "published"] }),
      title: fact.text({ required: true, shortest: 1, longest: 100 }),
      price: fact.amount({ least: 0, most: 100000000 }),
      published_at: fact.time({ earliest: 0, latest: 4102444800000000n }),
    },
  });
  const Customer = kind("Customer", {
    atom: "entity",
    access: "open",
    state: { fact: "stage", first: "lead", steps: [["lead", "won"]] },
    facts: {
      stage: fact.text({ required: true, shortest: 1, longest: 10, format: ["letter"], only: ["lead", "won"] }),
      email: fact.text({ required: true, sensitive: true, shortest: 3, longest: 120, format: ["punctuation", "letter", "digit"] }),
      subscribed: fact.yesNo({ required: true }),
      score: fact.number({ least: -100, most: 100 }),
      balance: fact.decimal({ scale: 2, least: 0, most: 1000000 }),
      avatar: fact.bytes({ longest: 65536 }),
    },
  });
  const Robot = kind("Robot", {
    atom: "agent",
    access: "closed",
    state: {
      fact: "mode",
      first: "idle",
      steps: [
        ["idle", "busy"],
        ["busy", "idle"],
      ],
    },
    facts: {
      mode: fact.text({ required: true, shortest: 1, longest: 10, format: ["letter"], only: ["idle", "busy"] }),
      title: fact.text({ required: true, shortest: 1, longest: 100 }),
      armed: fact.yesNo({ allowed: "yes" }),
    },
  });
  return { Note, Customer, Robot };
}

test("three kinds covering every type of fact make the fixture's text byte for byte", () => {
  const { Note, Customer, Robot } = threeKinds();
  assert.equal(defineKinds([Note, Customer, Robot]).text, FIXTURE);
});

test("the SDK's own reader reads the made text: every kind, and each fact two kinds share declared once", () => {
  const { Note, Customer, Robot } = threeKinds();
  const defined = compileDefinitions(issueId(), defineKinds([Note, Customer, Robot]).text);
  assert.deepEqual(
    defined.kinds.map((each) => each.name),
    ["Note", "Customer", "Robot"],
  );
  assert.equal(defined.declarations.length, 12, "twelve facts named by the three kinds, `title` named by two with one limit");
  assert.deepEqual(new Set(defined.declarations.map((each) => each.limits.type)), new Set(["text", "amount", "time", "yesNo", "number", "decimal", "bytes"]));
});

test("the same definitions make the same bytes every time, whatever order the classes were listed in", () => {
  const first = defineKinds(Object.values(threeKinds())).text;
  const second = defineKinds(Object.values(threeKinds())).text;
  assert.equal(first, second);
  const one = kind("A", { atom: "entity", access: "open", state: { fact: "s", first: "x", steps: [] }, facts: { s: fact.text({ longest: 5, format: ["space", "digit"] }) } });
  const other = kind("A", { atom: "entity", access: "open", state: { fact: "s", first: "x", steps: [] }, facts: { s: fact.text({ longest: 5, format: ["digit", "space", "digit"] }) } });
  assert.equal(defineKinds([one]).text, defineKinds([other]).text);
});

test("a limit that is not a whole number is refused naming the limit", () => {
  const broken = kind("A", { atom: "entity", access: "open", state: { fact: "s", first: "x", steps: [] }, facts: { s: fact.text({ longest: 5 }), p: fact.amount({ least: 0.5, most: 3 }) } });
  assert.throws(
    () => defineKinds([broken]).text,
    (failure: Error) => failure instanceof LimitNotWritable && failure.field === "p.least",
  );
});

interface Call {
  readonly kind: string;
  readonly call: string;
  readonly facts: { readonly [name: string]: FactInput } | null;
}

/** A by-name client that records the calls and answers nothing: what the typed client sends is what is asserted. */
function recorder(): { readonly db: ByName; readonly calls: Call[] } {
  const calls: Call[] = [];
  const db: ByName = {
    kind(name: string): ByNameKind {
      return {
        start: (facts) => {
          calls.push({ kind: name, call: "start", facts });
          return Promise.reject(new Error("recorded"));
        },
        change: (_unit, facts) => {
          calls.push({ kind: name, call: "change", facts });
          return Promise.reject(new Error("recorded"));
        },
        list: () => {
          calls.push({ kind: name, call: "list", facts: null });
          return Promise.resolve([]);
        },
        get: () => Promise.reject(new Error("recorded")),
      };
    },
  };
  return { db, calls };
}

test("the typed client calls the by-name client with each value named by its fact's type", async () => {
  const { Note, Customer } = threeKinds();
  const { db, calls } = recorder();
  const customers = typed(db).kind(Customer);
  await assert.rejects(customers.start({ stage: "lead", email: "a@b.c", subscribed: true, balance: "12.50", score: 7, avatar: new Uint8Array([1, 2]) }), { message: "recorded" });
  await assert.rejects(customers.change(issueId(), { stage: "won", balance: "3.00" }), { message: "recorded" });
  await customers.list({ facts: ["stage", "email"] });
  assert.deepEqual(calls, [
    { kind: "Customer", call: "start", facts: { stage: "lead", email: "a@b.c", subscribed: true, balance: decimal("12.50"), score: 7, avatar: new Uint8Array([1, 2]) } },
    { kind: "Customer", call: "change", facts: { stage: "won", balance: decimal("3.00") } },
    { kind: "Customer", call: "list", facts: null },
  ]);
  const seen = recorder();
  await assert.rejects(typed(seen.db).kind(Note).start({ status: "draft", title: "t", price: 500n, published_at: 5 }), { message: "recorded" });
  assert.deepEqual(seen.calls[0]?.facts, { status: "draft", title: "t", price: amount(500n), published_at: time(5) });
});

test("a call that did not go through the types is refused by the typed client before it is sent", () => {
  const { Note } = threeKinds();
  const { db, calls } = recorder();
  const loosened: AnyKind = Note;
  const notes = typed(db).kind(loosened);
  assert.throws(() => notes.start({ prize: "x" }), FactNotOfKind);
  assert.throws(() => notes.start({ price: "five" }), FactValueNotOfType);
  assert.equal(calls.length, 0);
});

/** The programs: the first compiles, each other is refused by the checker with the code beside it. */
const PRELUDE = `import { ByName, fact, Id, kind, typed } from "../src/index.js";
declare const db: ByName;
declare const unit: Id;
const Note = kind("Note", {
  atom: "entity",
  access: "open",
  state: { fact: "status", first: "draft", steps: [["draft", "published"]] },
  facts: {
    status: fact.text({ required: true, longest: 20, only: ["draft", "published"] }),
    price: fact.amount({ least: 0, most: 100000000 }),
  },
});
const notes = typed(db).kind(Note);
`;

const PROGRAMS: ReadonlyArray<{ readonly name: string; readonly body: string; readonly code: string | null }> = [
  {
    name: "compiles",
    body: `void notes.start({ status: "draft", price: 500n });
void notes.start({ status: "published" });
void notes.change(unit, { price: 7 });
void notes.list({ facts: ["status", "price"] });
void notes.get(unit, ["status"]);`,
    code: null,
  },
  // The checker words a near miss of a name (`prize` for `price`) with its own code beside the plain one: TS2561 for TS2353, TS2820 for TS2322.
  { name: "wrong_name_start", body: `void notes.start({ status: "draft", prize: 500n });`, code: "TS2353 TS2561" },
  { name: "wrong_name_change", body: `void notes.change(unit, { prize: 500n });`, code: "TS2353 TS2561" },
  { name: "wrong_name_list", body: `void notes.list({ facts: ["status", "prize"] });`, code: "TS2322 TS2820" },
  { name: "wrong_type_amount", body: `void notes.start({ status: "draft", price: "500" });`, code: "TS2322" },
  { name: "wrong_value_not_listed", body: `void notes.start({ status: "archived" });`, code: "TS2322" },
  { name: "missing_required", body: `void notes.start({ price: 500n });`, code: "TS2345" },
  {
    name: "state_not_text",
    body: `kind("Bad", { atom: "entity", access: "open", state: { fact: "price", first: 1, steps: [] }, facts: { price: fact.amount({ least: 0, most: 1 }) } });`,
    code: "TS2322",
  },
  {
    name: "first_not_listed",
    body: `kind("Bad", { atom: "entity", access: "open", state: { fact: "status", first: "archived", steps: [] }, facts: { status: fact.text({ longest: 9, only: ["draft"] }) } });`,
    code: "TS2322",
  },
];

test("a wrong fact name, a wrong value type and a missing required fact do not compile, and the right program does", () => {
  const folder = join(ROOT, "dist", `lang-programs-${process.pid}`);
  mkdirSync(folder, { recursive: true });
  try {
    const files = PROGRAMS.map((program) => {
      const path = join(folder, `${program.name}.ts`);
      writeFileSync(path, `${PRELUDE}${program.body}\n`);
      return path;
    });
    const checked = spawnSync(
      process.execPath,
      [
        join(ROOT, "node_modules", "typescript", "bin", "tsc"),
        "--noEmit",
        "--strict",
        "--noUncheckedIndexedAccess",
        "--exactOptionalPropertyTypes",
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        "--lib",
        "ES2022",
        "--types",
        "node",
        ...files,
      ],
      { cwd: ROOT, encoding: "utf8" },
    );
    const lines = checked.stdout.split("\n");
    const wrong: string[] = [];
    for (const program of PROGRAMS) {
      const prefix = join(folder, `${program.name}.ts`).replace(`${ROOT}/`, "");
      const mine = lines.filter((line) => line.startsWith(`${prefix}(`) && line.includes(": error TS"));
      if (program.code === null) {
        if (mine.length !== 0) {
          wrong.push(`${program.name} must compile; the checker said: ${JSON.stringify(mine)}`);
        }
      } else if (!mine.some((line) => program.code?.split(" ").some((code) => line.includes(`error ${code}:`)))) {
        wrong.push(`${program.name} must fail with ${program.code}; the checker said: ${JSON.stringify(mine)}`);
      }
    }
    assert.deepEqual(wrong, []);
    assert.notEqual(checked.status, 0, "the refused programs make the checker fail");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
