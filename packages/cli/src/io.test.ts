import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { devServer } from "./io.js";

it("gives the app's dev server a host: 127.0.0.1, or the one Studio was asked to listen on", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-io-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules", ".bin", "vite"), "");
  const line = (...given: Parameters<typeof devServer>) => devServer(...given)[1].join(" ");
  expect(line(dir, 4500)).toMatch(/dev --host 127\.0\.0\.1 --port 4500 --strictPort$/);
  expect(line(dir, 4500, { config: "a.mjs", host: undefined })).toMatch(
    /dev --config a\.mjs --host 127\.0\.0\.1 --port 4500 --strictPort$/,
  );
  expect(line(dir, 4500, { config: "a.mjs", host: "0.0.0.0" })).toMatch(
    /dev --config a\.mjs --host 0\.0\.0\.0 --port 4500 --strictPort$/,
  );
});

it("every dev server of the command line is started through it", () => {
  const here = import.meta.dirname;
  const others = readdirSync(here).filter(
    (name) =>
      name.endsWith(".ts") &&
      !name.endsWith(".test.ts") &&
      name !== "io.ts" &&
      /"--strictPort"|"vite",\s*\[\s*"dev"/.test(readFileSync(join(here, name), "utf8")),
  );
  expect(others).toEqual([]);
});
