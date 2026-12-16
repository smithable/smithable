import type { Provider } from "@smithable/ai";
import { expect, test } from "vitest";
import {
  parseSitePersonalMap,
  replaceSitePersonalText,
  type SitePersonalMap,
} from "./site-personal.js";
import { canonical, keyed } from "./site-personal-text.js";
import type { WebsiteContext } from "./website-context.js";
import { replaceWebsitePersonalFiles, websitePrivateProviders } from "./website-generation.js";

const KEY = "a".repeat(64);
/** A site's labels hold "Anna Car", "Lessons Gale" and "Gale School", each with its words. */
const held = [
  "Anna Car",
  "Anna",
  "Car",
  "Lessons Gale",
  "Lessons",
  "Gale",
  "Gale School",
  "School",
];
const map = (names = held): SitePersonalMap => ({
  serviceWords: ["car", "lessons", "school"],
  version: 1,
  key: KEY,
  handles: [],
  entries: names.map((original, ordinal) => ({
    id: keyed(KEY, "name", canonical(original)),
    kind: "name" as const,
    ordinal,
    original,
    replacement: `Nils Ek (sample ${ordinal + 1})`,
  })),
});
const PROSE = "Book lessons in a manual car at our school.";
const generated = (text: string, personalMap = map()) =>
  replaceSitePersonalText(text, personalMap, { context: "text", serviceWords: true });

test("a service's word in lower case is no person in a draft's sentence (T3678)", () => {
  expect(generated(PROSE)).toBe(PROSE);
  // The same held words, without the rule: what every other text still gets.
  expect(replaceSitePersonalText(PROSE, map(), { context: "text" })).not.toContain("lessons");
});

test("a person keeps a sample name, whole, alone, and wherever the word may be one", () => {
  for (const [text, gone] of [
    ["Ask Anna Car about it.", /anna|car/i],
    ["ask anna car about it", /anna|car/i],
    ["Ask anna about it.", /anna/i],
    ["Car will meet you there.", /\bcar\b/i],
    ["Your teacher is Car.", /\bcar\b/i],
    ["CAR teaches today.", /\bcar\b/i],
    ["Thanks, car", /\bcar\b/i],
    ["Meet car at noon.", /\bcar\b/i],
    ["a teacher called car", /\bcar\b/i],
    // "Gale" is no word of the trade, in any case.
    ["the gale lessons", /gale/i],
  ] as const) {
    expect(generated(text), text).toContain("(sample ");
    expect(generated(text), text).not.toMatch(gone);
  }
  expect(replaceSitePersonalText("car", map(), { context: "name", serviceWords: true })).toContain(
    "(sample ",
  );
});

test("a saved map reads a draft the same", () => {
  const saved = parseSitePersonalMap(JSON.parse(JSON.stringify(map())));
  expect(generated(PROSE, saved)).toBe(PROSE);
  expect(generated("Car", saved)).toContain("(sample ");
});

test("the spec, the visible text and the samples keep the word, and a person's field does not", () => {
  const files = replaceWebsitePersonalFiles(
    {
      "smithable.yml": `# ${PROSE}\nsmithable: 0.1\napp:\n  name: Harbour\n  description: ${PROSE}\n`,
      "smithable.content.yml": `smithableContent: 0.1\npages:\n  home: { intro: ${PROSE} }\n`,
      "samples/Post.yml": `- title: ${PROSE}\n  author: Anna Car\n  firstName: car\n`,
    },
    {
      contentMode: "sample",
      personal: { version: 1, counts: { name: 8, email: 0, phone: 0, address: 0, identity: 0 } },
      personalMap: map(),
    } as unknown as WebsiteContext,
  );
  expect(files["smithable.yml"]).toContain(`# ${PROSE}`);
  expect(files["smithable.yml"]).toContain(`description: ${PROSE}`);
  expect(files["smithable.content.yml"]).toContain(PROSE);
  expect(files["samples/Post.yml"]).toContain(PROSE);
  expect(files["samples/Post.yml"]).not.toMatch(/Anna|firstName: car/);
});

test("a model's answer keeps the word, and its request is replaced as before", async () => {
  let sent = "";
  const provider: Provider = {
    id: "fixture",
    tier: "local",
    location: "local",
    price: { input: 0, output: 0 },
    complete: async (request: { user: string }) => {
      sent = request.user;
      return {
        text: JSON.stringify({ app: { description: `${PROSE} Ask Anna Car.` } }),
        model: "fixture",
        inputTokens: 1,
        outputTokens: 1,
      };
    },
  } as unknown as Provider;
  const [wrapped] = websitePrivateProviders([provider], map());
  const user = `Anna Car. ${PROSE}`;
  const answer = await wrapped?.complete({ user } as never);
  expect(sent).toBe(replaceSitePersonalText(user, map(), { context: "code" }));
  expect(sent).not.toContain("Anna");
  expect(answer?.text).toContain(PROSE);
  expect(answer?.text).not.toContain("Anna");
});

test("a map saved without the list keeps no word", () => {
  const { serviceWords: _, ...older } = map();
  expect(generated(PROSE, older)).not.toMatch(/lessons|\bcar\b|school/);
});
