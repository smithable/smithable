import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ensureRepository, git } from "./git.js";
import { actionNote, op } from "./op.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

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

test("a list mail to a role named like a field of its records: changes are made and undone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-op-role-"));
  try {
    const path = join(dir, "smithable.yml");
    writeFileSync(
      path,
      `smithable: 0.1
app: { name: Desk }
models:
  Ticket:
    fields:
      title: string!
      dueOn: date
      agent: User
  Room:
    fields:
      name: string!
pages:
  tickets: { crud: Ticket }
  rooms: { crud: Room }
timers:
  morning: { every: weekday, at: "07:00" }
outgoing:
  dueSoon:
    when: morning
    to: mail
    recipient: agent
    list: { model: Ticket, when: dueOn, within: 3 days, columns: [title] }
`,
    );
    writeFileSync(
      join(dir, "smithable.auth.yml"),
      `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
roles:
  admin: { description: Runs the desk. }
  agent: { read: all, write: all }
defaultRole: agent
`,
    );
    writeFileSync(join(dir, ".gitignore"), "data/\n");
    ensureRepository(dir);
    const add = async (model: string, field: string) => {
      const io = captureIo();
      expect(
        await op(dir, io, "addField", [model, field, "string"], { yes: false }),
        io.stderr,
      ).toBe(0);
      return git(dir, ["rev-parse", "HEAD"]).out;
    };
    const first = await add("Ticket", "note");
    await add("Room", "floor");
    const added = readFileSync(path, "utf8");
    expect(added).toMatch(/note: string[\s\S]*floor: string/);
    // An earlier change, taken out as a new one, and what it says it deletes.
    const asked = captureIo();
    expect(await undoChange(dir, asked, first, { check: true }), asked.stderr).toBe(0);
    expect(asked.stdout).toContain("Ticket.note");
    const io = captureIo();
    expect(await undoChange(dir, io, first, { yes: true }), io.stderr).toBe(0);
    expect(readFileSync(path, "utf8")).toBe(added.replace("      note: string\n", ""));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
