// A deploy's answer and the acts it asks the developer to sign (crates/front/src/deploy.rs; ADR 0005 section 5). The front holds no developer's
// secret, so a deploy is a reconciliation the SDK drives: each call carries the file's text and the acts signed so far, which the front applies
// in order, and its answer says what was applied, what the engine refused, which kinds wait for the sealer and which acts are left to sign.
// Every alternative of the answer is a case of a type matched in full: a step is one of three acts, and a refusal is none or the engine's.

import { carriedFacts } from "./carried.js";
import { Signer } from "./claim.js";
import { emptyContent, signCommand, SignedCommand } from "./command.js";
import { Defined, declarationOf } from "./definitions.js";
import { Target } from "./developer.js";
import { Id, parseId } from "./id.js";
import { Fields, WireError } from "./json.js";
import { fromBase64 } from "./octets.js";

/** An act of the deploy the front applied, with the wall it is of and the transaction that recorded it. */
export interface AppliedAct {
  readonly wall: Id;
  readonly transaction: Id;
}

/** The act the engine refused: its code, the transaction that recorded it and, for a move, every unit and node of the wall that breaks the version. */
export interface MoveRefused {
  readonly case: "refused";
  readonly wall: Id;
  readonly code: string;
  readonly transaction: Id;
  readonly units: readonly Id[];
}

/** What the engine refused in a call: nothing, or one act. */
export type DeployRefusal = { readonly case: "none" } | MoveRefused;

/** What one step asks the developer to sign (`Act`). */
export type Step =
  | {
      /** An act that declares the facts of the file a wall does not hold. */
      readonly case: "declare_facts";
      readonly wall: Id;
      readonly project: Id;
      readonly reason: string;
      readonly attributes: readonly Id[];
    }
  | {
      /** The project's act that declares a kind version. */
      readonly case: "declare_kind";
      readonly wall: Id;
      readonly project: Id;
      readonly reason: string;
      readonly kind: string;
      readonly version: bigint;
      readonly class: bigint;
      readonly body: Uint8Array;
    }
  | {
      /** The wall's act that moves to a kind version, carrying the project's sealed declaring act of it. */
      readonly case: "move";
      readonly wall: Id;
      readonly project: Id;
      readonly reason: string;
      readonly kind: string;
      readonly version: bigint;
      readonly class: bigint;
      readonly body: Uint8Array;
      readonly declaring: Uint8Array;
    };

/** `POST /v1/walls/{project}/deploy`: what the call applied, what the engine refused, which kinds wait for the sealer and what is left to sign. */
export interface DeployAnswer {
  readonly project: Id;
  readonly wall: Id;
  readonly environment: Target;
  readonly applied: readonly AppliedAct[];
  readonly refusal: DeployRefusal;
  /** Kinds whose declaring act the sealer has not signed yet: ask again shortly. */
  readonly sealing: readonly string[];
  readonly next: readonly Step[];
  /** True when the wall holds the file's version of every kind and nothing is left to sign. */
  readonly done: boolean;
}

function targetOf(text: string, where: string): Target {
  if (text === "sandbox" || text === "production") {
    return text;
  }
  throw new WireError(where, `environment ${JSON.stringify(text)} is neither sandbox nor production`);
}

function stepOf(fields: Fields): Step {
  const act = fields.text("act");
  const common = { wall: parseId(fields.text("wall")), project: parseId(fields.text("project")), reason: fields.text("reason") };
  switch (act) {
    case "declare_facts":
      return { case: "declare_facts", ...common, attributes: fields.texts("attributes").map((each) => parseId(each)) };
    case "declare_kind":
      return { case: "declare_kind", ...common, kind: fields.text("kind"), version: BigInt(fields.number("version")), class: BigInt(fields.number("class")), body: fromBase64(fields.text("body")) };
    case "move":
      return {
        case: "move",
        ...common,
        kind: fields.text("kind"),
        version: BigInt(fields.number("version")),
        class: BigInt(fields.number("class")),
        body: fromBase64(fields.text("body")),
        declaring: fromBase64(fields.text("declaring")),
      };
    default:
      throw new WireError(fields.where, `step ${JSON.stringify(act)} is none of declare_facts, declare_kind or move`);
  }
}

/** The deploy's answer read by its fields: a field the contract names that is absent or of another type is a `WireError`. */
export function deployAnswerOf(fields: Fields): DeployAnswer {
  return {
    project: parseId(fields.text("project")),
    wall: parseId(fields.text("wall")),
    environment: targetOf(fields.text("environment"), fields.where),
    applied: fields.list("applied").map((each) => ({ wall: parseId(each.text("wall")), transaction: parseId(each.text("transaction")) })),
    refusal: fields.has("refused") ? refusalOf(fields.object("refused")) : { case: "none" },
    sealing: fields.texts("sealing"),
    next: fields.list("next").map((each) => stepOf(each)),
    done: fields.boolean("done"),
  };
}

function refusalOf(fields: Fields): MoveRefused {
  return {
    case: "refused",
    wall: parseId(fields.text("wall")),
    code: fields.text("code"),
    transaction: parseId(fields.text("transaction")),
    units: fields.texts("units").map((each) => parseId(each)),
  };
}

/** A step names an attribute the definitions the deploy was asked of do not declare: send the steps with the file they were asked of. */
export class StepAttributeUnknown extends Error {
  constructor(readonly attribute: Id) {
    super(`a deploy step asks to declare the attribute ${attribute}, which the definitions do not declare`);
    this.name = "StepAttributeUnknown";
  }
}

/** A step is for a wall that is neither the project nor the wall the deploy moves: it is not signed. */
export class StepWallForeign extends Error {
  constructor(readonly wall: Id) {
    super(`a deploy step is for the wall ${wall}, which is neither the project nor the wall the deploy moves`);
    this.name = "StepWallForeign";
  }
}

/** The act a step asks for, signed by `signer`, which signs for the step's wall (`StepAnswer::command`). */
export function stepCommand(step: Step, signer: Signer, defined: Defined): SignedCommand {
  const content = emptyContent(step.reason);
  switch (step.case) {
    case "declare_facts":
      return signCommand(signer, {
        ...content,
        declarations: step.attributes.map((attribute) => {
          const declaration = declarationOf(defined, attribute);
          if (declaration === null) {
            throw new StepAttributeUnknown(attribute);
          }
          return { case: "fact" as const, declaration };
        }),
      });
    case "declare_kind":
      return signCommand(signer, { ...content, actionFacts: carriedFacts({ case: "declared" }, { project: step.project, kind: step.kind, version: step.version, class: step.class, body: step.body }) });
    case "move":
      return signCommand(signer, { ...content, actionFacts: carriedFacts({ case: "moved", declaring: step.declaring }, { project: step.project, kind: step.kind, version: step.version, class: step.class, body: step.body }) });
  }
}
