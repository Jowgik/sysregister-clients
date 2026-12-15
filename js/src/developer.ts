// The wire of the developer layer (contract version 10; crates/front/src/route.rs, deploy.rs, byname.rs): the routes that take a project's
// definitions to an environment and write and read units by kind and fact names, each body built from one declaration, and the hashes
// their proofs sign. These routes are listed with the rest of the front's routes (wire.ts `routes`), in the front's order.

import { Id } from "./id.js";
import { Domain, field, leaf } from "./leaf.js";
import { CONTRACT_VERSION, ProofBody } from "./wire.js";

/** The version of the routes' contract the developer layer is written against: the SDK's one version (wire.ts `CONTRACT_VERSION`). */
export const DEVELOPER_CONTRACT_VERSION = CONTRACT_VERSION;

/** What a read of the developer layer asks, each by its own number in the read's hash (`Asked`, numbered on from `Declaring` = 9; `Place` is the read of where a key signs). */
export enum DeveloperAsked {
  Deploy = 10,
  Written = 11,
  Looked = 12,
  Place = 13,
  Query = 14,
}

const READ_TAG = "jowgik.front.read.1";

/** The environment a deploy moves, as the developer names it: the sandbox wall or the product's live wall (`Target`). */
export type Target = "sandbox" | "production";

/** The hash the proof of a deploy signs for `wall` (the project or the wall moved): the read tag, what is asked and the environment (`Deploy::asked`). */
export function deployHash(wall: Id, target: Target): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(DeveloperAsked.Deploy)), field.id(wall), field.text(target)]);
}

/** The hash the proof of an act body written with names signs: the wall and the body's exact text (`Asked::Written.named`). */
export function writtenHash(wall: Id, text: string): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(DeveloperAsked.Written)), field.id(wall), field.text(text)]);
}

/** The hash the proof of a read of a unit by fact names signs: the unit and the names in the order asked (`Asked::Looked.listing`). */
export function lookedHash(unit: Id, names: readonly string[]): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(DeveloperAsked.Looked)), field.id(unit), ...names.map((name) => field.text(name))]);
}

/** The hash the proof of the read of where a key signs: the key's id (`Asked::Place.hash`). */
export function placeHash(key: Id): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(DeveloperAsked.Place)), field.id(key)]);
}

/** One act of a deploy, signed by the developer's key of the wall it is for (`DeployAct`): the stored command's bytes in base64. */
export interface DeployActBody {
  readonly wall: string;
  readonly command: string;
}

/** `POST /v1/walls/{project}/deploy` (`DeployBody`): the file's text, the environment, its wall, the two proofs and the acts signed so far. */
export interface DeployBody {
  readonly definitions: string;
  readonly environment: Target;
  readonly wall: string;
  readonly project_proof: ProofBody;
  readonly wall_proof: ProofBody;
  readonly acts: readonly DeployActBody[];
}

/** `POST /v1/walls/{wall}/acts/named` (`NamedActBody`): the project whose names the body uses, the body's text written with names, and the proof. */
export interface NamedActRequest {
  readonly project: string;
  readonly body: string;
  readonly proof: ProofBody;
}

/** `POST /v1/walls/{wall}/units/{unit}/named` (`NamedReadBody`): the project, the names and the proof. */
export interface NamedReadRequest {
  readonly project: string;
  readonly names: readonly string[];
  readonly proof: ProofBody;
}
