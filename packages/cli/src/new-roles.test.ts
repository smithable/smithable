import {
  actionAccess,
  modelAccess,
  pageAccess,
  readAccess,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { describe, expect, test } from "vitest";
import {
  type AccessChoice,
  draftOffers,
  keptOwn,
  keptPrivate,
  SHARED_ANSWER,
} from "./new-access.js";
import { publicReading, settledRoles } from "./new-roles.js";

type Files = Record<string, string>;
const parsed = (files: Files) => {
  const { ir } = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  const { auth, diagnostics } = validateAuth(
    { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
    ir,
  );
  if (!ir || !auth || diagnostics.some((d) => d.severity === "error"))
    throw Error(`not valid: ${diagnostics.map((d) => d.message).join(" ")}`);
  return { ir, auth, codes: diagnostics.map((d) => d.code) };
};

/** A draft through the closing steps of a first build, in new.ts's order. */
function build(spec: string, rules: string, description = "", answered?: AccessChoice) {
  const drafted = { "smithable.yml": spec, "smithable.auth.yml": rules };
  const kept = keptPrivate(drafted, description).files;
  const own = keptOwn(kept, description, undefined, answered);
  const roles = settledRoles(own.files, publicReading(drafted), answered, own.assumption);
  const offers = draftOffers(roles.files);
  expect([own.refused, roles.refused, offers.refused]).toEqual([undefined, undefined, undefined]);
  const app = parsed(offers.files);
  return {
    ...app,
    files: offers.files,
    closed: roles.closed,
    sharing: roles.sharing,
    grants: (role: string) => app.auth.roles.find((r) => r.name === role)?.grants,
    opens: (role: string) =>
      app.ir.pages.filter((p) => pageAccess(p, app.auth).roles.includes(role)).map((p) => p.id),
    said: [...roles.assumptions, ...offers.assumptions].map((a) => `${a.question} ${a.chosen}`),
    options: roles.assumptions.flatMap((a) => a.options),
  };
}

const auth = (roles: string, rest: string, join = "") => `smithableAuth: 0.1
signIn: { providers: [email]${join} }
defaultAccess: private
roles:
  admin: all
${roles}
${rest}`;
const INVITED = ", selfSignUp: false";
const CREW = "    create: [Boat]\n    write: [Boat]\n    delete: [Boat]";
const boats = `smithable: 0.1
app: { name: Blue Bay }
models:
  Boat: { fields: { name: string!, price: money! } }
pages:
  home: { route: /, landing: { hero: } }
  boats: { crud: Boat }
`;
const team = `${boats}  team: { users: manage }\n`;
const bays = "A public boat hire site for Blue Bay. Staff update the fleet.";

// The drafts the fault was seen in, their access as the model wrote it and their models cut down.
describe("the drafts whose staff could not see what they may change", () => {
  test("a bakery: staff beside members see the loaves, and nobody else does", () => {
    const app = build(
      team.replaceAll("Boat", "Loaf").replace("boats:", "loaves:"),
      auth(
        `  member: { description: "Signed in: sees the loaves." }\n  staff:\n    pages: [loaves]\n${CREW.replaceAll("Boat", "Loaf")}`,
        "defaultRole: member\nadmins: [owner@example.com]\npublic: { pages: [home, loaves], read: [Loaf] }\n",
        INVITED,
      ),
      "A public site for Rye House bakery. Staff manage the loaves.",
    );
    expect(app.grants("staff")).toMatchObject({ read: ["Loaf"], write: ["Loaf"] });
    expect(app.codes).not.toContain("write-without-read");
    expect(app.said).toContain(
      "May staff see everyone's Loaf records? Yes: staff may change or delete them, so they see them too.",
    );
    expect(app.auth.public.read).toEqual([]);
    expect(modelAccess(app.ir.models[0] as never, app.auth).read.roles).toEqual(["admin", "staff"]);
    // The member's page is asked about, never guessed.
    expect(app.opens("member")).toEqual(["home"]);
    expect(app.said.some((s) => s.startsWith("Which pages can member open? None yet"))).toBe(true);
  });

  test("boat hire, invited staff only: they get back the list that visitors could read", () => {
    const app = build(
      team,
      auth(
        `  staff:\n${CREW}`,
        "defaultRole: staff\nadmins: [owner@example.com]\npublic: { pages: [home, boats], read: [Boat] }\n",
        INVITED,
      ),
      bays,
    );
    expect(app.grants("staff")).toMatchObject({ read: ["Boat"], write: ["Boat"] });
    expect(app.opens("staff")).toEqual(["home", "boats"]);
    expect(app.closed).toBeUndefined();
  });

  test("boat hire, anyone may sign up as staff: they join by invitation, and it is asked", () => {
    const app = build(
      boats,
      auth(
        `  staff:\n    pages: [boats]\n${CREW}`,
        "defaultRole: staff\npublic: { pages: [home, boats], read: [Boat] }\n",
      ),
      bays,
    );
    expect(app.auth.signIn).toMatchObject({ selfSignUp: false });
    expect(app.ir.pages.some((p) => p.pattern.kind === "users")).toBe(true);
    expect(app.grants("staff")).toMatchObject({ read: ["Boat"], write: ["Boat"] });
    expect(app.said).toContain(
      "Who may join as staff? Only people you invite, since staff may change or delete everyone's Boat records.",
    );
    expect(app.options).toContain("Anyone who signs up may join as staff");
    expect(app.closed).toBe(true);
  });

  const library = `smithable: 0.1
app: { name: Tool library }
models:
  Tool: { fields: { name: string! } }
  Loan: { fields: { tool: Tool!, status: out | back } }
actions:
  giveBack: { on: Loan, set: { status: back } }
pages:
  home: { route: /, landing: { hero: } }
  tools: { crud: Tool }
  loans: { crud: Loan }
  team: { users: manage }
`;
  const neighbours = (grants: string) =>
    auth(
      `  member: { pages: all, create: all, ${grants} }`,
      "admins: [owner@example.com]\npublic: { pages: [home, tools], read: [Tool] }\n",
      INVITED,
    ).replace("defaultAccess: private", "defaultAccess: shared");
  const lend = "A tool library where neighbors lend each other tools.";

  test("a tool library: neighbours neither see nor change each other's loans, their own they do", () => {
    const app = build(library, neighbours("write: [Loan], actions: all"), lend);
    const [, loan] = app.ir.models;
    const [action] = app.ir.actions;
    if (!loan || !action) throw Error("missing");
    const may = modelAccess(loan, app.auth);
    expect(may.read).toMatchObject({ roles: ["admin"], owner: true });
    expect(may.write).toMatchObject({ roles: ["admin"], owner: true });
    // Nor by the action's grant alone; each person still gives back their own, which
    // "actions: none" would stop.
    expect(actionAccess(action, app.auth, app.ir.models)).toEqual({
      public: false,
      roles: ["admin"],
      owner: true,
    });
    expect(app.files["smithable.auth.yml"]).not.toContain("actions: none");
    expect(app.grants("member")).toEqual({ pages: "all", create: "all" });
    expect(app.sharing?.chosen).toMatch(
      / So member may change and delete only their own Loan records\. You can give it back under Who can\.$/,
    );
    // The answer that opens them names what comes back: what the draft had granted, no more.
    expect(app.sharing?.options).toEqual([
      `${SHARED_ANSWER}, and member may change Loan and run giveBack for everyone`,
    ]);
    expect(app.sharing?.options[0]).not.toContain("delete");
  });

  test("answered that everyone sees all, the draft's grants stay as they were", () => {
    const rules = neighbours("write: [Loan], actions: all");
    const app = build(library, rules, lend, "shared");
    expect(app.auth.defaultAccess).toBe("shared");
    expect(app.grants("member")).toMatchObject({ write: ["Loan"], actions: "all" });
  });

  test("a record read with the one it belongs to is not taken for unseen", () => {
    const desk = `smithable: 0.1
app: { name: Desk }
models:
  Ticket: { fields: { title: string!, agent: User! }, ownedBy: agent }
  Reply: { fields: { ticket: Ticket!, body: text! }, ownedBy: ticket }
pages:
  tickets: { crud: Ticket }
  team: { users: manage }
`;
    const rules = auth(
      "  agent: { pages: all, read: [Ticket], write: [Ticket, Reply] }",
      "admins: [owner@example.com]\n",
      INVITED,
    );
    expect(build(desk, rules).grants("agent")).toMatchObject({ write: ["Ticket", "Reply"] });
  });
});

test("a role that may change every kind sees every kind; the default role is never given all", () => {
  const rules = (roles: string) =>
    auth(roles, "admins: [owner@example.com]\npublic: { pages: [boats], read: [Boat] }\n", INVITED);
  const staff = build(team, rules("  staff: { write: all }\n  member: {}\ndefaultRole: member"));
  expect(staff.grants("staff")).toMatchObject({ read: "all" });
  const only = build(
    team.replace("pages:", "  Hire: { fields: { boat: Boat! } }\npages:"),
    rules("  staff: { write: all }"),
  );
  // Kinds added later are not opened to everyone who signs in.
  expect(only.grants("staff")).toMatchObject({ read: ["Boat"], write: ["Boat"] });
});

test("per role, as the person answered, the grants stay as they were told", () => {
  const rules = auth(
    `  staff:\n${CREW}`,
    "admins: [owner@example.com]\npublic: { pages: [home] }\n",
    INVITED,
  );
  const app = build(team, rules, "", "roles");
  expect(app.sharing?.chosen).toContain(
    "staff may change every Boat record but reads only their own",
  );
  expect(app.grants("staff")).toMatchObject({ write: ["Boat"], delete: ["Boat"] });
});

test("a button for records a role does not see is taken from it, and told (T7335)", () => {
  const spec = team
    .replace("name: string!", "name: string!, stage: new | done")
    .replace("pages:", "actions:\n  finish: { on: Boat, set: { stage: done } }\npages:");
  const rules = (staff: string) =>
    auth(
      `  staff: { ${staff} }\n  member: { pages: [boats], create: [Boat] }`,
      "defaultRole: member\nadmins: [owner@example.com]\n",
      INVITED,
    );
  const app = build(spec, rules("pages: all, actions: [finish]"));
  expect(app.grants("staff")).toEqual({ pages: "all" });
  expect(app.auth.roles.some((r) => r.actionsNone)).toBe(false);
  expect(app.said).toContain(
    "What may staff not do yet? staff may not run finish for everyone, since they do not see those records. You can give it back under Who can.",
  );
  // Seen, it stays.
  const sees = build(spec, rules("pages: all, read: [Boat], actions: [finish]"));
  expect(sees.grants("staff")).toMatchObject({ actions: ["finish"] });
});

test("an app whose roles see what they change keeps its files, byte for byte", () => {
  const rules = auth(
    "  staff: { pages: all, read: [Boat], write: [Boat] }\n  member: { create: [Boat] }",
    "defaultRole: member\npublic: { pages: [home] }\n",
  );
  const files = { "smithable.yml": boats, "smithable.auth.yml": rules };
  const result = settledRoles(files, []);
  expect(result.files).toBe(files);
  expect(result.assumptions).toEqual([]);
});

// The whole rule, over what a draft may write for the role everyone who signs in has.
test("after the closing, that role reads and changes only what the draft had shown to visitors", () => {
  const spec = `smithable: 0.1
app: { name: Two }
models:
  Boat: { fields: { name: string!, stage: new | done } }
  Hire: { fields: { day: date!, stage: new | done } }
actions:
  finish: { on: Boat, set: { stage: done } }
  close: { on: Hire, set: { stage: done } }
pages:
  boats: { crud: Boat }
  hires: { crud: Hire }
  team: { users: manage }
`;
  const grants = [
    "",
    "actions: all",
    "write: [Boat]",
    "write: [Boat], actions: [close]",
    "delete: [Hire], actions: [finish]",
    "write: all, delete: [Boat], actions: all",
  ];
  let closings = 0;
  for (const access of ["private", "shared"])
    for (const open of ["", "read: [Boat]", "read: [{ Hire: { where: { stage: done } } }]"])
      for (const join of ["", INVITED])
        for (const list of grants)
          for (const answered of [undefined, "own"] as const) {
            // Answered, the closing is the same whatever visitors read: one of them will do.
            if (answered && !(access === "shared" && open === "read: [Boat]")) continue;
            const rules = auth(
              `  staff: { ${list} }`,
              `admins: [owner@example.com]\npublic: { pages: [boats, hires]${open ? `, ${open}` : ""} }\n`,
              join,
            ).replace("defaultAccess: private", `defaultAccess: ${access}`);
            const label = [access, open, join, list, answered].join(" / ");
            const app = build(spec, rules, "Our neighbors hire boats.", answered);
            expect(app.auth.defaultAccess, label).toBe("private");
            expect(app.auth.public.read, label).toEqual([]);
            closings += access === "shared" || open ? 1 : 0;
            // Their own records' buttons stay theirs.
            expect(
              app.auth.roles.some((r) => r.actionsNone),
              label,
            ).toBe(false);
            const invited = app.auth.signIn !== "none" && !app.auth.signIn.selfSignUp;
            for (const model of app.ir.models) {
              const may = modelAccess(model, app.auth);
              const action = app.ir.actions.find((a) => !a.custom && a.on === model.name);
              const runs = action && actionAccess(action, app.auth, app.ir.models).roles;
              const does = [...may.write.roles, ...may.delete.roles, ...(runs ?? [])];
              const sees = readAccess(model, app.ir.models, app.auth).roles.includes("staff");
              const shown = open === "read: [Boat]" && model.name === "Boat" && !answered;
              // Seen only what visitors were shown, by those invited; changed only what is seen.
              if (sees) expect(shown && invited, `${label}: sees ${model.name}`).toBe(true);
              else expect(does, `${label}: changes ${model.name}`).not.toContain("staff");
            }
            // Nobody signs up to change everyone's records.
            if (!invited)
              expect(
                app.ir.models.flatMap((m) => modelAccess(m, app.auth).write.roles),
                label,
              ).not.toContain("staff");
          }
  expect(closings).toBe(72);
});
