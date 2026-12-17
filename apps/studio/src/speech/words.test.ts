import { expect, test } from "vitest";
import { browserOf, sentences, spoken, usableVoices, whereLine } from "./words";

test("what is read aloud: no code, links or tables, a list to five items", () => {
  expect(spoken("Run `smithable undo` to take it back.")).toBe("Run to take it back.");
  expect(spoken("See [the docs](https://docs.smithable.ai) or https://x.example now.")).toBe(
    "See the docs or now.",
  );
  expect(spoken("Fields:\n| a | b |\n| 1 | 2 |\nDone.")).toBe("Fields: Done.");
  expect(spoken("Pages:\n- one\n- two\n- three\n- four\n- five\n- six\n- seven")).toBe(
    "Pages: one two three four five and 2 more.",
  );
});

test("spoken a sentence at a time, a long one split at a comma", () => {
  expect(sentences("Done. Customers have a phone now! Anything else?")).toEqual([
    "Done.",
    "Customers have a phone now!",
    "Anything else?",
  ]);
  const long = `${"word ".repeat(30).trim()}, ${"more ".repeat(30).trim()}.`;
  const pieces = sentences(long, 180);
  expect(pieces).toHaveLength(2);
  expect(pieces.every((p) => p.length <= 180)).toBe(true);
});

test("the voices a policy allows, and where the voice goes", () => {
  const voices = [
    { name: "Google US English", lang: "en-US", localService: false },
    { name: "Samantha", lang: "en-US", localService: true },
    { name: "Alva", lang: "sv-SE", localService: true },
  ];
  expect(usableVoices(voices, false).map((v) => v.name)).toEqual(["Google US English", "Samantha"]);
  expect(usableVoices(voices, true).map((v) => v.name)).toEqual(["Samantha"]);
  const chrome =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";
  const googleBrands = ["Not.A/Brand", "Chromium", "Google Chrome"];
  expect(browserOf(chrome, { brands: googleBrands })).toBe("chrome");
  // Chrome's own user agent without the Google Chrome brand is not known to be Chrome.
  expect(browserOf(chrome)).toBe("other");
  expect(browserOf(chrome, { brands: ["Chromium", "Brave"] })).toBe("other");
  expect(browserOf(chrome, { brands: [...googleBrands, "Microsoft Edge"] })).toBe("other");
  expect(browserOf(chrome, { brands: [...googleBrands, "Some Other Browser"] })).toBe("other");
  expect(browserOf(chrome, { brands: googleBrands, brave: true })).toBe("other");
  expect(browserOf(`${chrome} OPR/120.0`, { brands: ["Chromium", "Opera"] })).toBe("other");
  expect(browserOf(`${chrome} SamsungBrowser/27.0`)).toBe("other");
  expect(browserOf(`${chrome} Vivaldi/7.0`, { brands: googleBrands })).toBe("other");
  expect(browserOf(`${chrome} Edg/140.0`, { brands: ["Chromium", "Microsoft Edge"] })).toBe("edge");
  expect(browserOf(`${chrome} Edg/140.0`)).toBe("edge");
  const safari =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  expect(browserOf(safari)).toBe("safari");
  expect(browserOf(`${safari.replace("Safari/605.1.15", "")}CriOS/140.0 Safari/604.1`)).toBe(
    "other",
  );
  expect(browserOf("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toBe(
    "firefox",
  );
  expect(whereLine("browser", "other", false)).toBe(
    "Your voice is sent to your browser's maker to be written out, and kept under its terms.",
  );
  expect(whereLine("browser", "chrome", false)).toBe(
    "Your voice is sent to Google to be written out, and kept under Google's terms.",
  );
  expect(whereLine("browser", "firefox", true)).toBe("Your voice is written out on this computer.");
  expect(whereLine("service", "chrome", false)).toContain("Amazon's speech service in Frankfurt");
});

test("Google's known male voice comes first, known female voices are hidden only when a male voice is available", () => {
  const voices = [
    "Samantha",
    "Unfamiliar voice",
    "Google UK English Female",
    "Google UK English Male",
  ].map((name) => ({ name, lang: "en-GB", localService: name === "Samantha" }));
  expect(usableVoices(voices, false).map((v) => v.name)).toEqual([
    "Google UK English Male",
    "Unfamiliar voice",
  ]);
  expect(usableVoices(voices, true).map((v) => v.name)).toEqual(["Samantha"]);
  expect(usableVoices(voices.slice(0, 3), false).map((v) => v.name)).toEqual([
    "Samantha",
    "Unfamiliar voice",
    "Google UK English Female",
  ]);
});
