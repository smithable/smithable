// The first prompt never ends in an error (T4916): a description whose draft fails, at any stage
// or by a throw, ends in the closest starter, with the reason said while it is made.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { create, describedStarter } from "./new.js";
import { keptDraftText, pausedText } from "./paused.js";
import { DESCRIBED, draftFailure, replaceProject } from "./replace.js";
import { tempDir } from "./test-dir.js";

vi.mock("./new.js", async (original) => ({
  ...(await original<typeof import("./new.js")>()),
  create: vi.fn(),
}));

const description = "A booking app for my hair salon: customers book a time for a service";

test.each(["preparing", "drafting", "building", "throw"] as const)(
  "a draft that fails (%s) ends in the booking starter, and says why while it is made",
  async (stage) => {
    vi.mocked(create).mockReset();
    vi.mocked(create).mockImplementation(async (dir, io, _starter, options = {}) => {
      if (options.starterOnly) {
        mkdirSync(join(dir, "src", "db"), { recursive: true });
        writeFileSync(join(dir, "src", "db", "index.ts"), "");
        writeFileSync(join(dir, "smithable.yml"), "The starter");
        return 0;
      }
      if (stage === "throw") throw new Error("Something broke");
      options.onStage?.(stage);
      // A failed build comes after the draft was shown.
      if (stage === "building") options.onDraft?.({ "smithable.yml": "A draft" }, []);
      io.err("No model drafted a valid project.\n");
      return 1;
    });
    const dir = tempDir("smithable-fallback-");
    mkdirSync(join(dir, "node_modules"));
    const told: (string | undefined)[] = [];
    const code = await replaceProject(
      dir,
      { out: () => {}, err: () => {} },
      { describe: description },
      (_stage, _draft, _assumptions, instead) => {
        if (instead) told.push(instead);
      },
    );
    expect(code).toBe(0);
    expect(told).toEqual([
      "Your description could not be used this time: the AI model did not produce a working app from it. The booking starter is made instead.",
    ]);
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The starter");
    expect(readFileSync(join(dir, "data", ".smithable", "notice.txt"), "utf8")).toContain(
      "This is the booking starter",
    );
    expect(readFileSync(join(dir, DESCRIBED), "utf8")).toBe(description);
    expect(existsSync(join(dir, "node_modules"))).toBe(true);
  },
);

test("a building pause makes the closest starter and says why while it is made", async () => {
  const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
  const message = pausedText(paused, { firstBuild: true });
  const dir = tempDir("smithable-fallback-paused-");
  mkdirSync(join(dir, "node_modules"));
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementation(async (beside, io, starter, options = {}) => {
    if (!options.starterOnly) {
      options.onPaused?.(paused);
      io.err(`${message}\n`);
      return 1;
    }
    expect(starter).toBe("booking");
    mkdirSync(join(beside, "src", "db"), { recursive: true });
    writeFileSync(join(beside, "src", "db", "index.ts"), "");
    writeFileSync(join(beside, "smithable.yml"), "The starter");
    return 0;
  });
  const told: string[] = [];
  const err = vi.fn();
  expect(
    await replaceProject(
      dir,
      { out: () => {}, err },
      { describe: description },
      (_stage, _draft, _choices, instead) => {
        if (instead) told.push(instead);
      },
    ),
  ).toBe(0);
  expect(vi.mocked(create).mock.calls.map(([, , , options]) => options?.starterOnly)).toEqual([
    undefined,
    "Free building is paused",
  ]);
  expect(told).toEqual([`${message} The booking starter is made instead.`]);
  expect(err.mock.calls.flat().filter((line) => line.includes(message))).toEqual([`${message}\n`]);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The starter");
  expect(readFileSync(join(dir, DESCRIBED), "utf8")).toBe(description);
  expect(readFileSync(join(dir, "data", ".smithable", "notice.txt"), "utf8")).toContain(message);
});

test("an app kept from its first draft at a pause comes in as it is, and Studio says it was not corrected (T7319)", async () => {
  const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
  const dir = tempDir("smithable-kept-draft-");
  mkdirSync(join(dir, "node_modules"));
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementation(async (beside, _io, _starter, options = {}) => {
    options.onPaused?.(paused, true);
    mkdirSync(join(beside, "src", "db"), { recursive: true });
    writeFileSync(join(beside, "src", "db", "index.ts"), "");
    writeFileSync(join(beside, "smithable.yml"), "The described app");
    return 0;
  });
  const io = { out: () => {}, err: () => {} };
  expect(await replaceProject(dir, io, { describe: description })).toBe(0);
  expect(create).toHaveBeenCalledOnce();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The described app");
  expect(readFileSync(join(dir, "data", ".smithable", "notice.txt"), "utf8")).toBe(
    `${keptDraftText(paused)}\n`,
  );
  // The words were used: they do not go back into Smith's box.
  expect(existsSync(join(dir, DESCRIBED))).toBe(false);
});

test("a paused durable website build reports the pause without making a starter", async () => {
  const paused = { reason: "shared", until: "2027-01-02T00:00:00Z" } as const;
  const message = pausedText(paused, { firstBuild: true });
  const dir = tempDir("smithable-durable-paused-");
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "smithable.yml"), "The waiting app");
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementationOnce(async (_beside, io, _starter, options = {}) => {
    options.onPaused?.(paused);
    io.err(`${message}\n`);
    return 1;
  });
  const err = vi.fn();
  const arrive = vi.fn();
  expect(
    await replaceProject(dir, { out: () => {}, err }, { describe: description }, undefined, {
      arrive,
    }),
  ).toBe(1);
  expect(create).toHaveBeenCalledOnce();
  expect(arrive).not.toHaveBeenCalled();
  expect(err).toHaveBeenCalledExactlyOnceWith(`${message}\n`);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The waiting app");
});

test("a making cut off too often ends in the booking starter, with no draft tried", async () => {
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementation(async (dir, _io, _starter, options = {}) => {
    if (!options.starterOnly) throw new Error("a draft was tried");
    mkdirSync(join(dir, "src", "db"), { recursive: true });
    writeFileSync(join(dir, "src", "db", "index.ts"), "");
    writeFileSync(join(dir, "smithable.yml"), "The starter");
    return 0;
  });
  const dir = tempDir("smithable-fallback-cut-");
  mkdirSync(join(dir, "node_modules"));
  const told: (string | undefined)[] = [];
  const code = await replaceProject(
    dir,
    { out: () => {}, err: () => {} },
    { describe: description, interrupted: true },
    (_stage, _draft, _assumptions, instead) => {
      if (instead) told.push(instead);
    },
  );
  expect(code).toBe(0);
  expect(told).toEqual([
    "Your description could not be used this time: making the app was interrupted twice. The booking starter is made instead.",
  ]);
  // A draft that threw would be caught and end in the starter too: none was asked for at all.
  expect(vi.mocked(create).mock.calls.map(([, , , options]) => options?.starterOnly)).toEqual([
    "Making the app was interrupted twice",
  ]);
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toBe("The starter");
  expect(readFileSync(join(dir, DESCRIBED), "utf8")).toBe(description);
});

test("the starter for a booking description is the booking one", () => {
  expect(describedStarter(description)).toBe("booking");
});

test("the reason is named only from the fixed sentences", () => {
  expect(draftFailure("No model is available under the AI policy.")).toBe(
    "no AI model is available",
  );
  for (const said of [
    "This AI allowance (€5.00) is used up.",
    "The account model allowance is used up.",
    "The provider allowance cannot admit this call.",
  ])
    expect(draftFailure(said)).toBe("the AI allowance is used up");
  expect(draftFailure("Large (some-model) sent nothing for 2 minutes and was stopped.")).toBe(
    "the AI model did not answer in time",
  );
  // A description's own words about an allowance are no reason.
  expect(draftFailure("Unknown field allowance in the model Leave allowance.")).toBe(
    "the AI model did not produce a working app from it",
  );
});

test("with no model set up the page says so, and the words are kept", async () => {
  const told: (string | undefined)[] = [];
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementation(async (dir, io) => {
    mkdirSync(join(dir, "src", "db"), { recursive: true });
    writeFileSync(join(dir, "src", "db", "index.ts"), "");
    io.out("No model is set up, so this is the booking starter unchanged, not your app.\n");
    // Said before the starter is built, not once it is there (T4951).
    expect(told).toHaveLength(1);
    return 0;
  });
  const dir = tempDir("smithable-fallback-none-");
  mkdirSync(join(dir, "node_modules"));
  const code = await replaceProject(
    dir,
    { out: () => {}, err: () => {} },
    { describe: description },
    (_stage, _draft, _assumptions, instead) => {
      if (instead) told.push(instead);
    },
  );
  expect(code).toBe(0);
  expect(told).toEqual([
    "Your description could not be used this time: no AI model is set up. The booking starter is made instead.",
  ]);
  expect(readFileSync(join(dir, DESCRIBED), "utf8")).toBe(description);
  expect(readFileSync(join(dir, "data", ".smithable", "notice.txt"), "utf8")).toContain(
    "Your words are in Smith's box, to send again or change.",
  );
});

test("the starter made instead gets what was answered, and says what it closed (T4951)", async () => {
  const closed = {
    part: "visitors" as const,
    question: "Who may read the Item records without signing in?",
    chosen: "Nobody: kept private until you choose to show them.",
    options: [],
  };
  const said: unknown[] = [];
  vi.mocked(create).mockReset();
  vi.mocked(create).mockImplementation(async (dir, _io, _starter, options = {}) => {
    if (!options.starterOnly) return 1;
    options.onDraft?.({}, [closed]);
    mkdirSync(join(dir, "src", "db"), { recursive: true });
    writeFileSync(join(dir, "src", "db", "index.ts"), "");
    return 0;
  });
  const dir = tempDir("smithable-fallback-answers-");
  mkdirSync(join(dir, "node_modules"));
  const to = { describe: description, answers: "No, nothing" };
  const watch = (_stage: unknown, _draft: unknown, assumptions?: unknown[]) => {
    said.push(...(assumptions ?? []));
  };
  expect(await replaceProject(dir, { out: () => {}, err: () => {} }, to, watch)).toBe(0);
  expect(said).toEqual([closed]);
  expect(vi.mocked(create).mock.lastCall?.[3]).toMatchObject(to);
});

test("the draft is told who sends the form the description names", async () => {
  vi.mocked(create).mockReset();
  vi.mocked(create).mockResolvedValue(1);
  const dir = tempDir("smithable-senders-told-");
  mkdirSync(join(dir, "node_modules"));
  const to = { describe: description, teamSendsForm: true };
  await replaceProject(dir, { out: () => {}, err: () => {} }, to);
  expect(vi.mocked(create).mock.calls[0]?.[3]).toMatchObject(to);
});
