import { expect, test } from "vitest";
import { askSiteConsent, siteConsent } from "./new.js";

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
