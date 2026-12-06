import { expect, test } from "vitest";
import { siteConsent } from "./new.js";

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
