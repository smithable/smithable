import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { PageError } from "./from-page.js";
import { askSiteConsent, create, siteConsent } from "./new.js";
import { tempDir } from "./test-dir.js";

const asked = vi.hoisted(() => ({ answer: "", steps: [] as string[] }));
vi.mock("node:readline/promises", async (original) => ({
  ...(await original<object>()),
  createInterface: () => ({
    question: async () => {
      asked.steps.push("asked");
      return asked.answer;
    },
    close: () => {},
  }),
}));
vi.mock("./site-fetch.js", async (original) => ({
  ...(await original<object>()),
  // Stops create() at the fetch: what follows it is not this test's.
  readSite: async () => {
    asked.steps.push("read");
    throw new PageError("Nothing to read here.");
  },
}));

test("full content keeps the site's pictures under one question; --no-pictures leaves them (T2343)", () => {
  expect(siteConsent({ contentMode: "full" })).toEqual({
    ownPictures: true,
    question:
      "The texts and pictures on that site belong to whoever made it. Use them only for a site you own or have the right to make from it. Continue?",
  });
  expect(siteConsent({ contentMode: "full", noPictures: true })).toEqual({
    ownPictures: false,
    question:
      "The texts on that site belong to whoever made it. Use them only for a site you own or have the right to make from it. Continue?",
  });
  // Sample content: the pictures only with --with-pictures, with its question; nothing asked else.
  expect(siteConsent({ contentMode: "sample", withPictures: true })).toEqual({
    ownPictures: true,
    question:
      "These pictures belong to whoever made that site. Use them only for a site you own or have the right to make from it. Continue?",
  });
  expect(siteConsent({})).toEqual({ ownPictures: false });
  expect(siteConsent({ withPictures: true, noPictures: true })).toEqual({ ownPictures: false });
});

test("--yes still prints the consent statement; without it and no terminal, nothing is read (T2343)", async () => {
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) } as never;
  expect(await askSiteConsent(io, { contentMode: "full", yes: true })).toBe(true);
  expect(out.join("")).toContain(
    "The texts and pictures on that site belong to whoever made it. Use them only for a site you own or have the right to make from it. (accepted with --yes)",
  );
  // Tests run without a terminal: no --yes means no consent, and create returns before readSite.
  expect(await askSiteConsent(io, { contentMode: "full" })).toBe(1);
  expect(await askSiteConsent(io, {})).toBe(true);
});

test("create() asks before it fetches any page, and a no fetches nothing (T2384)", async () => {
  const io = { out: () => {}, err: () => {} } as never;
  const from = "https://business.example/";
  const run = async (answer: string) => {
    asked.answer = answer;
    asked.steps = [];
    return create(join(tempDir(), "app"), io, undefined, { from, contentMode: "full" });
  };
  const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  try {
    expect(await run("n")).toBe(0);
    expect(asked.steps).toEqual(["asked"]);
    expect(await run("y")).toBe(1);
    expect(asked.steps).toEqual(["asked", "read"]);
  } finally {
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  }
});
