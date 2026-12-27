#!/usr/bin/env node
// A contrast theme (forced colours) drops box shadows, so the kit's ring is not there: `outline-hidden` keeps an outline for
// the theme to paint, `outline-none` takes it away. And an element that keeps its focus to itself must say so by a state.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "../packages/adapter-tanstack/templates/src");
const bad = [];
for (const part of ["kit", "components"])
  for (const name of readdirSync(join(root, part), { recursive: true }))
    if (name.endsWith(".tsx"))
      readFileSync(join(root, part, name), "utf8")
        .split("\n")
        .forEach((line, n) => {
          if (/outline-none(?![\w-])|(?<![\w:-])outline-hidden(?![\w-])/.test(line))
            bad.push(`${part}/${name}:${n + 1}`);
        });
if (bad.length) {
  console.error(
    `Use focus-visible:outline-hidden, never outline-none or a bare outline-hidden:\n  ${bad.join("\n  ")}`,
  );
  process.exit(1);
}
