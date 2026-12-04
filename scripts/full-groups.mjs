// The example apps of main's full check, split into groups that run as parallel jobs on hosted
// runners (.github/workflows/ci.yml, job full-plan). Every folder of examples/ is in exactly one
// group, so a new example is never left out: the slowest ones (CI's times, 2026-12-04) run alone,
// the rest three at a time. Prints the matrix as JSON: {"include":[{"group":"crm"},…]}.
import { readdirSync } from "node:fs";

const alone = ["crm", "booking"];
const AT_A_TIME = 3;

/** @param {string[]} examples @returns {string[]} one space-separated list per job */
export function groups(examples) {
  const rest = examples.filter((e) => !alone.includes(e)).toSorted();
  const out = alone.filter((e) => examples.includes(e));
  for (let i = 0; i < rest.length; i += AT_A_TIME) out.push(rest.slice(i, i + AT_A_TIME).join(" "));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = new URL("../examples/", import.meta.url);
  const examples = readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);
  console.log(JSON.stringify({ include: groups(examples).map((group) => ({ group })) }));
}
