import { applyOperations, explainAccess, readProject } from "@smithable/core";
import { describe, expect, test, vi } from "vitest";
import {
  checkSpecFiles,
  choiceWithoutBang,
  closesBookings,
  closestStarter,
  draftProject,
  offerTransitions,
  quoteTexts,
  REFERENCE,
  type SpecFiles,
  toProject,
} from "./draft.js";
import { BLANK, draftProjectByOperations } from "./draft-operations.js";
import { cleanBusinessSubject } from "./draft-subject.js";
import { PausedError, type Provider } from "./provider.js";

const load = (example: string): SpecFiles => {
  const all = import.meta.glob("../../../examples/*/smithable*.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  });
  return Object.fromEntries(
    Object.entries(all)
      .filter(([path]) => path.includes(`/examples/${example}/`))
      .map(([path, text]) => [path.split("/").at(-1) as string, text]),
  );
};
const starters = {
  crm: load("crm"),
  booking: load("booking"),
  invoicing: load("invoicing"),
  records: load("records"),
};

function scripted(answers: unknown[], name = "frontier"): Provider & { prompts: string[] } {
  const prompts: string[] = [];
  return {
    name,
    tier: name === "frontier" ? "frontier" : "smithable",
    location: "eu",
    price: { input: 1, output: 3 },
    prompts,
    async complete({ user }) {
      prompts.push(user);
      return {
        text: JSON.stringify(answers.shift()),
        model: name,
        inputTokens: 9000,
        outputTokens: 2500,
      };
    },
  };
}

describe("starting from a sentence", () => {
  test.each(["files", "operations"] as const)(
    "%s drafts carry an optional English business label outside the spec files",
    async (format) => {
      for (const [value, expected] of [
        [" Boat  Hire ", "boat hire"],
        ["café", "café"],
        ["Cafe\u0301", "café"],
        ["İce cream", undefined],
        ["boat-hire", undefined],
        ["boat\nhire", undefined],
        ["dog grooming salon", "dog grooming salon"],
        ["car repair shop", "car repair shop"],
        ["best boat hire today", undefined],
        ["x".repeat(33), undefined],
        [12, undefined],
        [undefined, undefined],
      ]) {
        const answer =
          format === "files"
            ? starters.booking
            : {
                operations: [
                  { op: "setApp", args: { name: "Båtturer" } },
                  { op: "addModel", args: { model: "Trip", fields: { title: "string!" } } },
                  { op: "addPage", args: { page: "trips", model: "Trip" } },
                ],
              };
        const provider = scripted([{ ...answer, businessSubject: value }]);
        const options = {
          description: "Boka våra båtturer",
          language: "sv" as const,
          providers: [provider],
        };
        const draft =
          format === "files"
            ? await draftProject({ ...options, starter: starters.booking })
            : await draftProjectByOperations({ ...options, repairs: 0 });
        if (draft.kind !== "draft") throw Error(draft.message);
        expect(draft.businessSubject).toBe(expected);
        expect(cleanBusinessSubject(draft.businessSubject)).toBe(expected);
        expect(Object.values(draft.files).join("\n")).not.toContain("businessSubject");
        expect(provider.prompts).toHaveLength(1);
        expect(provider.prompts[0]).toMatch(/texts are in Swedish[\s\S]*"bageri" is "bakery"/);
      }
    },
  );

  test.each(["files", "operations", "vote3"] as const)(
    "%s drafts stop on the first building pause without falling back",
    async (style) => {
      const paused = { reason: "day", until: "2027-01-02T00:00:00Z" } as const;
      const complete = vi.fn().mockRejectedValue(new PausedError(paused));
      const fallback = scripted([], "smithable");
      const providers = [fallback, { ...scripted([]), complete }];
      const description = "A booking app";
      const outcome =
        style === "files"
          ? await draftProject({ description, providers, starter: starters.booking })
          : await draftProjectByOperations({
              description,
              providers,
              ...(style === "vote3" ? { harness: style } : {}),
            });
      expect(outcome).toMatchObject({ kind: "failed", paused });
      expect(complete).toHaveBeenCalledOnce();
      expect(fallback.prompts).toEqual([]);
    },
  );

  test("a file draft retries ambiguous string separators before validating its files", async () => {
    const text = JSON.stringify(starters.booking).replace(/,(?="smithable\.)/, " ");
    expect(() => JSON.parse(text)).toThrow();
    let calls = 0;
    const provider: Provider = {
      ...scripted([]),
      async complete() {
        calls++;
        return {
          text: calls === 1 ? text : JSON.stringify(starters.booking),
          model: "fake",
          inputTokens: 1,
          outputTokens: 1,
        };
      },
    };
    const draft = await draftProject({
      description: "A booking app",
      starter: starters.booking,
      providers: [provider],
    });
    expect(draft.kind).toBe("draft");
    expect(calls).toBe(2);
    expect(draft.usage).toHaveLength(2);
  });

  test("the closest starter is chosen without a model", () => {
    expect(
      closestStarter("A booking site for a yoga studio with classes and instructors", starters),
    ).toBe("booking");
    expect(closestStarter("Invoices for freelancers and their clients", starters)).toBe(
      "invoicing",
    );
    expect(closestStarter("Our sales team tracks customers and orders", starters)).toBe("crm");
    // Nothing in common with any starter: the neutral one.
    expect(closestStarter("Ett register över våra hundar", starters)).toBe("records");
  });

  test("the strongest allowed model adapts the starter; errors go back once, exactly", async () => {
    const booking = starters.booking;
    const broken = {
      ...booking,
      "smithable.yml": booking["smithable.yml"]?.replace("crud: Session", "crud: Sesion") ?? "",
    };
    const fixed = {
      ...booking,
      "smithable.yml": booking["smithable.yml"]?.replace("Stillwater Yoga", "Lotus Pilates") ?? "",
    };
    const weak = scripted([], "smithable");
    const strong = scripted([broken, fixed]);
    const draft = await draftProject({
      description: "A booking site for a pilates studio",
      starter: booking,
      providers: [weak, strong],
    });
    expect(draft.kind).toBe("draft");
    expect(draft.kind === "draft" && draft.files["smithable.yml"]).toContain("name: Lotus Pilates");
    expect(weak.prompts).toHaveLength(0);
    expect(strong.prompts[0]).toContain("Description: A booking site for a pilates studio");
    expect(strong.prompts[1]).toMatch(/smithable\.yml:\d+:\d+ {2}error {2}.*Sesion/);
    expect(strong.prompts[1]).toContain("Your draft:\nsmithable.yml:");
    expect(draft.usage.map((u) => u.cost)).toEqual([0.0165, 0.0165]);
  });

  test("an unquoted text with a colon is quoted without asking the model again", async () => {
    const booking = starters.booking;
    const slip = {
      ...booking,
      "smithable.yml":
        booking["smithable.yml"]?.replace(
          "Class schedule and online booking",
          "Classes: schedule and booking",
        ) ?? "",
    };
    const model = scripted([slip]);
    const draft = await draftProject({ description: "Yoga", starter: booking, providers: [model] });
    expect(draft.kind).toBe("draft");
    expect(draft.kind === "draft" && draft.files["smithable.yml"]).toContain(
      '"Classes: schedule and booking',
    );
    expect(model.prompts).toHaveLength(1);
  });

  test("mistakes only in presentation drop that file rather than the app", async () => {
    const booking = starters.booking;
    const slip = { ...booking, "smithable.ux.yml": "smithable: 0.1\ntheme:\n  preset: default\n" };
    const model = scripted([slip]);
    const draft = await draftProject({ description: "Yoga", starter: booking, providers: [model] });
    expect(draft.kind).toBe("draft");
    expect(draft.kind === "draft" && draft.files["smithable.ux.yml"]).toBeUndefined();
    expect(draft.kind === "draft" && draft.files["smithable.yml"]).toBe(booking["smithable.yml"]);
    expect(model.prompts).toHaveLength(1);
  });

  test('a choice\'s stray "!" is removed; other lines stay', () => {
    expect(choiceWithoutBang("      unit: g | kg | pieces!\n      name: string!\n")).toBe(
      "      unit: g | kg | pieces\n      name: string!\n",
    );
  });

  test("a drafted booking with a deadline says it closes its owner's changes too", () => {
    const barbers = load("barbers")["smithable.yml"] as string;
    expect(closesBookings(barbers)).toBe(barbers);
    const unsaid = barbers.replace(/ +closesChanges: true.*\n/, "");
    expect(unsaid).not.toBe(barbers);
    expect(closesBookings(unsaid)).toMatch(/cancelUntil: 12h.*\n +closesChanges: true\n/);
    const off = unsaid.replace(/( +)cancelUntil: 12h.*\n/, "$&$1closesChanges: false\n");
    expect(closesBookings(off)).toBe(off);
  });

  test("drafted places with a deadline say it too, not where the reference is locked", () => {
    const booking = load("booking")["smithable.yml"] as string;
    expect(closesBookings(booking)).toBe(booking);
    const unsaid = booking.replace(/ +closesChanges: true.*\n/, "");
    expect(unsaid).not.toBe(booking);
    expect(closesBookings(unsaid)).toMatch(/cancelUntil: session.*\n +closesChanges: true\n/);
    const ultra = load("ultra")["smithable.yml"] as string;
    expect(ultra).toMatch(/cancelUntil: 24 hours before session\.startsAt\n(?! +closesChanges)/);
    expect(closesBookings(ultra)).toMatch(
      /cancelUntil: 24 hours before session\.startsAt\n(?! +closesChanges)/,
    );
  });

  test("quoting leaves quoted, flow and block values alone", () => {
    const yaml =
      'a: "x: y"\nb: { c: d }\ne: |\n  f: g\n- h: i: j\nk: plain  # note: kept\nl: m: n # o';
    expect(quoteTexts(yaml)).toBe(
      'a: "x: y"\nb: { c: d }\ne: |\n  f: g\n- h: "i: j"\nk: plain  # note: kept\nl: "m: n" # o',
    );
  });

  test("the reference in the instructions is valid", () => {
    expect(checkSpecFiles(REFERENCE)).toEqual([]);
  });

  test("the starters themselves are valid drafts", () => {
    for (const files of Object.values(starters)) expect(checkSpecFiles(files)).toEqual([]);
  });
});

test("both draft formats share gallery guidance, the neutral starter and an explicit override", async () => {
  const description = "Zyxwvu";
  const name = closestStarter(description, starters);
  expect(name).toBe("records");
  const files = starters.records;
  const systems: string[] = [];
  function capture(answer: unknown): Provider {
    return {
      ...scripted([]),
      async complete({ system }) {
        systems.push(system);
        return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
      },
    };
  }
  await draftProject({ description, starter: files, providers: [capture(files)] });
  const operations = [
    { op: "setApp", args: { name: "Things" } },
    { op: "addModel", args: { model: "Thing", fields: { title: "string!" } } },
    { op: "addPage", args: { page: "things", model: "Thing" } },
  ];
  const draft = (
    opts: { fromWebsite?: boolean; starter?: { name: string; files: SpecFiles } },
    steps: { op: string; args: Record<string, unknown> }[] = operations,
  ) =>
    draftProjectByOperations({
      description,
      providers: [capture({ operations: steps })],
      repairs: 0,
      ...opts,
    });
  const starter = { name, files };
  const result = await draft({ starter });
  if (result.kind !== "draft") throw Error(result.message);
  expect(result.operations?.[0]).toEqual({ op: "setTheme", args: { preset: "minimal" } });
  expect(result.files["smithable.ux.yml"]).toContain("preset: minimal");
  for (const system of systems) {
    expect(system).toContain("Choose a theme that suits the app and any requested look.");
    expect(system).toContain("stillwater: Warm paper");
    expect(system).toContain("setTheme area (booking, trades,");
  }
  const changed = await draft({ starter }, [
    ...operations,
    { op: "setTheme", args: { preset: "arcade" } },
  ]);
  if (changed.kind !== "draft") throw Error(changed.message);
  expect(changed.files["smithable.ux.yml"]).toContain("preset: arcade");
  expect(changed.operations?.filter((s) => s.op === "setTheme")).toHaveLength(2);
  expect((await draft({ starter }, [])).kind).toBe("failed");
  for (const opts of [{}, { starter, fromWebsite: true }]) {
    const plain = await draft(opts);
    expect(plain.kind).toBe("draft");
    expect(plain.operations?.some((s) => s.op === "setTheme")).toBe(false);
  }
  expect(systems.at(-1)).not.toContain("stillwater: Warm paper");
  await draftProject({
    description,
    starter: files,
    fromWebsite: true,
    providers: [capture(files)],
  });
  expect(systems.at(-1)).not.toContain("stillwater: Warm paper");
});

const enquiries = `smithable: 0.1
app: { name: Enquiries }
models:
  Enquiry:
    fields:
      subject: string!
      stage: { type: new | contacted | won, by: app }
      due: date
actions:
  contact: { on: Enquiry, when: { stage: new }, set: { stage: contacted } }
  win: { on: Enquiry, when: { stage: contacted }, set: { stage: won } }
`;
const inbox = "pages:\n  inbox: { crud: Enquiry }\n";
const auth = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { member: { pages: all, create: all } }
public: { create: [Enquiry] }
`;

test("a file draft offers missing transitions once, with the original owner and state checks", async () => {
  const starter = { "smithable.yml": enquiries + inbox, "smithable.auth.yml": auth };
  const draft = await draftProject({
    description: "Enquiries",
    starter,
    providers: [scripted([starter])],
  });
  if (draft.kind !== "draft") throw Error(draft.message);
  const files = toProject(draft.files);
  const project = readProject({ spec: files.spec, auth: files.auth });
  const { ir, auth: access } = project;
  if (!ir || !access) throw Error("Invalid draft");
  expect(files.auth).toBe(auth);
  expect(ir.pages[0]?.actions).toEqual(["contact", "win"]);
  expect(offerTransitions(files, [])).toBe(files);
  const action = { kind: "action", action: "contact" } as const;
  const owner = { as: "member", record: "own" } as const;
  expect(
    explainAccess(ir, access, { ...owner, values: { stage: "new" } }, action, "run").verdict,
  ).toBe("allowed");
  expect(
    explainAccess(ir, access, { ...owner, values: { stage: "won" } }, action, "run").verdict,
  ).toBe("denied");
  expect(explainAccess(ir, access, { values: { stage: "new" } }, action, "run").verdict).toBe(
    "denied",
  );
});

test("an action drafted before its page is offered by a replayable operation", async () => {
  const operations = [
    { op: "setApp", args: { name: "Enquiries" } },
    {
      op: "addModel",
      args: { model: "Enquiry", fields: { subject: "string!", stage: "new | contacted" } },
    },
    { op: "setFieldRules", args: { model: "Enquiry", field: "stage", by: "app" } },
    { op: "addAction", args: { action: "contact", on: "Enquiry", set: { stage: "contacted" } } },
    { op: "addPage", args: { page: "inbox", model: "Enquiry" } },
  ];
  const draft = await draftProjectByOperations({
    description: "Enquiries",
    providers: [scripted([{ operations }])],
    repairs: 0,
  });
  if (draft.kind !== "draft") throw Error(draft.message);
  expect(draft.operations?.at(-1)).toEqual({
    op: "editSpec",
    args: { path: ["pages", "inbox", "actions"], value: ["contact"] },
  });
  const replay = applyOperations(toProject(BLANK), draft.operations ?? []);
  expect(replay.ok && replay.files.spec).toBe(draft.files["smithable.yml"]);
});

test("unplaced transitions warn in the project without guessing or replacing a page's choices", () => {
  for (const [pages, hint, count] of [
    ["", "Add a crud page for Enquiry", 2],
    [`${inbox}  other: { crud: Enquiry }\n`, "inbox, other", 2],
    ["pages: { inbox: { crud: Enquiry, actions: [] } }", "pages.inbox.actions", 2],
    ["pages: { inbox: { crud: Enquiry, actions: [win] } }", "pages.inbox.actions", 1],
    ["pages: { inbox: { crud: Enquiry, actions: [win, contact] } }", "", 0],
  ] as const) {
    const files = { spec: enquiries + pages, auth };
    expect(offerTransitions(files, [])).toBe(files);
    const warnings = readProject(files)
      .files.flatMap((f) => f.diagnostics)
      .filter((d) => d.code === "unplaced-transition");
    expect(warnings).toHaveLength(count);
    if (count)
      expect(warnings[0]).toMatchObject({
        file: "smithable.yml",
        line: 10,
        severity: "warning",
        message: expect.stringContaining("contact"),
        hint: expect.stringContaining(hint),
      });
    // Custom page code may run the action, which the spec cannot say: each hint tells where to look.
    for (const { hint: said, message } of warnings)
      expect(said).toContain(
        `, unless a page of your own already runs it: look for ${message.match(/"\w+"/)?.[0]} in src/custom/ first.`,
      );
  }
});

test("timers, the API and an assistant allowed to make changes can run actions without buttons", () => {
  for (const [extra, access] of [
    [
      "timers: { follow: { on: Enquiry, at: due, run: contact } }\n",
      "api: { models: all, actions: [win] }\n",
    ],
    ["", "api: { models: all, actions: all }\n"],
    ["", "assistant: { for: signed-in, may: change }\n"],
  ] as const) {
    const files = { spec: enquiries + inbox + extra, auth: auth + access };
    const project = readProject({ spec: files.spec, auth: files.auth });
    expect(
      project.files
        .flatMap((f) => f.diagnostics)
        .filter((d) => d.severity === "error" || d.code === "unplaced-transition"),
    ).toEqual([]);
    expect(offerTransitions(files, [])).toBe(files);
  }
});

test("a first build leaves custom actions, copies, extra writes and outgoing effects alone", () => {
  const spec = `${enquiries}  process: { custom: true }
  duplicate: { on: Enquiry, copy: { stage: new } }
  rewrite: { on: Enquiry, set: { stage: won, subject: done } }
  choose: { on: Enquiry, set: { stage: } }
${inbox}`;
  for (const when of ["contact", "Enquiry changed"]) {
    const files = {
      spec: `${spec}outgoing: { notice: { when: ${when}, to: mail, recipient: admin } }\n`,
      auth,
    };
    const result = readProject({ spec: offerTransitions(files, []).spec, auth });
    expect(result.ir?.pages[0]?.actions).toEqual(when === "contact" ? ["win"] : undefined);
    expect(
      result.files[0]?.diagnostics.some(
        (d) => d.code === "unplaced-transition" && d.message.includes('"contact"'),
      ),
    ).toBe(true);
  }
});

test("a draft leaves a status that controls publication to the author", () => {
  const files = {
    spec: enquiries + inbox,
    auth: auth.replace("create: [Enquiry]", "read: [{ Enquiry: { where: { stage: won } } }]"),
  };
  expect(readProject(files).auth?.public.readWhere.Enquiry).toEqual({ stage: "won" });
  expect(offerTransitions(files, [])).toBe(files);
});

test("a transition can publish through a computed flag or select records for scheduled messages", () => {
  const spec =
    enquiries.replace("due: date", 'due: date\n      live: bool = (stage = "contacted")') + inbox;
  for (const files of [
    {
      spec,
      auth: auth.replace("create: [Enquiry]", "read: [{ Enquiry: { where: { live: true } } }]"),
    },
    {
      spec: `${spec}timers: { follow: { on: Enquiry, at: due } }
outgoing: { nudge: { when: follow, where: { stage: contacted }, to: mail, recipient: admin } }
`,
      auth,
    },
    {
      spec: `${spec}timers: { weekly: { every: week, at: "08:00" } }
outgoing:
  digest:
    when: weekly
    to: mail
    recipient: admin
    list: { model: Enquiry, columns: [subject], where: { stage: contacted } }
`,
      auth,
    },
  ]) {
    const diagnostics = readProject(files).files.flatMap((f) => f.diagnostics);
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    expect(diagnostics.filter((d) => d.code === "unplaced-transition")).toHaveLength(2);
    expect(offerTransitions(files, [])).toBe(files);
  }
});

test("a draft without sign-in leaves record buttons to the author", () => {
  const spec = enquiries + inbox;
  for (const files of [{ spec }, { spec, auth: "smithableAuth: 0.1\nsignIn: none\n" }]) {
    expect(offerTransitions(files, [])).toBe(files);
  }
});
