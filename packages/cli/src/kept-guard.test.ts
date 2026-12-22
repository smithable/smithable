import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { KEPT_CONFIG, KEPT_REACHED, KEPT_REPORT, keptRunFiles } from "@smithable/adapter-tanstack";
import { type KeptRule, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";

const { ir, diagnostics } = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: datetime!, capacity: int! } }
  Booking:
    fields: { session: Session!, status: booked | waiting }
    capacity: { per: session, max: session.capacity, cancelUntil: session.startsAt, where: { status: booked } }
pages:
  bookings: { crud: Booking }
`,
});
const { auth } = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: member\nroles:\n  admin: all\n  member: { pages: [bookings], create: [Booking] }\n",
  },
  ir,
);
const rule = {
  name: "lateCancel",
  says: "Until the class starts.",
  about: "Booking.capacity.cancelUntil",
  as: "member",
  examples: [
    { at: "10 minutes before session.startsAt", answer: "allowed" },
    { at: "session.startsAt", answer: "refused" },
  ],
} as KeptRule;

test("a test per example, a guard and a config of its own, the same each time", () => {
  if (!ir || !auth) throw new Error(JSON.stringify(diagnostics));
  const files = keptRunFiles(ir, auth, [rule]);
  expect(files).toEqual(keptRunFiles(ir, auth, [rule]));
  expect(files.map((f) => f.path)).toContain(KEPT_CONFIG);
  const of = (path: string) => files.find((f) => f.path.endsWith(path))?.content ?? "";
  const source = of("kept.test.ts");
  expect(source.match(/^test\("example \d"/gm)).toHaveLength(2);
  // What the rule and the capacity say is data beside the test, never code in it.
  expect(source).not.toContain("lateCancel");
  expect(source.slice(source.indexOf('test("example 0"'))).not.toContain("booked");
  expect(JSON.parse(of("kept-cases.json"))).toEqual([
    { rule: "lateCancel", index: 0, as: "member", minutes: -10, where: { status: ["booked"] } },
    { rule: "lateCancel", index: 1, as: "member", minutes: 0, where: { status: ["booked"] } },
  ]);
});

test("the guard refuses what goes out, and says so in a report already written", () => {
  if (!ir || !auth) throw new Error(JSON.stringify(diagnostics));
  const dir = mkdtempSync(join(tmpdir(), "smithable-kept-guard-"));
  try {
    const guard = keptRunFiles(ir, auth, [rule]).find((f) => f.path.endsWith("kept-guard.ts"));
    writeFileSync(join(dir, "guard.ts"), guard?.content ?? "");
    const report = join(dir, "report.json");
    const tries = (what: string) => {
      writeFileSync(report, "[]");
      const { stdout, stderr } = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `await import(${JSON.stringify(pathToFileURL(join(dir, "guard.ts")).href)});
           const said = await (async () => { ${what} })().then(() => "went out", (e) => (e.cause ?? e).message);
           console.log(said);`,
        ],
        { encoding: "utf8", env: { ...process.env, [KEPT_REPORT]: report } },
      );
      return { said: stdout.trim() || stderr, report: readFileSync(report, "utf8") };
    };
    const refused = {
      said: "Nothing goes out while a kept rule is checked.",
      report: KEPT_REACHED,
    };
    for (const what of [
      'await fetch("http://127.0.0.1:18099/")',
      'await (await import("node:dns/promises")).lookup("example.com")',
      '(await import("node:child_process")).execFileSync("true")',
      'new (await import("node:child_process")).ChildProcess().spawn({ file: "true", args: ["true"] })',
      'new (await import("node:dgram")).Socket("udp4").send("x", 9, "127.0.0.1")',
      'new (await import("node:worker_threads")).Worker("", { eval: true })',
    ])
      expect({ what, ...tries(what) }).toEqual({ what, ...refused });
    expect(tries("")).toEqual({ said: "went out", report: "[]" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
