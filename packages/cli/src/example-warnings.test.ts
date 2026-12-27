import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { captureIo } from "./test-io.js";

const examples = fileURLToPath(new URL("../../../examples/", import.meta.url));

// What `validate` may warn of in each example, read whole: its companion files and samples too.
// A starter's administrator is a made-up address, which `smithable new` replaces, and its privacy
// page is for the owner to review.
const admin = "example-admin";
const review = "privacy-unreviewed";
const starter = [admin, review];
const allowed: Record<string, string[]> = {
  // Programs use it: no pages of its own, and no privacy page yet.
  api: [admin, "privacy-missing"],
  barbers: starter,
  booking: starter,
  builder: starter,
  business: starter,
  // Its domain is made up. Its privacy page cannot yet say what its own functions do (T5881).
  crm: [admin, "example-domain", "privacy-custom", review],
  invoicing: starter,
  kiosk: starter,
  marketplace: starter,
  painter: starter,
  records: [review],
  // The venue's phone number is the restaurant's own, meant to be public.
  restaurant: [admin, review, "public-personal-data"],
  status: starter,
  support: starter,
  ultra: starter,
};

const names = readdirSync(examples, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);

test.each(names)("validate warns only of what %s may have", async (name) => {
  const io = captureIo();
  expect(await run(["validate", join(examples, name), "--json"], io)).toBe(0);
  const { diagnostics } = JSON.parse(io.stdout) as {
    diagnostics: { severity: string; code: string }[];
  };
  const warnings = diagnostics.filter((d) => d.severity === "warning").map((d) => d.code);
  expect([...new Set(warnings)].sort()).toEqual([...(allowed[name] ?? [])].sort());
});
