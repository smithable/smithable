// A calendar placed by a date and time that may be empty type-checks (T5321). The real compiler reads the
// page's own lines for its blocks, against the kit's CalendarItem and a row as the schema types it.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

const TSC = resolve(import.meta.dirname, "../../../node_modules/.bin/tsc");

/** The page's blocks as the generated code makes them, for a calendar placed by `starts`. */
function blocks(starts: string, ends: string): string {
  const checked = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: ${starts}, endsAt: datetime, minutes: int } }
pages:
  week: { calendar: { model: Session, starts: startsAt${ends} } }
`,
  });
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = checked.ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
    },
    ir,
  ).auth as AuthIR;
  const route = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
    (f) => f.path === "src/routes/week/index.tsx",
  )?.content;
  const items = /^ {6}items: (rows\.[\s\S]*?^ {6}\}[\])]\)),$/m.exec(route ?? "")?.[1];
  if (!items) throw new Error("The calendar's blocks are not where they were.");
  return items;
}

test("the blocks of a calendar type-check, whether or not a record must have its date and time", () => {
  const item = /^export interface CalendarItem \{[\s\S]*?^\}/m.exec(
    readFileSync(
      new URL("../../adapter-tanstack/templates/src/kit/Calendar.tsx", import.meta.url),
      "utf8",
    ),
  )?.[0];
  const cases = ["datetime", "datetime!"].flatMap((starts) =>
    ["", ", ends: endsAt", ", duration: minutes"].map((ends) => ({ starts, ends })),
  );
  const dir = mkdtempSync(join(tmpdir(), "smithable-calendar-types-"));
  try {
    writeFileSync(
      join(dir, "blocks.ts"),
      [
        item,
        ...cases.map(
          ({ starts, ends }, i) => `declare const rows${i}: {
  id: number; title: string; startsAt: Date${starts.endsWith("!") ? "" : " | null"}; endsAt: Date | null; minutes: number | null;
}[];
export const items${i}: CalendarItem[] = ${blocks(starts, ends).replace(/^rows/, `rows${i}`)};`,
        ),
      ].join("\n"),
    );
    const { stdout, status } = spawnSync(
      TSC,
      ["--noEmit", "--strict", "--target", "es2024", "--types", "", "blocks.ts"],
      { cwd: dir, encoding: "utf8" },
    );
    expect(stdout).toBe("");
    expect(status).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
