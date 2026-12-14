// A kind's unique facts (crates/front/src/unique.rs; design.md 4.3: "the kind marks an attribute unique and the writer refuses two of its
// units that hold one value (JG1213)"). A fact of the definitions file is written `"unique": "exact"` or `"unique": "ignoring_case"`
// (crates/front/src/definitions.rs, commit 394e40c8): it is unique on its own among its kind's units, compared as written. The front judges
// the word (JG1558) and the engine judges the values: a start or a change that gives a unit a value another unit of the kind holds is
// refused JG1213, recorded, and never names a value. A key over several facts and the holder's name are not built.

import { Defined, DefinedFact, kindOf } from "./definitions.js";
import { SregRefusal } from "./errors.js";

/** The engine's code of a value another unit of the kind already holds (crates/unit/src/refusal.rs `FactValueRepeated`). */
export const FACT_VALUE_REPEATED = "JG1213";

/** The front's code of a kind's `unique` that names a fact the kind does not list, or its state. */
export const UNIQUE_FACT_UNLISTED = "JG1558";

/** The front's code of a kind's `unique` that names one fact twice. */
export const UNIQUE_FACT_REPEATED = "JG1559";

/** Whether `error` is the refusal of a value another unit of the kind holds. */
export function isValueHeld(error: Error): error is SregRefusal {
  return error instanceof SregRefusal && error.code === FACT_VALUE_REPEATED;
}

/** Whether `error` is the front's refusal of a kind's `unique` list. */
export function isUniqueListRefused(error: Error): error is SregRefusal {
  return error instanceof SregRefusal && (error.code === UNIQUE_FACT_UNLISTED || error.code === UNIQUE_FACT_REPEATED);
}

/** The facts of the kind `kind` that it marks unique, in the order the file lists them; none when the file holds no such kind. */
export function uniqueFactsOf(defined: Defined, kind: string): readonly DefinedFact[] {
  const held = kindOf(defined, kind);
  if (held === null) {
    return [];
  }
  return held.unique.flatMap((name) => held.facts.filter((fact) => fact.name === name));
}
