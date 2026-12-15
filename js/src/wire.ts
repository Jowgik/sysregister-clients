// The wire form of every request (crates/front/src/wire.rs, route.rs): each route's method and path, each body built from one
// declaration, and the hashes a read, a second factor and a platform request sign. The routes are listed once (`routes`); the
// client builds every path from that listing, and the contract test reads the front's `GET /v1/contract` against it.

import { Received } from "./claim.js";
import { Id } from "./id.js";
import { Domain, field, leaf } from "./leaf.js";
import { toBase64 } from "./octets.js";

/** The version of the routes' contract this SDK is written against (crates/contract/src/lib.rs `CONTRACT_VERSION`): the SDK's one place for it. */
export const CONTRACT_VERSION = 13;

/** The product's `GET /v1/contract` answers a version other than the one this SDK is written against (`CONTRACT_VERSION`). */
export class ContractVersionMismatch extends Error {
  constructor(readonly held: number, readonly served: number) {
    super(`the SDK is written against contract version ${held} and the product serves contract version ${served}`);
    this.name = "ContractVersionMismatch";
  }
}

/** The version the product serves, when it is the one this SDK is written against; any other is a `ContractVersionMismatch`. */
export function contractVersionHeld(served: number): number {
  if (served !== CONTRACT_VERSION) {
    throw new ContractVersionMismatch(CONTRACT_VERSION, served);
  }
  return served;
}

/** The header a read or a platform request carries its proof in. */
export const PROOF_HEADER = "jowgik-proof";

/** The one query a route takes: the organization whose products are listed. */
export const ORGANIZATION = "organization";

export interface Route {
  readonly name: string;
  readonly method: "GET" | "POST";
  /** The path, each id the route names written `{name}`, as the contract shows it. */
  readonly path: string;
}

/** Every route of the front, in the front's listing order (crates/front/src/route.rs `routes!`). */
export const routes = {
  contract: { name: "contract", method: "GET", path: "/v1/contract" },
  organizations: { name: "organizations", method: "POST", path: "/v1/walls" },
  creation: { name: "creation", method: "POST", path: "/v1/walls/{wall}/founding" },
  acts: { name: "acts", method: "POST", path: "/v1/walls/{wall}/acts" },
  reads: { name: "reads", method: "POST", path: "/v1/walls/{wall}/reads" },
  outcome: { name: "outcome", method: "GET", path: "/v1/walls/{wall}/outcomes/{transaction}" },
  replay: { name: "replay", method: "GET", path: "/v1/walls/{wall}/replay" },
  deploy: { name: "deploy", method: "POST", path: "/v1/walls/{wall}/deploy" },
  platform: { name: "platform", method: "GET", path: "/v1/platform" },
  developer: { name: "developer", method: "POST", path: "/v1/platform/developer" },
  products: { name: "products", method: "POST", path: "/v1/platform/products" },
  productsOf: { name: "productsOf", method: "GET", path: "/v1/platform/products" },
  members: { name: "members", method: "POST", path: "/v1/platform/products/{product}/members" },
  namedAct: { name: "namedAct", method: "POST", path: "/v1/walls/{wall}/acts/named" },
  namedUnit: { name: "namedUnit", method: "POST", path: "/v1/walls/{wall}/units/{unit}/named" },
  live: { name: "live", method: "POST", path: "/v1/platform/products/{product}/live" },
  nodeMembers: { name: "nodeMembers", method: "GET", path: "/v1/walls/{wall}/nodes/{node}/members" },
  unitsOf: { name: "unitsOf", method: "GET", path: "/v1/walls/{wall}/units" },
  unitVersions: { name: "unitVersions", method: "GET", path: "/v1/walls/{wall}/units/{unit}/versions" },
  kinds: { name: "kinds", method: "GET", path: "/v1/walls/{wall}/kinds" },
  heads: { name: "heads", method: "GET", path: "/v1/walls/{wall}/heads/{number}" },
  kindDeclaring: { name: "kindDeclaring", method: "GET", path: "/v1/walls/{wall}/kinds/{kind}/declaring" },
  place: { name: "place", method: "GET", path: "/v1/keys/{key}/place" },
  newKey: { name: "newKey", method: "POST", path: "/v1/platform/products/{product}/keys" },
  keysOf: { name: "keysOf", method: "GET", path: "/v1/platform/products/{product}/keys" },
  endKey: { name: "endKey", method: "POST", path: "/v1/platform/products/{product}/keys/{key}/end" },
  usage: { name: "usage", method: "GET", path: "/v1/walls/{wall}/usage" },
} as const satisfies { [name: string]: Route };

/** The path of a route with the ids it names filled in. */
export function pathOf(route: Route, ids: { readonly [name: string]: string }): string {
  let path = route.path;
  for (const [name, id] of Object.entries(ids)) {
    path = path.replace(`{${name}}`, id);
  }
  return path;
}

/** The environment a wall belongs to (ADR 0005 section 3): its name on the wire is its case's name in lower case. */
export type Environment = "sandbox" | "live";

/** What a signed read asks, each by its own number in the read's hash (`Asked`). */
export enum Asked {
  Facts = 1,
  Outcome = 2,
  Replay = 3,
  Members = 4,
  Versions = 5,
  Units = 6,
  Kinds = 7,
  Heads = 8,
  Declaring = 9,
  /** GET /v1/walls/{wall}/usage: the wall's usage meters (crates/contract/src/wire.rs Asked::Usage, the next number after Query). */
  Usage = 15,
}

/** The one query of the read of a kind's units: the kind's name (crates/front/src/route.rs `KIND`). */
export const KIND = "kind";

const READ_TAG = "jowgik.front.read.1";
const FACTOR_TAG = "jowgik.front.factor.1";
const PLATFORM_TAG = "jowgik.front.platform.1";

/** The hash a read's claim signs: the read tag, what it asks and the id it asks of (`Asked::hash`). */
export function readHash(asked: Asked, target: Id): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(asked)), field.id(target)]);
}

/** The hash a read of a name signs: the read tag, what it asks, the id and the name, so a read signed for one name is no read of another (`Asked::named`). */
export function readNamedHash(asked: Asked, target: Id, name: string): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(asked)), field.id(target), field.text(name)]);
}

/** The hash a read of a commit's number signs: the read tag, what it asks, the wall and the number, so a read signed for one number is no read of another (`Asked::numbered`). */
export function readNumberedHash(asked: Asked, target: Id, number: bigint): Uint8Array {
  return leaf(Domain.Command, [field.text(READ_TAG), field.int(BigInt(asked)), field.id(target), field.int(number)]);
}

/** The hash the portal signs for a second factor passed at `at` microseconds, for an act on `wall` (`Factor::hash`). */
export function factorHash(organization: Id, at: bigint): Uint8Array {
  return leaf(Domain.Command, [field.text(FACTOR_TAG), field.id(organization), field.int(at)]);
}

/** The hash the portal signs for a platform request: its method, its path with its query, and its body's bytes (`request_hash`). */
export function requestHash(method: string, target: string, body: Uint8Array): Uint8Array {
  return leaf(Domain.Command, [field.text(PLATFORM_TAG), field.text(method), field.text(target), field.bytes(body)]);
}

/** A read's or an act's proof on the wire: the claim's ids, the key, the signature and the claim's custom key when it names one (`ProofBody`). Its wall is the path's. */
export interface ProofBody {
  readonly id: string;
  readonly origin: string;
  readonly agent: string;
  readonly action: string;
  readonly key: string;
  readonly signature: string;
  readonly custom?: string;
}

export function proofBody(received: Received): ProofBody {
  const base: ProofBody = {
    id: received.claim.id,
    origin: received.claim.origin,
    agent: received.claim.agent,
    action: received.claim.action,
    key: received.key,
    signature: toBase64(received.signature),
  };
  if (received.claim.custom.case === "key") {
    return { ...base, custom: received.claim.custom.text };
  }
  return base;
}

/** A wall's first key on the wire: its origin, id, agent and public bytes (`KeyBody`). */
export interface KeyBody {
  readonly origin: string;
  readonly id: string;
  readonly agent: string;
  readonly public: string;
}

/** `POST /v1/walls`: the body that asks the engine to issue an organization. */
export interface IssueBody {
  readonly environment: Environment;
}

/** `POST /v1/walls/{wall}/founding`: the creation act, base64 of its stored bytes, with the organization's first key, and from contract 13 the environment the organization was issued in, so a front that restarted after the issue still takes it up. A body without it is contract 12's. */
export interface CreationBody {
  readonly command: string;
  readonly key: KeyBody;
  readonly environment?: Environment;
}

/** `POST /v1/walls/{wall}/acts`: a signed command, base64 of its stored bytes. */
export interface ActBody {
  readonly command: string;
}

/** `POST /v1/walls/{wall}/acts` in the developer's own form: the body's exact text, the hash its claim signs, and the proof (`BodyActBody`). */
export interface BodyActBody {
  readonly body: string;
  readonly hash: string;
  readonly proof: ProofBody;
}

/** The portal's word that a second factor was passed at `at` microseconds, for a live key's act. */
export interface FactorBody {
  readonly at: number;
  readonly proof: ProofBody;
}

/** `POST /v1/walls/{wall}/acts` for a live key's act: the command and the portal's second factor. */
export interface FactoredActBody extends ActBody {
  readonly second_factor: FactorBody;
}

/** `POST /v1/walls/{wall}/reads`. */
export interface ReadBody {
  readonly unit: string;
  readonly proof: ProofBody;
}

/** `POST /v1/platform/developer`. */
export interface StartBody {
  readonly account: string;
  readonly organization: string;
  readonly carried?: CarriedBody;
}

/** The ids a developer's start carries: both are sent, or the front refuses the body. */
export interface CarriedBody {
  readonly developer?: string;
  readonly organization?: string;
}

/** An organization the engine issued and its creation, on the wire (the front's `WallBody`; its field is the front's `wall`). */
export interface OrganizationBody {
  readonly wall: string;
  readonly command: string;
  readonly key: KeyBody;
}

/** A wall a product or a member founds: a developer who sends no command and no key has the front found it with the product's keeper. */
export interface WallBody {
  readonly wall: string;
  readonly command?: string;
  readonly key?: KeyBody;
}

/** `POST /v1/platform/products`. */
export interface ProductBody {
  readonly developer: string;
  readonly organization: string;
  readonly name: string;
  readonly project?: WallBody;
  readonly product?: string;
  readonly live?: WallBody;
  readonly sandbox?: WallBody;
  readonly second_factor?: FactorBody;
}

/** `POST /v1/platform/products/{product}/live`. */
export interface LiveBody {
  readonly developer: string;
  readonly live: WallBody;
  readonly second_factor?: FactorBody;
}

/** `POST /v1/platform/products/{product}/members`. */
export interface MemberBody {
  readonly developer: string;
  readonly sandbox: WallBody;
}

/** `POST /v1/platform/products/{product}/keys`: a new secret key of the product's keyholder. */
export interface NewKeyBody {
  readonly developer: string;
  readonly environment: "sandbox" | "production";
  readonly second_factor?: FactorBody;
}

/** `POST /v1/platform/products/{product}/keys/{key}/end`: the developer ends one of the product's keys. */
export interface EndKeyBody {
  readonly developer: string;
}
