// The units of a kind held to a query (crates/front/src/query.rs): a filter by fact name, an order by one fact and a page, each value typed by
// the fact's declared type in the definitions the client holds. `kind("Car").list({ where: { price: { gte: 1000, lt: 5000 }, color: "red" },
// order: { price: "desc" }, limit: 20, after })` builds the query's exact JSON text here; the front signs and reads that text, so the proof
// names this query and no other.

import { Domain, field, leaf } from "./leaf.js";
import { DeveloperAsked } from "./developer.js";
import { Defined, DefinedKind, kindOf } from "./definitions.js";
import { Id } from "./id.js";
import { Fields } from "./json.js";
import { bodyValueOf, FactInput } from "./named.js";
import { KindUnits, kindUnitsOf } from "./reads.js";

/** The most units one page holds (`MOST` in crates/front/src/query.rs). */
export const MOST_PER_PAGE = 100;

/** The query pair that carries the query's JSON, after the kind's (`QUERY`). */
export const QUERY = "query";

const READ_TAG = "jowgik.front.read.1";

/** A bound on a fact: each of the four is a value of the fact's type, and a range is only for number, amount and time facts. */
export interface Range {
  readonly gt?: FactInput;
  readonly gte?: FactInput;
  readonly lt?: FactInput;
  readonly lte?: FactInput;
}

/** What a fact must hold: a value it equals, or a range it lies in. */
export type Condition = FactInput | Range;

/** A query: the facts to hold (all of them), the one fact to order by, the page's size and where it continues. */
export interface Query {
  readonly where?: { readonly [name: string]: Condition };
  readonly order?: { readonly [name: string]: "asc" | "desc" };
  readonly limit?: number;
  readonly after?: string;
}

/** One page: the units, and the cursor to send as `after` for the next page, none on the last. */
export interface Page extends KindUnits {
  readonly next: string | null;
}

/** The query names a fact the kind's definitions do not list. */
export class QueryFactNotInKind extends Error {
  constructor(readonly kind: string, readonly fact: string) {
    super(`the kind ${kind} lists no fact ${fact} in the definitions the client holds`);
    this.name = "QueryFactNotInKind";
  }
}

/** The query names a sensitive fact: its value is ciphertext, so it is never filtered or ordered by. */
export class QueryFactSensitive extends Error {
  constructor(readonly kind: string, readonly fact: string) {
    super(`the fact ${fact} of ${kind} is sensitive and is never filtered or ordered by`);
    this.name = "QueryFactSensitive";
  }
}

/** The query orders by more than one fact. */
export class QueryOrderNotOne extends Error {
  constructor(readonly facts: readonly string[]) {
    super(`a query orders by one fact, and ${facts.length} were named`);
    this.name = "QueryOrderNotOne";
  }
}

/** The page's limit is not a whole number from 1 to the most a page holds. */
export class QueryLimitOutside extends Error {
  constructor(readonly limit: number) {
    super(`the limit ${limit} is not a whole number from 1 to ${MOST_PER_PAGE}`);
    this.name = "QueryLimitOutside";
  }
}

/** What the query's JSON holds. */
type Printable = null | boolean | number | bigint | string | readonly Printable[] | { readonly [name: string]: Printable };

/** JSON text with a `bigint` written as its digits, so a value beyond 2^53 is exact. */
function print(value: Printable): string {
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    return `[${value.map((each) => print(each)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = Object.entries(value).map(([name, member]) => `${JSON.stringify(name)}:${print(member)}`);
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value);
}

function isRange(given: Condition): given is Range {
  return typeof given === "object" && !(given instanceof Uint8Array) && !("case" in given);
}

/** The fact `name` of `kind` as the definitions list it, none when the client holds no definitions of the kind. */
function listed(kind: DefinedKind | null, kindName: string, name: string): { readonly declared: string | null } {
  if (kind === null) {
    return { declared: null };
  }
  const found = kind.facts.find((each) => each.name === name);
  if (found === undefined) {
    throw new QueryFactNotInKind(kindName, name);
  }
  if (found.sensitive) {
    throw new QueryFactSensitive(kindName, name);
  }
  return { declared: found.declaration.limits.type };
}

/** The query's exact JSON text for `kind` in `project`: every value typed by its fact's declaration when the client holds the definitions. */
export function queryText(project: Id, kindName: string, query: Query, defined: Defined | null): string {
  const kind = defined === null ? null : kindOf(defined, kindName);
  const typed = (name: string, given: FactInput): Printable => {
    return bodyValueOf(name, given, listed(kind, kindName, name).declared);
  };
  const conditions: Printable[] = [];
  for (const [name, given] of Object.entries(query.where === undefined ? {} : query.where)) {
    if (isRange(given)) {
      for (const [op, bound] of [["gt", given.gt], ["gte", given.gte], ["lt", given.lt], ["lte", given.lte]] as const) {
        if (bound !== undefined) {
          conditions.push({ fact: name, op, value: typed(name, bound) });
        }
      }
    } else {
      conditions.push({ fact: name, op: "eq", value: typed(name, given) });
    }
  }
  const body: { [name: string]: Printable } = { project, where: conditions };
  const ordered = Object.entries(query.order === undefined ? {} : query.order);
  if (ordered.length > 1) {
    throw new QueryOrderNotOne(ordered.map(([name]) => name));
  }
  const first = ordered[0];
  if (first !== undefined) {
    listed(kind, kindName, first[0]);
    body["order"] = { fact: first[0], desc: first[1] === "desc" };
  }
  if (query.limit !== undefined) {
    if (!Number.isInteger(query.limit) || query.limit < 1 || query.limit > MOST_PER_PAGE) {
      throw new QueryLimitOutside(query.limit);
    }
    body["limit"] = query.limit;
  }
  if (query.after !== undefined) {
    body["after"] = query.after;
  }
  return print(body);
}

/** The hash the proof of a read of a kind's units held to a query signs: the wall, the kind's name and the query's exact text (`Asked::Query.listing`). */
export function queryHash(wall: Id, kind: string, text: string): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(DeveloperAsked.Query)), field.id(wall), field.text(kind), field.text(text)]);
}

/** The page the front answered. */
export function pageOf(fields: Fields): Page {
  const next = fields.text("next");
  return { ...kindUnitsOf(fields), next: next === "" ? null : next };
}
