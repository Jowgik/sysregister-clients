// What the tests that meet a front share, for the tests written in the developer's words (organization, transfer): the front's URL and
// the engine's bytes folder from the environment of scripts/test.sh (a run without them fails, naming the variable).

import { Front } from "../src/index.js";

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
