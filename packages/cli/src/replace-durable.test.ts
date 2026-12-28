import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import type { Io } from "./io.js";
import { create } from "./new.js";
import { replaceProject } from "./replace.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";

vi.mock("./new.js", async (original) => ({
  ...(await original<typeof import("./new.js")>()),
  create: vi.fn(async (_dir, io) => {
    io.err("The model could not make an app.");
    return 1;
  }),
}));

test("a durable failed draft keeps the waiting project and never falls back to a starter", async () => {
  const dir = tempDir("smithable-durable-replace-");
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "smithable.yml"), "The waiting app");
  const arrive = vi.fn();
  const said: string[] = [];
  expect(
    await replaceProject(
      dir,
      { out: () => {}, err: (text) => said.push(text) },
      { describe: "Observed business facts" },
      () => {},
      { arrive },
    ),
  ).toBe(1);
  expect(create).toHaveBeenCalledTimes(1);
  expect(vi.mocked(create).mock.calls[0]?.[3]).toMatchObject({
    unattended: true,
    sampleData: false,
    pictureData: false,
  });
  expect(arrive).not.toHaveBeenCalled();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The waiting app");
  // The staged folder, Studio's own temporary one, is gone, and none was made beside the project.
  expect(existsSync(String(vi.mocked(create).mock.calls[0]?.[0]))).toBe(false);
  expect(existsSync(`${dir}.incoming`)).toBe(false);
  expect(said.join("")).toContain("could not make an app");
});

test.each(["no model", "a failed draft"])(
  "Studio's notice says what visitors can save from the finished files (%s, T3559)",
  async (way) => {
    // The fallback's finished files: the starter, with its public list offering Export CSV or not.
    const notice = async (offered: boolean) => {
      const dir = tempDir("smithable-fallback-notice-");
      mkdirSync(join(dir, "node_modules"));
      const starter = async (to: string, io: Io) => {
        for (const [file, text] of Object.entries(STARTERS.records as Record<string, string>))
          if (/^smithable[a-z.]*\.yml$/.test(file))
            writeFileSync(
              join(to, file),
              offered ? text : text.replace(/^( +)crud: Item\b.*$/m, "$&\n$1export: false"),
            );
        if (way === "no model")
          io.out("No model is set up, so this is the records starter unchanged, not yours.\n");
        return 0;
      };
      if (way === "no model") vi.mocked(create).mockImplementationOnce(starter);
      else
        vi.mocked(create)
          .mockImplementationOnce(async () => 1)
          .mockImplementationOnce(starter);
      const quiet = { out: () => {}, err: () => {} };
      expect(
        await replaceProject(dir, quiet, { describe: "A collection", starter: "records" }),
      ).toBe(0);
      return readFileSync(join(dir, "data", ".smithable", "notice.txt"), "utf8");
    };
    const said = 'Visitors can save the list "Cards" as a spreadsheet (Export CSV)';
    expect(await notice(true)).toContain(said);
    const without = await notice(false);
    expect(without).toContain("records starter");
    expect(without).not.toContain("Export CSV");
  },
);
