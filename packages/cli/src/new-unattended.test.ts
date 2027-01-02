import { readdirSync } from "node:fs";
import { type Assumption, PausedError, type Provider } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { create } from "./new.js";
import { keptDraftText, pausedText } from "./paused.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const calls = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("./ask.js", async (original) => ({
  ...(await original<typeof import("./ask.js")>()),
  providersFor: (): Provider[] => [
    {
      name: "fixture",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      complete: calls.complete,
    },
  ],
}));

test("unattended create records clarification defaults without stdin and keeps a paid completion over the between-call budget", async () => {
  calls.complete.mockResolvedValue({
    text: JSON.stringify({
      starter: "booking",
      questions: [{ question: "Who manages appointments?", options: ["The team", "Members"] }],
    }),
    model: "fixture",
    inputTokens: 20_001,
    outputTokens: 10,
  });
  const assumptions: Assumption[] = [];
  const output: string[] = [];
  const code = await create(
    tempDir("smithable-unattended-"),
    { out: (text) => output.push(text), err: (text) => output.push(text) },
    "booking",
    {
      describe: "An app based on the observed facts about a service business",
      unattended: true,
      maxTokens: 20_000,
      onAssumptions: (values) => assumptions.push(...values),
    },
  );
  expect(code).toBe(1);
  expect(calls.complete).toHaveBeenCalledTimes(1);
  expect(assumptions).toHaveLength(1);
  expect(assumptions[0]?.question).toBe("Who manages appointments?");
  expect(assumptions[0]?.chosen).toContain("unconfirmed");
  expect(output.join("")).toContain("model token limit");
});

test("a call cap ends generation after clarification without writing a partial app", async () => {
  calls.complete.mockClear().mockResolvedValue({
    text: JSON.stringify({ starter: "booking", questions: [] }),
    model: "fixture",
    inputTokens: 2,
    outputTokens: 3,
  });
  const dir = tempDir("smithable-call-budget-");
  const onBudget = vi.fn();
  const onCall = vi.fn();
  const errors: string[] = [];
  const code = await create(dir, { out: () => {}, err: (text) => errors.push(text) }, "booking", {
    describe: "An app based on observed material from a service business",
    unattended: true,
    maxCalls: 1,
    onBudget,
    onCall,
  });
  expect(code).toBe(1);
  expect(calls.complete).toHaveBeenCalledTimes(1);
  expect(onCall).toHaveBeenCalledTimes(1);
  expect(onBudget).toHaveBeenCalledExactlyOnceWith("calls");
  expect(errors.join("")).toContain("model call limit");
  expect(readdirSync(dir)).toEqual([]);
});

test("a first build says that a mail the description asks for is not set up, and nothing where none is asked for", async () => {
  // A model that drafts the enquiries and forgets the mail (T4773).
  const draft = (extra: object[] = []) =>
    JSON.stringify({
      starter: "business",
      questions: [],
      operations: [
        { op: "setApp", args: { name: "Roofing", description: "A roofing firm's site." } },
        {
          op: "addModel",
          args: { model: "Enquiry", fields: { name: "string!", email: "email!" } },
        },
        { op: "addPage", args: { page: "enquiries", model: "Enquiry" } },
        ...extra,
      ],
    });
  const build = async (describe: string, text = draft()) => {
    calls.complete
      .mockClear()
      .mockResolvedValue({ text, model: "fixture", inputTokens: 2, outputTokens: 3 });
    const said: string[] = [];
    let assumed: Assumption[] | undefined;
    await create(
      tempDir("smithable-notice-"),
      { out: (t) => said.push(t), err: (t) => said.push(t) },
      "business",
      {
        describe,
        unattended: true,
        installed: true,
        sampleData: false,
        onDraft: (_files, assumptions) => {
          assumed = assumptions ?? [];
          // The rest of the build needs installed packages and is not this test's.
          throw new Error("drafted");
        },
      },
    ).catch((error: Error) => {
      if (error.message !== "drafted") throw error;
    });
    if (!assumed) throw new Error(said.join(""));
    return assumed.filter((a) => /asks for a (mail|notice)/.test(a.question));
  };
  const site =
    "A website for a roofing firm. Visitors see our services and our contact details, and send an enquiry asking for a quote.";
  const asked = `${site} We see the enquiries and get an e-mail for each.`;
  expect(await build(asked)).toEqual([
    {
      part: "app",
      question: "Your description asks for a mail. Is it set up?",
      chosen:
        "No, that mail is not set up yet. One press sets it up: the app's administrators get a mail for each new enquiry.",
      options: ["Mail the administrators each new enquiry"],
      pinned: true,
    },
  ]);
  // Who or when is not said: no press, and the person is asked to say it.
  expect(await build(`${site} Email me when an enquiry is answered.`)).toEqual([
    expect.objectContaining({
      chosen:
        "No, that mail is not set up yet. You can ask me for it after this: say who gets it and when.",
      options: [],
    }),
  ]);
  expect(await build(site)).toEqual([]);
  // Set up by the draft: nothing to say. A step for it that cannot be applied is left out: said.
  const mail = (recipient: string) => ({
    op: "addOutgoing",
    args: { outgoing: "enquiryMade", when: "Enquiry created", to: "mail", recipient },
  });
  expect(await build(asked, draft([mail("admin")]))).toEqual([]);
  expect(await build(asked, draft([mail("nobody")]))).toHaveLength(1);
  // In words the rule does not know, the refused step itself says that one was asked for (T4806).
  const other = `${site} Each enquiry should also land in our inbox.`;
  expect(await build(other)).toEqual([]);
  expect(await build(other, draft([mail("nobody")]))).toEqual([
    expect.objectContaining({
      question: "Your description asks for a notice. Is it set up?",
      chosen: expect.stringContaining("not set up yet"),
    }),
  ]);
  expect(await build(other, draft([mail("admin")]))).toEqual([]);
});

test("a first build paused while its draft is corrected goes on with that draft, and says so (T7319)", async () => {
  const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
  const answer = (value: object) => ({
    text: JSON.stringify(value),
    model: "fixture",
    inputTokens: 1,
    outputTokens: 1,
  });
  const operations = [
    { op: "setApp", args: { name: "Equipment" } },
    { op: "addModel", args: { model: "Machine", fields: { title: "string!" } } },
    { op: "addPage", args: { page: "machines", model: "Machine" } },
    // Refused: there is no such model.
    { op: "addPage", args: { page: "parts", model: "Part" } },
  ];
  calls.complete
    .mockReset()
    .mockResolvedValueOnce(answer({ starter: "booking", questions: [] }))
    .mockResolvedValueOnce(answer({ operations }))
    .mockRejectedValue(new PausedError(paused));
  const io = captureIo();
  const onPaused = vi.fn();
  let drafted = "";
  await expect(
    create(tempDir("smithable-kept-draft-"), io, "booking", {
      describe: "An internal system for tracking equipment maintenance and unusual parts",
      unattended: true,
      installed: true,
      sampleData: false,
      onPaused,
      onDraft: (files) => {
        drafted = files["smithable.yml"] ?? "";
        // The rest of the build needs installed packages and is not this test's.
        throw new Error("drafted");
      },
    }),
  ).rejects.toThrow("drafted");
  expect(calls.complete).toHaveBeenCalledTimes(3);
  expect(drafted).toContain("Machine");
  expect(onPaused).toHaveBeenCalledExactlyOnceWith(paused, true);
  expect(io.stdout).toContain(keptDraftText(paused));
});

test.each([false, true])(
  "a first build stops on a building pause (clarify first: %s)",
  async (unattended) => {
    const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
    calls.complete.mockReset().mockRejectedValue(new PausedError(paused));
    const dir = tempDir("smithable-paused-draft-");
    const io = captureIo();
    const onPaused = vi.fn();
    expect(
      await create(dir, io, "booking", {
        describe: "An internal system for tracking equipment maintenance and unusual parts",
        yes: true,
        unattended,
        onPaused,
      }),
    ).toBe(1);
    expect(calls.complete).toHaveBeenCalledOnce();
    expect(onPaused).toHaveBeenCalledExactlyOnceWith(paused);
    expect(io.stderr).toBe(`${pausedText(paused, { firstBuild: true })}\n`);
    expect(readdirSync(dir)).toEqual([]);
  },
);
