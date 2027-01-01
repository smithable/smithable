import { type Assumption, describedWith, type Provider } from "@smithable/ai";
import { expect, test, vi } from "vitest";
import { create, openQuestions } from "./new.js";
import { missingAssumption, photosAssumption, textOnlyAssumption } from "./new-promises.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";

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
// Only the draft and what is said of it: the build after it needs installed packages.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

const files = STARTERS.painter as Record<string, string>;
const asked = "A painter's site with photos of our jobs, our contact details and a contact form.";

test("a first build with everything it promises says nothing", () => {
  expect(missingAssumption(files, asked)).toBeUndefined();
  expect(photosAssumption(files, asked, [{ model: "Job" }])).toBeUndefined();
});

test("what is missing is named, and only what can be built is offered", () => {
  const bare = {
    ...files,
    "smithable.auth.yml": files["smithable.auth.yml"]?.replace("create: [Enquiry]", "create: []"),
    "smithable.content.yml": files["smithable.content.yml"]?.replace(
      /^ {2}(address|phone|email): .*\n/gm,
      "",
    ),
  };
  expect(missingAssumption(bare, asked)).toEqual({
    part: "app",
    question: "Is anything missing from what this app says it has?",
    chosen:
      "A first version without your contact details (there is a place for them, and I need your phone number or email address) and a form for visitors to write to you.",
    options: ["Add a form for visitors to write to you"],
  });
});

test("a form no page has is said by the record's name, whatever the description says", () => {
  const front = files["smithable.yml"] as string;
  const without = {
    ...files,
    "smithable.yml": front.replace(/^ +contact: \{ (?:form|keep): Enquiry \}.*\n/gm, ""),
  };
  expect(without["smithable.yml"]).not.toBe(front);
  const said = (text: string) => missingAssumption(without, text);
  expect(said("A painter's site for our team.")).toMatchObject({
    chosen: "A first version without a form where visitors can add an enquiry.",
    options: ["Add a form where visitors can add an enquiry"],
  });
  // Promised too, it is one form, said once.
  expect(said("A painter's site with a contact form.")?.chosen).toBe(
    "A first version without a form where visitors can add an enquiry.",
  );
});

test("photos with a place and none to show are said, by the records they belong to", () => {
  expect(photosAssumption(files, asked, [])?.chosen).toBe(
    "There are no photos yet in Jobs, only a place for your own.",
  );
});

test("new --describe says what its first version lacks, after the model had its round", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const operations = [
    { op: "setApp", args: { name: "Fairweather", description: "A roofing firm's work." } },
    { op: "addModel", args: { model: "Project", fields: { name: "string!", photos: "pictures" } } },
    { op: "addPage", args: { page: "projects", model: "Project" } },
    { op: "addLandingPage", args: { page: "home" } },
    { op: "setPublic", args: { pages: ["home", "projects"], read: ["Project"] } },
  ];
  const asked: string[] = [];
  calls.complete.mockImplementation(async ({ user }: { user: string }) => {
    asked.push(user);
    const answer = user.includes("The app is valid")
      ? { operations: [] }
      : { operations, starter: "records", questions: [] };
    return { text: JSON.stringify(answer), model: "fixture", inputTokens: 1, outputTokens: 1 };
  });
  const told: string[] = [];
  let shown: Assumption[] = [];
  try {
    await create(
      `${tempDir("smithable-promises-")}/app`,
      { out: (t) => told.push(t), err: (t) => told.push(t) },
      undefined,
      {
        // With our own question answered yes, as Studio folds it in: else it is kept private (T4951).
        describe: describedWith(
          "A public website for a roofing firm. Visitors see our projects with photos and our contact details, and send an enquiry.",
          [
            {
              question: "Should people see anything without signing in?",
              answer: "Yes, they can look",
            },
          ],
        ),
        yes: true,
        unattended: true,
        installed: true,
        sampleData: false,
        onDraft: (_, assumptions) => {
          shown = assumptions ?? [];
        },
      },
    );
  } finally {
    vi.unstubAllEnvs();
  }
  expect(asked.filter((a) => a.includes("Promised, and not in the app"))).toHaveLength(1);
  const missing =
    "A first version without your contact details and a form for visitors to write to you.";
  const photos = "There are no photos yet in Projects, only a place for your own.";
  // In Studio, Smith's first answer; on the command line, in what is printed.
  expect(shown.map((a) => a.chosen)).toEqual(expect.arrayContaining([missing, photos]));
  expect(told.join("")).toContain(missing);
  expect(told.join("")).toContain(photos);
});

test("a form only on a page that is then kept private is put on one that stays open", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const enquiry = { project: "Project", name: "string!", email: "email!", message: "text!" };
  const operations = [
    { op: "setApp", args: { name: "Fairweather", description: "A roofing firm's work." } },
    { op: "addModel", args: { model: "Project", fields: { name: "string!", about: "text" } } },
    { op: "addModel", args: { model: "Enquiry", fields: enquiry } },
    { op: "addPage", args: { page: "projects", model: "Project" } },
    { op: "addPage", args: { page: "enquiries", model: "Enquiry" } },
    { op: "addLandingPage", args: { page: "home" } },
    { op: "addSection", args: { page: "home", section: "contact" } },
    { op: "setHeroButtons", args: { page: "home", buttonSection: "contact" } },
    { op: "setContact", args: { page: "projects", keep: "Enquiry" } },
    {
      op: "setPublic",
      args: { pages: ["home", "projects"], read: ["Project"], create: ["Enquiry"] },
    },
  ];
  const asked: string[] = [];
  calls.complete.mockImplementation(async ({ user }: { user: string }) => {
    asked.push(user);
    const answer = user.includes("The app is valid") ? { operations: [] } : { operations };
    return { text: JSON.stringify(answer), model: "fixture", inputTokens: 1, outputTokens: 1 };
  });
  let made: Record<string, string> = {};
  let shown: Assumption[] = [];
  try {
    await create(`${tempDir("smithable-form-")}/app`, { out: () => {}, err: () => {} }, "records", {
      describe: "A roofing firm's site. Visitors see our projects and send an enquiry.",
      yes: true,
      installed: true,
      sampleData: false,
      onDraft: (drafted, assumptions) => {
        made = drafted;
        shown = assumptions ?? [];
      },
    });
  } finally {
    vi.unstubAllEnvs();
  }
  const said = shown.map((a) => a.chosen).join("\n");
  // The draft's own check saw the projects page open, with the form on it.
  expect(asked.join()).not.toContain("not in the app: a form");
  expect(made["smithable.auth.yml"]).toMatch(/pages: ?\[ ?home ?\]/);
  expect(made["smithable.auth.yml"]).not.toContain("read: [");
  expect(made["smithable.yml"]).toMatch(/contact:\n +form: Enquiry/);
  expect(said).toContain(
    "The form on the home page: it adds an enquiry, which visitors cannot read",
  );
  expect(said).not.toContain("A first version without a form");
});

test("a form the model read as the team's own to send is not said to be missing", async () => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const describe = "Visitors read our news and our new drivers can fill in the feedback form.";
  const operations = [
    { op: "setApp", args: { name: "Hikers", description: "A hiking club's news." } },
    { op: "addModel", args: { model: "Post", fields: { name: "string!", about: "text" } } },
    { op: "addPage", args: { page: "posts", model: "Post" } },
    { op: "addLandingPage", args: { page: "home" } },
    { op: "setPublic", args: { pages: ["home", "posts"], read: ["Post"] } },
  ];
  let side = "team";
  calls.complete.mockImplementation(async ({ system }: { system: string }) => {
    const answer = system.includes('"senders"')
      ? { starter: "records", senders: [{ who: "our new drivers", side }], questions: [] }
      : { operations };
    return { text: JSON.stringify(answer), model: "fixture", inputTokens: 1, outputTokens: 1 };
  });
  const said = async (options: Parameters<typeof create>[3], starter?: string) => {
    let shown: Assumption[] = [];
    const io = { out: () => {}, err: () => {} };
    await create(`${tempDir("smithable-senders-")}/app`, io, starter, {
      describe,
      installed: true,
      sampleData: false,
      onDraft: (_, assumptions) => {
        shown = assumptions ?? [];
      },
      ...options,
    });
    return shown.map((a) => a.chosen).join(" ");
  };
  const missing = "a form for visitors to write to you";
  try {
    expect(await said({ yes: true, unattended: true })).not.toContain(missing);
    // Studio reads the description first, and the draft is told.
    const { teamSendsForm } = await openQuestions(describe, undefined, ".");
    expect(teamSendsForm).toBe(true);
    expect(await said({ yes: true, teamSendsForm }, "records")).not.toContain(missing);
    // Not read, or read as anybody else's: as the words alone read.
    expect(await said({ yes: true }, "records")).toContain(missing);
    side = "outside";
    expect(await said({ yes: true, unattended: true })).toContain(missing);
    expect(await openQuestions(describe, undefined, ".")).not.toHaveProperty("teamSendsForm");
  } finally {
    vi.unstubAllEnvs();
  }
});

test("what a page tells of and the app has no place for is named, a true service too (T5398)", () => {
  const shop = (items: string) => ({
    "smithable.yml": `smithable: 0.1
app: { name: Shop }
models:
  Message:
    fields: { name: text, email: email, body: text }
pages:
  home: { route: /, landing: { hero: , features: , contact: { form: Message } } }
  messages: { crud: Message }
`,
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\npublic: { pages: [home], create: [Message] }\n",
    "smithable.content.yml": `smithableContent: 0.1
pages:
  home:
    hero: { title: Flavours and cakes }
    features: { title: Our flavours, items: [${items}] }
`,
  });
  const said = (items: string) => textOnlyAssumption(shop(items))?.chosen;
  const enquiry = "{ title: Product enquiries, text: Ask us with the contact form. }";
  expect(said(enquiry)).toBeUndefined();
  expect(
    said(
      `{ title: Flavours, text: Browse them all. }, { title: Cake gallery, text: Look at the cakes. }, ${enquiry}`,
    ),
  ).toBe(
    "They tell of “Flavours” and “Cake gallery”. The app has no page for them: they are text only.",
  );
  expect(said("{ title: Payroll, text: Every month. }")).toBe(
    "They tell of “Payroll”. The app has no page for it: it is text only.",
  );
  // The same item once the app has a place for it, by the page's name or its title.
  const files = shop("{ title: Cake gallery, text: Look at the cakes. }");
  const page = (id: string) =>
    files["smithable.yml"].replace(
      "  messages:",
      `  ${id}: { route: /x, landing: { gallery: } }\n  messages:`,
    );
  expect(textOnlyAssumption({ ...files, "smithable.yml": page("pictures") })).toBeUndefined();
  expect(textOnlyAssumption({ ...files, "smithable.yml": page("cakes") })).toBeUndefined();
});
