import { expect, test } from "vitest";
import {
  type Completion,
  CutOffAnswerError,
  ModelTimeoutError,
  PausedError,
  type Provider,
} from "./provider.js";
import { draftTranslation, PART } from "./translate.js";

function scripted(answer: unknown): Provider & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name: "smithable",
    tier: "smithable",
    location: "eu",
    price: { input: 1, output: 3 },
    prompts,
    async complete({ user }) {
      prompts.push(user);
      if (answer instanceof Error) throw answer;
      return {
        text: JSON.stringify(answer),
        model: "smithable",
        inputTokens: 400,
        outputTokens: 80,
      };
    },
  };
}

test("a language's first draft: only the paths asked for, each a text", async () => {
  const model = scripted({
    texts: [
      { path: "models.Customer.label", text: "Kund" },
      { path: "pages.customers.title", text: " Kunder " },
      { path: "pages.made.up", text: "Påhittad" },
      { path: "models.Customer.pluralLabel", text: "" },
    ],
  });
  const draft = await draftTranslation({
    texts: {
      "models.Customer.label": "Customer",
      "models.Customer.pluralLabel": "Customers",
      "pages.customers.title": "Customers",
    },
    from: "en",
    to: "sv",
    providers: [model],
  });
  expect(draft.texts).toEqual({
    "models.Customer.label": "Kund",
    "pages.customers.title": "Kunder",
  });
  expect(draft.missing).toEqual({ "left-out": ["models.Customer.pluralLabel"] });
  expect(draft.models).toEqual(["smithable"]);
  expect(model.prompts).toHaveLength(1);
  expect(model.prompts[0]).toContain("From English into Swedish.");
  expect(model.prompts[0]).toContain("pages.customers.title: Customers");
  expect(draft.usage).toHaveLength(1);
});

test("without a model, or when it fails, nothing is drafted", async () => {
  const texts = { "pages.home.title": "Home" };
  expect((await draftTranslation({ texts, from: "en", to: "sv", providers: [] })).texts).toEqual(
    {},
  );
  const failing = scripted(new Error("down"));
  expect(
    (await draftTranslation({ texts, from: "en", to: "sv", providers: [failing] })).texts,
  ).toEqual({});
});

const said = (text: string): Completion => ({ text, model: "m", inputTokens: 10, outputTokens: 5 });

/** A stand-in that translates what it is sent, except where `fail` throws for the call. */
function translating(name: string, fail: (call: number, repair?: boolean) => void = () => {}) {
  const calls: { user: string; repair?: boolean | undefined }[] = [];
  const provider: Provider = {
    name,
    tier: "smithable",
    location: "eu",
    price: { input: 1, output: 3 },
    async complete({ user, repair }) {
      calls.push({ user, repair });
      fail(calls.length, repair);
      const texts = user
        .split("\n")
        .slice(2)
        .map((line) => line.split(": "))
        .map(([path, text]) => ({ path, text: `sv ${text}` }));
      return { ...said(JSON.stringify({ texts })), model: name };
    },
  };
  return { provider, calls };
}

const many = Object.fromEntries(
  Array.from({ length: PART * 2 + 3 }, (_, i) => [`pages.p${i}.title`, `Page ${i}`]),
);
const paths = Object.keys(many);
const second = paths.slice(PART, PART * 2);
const draftMany = (...providers: Provider[]) =>
  draftTranslation({ texts: many, from: "en", to: "sv", providers });
const cutSecond = (call: number) => {
  if (call === 2) throw new CutOffAnswerError(said('{"texts":['));
};

test("of three parts, the second cut off, the others are kept and what is missing is named", async () => {
  const { provider, calls } = translating("small", cutSecond);
  const draft = await draftMany(provider);
  expect(calls).toHaveLength(3);
  expect(Object.keys(draft.texts)).toEqual([...paths.slice(0, PART), ...paths.slice(PART * 2)]);
  expect(draft.missing).toEqual({ "cut-off": second });
  expect(draft.usage).toHaveLength(3);
});

test("the next model is asked for a failed part only", async () => {
  const small = translating("small", cutSecond);
  const large = translating("large");
  const draft = await draftMany(small.provider, large.provider);
  expect(Object.keys(draft.texts)).toEqual(paths);
  expect(draft.missing).toEqual({});
  expect(draft.models).toEqual(["small", "large"]);
  expect(large.calls.map(({ user }) => user)).toEqual([small.calls[1]?.user]);
});

test("the stronger model behind an address gets a part cut off there, not one it never answered", async () => {
  const cut = translating("small", (_, repair) => {
    if (!repair) throw new CutOffAnswerError(said(""));
  });
  const stronger = { model: "large" };
  const draft = await draftMany({ ...cut.provider, stronger });
  expect(Object.keys(draft.texts)).toEqual(paths);
  expect(cut.calls.map(({ repair }) => Boolean(repair))).toEqual([
    false,
    true,
    false,
    true,
    false,
    true,
  ]);
  const down = translating("small", () => {
    throw new Error("fetch failed");
  });
  expect((await draftMany({ ...down.provider, stronger })).missing).toEqual({ unreachable: paths });
  expect(down.calls).toHaveLength(3);
});

test("a text whose placeholders differ from the source's is left empty", async () => {
  const draft = await draftTranslation({
    texts: { a: "Hello {name}, {count} left", b: "Bye {name}", c: "Hi { name }", d: "Home" },
    from: "en",
    to: "sv",
    providers: [
      scripted({
        texts: [
          { path: "a", text: "Hej" },
          { path: "b", text: "Hej då {namn}" },
          { path: "c", text: "Hej {name}" },
          { path: "d", text: "Hem {name}" },
        ],
      }),
    ],
  });
  expect(draft.texts).toEqual({ c: "Hej {name}" });
  expect(draft.missing).toEqual({ placeholders: ["a", "b", "d"] });
});

test("paused, cut off, unreadable and unreachable are told apart", async () => {
  const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
  const pausing = translating("small", (call) => {
    if (call === 2) throw new PausedError(paused);
  });
  const next = translating("large");
  const stopped = await draftMany(pausing.provider, next.provider);
  // A pause ends the draft: what arrived is kept, and no other model is asked.
  expect(Object.keys(stopped.texts)).toEqual(paths.slice(0, PART));
  expect(stopped.paused).toEqual(paused);
  expect(stopped.missing).toEqual({ paused: paths.slice(PART) });
  expect([pausing.calls.length, next.calls.length]).toEqual([2, 0]);

  expect((await draftMany(scripted("Sure!"))).missing).toEqual({ unreadable: paths });
  expect((await draftMany()).missing).toEqual({ unreachable: paths });

  // A model that took too long is not waited for at every part.
  const slow = translating("small", () => {
    throw new ModelTimeoutError("smithable", "small", 180, false);
  });
  expect((await draftMany(slow.provider)).missing).toEqual({ unreachable: paths });
  expect(slow.calls).toHaveLength(1);
});
