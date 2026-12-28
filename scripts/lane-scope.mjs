// Whether a pull request's paths let it into the wide lane (T4837, docs/ci.md): merged on the short checks,
// with the browser walks, the example apps and the site run on main afterwards. ci.yml's scope job asks main's
// own copy, with the changed paths on stdin. Prints "true", or what keeps the change out. Paths cannot show
// everything that stays out (what a revert would not take back, an effect outside, a change its reader is
// unsure of): the reader puts such a change out with the label full-ci.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { globToRegExp } from "./sensitive-read.mjs";

/** Kept out beside the sensitive list (scripts/sensitive-paths.txt), by what it is. */
const OUT = {
  "a dependency": [
    "**/package.json",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "**/.npmrc",
    "packages/adapter-tanstack/src/stack.ts",
  ],
  "a key or value of the spec": ["packages/core/schema/**"],
  "the build, the checks or the release": [
    ".githooks/**",
    ".node-version",
    "**/tsconfig*.json",
    "**/biome.json*",
    "**/vite*.config.*",
    "**/Dockerfile*",
  ],
};
/** What a file of the product is about, by its name or folder; in doubt it stays out. */
const NAMED = [
  [/auth|access|sign-?in|session/i, "sign-in, sessions or access rules"],
  [/migrat|backup|restore|undo/i, "stored data, or taking a change back"],
  [
    /mail|outgoing|incoming|webhook|payment|push|publish|deploy|invit/i,
    "an effect outside the app",
  ],
  [/legal|privacy|licen[cs]e|secret/i, "legal text, personal data or secrets"],
  [/schema/i, "a key or value of the spec or a theme"],
];
const PRODUCT = /^(packages|apps)\/|^examples\/.*smithable\.auth\.yml$/;
/** Every script is out but those that only check or picture the product: the browser walks and their parts, and tests. */
const CHECKS =
  /^scripts\/(fixtures\/.+|[^/]+\.test\.mjs|(test-(apps|studio|visual|theme)[^/]*|(studio|smith|fake|bench)-[^/]+|[^/]+-(checks|browser|shots))\.mjs)$/;

/** Why the paths stay out, or "" when none does. */
export function outOfLane(paths, sensitive) {
  if (!paths.length) return "no changed file is known";
  // Git quotes a name with other than plain characters: no rule here would match it.
  const quoted = paths.find((path) => path.startsWith('"'));
  if (quoted) return `${quoted} (a name that cannot be judged)`;
  const kinds = { "the sensitive list": sensitive, ...OUT };
  for (const [kind, globs] of Object.entries(kinds)) {
    const res = globs.map(globToRegExp);
    const hit = paths.find((path) => res.some((re) => re.test(path)));
    if (hit) return `${hit} (${kind})`;
  }
  const script = paths.find((path) => path.startsWith("scripts/") && !CHECKS.test(path));
  if (script) return `${script} (the build, the checks or the release)`;
  for (const [name, kind] of NAMED) {
    const hit = paths.find((path) => PRODUCT.test(path) && name.test(path));
    if (hit) return `${hit} (${kind})`;
  }
  return "";
}

const lines = (text) => text.split("\n").filter(Boolean);
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const list = lines(readFileSync(new URL("sensitive-paths.txt", import.meta.url), "utf8"))
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean);
  if (!list.length) throw new Error("the sensitive list is empty");
  console.log(outOfLane(lines(readFileSync(0, "utf8")), list) || "true");
}
