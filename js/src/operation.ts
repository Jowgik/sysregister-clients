// A call of an operation kind by its name (design.md 4.1: an operation "has typed parameters, a required grant, and an expansion into
// operations of the level below"; founder, 2026-12-01: "yes. transfer is an act, no?"). A developer writes
//
//   await db.call("PaySale", { payer: buyerAccount, till: shopAccount, price: amount(25000), label: "sale 1" });
//
// and the whole of what the operation kind's steps do (the sale started, the payment transferred) is one act. The call is typed by the
// definitions the client holds (each parameter's type and the operation's grant word); the version is the one the wall holds in force. An
// operation whose steps include a transfer moves value, and a body of an act cannot carry the request key a value ask needs (JG414), so
// the call is always sent as a signed command (`signCommand`, `command.ts`), its call part written as the engine writes it.

import { Call, Content, emptyContent, Operation } from "./command.js";
import { DefinedOperation, DefinedParameter } from "./definitions.js";
import { FactValue, value } from "./fact.js";
import { Id, parseId } from "./id.js";
import { FactInput, FactValueMismatch, FactValueUnwritable } from "./named.js";

/** What a developer gives for each parameter of an operation kind: a fact's value for a fact parameter, an existing unit's id for a unit parameter. */
export interface OperationArguments {
  readonly [parameter: string]: FactInput | Id;
}

/** The definitions the client holds name no operation kind of this name. */
export class OperationNotDefined extends Error {
  constructor(readonly operation: string) {
    super(`the definitions the client holds name no operation kind ${operation}: give the definitions to the client, and deploy them`);
    this.name = "OperationNotDefined";
  }
}

/** The call gives no value for a parameter of the operation kind. */
export class OperationArgumentMissing extends Error {
  constructor(readonly operation: string, readonly parameter: string) {
    super(`the call of ${operation} gives no value for its parameter ${parameter}`);
    this.name = "OperationArgumentMissing";
  }
}

/** The call gives a value for a name the operation kind has no parameter of. */
export class OperationArgumentUnknown extends Error {
  constructor(readonly operation: string, readonly parameter: string) {
    super(`${operation} has no parameter ${parameter}`);
    this.name = "OperationArgumentUnknown";
  }
}

/** The wall holds no operation kind of this name in force: the definitions are not deployed to it yet. */
export class OperationNotHeld extends Error {
  constructor(readonly operation: string) {
    super(`the wall holds no operation kind ${operation} in force: deploy the definitions first`);
    this.name = "OperationNotHeld";
  }
}

const GRANTED: { readonly [grant in DefinedOperation["grant"]]: Operation } = {
  start: Operation.Start,
  state: Operation.State,
  retract: Operation.Retract,
  join: Operation.Join,
  leave: Operation.Leave,
};

function wholeOf(parameter: string, given: number | bigint): bigint {
  if (typeof given === "number" && !Number.isSafeInteger(given)) {
    throw new FactValueUnwritable(parameter, "a number is a whole number below 2^53; give a bigint for a larger one");
  }
  return BigInt(given);
}

/** A decimal's text as its units and its scale: the digits with no point, and the digits after the point. */
function decimalOf(parameter: string, text: string): FactValue {
  const point = text.indexOf(".");
  const [whole, fraction] = point < 0 ? [text, ""] : [text.slice(0, point), text.slice(point + 1)];
  const digits = `${whole}${fraction}`;
  const unsigned = digits.startsWith("-") ? digits.slice(1) : digits;
  if (unsigned.length === 0 || [...unsigned].some((each) => each < "0" || each > "9") || (point >= 0 && fraction.length === 0)) {
    throw new FactValueUnwritable(parameter, `${JSON.stringify(text)} is not a decimal`);
  }
  return value.decimal(BigInt(digits), BigInt(fraction.length));
}

/** The value of a fact parameter of the type the file declares it, from what the developer gave. */
function valueOf(parameter: string, type: Extract<DefinedParameter, { type: string }>["type"], given: FactInput | Id): FactValue {
  if (typeof given === "object" && !(given instanceof Uint8Array)) {
    const typed = given.case;
    if (typed !== type) {
      throw new FactValueMismatch(parameter, type, typed);
    }
    switch (given.case) {
      case "amount":
        return value.amount(given.minor);
      case "time":
        return value.time(given.micros);
      case "decimal":
        return decimalOf(parameter, given.text);
    }
  }
  switch (type) {
    case "text":
      if (typeof given === "string") {
        return value.text(given);
      }
      break;
    case "yes_no":
      if (typeof given === "boolean") {
        return value.yesNo(given);
      }
      break;
    case "bytes":
      if (given instanceof Uint8Array) {
        return value.bytes(given);
      }
      break;
    case "decimal":
      if (typeof given === "string") {
        return decimalOf(parameter, given);
      }
      break;
    case "amount":
      if (typeof given === "number" || typeof given === "bigint") {
        return value.amount(wholeOf(parameter, given));
      }
      break;
    case "time":
      if (typeof given === "number" || typeof given === "bigint") {
        return value.time(wholeOf(parameter, given));
      }
      break;
    case "number":
      if (typeof given === "number" || typeof given === "bigint") {
        return value.number(wholeOf(parameter, given));
      }
      break;
  }
  throw new FactValueMismatch(parameter, type, given instanceof Uint8Array ? "bytes" : typeof given);
}

/** The call `given` makes of the operation kind `operation`, at the version `version` the wall holds in force, typed by the file's parameters. */
export function callOf(operation: DefinedOperation, version: number, given: OperationArguments): Call {
  for (const name of Object.keys(given)) {
    if (!operation.parameters.some((each) => each.name === name)) {
      throw new OperationArgumentUnknown(operation.name, name);
    }
  }
  const facts: { readonly parameter: string; readonly value: FactValue }[] = [];
  const units: { readonly parameter: string; readonly unit: Id }[] = [];
  for (const parameter of operation.parameters) {
    const asked = Object.hasOwn(given, parameter.name) ? given[parameter.name] : undefined;
    if (asked === undefined) {
      throw new OperationArgumentMissing(operation.name, parameter.name);
    }
    if ("unit" in parameter) {
      if (typeof asked !== "string") {
        throw new FactValueMismatch(parameter.name, `a unit of ${parameter.unit}`, "a value that is no unit id");
      }
      units.push({ parameter: parameter.name, unit: parseId(asked) });
    } else {
      facts.push({ parameter: parameter.name, value: valueOf(parameter.name, parameter.type, asked) });
    }
  }
  // The engine keeps a call's arguments and its units in the order they are given (`Naming`), which here is the file's order of the parameters.
  return { name: operation.name, version: BigInt(version), grant: GRANTED[operation.grant], arguments: facts, units };
}

/** The content of an act that calls `call`: every step of the operation kind is applied by the writer in this one act, or none. */
export function callContent(reason: string, call: Call): Content {
  return { ...emptyContent(reason), call };
}
