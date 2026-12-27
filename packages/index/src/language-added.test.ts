import { LANGUAGE_DATA, type LanguageData, REQUEST_WORDS } from "@smithable/core";
import { expect, test } from "vitest";

// A made-up language, added where core keeps them before the places that read it are loaded.
const xx: LanguageData = {
  ...LANGUAGE_DATA.sv,
  requests: { openers: ["xplease"], verbs: ["xadd"] },
  rights: { who: ["xwho"], ask: ["xmay"], verbs: ["xsee"], self: ["xi"] },
  searchWords: { xpublish: ["publish"] },
};
(LANGUAGE_DATA as Record<string, LanguageData>).xx = xx;
REQUEST_WORDS.push(xx.requests);
const { searchWords, asksRights } = await import("./docs-search.js");
const { looksLikeInstruction } = await import("./request-words.js");

test("the search, a question about rights and a request read a language added in core", () => {
  expect(searchWords("xpublishing")).toEqual(["xpublishing", "publish"]);
  expect(asksRights("xwho xmay xsee this")).toBe(true);
  expect(asksRights("xmay customers xsee this")).toBe(true);
  expect(asksRights("xmay xi xsee this")).toBe(false);
  expect(looksLikeInstruction("xplease xadd a field")).toBe(true);
  expect(looksLikeInstruction("xplease xexplain a field")).toBe(false);
});
