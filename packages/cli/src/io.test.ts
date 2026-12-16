import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { answersOnIpv6, devServer } from "./io.js";

it("gives the app's dev server a host: 127.0.0.1, or the one Studio was asked to listen on", () => {
  const dir = mkdtempSync(join(tmpdir(), "smithable-io-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules", ".bin", "vite"), "");
  const line = (...given: Parameters<typeof devServer>) => devServer(...given)[1].join(" ");
  expect(line(dir, 4500)).toMatch(/dev --port 4500 --strictPort --host 127\.0\.0\.1$/);
  expect(line(dir, 4500, { config: "a.mjs", host: undefined })).toMatch(
    /dev --config a\.mjs --port 4500 --strictPort --host 127\.0\.0\.1$/,
  );
  expect(line(dir, 4500, { config: "a.mjs", host: "0.0.0.0" })).toMatch(
    /dev --config a\.mjs --port 4500 --strictPort --host 0\.0\.0\.0$/,
  );
});

it("sees another program on the port at ::1, which a server on 127.0.0.1 does not notice", async ({
  skip,
}) => {
  const listen = (host: string, port = 0) =>
    new Promise<{ port: number; close: () => Promise<void> } | undefined>((done) => {
      const server = createServer();
      server.once("error", () => done(undefined));
      server.listen({ host, port }, () => {
        const at = server.address() as { port: number };
        done({ port: at.port, close: () => new Promise((end) => server.close(() => end())) });
      });
    });
  const other = await listen("::1");
  if (!other) return skip("this machine has no IPv6 loopback");
  expect(await answersOnIpv6(other.port)).toBe(true);
  await other.close();
  expect(await answersOnIpv6(other.port)).toBe(false);
  const own = await listen("127.0.0.1");
  expect(own && (await answersOnIpv6(own.port))).toBe(false);
  await own?.close();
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
