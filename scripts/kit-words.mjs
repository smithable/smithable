// The app kit says nothing visible in English by itself: what a person reads comes from
// src/kit/words/<language>.ts, so an app in another language has no English left
// (docs/design/language.md). Fails on what a component of the kit writes out: text between tags,
// what an expression there or in an aria-label, title, placeholder, alt or label comes to, and any
// string that starts as a label does ("Required"), returned by a function or not. Part of `pnpm lint`.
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const kit = fileURLToPath(
    new URL("../packages/adapter-tanstack/templates/src/kit/", import.meta.url),
  );
  const found = readdirSync(kit)
    .filter((f) => f.endsWith(".tsx"))
    .flatMap((file) =>
      writtenOut(readFileSync(join(kit, file), "utf8")).map((line) => `${file}:${line}`),
    );
  if (found.length) {
    console.error(
      `The app kit writes these out instead of taking them from words/en.ts and words/sv.ts:\n${found.join("\n")}`,
    );
    process.exit(1);
  }
}
