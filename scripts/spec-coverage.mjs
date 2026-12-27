// The inventory is independent of which constructs happen to occur in an example.
// Paths use the notation of ultra-coverage, qualified by the file that defines them.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { parse } from "@babel/parser";

const root = new URL("../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");

export function entries(schemas) {
  const all = new Set();
  function visit(node, path, section) {
    if (!node || typeof node !== "object") return;
    if (node.$ref || node.patternProperties || node.prefixItems || Array.isArray(node.items))
      throw new Error(`Extend the coverage walker for ${path}`);
    // Some content page keys double as arbitrary section names. The schema repeats
    // the section there (also in document). Keep only the page-specific additions.
    if (section && isDeepStrictEqual(node, section)) return;
    for (const [key, child] of Object.entries(node.properties ?? {})) {
      if (section?.properties?.[key] && isDeepStrictEqual(child, section.properties[key])) continue;
      const name = `${path}.${key}`;
      all.add(name);
      visit(
        child,
        name,
        path === "smithable.content.yml.pages.*" ? node.additionalProperties : undefined,
      );
    }
    visit(node.additionalProperties, `${path}.*`);
    visit(node.items, `${path}[]`);
    for (const kind of ["oneOf", "anyOf", "allOf"])
      for (const branch of node[kind] ?? []) visit(branch, path, section);
    for (const branch of [node.then, node.else, ...Object.values(node.dependencies ?? {})])
      if (!Array.isArray(branch)) visit(branch, path, section);
    // Constraints under not exclude choices. Repeated alternatives and the
    // string and number spellings of the format version count just once.
    for (const value of node.enum ?? []) all.add(`${path}=${value}`);
    if (Object.hasOwn(node, "const")) all.add(`${path}=${node.const}`);
  }
  for (const [file, schema] of Object.entries(schemas)) visit(schema, file);
  return all;
}

function inventory() {
  const dir = "packages/core/schema/";
  const files = readdirSync(new URL(dir, root)).filter((f) => f.endsWith(".schema.json"));
  if (!files.includes("smithable.schema.json")) throw new Error("Missing spec schema");
  return entries(
    Object.fromEntries(
      files.map((file) => [file.replace(/\.schema\.json$/, ".yml"), JSON.parse(read(dir + file))]),
    ),
  );
}

// A reviewed link from an entry to an observable check in scripts/test-apps.mjs.
// Use the failure message as an anchor, so moving a test does not change the report.
const checks = [
  [
    "booking",
    "calendarFlow",
    "the days view does not show seven days",
    [
      "smithable.yml.pages",
      "smithable.yml.pages.*.calendar",
      "smithable.ux.yml.pages",
      "smithable.ux.yml.pages.*.calendar",
      "smithable.ux.yml.pages.*.calendar.view",
      "smithable.ux.yml.pages.*.calendar.view=days",
    ],
  ],
  [
    "booking",
    "calendarFlow",
    "the blocks have no colour of their level",
    ["smithable.ux.yml.pages.*.calendar.colorBy"],
  ],
  [
    "booking",
    "calendarFlow",
    "a block shows no places left",
    ["smithable.ux.yml.pages.*.calendar.capacity"],
  ],
  [
    "booking",
    "calendarFlow",
    "Next dropped the time of day",
    [
      "smithable.ux.yml.pages.*.calendar.filters",
      "smithable.ux.yml.pages.*.calendar.filters[]=timeOfDay",
    ],
  ],
  ["booking", "calendarFlow", "Next dropped the class type", ["smithable.yml.pages.*.filters"]],
  [
    "booking",
    "bookingsListFlow",
    "a member must see My bookings and be refused the staff list",
    ["smithable.auth.yml.roles", "smithable.auth.yml.roles.*.pages"],
  ],
  [
    "booking",
    "bookingsListFlow",
    "a member sees a booking that belongs to someone else",
    ["smithable.auth.yml.defaultAccess=private"],
  ],
  [
    "booking",
    "bookingsListFlow",
    "staff must see today's booking even though they did not make it",
    ["smithable.auth.yml.roles.*.read"],
  ],
  [
    "booking",
    "articlesFlow",
    "the public blog must show the published post and hide the draft",
    [
      "smithable.auth.yml.public",
      "smithable.auth.yml.public.pages",
      "smithable.auth.yml.public.read",
      "smithable.auth.yml.public.read[].*.where",
    ],
  ],
  [
    "booking",
    "landingFlow",
    "the visitor's contact message did not reach the admin",
    ["smithable.auth.yml.public.create"],
  ],
  [
    "booking",
    "bookingFlow",
    "not one booking in My bookings",
    ["smithable.auth.yml.roles.*.create"],
  ],
  ["status", "statusFlow", "a model not offered answered", ["smithable.auth.yml.api.models"]],
  [
    "status",
    "statusFlow",
    "resolving gave ${JSON.stringify(resolved)}",
    ["smithable.auth.yml.api.actions"],
  ],
  [
    "status",
    "statusFlow",
    'the tools are ${names.join(", ")}',
    ["smithable.auth.yml.api.assistants"],
  ],
  [
    "api",
    "apiFlow",
    "listing tasks gave ${JSON.stringify(listed).slice(0, 200)}",
    [
      "smithable.auth.yml.api",
      "smithable.auth.yml.api.models=all",
      "smithable.auth.yml.defaultAccess",
      "smithable.auth.yml.defaultAccess=shared",
    ],
  ],
  [
    "api",
    "apiFlow",
    "changing gave ${JSON.stringify(changed)}",
    ["smithable.auth.yml.roles.*.write"],
  ],
  [
    "api",
    "apiFlow",
    "completing gave ${JSON.stringify(done)}",
    ["smithable.auth.yml.api.actions=all"],
  ],
  [
    "booking",
    "sessionsListFlow",
    "the instructor filter is not behind the icon",
    ["smithable.ux.yml.pages.*.filters", "smithable.ux.yml.pages.*.filters.shown"],
  ],
  [
    "booking",
    "sessionsListFlow",
    "the instructor's chip has no portrait",
    ["smithable.ux.yml.pages.*.filters.look", "smithable.ux.yml.pages.*.filters.look=chips"],
  ],
  [
    "booking",
    "languagesFlow",
    "/sv is not lang=sv",
    ["smithable.content.yml.languages", "smithable.content.yml.languages[]=sv"],
  ],
  [
    "booking",
    "languagesFlow",
    "/sv does not show the Swedish hero",
    ["smithable.content.yml.pages", "smithable.content.yml.pages.*.*.title"],
  ],
  [
    "invoicing",
    "invoicePaymentFlow",
    "a draft invoice offers Pay",
    ["smithable.yml.payments", "smithable.yml.payments.*.when"],
  ],
  [
    "kiosk",
    "kioskPaymentFlow",
    "an order paid the wrong amount stays",
    ["smithable.yml.payments.*.amount"],
  ],
];

function* nodes(node) {
  if (!node || typeof node !== "object") return;
  if (node.type) yield node;
  for (const child of Object.values(node)) yield* nodes(child);
}

export function evidence(source, links) {
  const program = parse(source, { sourceType: "module" }).program;
  const calls = new Set();
  for (const n of nodes(program)) {
    if (n.type !== "IfStatement" || n.test.operator !== "===" || n.test.left.name !== "example")
      continue;
    for (const step of n.consequent.type === "BlockStatement"
      ? n.consequent.body
      : [n.consequent]) {
      const call = step.expression?.argument;
      if (step.expression?.type === "AwaitExpression" && call?.type === "CallExpression")
        calls.add(`${n.test.right.value}:${call.callee.name}`);
    }
  }
  // Match a template verbatim, including its expressions. Keep the actual values in CI failures.
  const messageOf = (arg) =>
    arg?.type === "TemplateLiteral" ? source.slice(arg.start + 1, arg.end - 1) : arg?.value;
  const found = new Map();
  for (const [app, flow, message, paths] of links) {
    const fn = program.body.find((n) => n.type === "FunctionDeclaration" && n.id.name === flow);
    const matches = [...nodes(fn)].filter(
      (n) =>
        n.type === "IfStatement" &&
        n.consequent.type === "ThrowStatement" &&
        n.consequent.argument.callee?.name === "Error" &&
        messageOf(n.consequent.argument.arguments?.[0]) === message,
    );
    if (!calls.has(`${app}:${flow}`) || matches.length !== 1)
      throw new Error(`Missing or ambiguous running-app check: ${app} ${flow} ${message}`);
    const [check] = matches;
    const assertion = source.slice(check.start, check.end).replace(/\s*\n\s*/g, " ");
    for (const path of paths) {
      if (found.has(path)) throw new Error(`Duplicate assertion for ${path}`);
      found.set(path, [app, flow, assertion]);
    }
  }
  return found;
}

// A task covers exactly the suffixes written here. Never infer new gaps from a
// parent path, or a new key under an existing section could go unnoticed.
export function checkInventory(all, tested, backlog) {
  const missing = new Set(all);
  const take = (key) => {
    if (!missing.delete(key)) throw new Error(`Unknown or duplicate spec entry: ${key}`);
  };
  for (const key of tested.keys()) take(key);
  for (const line of backlog.split("\n")) {
    if (!line.trim()) continue;
    const match = /^T[1-9]\d* (\S+[.=]) (.+)$/.exec(line);
    if (!match) throw new Error(`Expected task, prefix and explicit suffixes: ${line}`);
    for (const suffix of match[2].split("|")) take(match[1] + suffix);
  }
  if (missing.size)
    throw new Error(
      `Add a running-app assertion or name a task in docs/testing/not-run.txt for:\n${[...missing].sort().join("\n")}`,
    );
}

function report(tested) {
  const rows = [...tested.keys()].sort().map((key) => [key, ...tested.get(key)].join("\t"));
  return ["Entry\tExample\tTest in scripts/test-apps.mjs\tAssertion", ...rows, ""].join("\n");
}

if (import.meta.main) {
  const all = inventory();
  const tested = evidence(read("scripts/test-apps.mjs"), checks);
  checkInventory(all, tested, read("docs/testing/not-run.txt"));
  const file = "docs/testing/spec-assertions.tsv";
  const expected = report(tested);
  if (process.argv.includes("--write")) writeFileSync(new URL(file, root), expected);
  else if (read(file) !== expected)
    throw new Error(`Stale ${file}. Run node scripts/spec-coverage.mjs --write`);
  console.log(
    `Spec coverage: ${tested.size} of ${all.size} entries linked to running-app assertions, ${all.size - tested.size} not yet linked.`,
  );
}
