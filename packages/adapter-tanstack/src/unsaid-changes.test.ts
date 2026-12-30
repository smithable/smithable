// The kit's own tables and columns are told from the spec's by what the schema module writes: a new
// one of the kit's that reads as a model's, or a new column of its on a model's table, shows here.
import { snake, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";
import { unsaidChanges } from "./migrations.js";
import { tableNames } from "./shared.js";

const read = (files: Record<string, unknown>) => files as Record<string, string>;
const specs = read(
  import.meta.glob("../../../examples/*/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);
const auths = read(
  import.meta.glob("../../../examples/*/smithable.auth.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
);

/** The schema module's tables, as far as a snapshot of drizzle-kit's says them here. */
function snapshot(module: string): string {
  const tables = module.split(/^export const \w+ = sqliteTable\(/m).slice(1);
  return JSON.stringify({
    tables: Object.fromEntries(
      tables.map((text) => {
        const name = /^\s*"([^"]+)"/.exec(text)?.[1] as string;
        const body = text.slice(0, text.search(/^(?: {2}\},?|\}\);)$/m));
        const columns = [...body.matchAll(/^ {2,4}(\w+): (?:integer|text|real|blob)\(.*$/gm)].map(
          ([line, key]) => [
            snake(key as string),
            { autoincrement: line.includes("autoIncrement: true") },
          ],
        );
        return [name, { columns: Object.fromEntries(columns) }];
      }),
    ),
  });
}

test.each(Object.keys(specs))("%s: only the spec's own models and fields are named", (path) => {
  const { ir } = validateSpec({ path: "smithable.yml", text: specs[path] as string });
  const text = auths[path.replace("smithable.yml", "smithable.auth.yml")];
  const auth = ir && validateAuth({ path: "smithable.auth.yml", text: text as string }, ir).auth;
  if (!ir || !auth) throw new Error(`${path} was not read`);
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
  const made = snapshot(files.find((f) => f.path === "src/db/schema.ts")?.content as string);
  expect(unsaidChanges(made, ir)).toEqual([]);
  // With no model left, every model's table is named, and none of the kit's.
  const named = unsaidChanges(made, { ...ir, models: [] }).flatMap(
    (line) => /^The table (\S+) /.exec(line)?.[1] ?? [],
  );
  expect(named.sort()).toEqual(ir.models.map((m) => tableNames(m).sqlTable).sort());
});
