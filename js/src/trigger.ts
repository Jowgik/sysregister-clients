// The trigger atom in the definitions file (crates/front/src/trigger_def.rs; founder, 2026-11-19: "yes. one trigger kind. record it"). A trigger
// kind is written by its name, its origin and the facts a trigger of it states. The origin is signed, scheduled or reacting; the caused two
// name the unit kind they follow and what each firing calls: an Operation kind by name (the file holds no version, deploy pins it), the fact
// the act states, the parameter it states it as and one source fact per parameter. The SDK writes the kind as the front reads it and reads
// a kind the front's file holds; every judgement of the kind (a fact the project does not declare, an operation deploy holds no version
// of, a call the wall's kinds refuse) is the front's and the engine's, with their own codes.

import { Exact, parseExact } from "./exactjson.js";

/** The kind is not the shape the SDK reads: the field named is absent, of another type or a word it does not take. */
export class TriggerKindUnreadable extends Error {
  constructor(readonly field: string, why: string) {
    super(`the trigger kind's ${field}: ${why}`);
    this.name = "TriggerKindUnreadable";
  }
}

/** A fact a trigger kind lists: a fact the project declares by name, and whether it is personal data. */
export interface TriggerFact {
  readonly name: string;
  readonly sensitive: boolean;
}

/** When a unit of a scheduled kind is due: the kind's own first time and period (microseconds), or the time fact each unit states. */
export type TriggerDue =
  | { readonly type: "period"; readonly first: bigint; readonly period: bigint }
  | { readonly type: "fact"; readonly name: string };

/** Which parameter of the operation a fact of the followed kind supplies. */
export interface TriggerSource {
  readonly parameter: string;
  readonly fact: string;
}

/** What each firing calls. */
export interface TriggerCallFile {
  readonly operation: string;
  readonly target: string;
  readonly stated: string;
  readonly sources: readonly TriggerSource[];
}

/** Where a trigger of the kind comes from. */
export type TriggerOriginFile =
  | { readonly type: "signed" }
  | { readonly type: "scheduled"; readonly follows: string; readonly due: TriggerDue; readonly calls: TriggerCallFile }
  | { readonly type: "reacting"; readonly follows: string; readonly calls: TriggerCallFile };

/** One trigger kind of the definitions file. */
export interface TriggerKind {
  readonly name: string;
  readonly origin: TriggerOriginFile;
  readonly facts: readonly TriggerFact[];
}

/** An origin a key signs. */
export function signed(): TriggerOriginFile {
  return { type: "signed" };
}

/** An origin the writer starts for each unit of the kind `follows` whose due time has come. */
export function scheduled(follows: string, due: TriggerDue, calls: TriggerCallFile): TriggerOriginFile {
  return { type: "scheduled", follows, due, calls };
}

/** An origin the writer starts after an applied act changed a unit of the kind `follows`. */
export function reacting(follows: string, calls: TriggerCallFile): TriggerOriginFile {
  return { type: "reacting", follows, calls };
}

/** A due time of the kind's own: first due at `first`, again each `period`, both in microseconds. */
export function duePeriod(first: bigint, period: bigint): TriggerDue {
  return { type: "period", first, period };
}

/** A due time each unit states as its fact `name`. */
export function dueFact(name: string): TriggerDue {
  return { type: "fact", name };
}

function text(value: string): string {
  return JSON.stringify(value);
}

function callText(calls: TriggerCallFile): string {
  const sources = calls.sources.map((source) => `{"parameter":${text(source.parameter)},"fact":${text(source.fact)}}`).join(",");
  return `{"operation":${text(calls.operation)},"target":${text(calls.target)},"stated":${text(calls.stated)},"sources":[${sources}]}`;
}

function dueText(due: TriggerDue): string {
  switch (due.type) {
    case "period":
      return `{"type":"period","first":${due.first.toString()},"period":${due.period.toString()}}`;
    case "fact":
      return `{"type":"fact","name":${text(due.name)}}`;
  }
}

function originText(origin: TriggerOriginFile): string {
  switch (origin.type) {
    case "signed":
      return `{"type":"signed"}`;
    case "scheduled":
      return `{"type":"scheduled","follows":${text(origin.follows)},"due":${dueText(origin.due)},"calls":${callText(origin.calls)}}`;
    case "reacting":
      return `{"type":"reacting","follows":${text(origin.follows)},"calls":${callText(origin.calls)}}`;
  }
}

/** The JSON text of the kind, as the front's file holds a trigger kind: whole numbers written exactly, every field present. */
export function writeTriggerKind(kind: TriggerKind): string {
  const facts = kind.facts.map((fact) => `{"name":${text(fact.name)},"sensitive":${fact.sensitive ? "true" : "false"}}`).join(",");
  return `{"name":${text(kind.name)},"origin":${originText(kind.origin)},"facts":[${facts}]}`;
}

function object(where: string, value: Exact): { readonly [name: string]: Exact } {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TriggerKindUnreadable(where, "is not an object");
  }
  const members: { [name: string]: Exact } = {};
  for (const [name, member] of Object.entries(value)) {
    members[name] = member;
  }
  return members;
}

function member(where: string, members: { readonly [name: string]: Exact }, name: string): Exact {
  const found = Object.hasOwn(members, name) ? members[name] : undefined;
  if (found === undefined) {
    throw new TriggerKindUnreadable(`${where}.${name}`, "is missing");
  }
  return found;
}

function textOf(where: string, members: { readonly [name: string]: Exact }, name: string): string {
  const found = member(where, members, name);
  if (typeof found !== "string") {
    throw new TriggerKindUnreadable(`${where}.${name}`, "is not text");
  }
  return found;
}

function wholeOf(where: string, members: { readonly [name: string]: Exact }, name: string): bigint {
  const found = member(where, members, name);
  if (typeof found !== "bigint") {
    throw new TriggerKindUnreadable(`${where}.${name}`, "is not a whole number");
  }
  return found;
}

function listOf(where: string, members: { readonly [name: string]: Exact }, name: string): readonly Exact[] {
  const found = member(where, members, name);
  if (found === null || typeof found !== "object" || !Array.isArray(found)) {
    throw new TriggerKindUnreadable(`${where}.${name}`, "is not a list");
  }
  return found;
}

function callOf(where: string, value: Exact): TriggerCallFile {
  const members = object(where, value);
  const sources = listOf(where, members, "sources").map((each, at) => {
    const source = object(`${where}.sources[${at}]`, each);
    return { parameter: textOf(`${where}.sources[${at}]`, source, "parameter"), fact: textOf(`${where}.sources[${at}]`, source, "fact") };
  });
  return { operation: textOf(where, members, "operation"), target: textOf(where, members, "target"), stated: textOf(where, members, "stated"), sources };
}

function dueOf(where: string, value: Exact): TriggerDue {
  const members = object(where, value);
  const type = textOf(where, members, "type");
  switch (type) {
    case "period":
      return { type: "period", first: wholeOf(where, members, "first"), period: wholeOf(where, members, "period") };
    case "fact":
      return { type: "fact", name: textOf(where, members, "name") };
    default:
      throw new TriggerKindUnreadable(`${where}.type`, "is not period or fact");
  }
}

function originOf(where: string, value: Exact): TriggerOriginFile {
  const members = object(where, value);
  const type = textOf(where, members, "type");
  switch (type) {
    case "signed":
      return { type: "signed" };
    case "scheduled":
      return {
        type: "scheduled",
        follows: textOf(where, members, "follows"),
        due: dueOf(`${where}.due`, member(where, members, "due")),
        calls: callOf(`${where}.calls`, member(where, members, "calls")),
      };
    case "reacting":
      return { type: "reacting", follows: textOf(where, members, "follows"), calls: callOf(`${where}.calls`, member(where, members, "calls")) };
    default:
      throw new TriggerKindUnreadable(`${where}.type`, "is not signed, scheduled or reacting");
  }
}

/** The trigger kind the JSON text holds, every whole number read exactly. */
export function readTriggerKind(json: string): TriggerKind {
  const members = object("kind", parseExact(json));
  const facts = listOf("kind", members, "facts").map((each, at) => {
    const fact = object(`kind.facts[${at}]`, each);
    const sensitive = member(`kind.facts[${at}]`, fact, "sensitive");
    if (typeof sensitive !== "boolean") {
      throw new TriggerKindUnreadable(`kind.facts[${at}].sensitive`, "is not true or false");
    }
    return { name: textOf(`kind.facts[${at}]`, fact, "name"), sensitive };
  });
  return { name: textOf("kind", members, "name"), origin: originOf("kind.origin", member("kind", members, "origin")), facts };
}
