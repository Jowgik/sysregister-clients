// What the tests that meet a front share: the front's URL and the `jowgik` command from the environment of scripts/test.sh (a test
// run without them fails, naming the variable), a wall founded by the command with a key the SDK made, and the Agent kind every
// founded wall declares as its own project (crates/front/src/founding.rs, state.rs).

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  closed,
  Environment,
  FactDeclaration,
  Fields,
  Front,
  Id,
  issueId,
  Json,
  KeyFile,
  KindRef,
  parseId,
  parseJson,
  TextClass,
  Organization,
  OrganizationBody,
  Signer,
} from "../src/index.js";

export function need(name: string): string {
  const found = process.env[name];
  if (found === undefined || found === "") {
    throw new Error(`${name} is not set: run these tests with sdk/typescript/scripts/test.sh, which starts the front they meet`);
  }
  return found;
}

export function front(): Front {
  return new Front(need("JOWGIK_FRONT_URL"));
}

/** The `jowgik` command run with `args`, `stdin` on its input; the JSON it prints. */
export function cli(args: readonly string[], stdin: string): Json {
  return parseJson(execFileSync(need("JOWGIK_CLI"), [...args], { input: stdin, encoding: "utf8" }));
}

/** The attribute every unit of a founded wall states its state by, the same on every wall (crates/front/src/state.rs `STATE`). */
export const STATE: Id = parseId("01950000-0000-7000-8000-000000000c01");

/** The Agent kind a founded wall declares as its own project: version 1, no value held, its state `active`. */
export const AGENT: KindRef = { name: "Agent", version: 1n, sides: closed, stateAttribute: STATE };

/** The longest a text fact is (crates/base/src/text.rs `LIMIT`): 1 MiB. */
const TEXT_LONGEST = 1_048_576n;

/** The declaration of a text attribute with the widest limits a text takes: every length and every class. */
export function widestText(attribute: Id): FactDeclaration {
  return { attribute, need: "optional", limits: { type: "text", shortest: 0n, longest: TEXT_LONGEST, format: [TextClass.Digit, TextClass.Letter, TextClass.Space, TextClass.Punctuation] } };
}

/** The key file at `path`: its text read from the file system, which only a test or a command-line tool holds (the SDK holds none). */
export function readKeyFile(path: string): KeyFile {
  return KeyFile.parse(path, readFileSync(path, "utf8"));
}

/** The key file written to `path` with mode 0600; `again` writes over the file it was read from, `new` refuses a file that exists. */
export function writeKeyFile(file: KeyFile, path: string, how: "new" | "again"): void {
  writeFileSync(path, file.text(), { flag: how === "new" ? "wx" : "w", mode: 0o600 });
}

/** A new key file in the run's work folder, made here and written with mode 0600. */
export async function newKeyFile(label: string): Promise<{ readonly file: KeyFile; readonly path: string }> {
  const file = await KeyFile.made();
  const path = join(need("JOWGIK_WORK_DIR"), `${label}-${issueId()}.json`);
  writeKeyFile(file, path, "new");
  return { file, path };
}

/** The portal's signer on the platform wall: the key file at `JOWGIK_PORTAL_KEY_FILE`, placed at the ids `GET /v1/platform` names. */
export async function portalSigner(front: Front): Promise<Signer> {
  const ids = await front.platform();
  const file = readKeyFile(need("JOWGIK_PORTAL_KEY_FILE"));
  return new Signer(file.key, { organization: ids.organization, origin: ids.origin, keyId: ids.key, agent: ids.agent, action: ids.action });
}

/** A wall issued by the front on the portal's order and its founding act signed by a key of this machine, by the `jowgik` command, not yet sent. */
export async function signedFounding(front: Front, environment: Environment, label: string): Promise<{ readonly wall: Id; readonly path: string; readonly body: OrganizationBody }> {
  const { path } = await newKeyFile(label);
  const issued = await front.issueOrganization(await portalSigner(front), environment);
  const printed = new Fields("jowgik found", cli(["found", "--key", path, "--wall", issued.organization], ""));
  const key = printed.object("key");
  const body: OrganizationBody = {
    wall: printed.text("wall"),
    command: printed.text("command"),
    key: { origin: key.text("origin"), id: key.text("id"), agent: key.text("agent"), public: key.text("public") },
  };
  return { wall: issued.organization, path, body };
}

export interface FoundWall {
  readonly wall: Organization;
  readonly path: string;
  readonly keyName: string;
}

/** A wall of `environment` founded over the front's routes, signed by a key made here: its Agent kind and its first agent are the founding's. */
export async function foundWall(front: Front, environment: Environment, label: string): Promise<FoundWall> {
  const signed = await signedFounding(front, environment, label);
  const founded = await front.createOrganization(await portalSigner(front), signed.wall, { command: signed.body.command, key: signed.body.key });
  return { wall: Organization.of(front, readKeyFile(signed.path), signed.wall), path: signed.path, keyName: founded.keyName };
}
