// The app kit says nothing visible in English by itself: what a person reads comes from
// src/kit/words/<language>.ts, so an app in another language has no English left
// (docs/design/language.md). Fails on what a component of the kit writes out: text between tags,
// what an expression there or in an aria-label, title, placeholder, alt or label comes to, and any
// string that starts as a label does ("Required"), returned by a function or not. And on a component
// that reads an error's own message: what a refusal says comes from `refusalText` (kit/refusal.ts),
// so no code of the server's and no English of the browser's is shown. Part of `pnpm lint`.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";

const ATTRIBUTES = new Set(["aria-label", "title", "placeholder", "alt", "label"]);
// English on purpose, each with its reason.
const ALLOWED = new Set([
  "ms", // a unit, in the administrator's trace
  "Sign-in with", // the setup note shown only in development, for the developer
  "is not set up yet: its keys are missing from the environment. See the README",
  "name@example.com", // an example address
  ...["Google", "Microsoft", "Apple", "Facebook"], // names
  "Content-Type", // a request's header
]);

/** What an expression can come to as text: each branch of a choice, not what it asks to choose. */
function texts(node) {
  switch (node?.type) {
    case "StringLiteral":
      return [[node, node.value]];
    case "TemplateLiteral":
      return [
        [node, node.quasis.map((q) => q.value.cooked).join(" ")],
        ...node.expressions.flatMap(texts),
      ];
    case "ConditionalExpression":
      return [...texts(node.consequent), ...texts(node.alternate)];
    case "LogicalExpression":
      return [...(node.operator === "&&" ? [] : texts(node.left)), ...texts(node.right)];
    case "BinaryExpression":
      return node.operator === "+" ? [...texts(node.left), ...texts(node.right)] : [];
    case "TSAsExpression":
    case "TSNonNullExpression":
      return texts(node.expression);
    default:
      return [];
  }
}

/** The words a component's source writes out, as "line: text". */
export function writtenOut(source) {
  const found = new Set();
  const report = (node, value) => {
    const text = value
      .trim()
      .replace(/\s+/g, " ")
      .replace(/^[(),.:;?]+|[(),.:;?]+$/g, "");
    // An address (/api/v1) is not a word.
    if (/\p{L}{2}/u.test(text) && !text.startsWith("/") && !ALLOWED.has(text))
      found.add(`${node.loc.start.line}: ${JSON.stringify(text)}`);
  };
  const visit = (node, parent) => {
    if (!node || typeof node.type !== "string") return;
    // A module's name and a type are read by no one in the app.
    if (node.type === "ImportDeclaration" || node.type === "TSLiteralType") return;
    if (node.type === "JSXText") report(node, node.value);
    if (node.type === "JSXExpressionContainer" && parent.type !== "JSXAttribute")
      for (const [at, text] of texts(node.expression)) report(at, text);
    if (node.type === "JSXAttribute" && ATTRIBUTES.has(node.name.name))
      for (const [at, text] of texts(
        node.value?.type === "JSXExpressionContainer" ? node.value.expression : node.value,
      ))
        report(at, text);
    // Compared with, a string is a value ("Enter", a key), not something said.
    const compared = /^[!=]==?$/.test(parent.operator ?? "") || parent.type === "SwitchCase";
    if (node.type === "StringLiteral" && !compared && /^\p{Lu}\p{Ll}/u.test(node.value))
      report(node, node.value);
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key === "leadingComments" || key === "trailingComments") continue;
      if (Array.isArray(value)) for (const child of value) visit(child, node);
      else if (value && typeof value === "object") visit(value, node);
    }
  };
  visit(parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] }).program, {});
  return [...found];
}

// Left as it is: it shows the sign-in server's own answers.
const OWN_ERRORS = new Set(["SignIn.tsx"]);

/** The lines of a component that read what an error says, by its message or as text. */
export function readsErrors(source) {
  const found = new Set();
  const plain = (node) =>
    /^TS(As|NonNull)Expression$/.test(node?.type) ? plain(node.expression) : node;
  const visit = (node, errors) => {
    if (!node || typeof node.type !== "string") return;
    let known = errors;
    if (node.type === "CatchClause" && node.param?.type === "Identifier")
      known = new Set([...errors, node.param.name]);
    const isError = (n) => plain(n)?.type === "Identifier" && known.has(plain(n).name);
    if (
      (/^(Optional)?MemberExpression$/.test(node.type) &&
        (node.property.name ?? node.property.value) === "message" &&
        isError(node.object)) ||
      (node.type === "CallExpression" &&
        node.callee.name === "String" &&
        isError(node.arguments[0]))
    )
      found.add(node.loc.start.line);
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key === "leadingComments" || key === "trailingComments") continue;
      if (Array.isArray(value)) for (const child of value) visit(child, known);
      else if (value && typeof value === "object") visit(value, known);
    }
  };
  // What a rejection's handler is given goes by this name in the kit.
  visit(
    parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] }).program,
    new Set(["error"]),
  );
  return [...found];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kit = fileURLToPath(
    new URL("../packages/adapter-tanstack/templates/src/kit/", import.meta.url),
  );
  const files = readdirSync(kit)
    .filter((f) => f.endsWith(".tsx"))
    .map((file) => [file, readFileSync(join(kit, file), "utf8")]);
  const raw = files
    .filter(([file]) => !OWN_ERRORS.has(file))
    .flatMap(([file, source]) => readsErrors(source).map((line) => `${file}:${line}`));
  if (raw.length) {
    console.error(
      `These show what an error says as it came: use refusalText(error, w.tryAgain) from kit/refusal.ts:\n${raw.join("\n")}`,
    );
    process.exitCode = 1;
  }
  const found = files.flatMap(([file, source]) =>
    writtenOut(source).map((line) => `${file}:${line}`),
  );
  if (found.length) {
    console.error(
      `The app kit writes these out instead of taking them from words/en.ts and words/sv.ts:\n${found.join("\n")}`,
    );
    process.exit(1);
  }
}
