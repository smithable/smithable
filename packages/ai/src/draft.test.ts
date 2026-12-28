import { describe, expect, test } from "vitest";
import {
  checkSpecFiles,
  choiceWithoutBang,
  closesBookings,
  closestStarter,
  draftProject,
  quoteTexts,
  REFERENCE,
  type SpecFiles,
} from "./draft.js";
import { draftProjectByOperations } from "./draft-operations.js";
import type { Provider } from "./provider.js";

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

function scripted(answers: SpecFiles[], name = "frontier"): Provider & { prompts: string[] } {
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
    expect(system).toContain("Keep the starter's theme");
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
