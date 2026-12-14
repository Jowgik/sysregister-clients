// A kind version carried by an act (crates/engine/src/kind_rules/carried.rs): the project's act that declares the version and a wall's act that
// moves to it state the same facts of their action, under attributes the engine fixes. This is the one home of those attributes and of the
// facts an act states, written from `Carried::facts` in its order: the act's number, the project, the kind's name, the version, the class
// and the body, and for a move the project's sealed declaring act it carries.

import { ActFactAsk, value } from "./fact.js";
import { Id, idBytes } from "./id.js";

/** The attributes of a kind version an act carries, each a fixed id the engine declares on every wall. */
export const CARRIED = {
  act: "01950000-0000-7000-8000-000000000101" as Id,
  project: "01950000-0000-7000-8000-000000000102" as Id,
  name: "01950000-0000-7000-8000-000000000103" as Id,
  version: "01950000-0000-7000-8000-000000000104" as Id,
  class: "01950000-0000-7000-8000-000000000105" as Id,
  body: "01950000-0000-7000-8000-000000000106" as Id,
  declaring: "01950000-0000-7000-8000-000000000107" as Id,
} as const;

/** Which of the two acts carries the version, by its number (`Act`): the project declares it, or a wall moves to it. */
export type Carrying =
  | { readonly case: "declared" }
  | { readonly case: "moved"; /** The project's declaring act of the version as its wall sealed it, whole. */ readonly declaring: Uint8Array };

/** The version a carrying act names: the project that declared it, the kind's name and version, the body's class number and its bytes. */
export interface CarriedVersion {
  readonly project: Id;
  readonly kind: string;
  readonly version: bigint;
  readonly class: bigint;
  readonly body: Uint8Array;
}

/** The facts the act states, in the order the engine reads them back (`Carried::facts`). */
export function carriedFacts(carrying: Carrying, version: CarriedVersion): ActFactAsk[] {
  const facts: ActFactAsk[] = [
    { attribute: CARRIED.act, value: value.number(carrying.case === "declared" ? 1n : 2n) },
    { attribute: CARRIED.project, value: value.bytes(idBytes(version.project)) },
    { attribute: CARRIED.name, value: value.text(version.kind) },
    { attribute: CARRIED.version, value: value.number(version.version) },
    { attribute: CARRIED.class, value: value.number(version.class) },
    { attribute: CARRIED.body, value: value.bytes(version.body) },
  ];
  switch (carrying.case) {
    case "declared":
      break;
    case "moved":
      facts.push({ attribute: CARRIED.declaring, value: value.bytes(carrying.declaring) });
      break;
  }
  return facts;
}
