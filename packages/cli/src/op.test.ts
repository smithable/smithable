import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { actionNote, op } from "./op.js";
import { captureIo } from "./test-io.js";

test("a new custom action says where its code goes, with an example that sends mail", () => {
  const note = actionNote("contactSeller");
  expect(note).toContain("src/custom/actions/contact-seller.ts");
  expect(note).toContain('import { sendMail } from "#/kit/mail";');
});

test("`op` alone lists the operations and succeeds; an unknown name is a usage error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-op-list-"));
  try {
    const listed = captureIo();
    expect(await op(dir, listed, undefined, [], { yes: false })).toBe(0);
    expect(listed.stdout).toContain("Available operations:");
    expect(listed.stdout).toContain("  addField ");
    const unknown = captureIo();
    expect(await op(dir, unknown, "frobnicate", [], { yes: false })).toBe(2);
    expect(unknown.stderr).toBe(
      'Unknown operation "frobnicate".\nRun "smithable op" for the list.\n',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an operation refused because its result would not validate says why, and offers no report", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-op-refused-"));
  try {
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
    );
    const io = captureIo();
    const code = await op(dir, io, "editSpec", ["--text", "smithable: 0.1\nmodels: nope\n"], {
      yes: false,
    });
    expect(code).toBe(1);
    expect(io.stderr).toContain("editSpec would make smithable.yml invalid.");
    expect(io.stderr).not.toContain("smithable report");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("switching the AI badge off is refused while a realistic placed picture would lose it", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-op-badge-"));
  try {
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
    );
    writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\n");
    mkdirSync(join(dir, "public", "images"), { recursive: true });
    writeFileSync(
      join(dir, "public", "images", "pictures.json"),
      JSON.stringify({
        "samples/0.webp": { generated: true, role: "sample", kind: "ai-realistic" },
      }),
    );
    const io = captureIo();
    expect(await op(dir, io, "setAiBadge", ["off"], { yes: false })).toBe(1);
    expect(io.stderr).toContain("--acknowledged");
    expect(readFileSync(join(dir, "smithable.ux.yml"), "utf8")).toBe("smithableUx: 0.1\n");
    // The record says drawn, but a sample file names a realistic one of its own: still refused.
    writeFileSync(
      join(dir, "public", "images", "pictures.json"),
      JSON.stringify({ "samples/0.webp": { generated: true, role: "sample", kind: "ai-drawn" } }),
    );
    mkdirSync(join(dir, "samples"));
    writeFileSync(
      join(dir, "samples", "item.yml"),
      "- name: Lamp\n  photo: { picture: lamp.webp, alt: A lamp, generated: true, kind: ai-realistic }\n",
    );
    expect(await op(dir, io, "setAiBadge", ["off"], { yes: false })).toBe(1);
    rmSync(join(dir, "samples"), { recursive: true });
    // A starter's numbered sample picture with no record was the library's: counted as realistic.
    mkdirSync(join(dir, "public", "images", "samples"));
    writeFileSync(join(dir, "public", "images", "samples", "1.webp"), "");
    expect(await op(dir, io, "setAiBadge", ["off"], { yes: false })).toBe(1);
    expect(readFileSync(join(dir, "smithable.ux.yml"), "utf8")).toBe("smithableUx: 0.1\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
