import { describe, expect, test } from "vitest";
import { actionAccess, importOffer, modelAccess, pageAccess } from "./access.js";
import type { AuthIR } from "./auth.js";
import { apiOffers, validateAuth } from "./auth.js";
import type { ActionIR, SpecIR, StandardActionIR } from "./ir.js";
import { validateSpec } from "./spec.js";

const examples = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function load(spec: string, auth: string) {
  const roles = validateAuth({ path: "smithable.auth.yml", text: auth }).auth?.roles.map(
    (r) => r.name,
  );
  const result = validateSpec({ path: "smithable.yml", text: spec }, roles ? { roles } : {});
  return { ...result, auth: validateAuth({ path: "smithable.auth.yml", text: auth }, result.ir) };
}

const SPEC = `smithable: 0.1
app: { name: X }
models:
  Customer:
    fields: { name: string!, email: email, manager: User }
  Note:
    fields: { text: string }
pages:
  customers: { crud: Customer }
  notes: { crud: Note }
`;

const codes = (auth: string, spec = SPEC) =>
  load(spec, auth).auth.diagnostics.map((d) => `${d.severity} ${d.code}`);

describe("the examples", () => {
  test.each(["crm", "booking", "invoicing"])("%s is valid with its auth file", (name) => {
    const { ir, diagnostics, auth } = load(
      examples[`../../../examples/${name}/smithable.yml`] as string,
      examples[`../../../examples/${name}/smithable.auth.yml`] as string,
    );
    expect(diagnostics.filter((d) => d.severity !== "note")).toEqual([]);
    // A starter's administrator and domains are samples on domains nobody has: `smithable new` replaces them.
    expect(
      auth.diagnostics.filter((d) => d.code !== "example-admin" && d.code !== "example-domain"),
    ).toEqual([]);
    expect(ir && auth.auth).toBeTruthy();
    expect(auth.auth).toMatchSnapshot();
  });

  test("every example's roles can be given, and the stages of its records are the app's", () => {
    const names = Object.keys(examples)
      .filter((path) => path.endsWith("/smithable.auth.yml"))
      .map((path) => path.split("/").at(-2) as string);
    expect(names.length).toBeGreaterThan(10);
    const file = (name: string, part: string) =>
      examples[`../../../examples/${name}/smithable${part}.yml`] as string;
    const told = names.flatMap((name) =>
      load(file(name, ""), file(name, ".auth"))
        .auth.diagnostics.filter(
          (d) => d.code === "role-never-given" || d.code === "public-create-stage",
        )
        .map((d) => `${name}: ${d.message}`),
    );
    expect(told).toEqual([]);
    // Declining a kiosk order still asks for the reason, which no form does.
    const decline = load(file("kiosk", ""), file("kiosk", ".auth")).ir?.actions.find(
      (x) => x.name === "decline",
    ) as StandardActionIR;
    expect(decline.set).toContainEqual({ field: "reason", asked: true });
  });

  test("every role of an example opens its privacy page", () => {
    const shut = Object.keys(examples)
      .filter((path) => path.endsWith("/smithable.auth.yml"))
      .flatMap((path) => {
        const { ir, auth } = load(
          examples[path.replace(".auth.yml", ".yml")] as string,
          examples[path] as string,
        );
        if (!ir || !auth.auth || auth.auth.signIn === "none") return [];
        const roles = auth.auth.roles.map((r) => r.name);
        return ir.pages
          .filter((page) => page.pattern.kind === "legal")
          .flatMap((page) => {
            const open = pageAccess(page, auth.auth as AuthIR).roles;
            return roles
              .filter((role) => !open.includes(role))
              .map((role) => `${path.split("/").at(-2)}: ${role}`);
          });
      });
    expect(shut).toEqual([]);
  });

  test.each([
    ["crm", ["admin", "sales"], false],
    ["support", ["admin", "agent"], true],
  ])(
    "%s's privacy page opens to every role and only to the intended visitors",
    (name, roles, visitors) => {
      const { ir, auth } = load(
        examples[`../../../examples/${name}/smithable.yml`] as string,
        examples[`../../../examples/${name}/smithable.auth.yml`] as string,
      );
      const page = ir?.pages.find((p) => p.id === "privacy");
      expect(page && auth.auth && pageAccess(page, auth.auth)).toEqual({
        public: visitors,
        roles,
        owner: false,
      });
    },
  );

  test("CRM: sales edit anyone's customers and orders, delete their own, and only admins merge", () => {
    const { ir, auth } = load(
      examples["../../../examples/crm/smithable.yml"] as string,
      examples["../../../examples/crm/smithable.auth.yml"] as string,
    );
    const a = auth.auth as NonNullable<typeof auth.auth>;
    const customer = modelAccess((ir as SpecIR).models[0] as SpecIR["models"][0], a);
    expect(customer).toEqual({
      read: { public: false, roles: ["admin", "sales"], owner: false },
      create: { public: false, roles: ["admin", "sales"], owner: false },
      write: { public: false, roles: ["admin", "sales"], owner: true },
      delete: { public: false, roles: ["admin"], owner: true },
    });
    // A custom action is run by the roles whose "actions" grant names it: here nobody but admins.
    const merge = (ir as SpecIR).actions[0] as SpecIR["actions"][0];
    expect(actionAccess(merge, a).roles).toEqual(["admin"]);
    // A standard action follows the model's write access.
    const models = (ir as SpecIR).models;
    const archive: StandardActionIR = {
      name: "archive",
      custom: false,
      input: [],
      on: "Customer",
      set: [],
    };
    expect(actionAccess(archive, a, models)).toEqual(customer.write);
    const order = { ...archive, on: "Order" };
    expect(actionAccess(order, a, models)).toEqual(
      modelAccess(models.find((m) => m.name === "Order") as SpecIR["models"][0], a).write,
    );
  });

  test("Import by rule: the roles that may add a booking and read everyone's; the key either way (T1688)", () => {
    const spec = examples["../../../examples/booking/smithable.yml"] as string;
    const auth = examples["../../../examples/booking/smithable.auth.yml"] as string;
    const offer = (text: string, page: string) => {
      const { ir, auth: a } = load(text, auth);
      const p = (ir as SpecIR).pages.find((x) => x.id === page) as SpecIR["pages"][0];
      const model = (ir as SpecIR).models.find((m) => m.name === "Booking") as SpecIR["models"][0];
      return importOffer(p, model, a.auth);
    };
    // A member may add a booking but reads only their own: no Import on My bookings; staff do
    // not open that page, so only the administrator. The staff's own list is theirs.
    expect(offer(spec, "my-bookings")).toEqual({ roles: ["admin"], byRule: true });
    expect(offer(spec, "bookings")).toEqual({ roles: ["admin", "staff"], byRule: true });
    const keyed = (value: string) =>
      spec
        .split(
          "  my-bookings:                        # a member's own bookings (private access)\n    crud: Booking\n",
        )
        .join(`  my-bookings:\n    crud: Booking\n    ${value}\n`);
    expect(offer(keyed("import: true"), "my-bookings")).toEqual({ all: true, byRule: false });
    expect(offer(keyed("import: false"), "my-bookings")).toEqual({ roles: [], byRule: false });
    expect(offer(keyed("mine: true"), "my-bookings")).toEqual({ roles: [], byRule: true });
    // A public read of every booking is everyone's to a member too; the staff's list stays theirs,
    // since a member does not open it.
    const everyones = auth.split("    - Session\n").join("    - Session\n    - Booking\n");
    const open = (page: string) => {
      const { ir, auth: a } = load(spec, everyones);
      const p = (ir as SpecIR).pages.find((x) => x.id === page) as SpecIR["pages"][0];
      const model = (ir as SpecIR).models.find((m) => m.name === "Booking") as SpecIR["models"][0];
      return importOffer(p, model, a.auth);
    };
    expect(open("my-bookings")).toEqual({ roles: ["admin", "member"], byRule: true });
    expect(open("bookings")).toEqual({ roles: ["admin", "staff"], byRule: true });
    // Without sign-in nothing is anyone's own: everyone who may add one.
    const { ir } = load(spec, auth);
    const p = (ir as SpecIR).pages.find((x) => x.id === "bookings") as SpecIR["pages"][0];
    const m = (ir as SpecIR).models.find((x) => x.name === "Booking") as SpecIR["models"][0];
    expect(importOffer(p, m, undefined)).toEqual({ all: true, byRule: true });
  });

  test("booking: the schedule is public; members see only their own records", () => {
    const { ir, auth } = load(
      examples["../../../examples/booking/smithable.yml"] as string,
      examples["../../../examples/booking/smithable.auth.yml"] as string,
    );
    const a = auth.auth as NonNullable<typeof auth.auth>;
    const spec = ir as SpecIR;
    const session = spec.models.find((m) => m.name === "Session") as SpecIR["models"][0];
    expect(modelAccess(session, a)).toEqual({
      read: { public: true, roles: ["admin", "staff"], owner: true },
      create: { public: false, roles: ["admin", "staff"], owner: false },
      write: { public: false, roles: ["admin", "staff"], owner: true },
      delete: { public: false, roles: ["admin"], owner: true },
    });
    const pages = Object.fromEntries(spec.pages.map((p) => [p.id, pageAccess(p, a)]));
    // The public schedule is a calendar; the list of sessions is the staff's.
    expect(pages.schedule).toEqual({
      public: true,
      roles: ["admin", "staff", "member"],
      owner: false,
    });
    expect(pages.sessions).toEqual({ public: false, roles: ["admin", "staff"], owner: false });
    expect(pages["class-types"]).toEqual({ public: false, roles: ["admin"], owner: false });
  });
});

describe("smithable.auth.yml", () => {
  test("defaults: Google, roles admin and member, member for new users", () => {
    const { auth } = load(
      SPEC,
      "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n",
    );
    expect(auth.auth).toEqual({
      signIn: { providers: ["google"], selfSignUp: true, changeOwnName: true },
      defaultAccess: "private",
      roles: [
        { name: "admin", grants: "all" },
        { name: "member", grants: {} },
      ],
      defaultRole: "member",
      admins: [],
      public: { pages: [], read: [], create: [], readWhere: {} },
    });
  });

  test("mistakes are reported with codes", () => {
    expect(codes("signIn: none\n")).toEqual(["error invalid-version"]);
    expect(
      codes(`smithableAuth: 0.1
signIn:
  providers: [google, github, twitter]
  allowedDomains: [acme]
roles: { admin: {}, sales: {}, support: {}, owner: {} }
admins: [boss]
public: { pages: [customer], read: [Customers], write: [Note] }
`),
    ).toEqual([
      "error missing-key",
      "error not-yet-supported",
      "error unknown-provider",
      "error invalid-domain",
      "error missing-key",
      "warning role-opens-nothing",
      "warning role-opens-nothing",
      "error invalid-name",
      "error invalid-email",
      "error unknown-page",
      "error unknown-model",
      "error not-yet-supported",
    ]);
  });

  test("two roles that differ only in capital letters are refused, admin's too", () => {
    const refused = (roles: string) =>
      validateAuth({
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles: { ${roles} }\ndefaultRole: reader\n`,
      })
        .diagnostics.filter((d) => d.severity === "error")
        .map((d) => `${d.code}: ${d.message}`);
    const say = (one: string, other: string) =>
      `duplicate-name: The roles "${one}" and "${other}" differ only in capital letters; give one of them another name.`;
    expect(refused("reader: {}, frontDesk: {}, desk: {}")).toEqual([]);
    expect(refused("reader: {}, frontDesk: {}, frontdesk: {}")).toEqual([
      say("frontDesk", "frontdesk"),
    ]);
    expect(refused("reader: {}, adMin: {}, admin: {}")).toEqual([say("admin", "adMin")]);
  });

  test("risky combinations are warnings, never silent changes", () => {
    expect(
      codes(
        "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { read: [Customer, Note] }\n",
      ),
    ).toEqual([
      "warning role-opens-nothing",
      "warning open-shared-access",
      "warning public-personal-data",
    ]);
  });

  test("a role nobody can be given is told of: only the users page gives one", () => {
    const with_ = (roles: string, rest = "", signIn = "providers: [email]") =>
      `smithableAuth: 0.1\nsignIn: { ${signIn} }\ndefaultAccess: private\nroles: { admin: all, ${roles} }\n${rest}admins: [owner@studio.ax]\n`;
    const two = "desk: { pages: all }, member: { pages: all }";
    const found = load(SPEC, with_(two, "defaultRole: member\n")).auth.diagnostics;
    expect(found.map((d) => [d.code, d.message])).toEqual([
      [
        "role-never-given",
        "Nobody can be given the role desk: new users get member, and no page changes a person's role.",
      ],
    ]);
    // Told by which role new users get, never by its name.
    expect(
      load(SPEC, with_(two, "defaultRole: desk\n")).auth.diagnostics.map((d) => d.message),
    ).toEqual([
      "Nobody can be given the role member: new users get desk, and no page changes a person's role.",
    ]);
    // Nothing to say: the default role alone, or a users page.
    expect(codes(with_("member: { pages: all }"))).toEqual([]);
    const team = `${SPEC}  team: { users: manage }\n`;
    expect(load(team, with_(two, "defaultRole: member\n")).auth.diagnostics).toEqual([]);
    // Without a default role that error is said, and nothing of what new users get.
    expect(codes(with_(two))).toEqual(["error missing-key"]);
    // Closed sign-up says the page is missing once, as an error.
    expect(
      codes(with_(two, "defaultRole: member\n", "providers: [email], selfSignUp: false")),
    ).toEqual(["error no-users-page"]);
  });

  describe("a formula that takes an address from another record", () => {
    const event = (formula: string, more = "") => `smithable: 0.1
app: { name: X }
models:
  Event:
    fields:
      name: string!
      signups: Signup[]
      shown: { type: string, formula: '${formula}' }
${more}  Signup:
    fields:
      event: Event!
      email: email!
      label: { type: string, formula: 'CONCAT("Mail ", email)' }
pages:
  events: { crud: Event }
`;
    const count = (formula: string) =>
      event(formula).replace("type: string, formula: 'COUNT", "type: int, formula: 'COUNT");
    const auth = (access: string) =>
      `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
roles: { admin: all, member: { pages: all, read: [Event] }, desk: { pages: all, read: all } }
defaultRole: member
admins: [owner@studio.ax]
${access}`;
    const said = (access: string, spec: string) => {
      const { diagnostics, auth: read } = load(spec, auth(access));
      expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      return read.diagnostics
        .filter((d) => d.code.endsWith("personal-data"))
        .map((d) => `${d.severity} ${d.code}: ${d.message}`);
    };
    const OPEN = "public: { pages: [events], read: [Event] }\n";

    test("to visitors: named with the field it comes from", () => {
      expect(said(OPEN, event("LAST(signups.email)"))).toEqual([
        "warning public-personal-data: Anyone on the internet can read Event, including personal data in shown (from Signup.email).",
      ]);
      expect(said(OPEN, count("COUNT(signups)"))).toEqual([]);
    });

    test.each([
      '"First: " & FIRST(signups.email)',
      'IF(COUNT(signups) > 0, LAST(signups.email), "")',
      'CONCAT("By ", LAST(signups.email))',
      "LAST(signups.label)",
    ])("it is followed through %s", (formula) => {
      expect(said(OPEN, event(formula))).toHaveLength(1);
    });

    test("a comparison with it shows nothing of it", () => {
      expect(
        said(OPEN, event('IF(LAST(signups.email) = "a@studio.ax", "Ours", "Theirs")')),
      ).toEqual([]);
    });

    test("through a computed field of the same record, and both are named", () => {
      const twice = event(
        "LAST(signups.email)",
        "      line: { type: string, formula: 'name & shown' }\n",
      );
      expect(said(OPEN, twice)[0]).toContain(
        "shown (from Signup.email), line (from Signup.email).",
      );
    });

    test("to a role that may not read the other record, and to no other", () => {
      expect(said("", event("LAST(signups.email)"))).toEqual([
        "warning computed-personal-data: Event.shown shows Signup.email to everyone who may read an Event, also to member, who may not read every Signup.",
      ]);
      expect(said("", count("COUNT(signups)"))).toEqual([]);
      // Whoever may read an event reads its signups when they are owned through it.
      const owned = event("LAST(signups.email)", "      host: User!\n")
        .replace("  Event:\n", "  Event:\n    ownedBy: host\n")
        .replace("  Signup:\n", "  Signup:\n    ownedBy: event\n");
      expect(said("", owned)).toEqual([]);
    });

    test("to who holds a key", () => {
      expect(said("api: { models: [Event] }\n", event("LAST(signups.email)"))).toContain(
        "warning api-personal-data: Anyone holding a key with a role that may read Event reads shown (from Signup.email).",
      );
    });
  });

  test("names left to administrators need a users page, where they give them", () => {
    const locked =
      "smithableAuth: 0.1\nsignIn: { providers: [google], changeOwnName: false }\ndefaultAccess: private\nroles: { admin: all, member: { pages: all } }\nadmins: [owner@studio.ax]\n";
    expect(codes(locked)).toEqual(["error no-users-page"]);
    const { auth } = load(`${SPEC}  team: { users: manage }\n`, locked);
    expect(auth.diagnostics).toEqual([]);
    expect(auth.auth?.signIn).toMatchObject({ selfSignUp: true, changeOwnName: false });
    expect(codes(locked.replace("changeOwnName: false", "changeOwnName: admins"))).toContain(
      "error expected-boolean",
    );
  });

  test("closed sign-up needs a users page, and a users page needs sign-in", () => {
    const team = `${SPEC}  team: { users: manage }\n`;
    const closed =
      "smithableAuth: 0.1\nsignIn: { providers: [google], selfSignUp: false }\ndefaultAccess: shared\nroles: { admin: all, member: { pages: all } }\nadmins: [owner@studio.ax]\n";
    expect(codes(closed)).toEqual(["error no-users-page"]);
    const { auth, ir } = load(team, closed);
    expect(auth.diagnostics).toEqual([]);
    expect(auth.auth?.signIn).toEqual({
      providers: ["google"],
      selfSignUp: false,
      changeOwnName: true,
    });
    const teamPage = ir?.pages.find((p) => p.id === "team");
    expect(teamPage && pageAccess(teamPage, auth.auth as AuthIR)).toEqual({
      public: false,
      roles: ["admin"],
      owner: false,
    });
    // The team page and the User field both need sign-in.
    expect(
      codes(
        "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [customers, notes, team] }\n",
        team,
      ),
    ).toEqual([
      "error no-sign-in",
      "error no-sign-in",
      // The two lists are open to visitors, who may read neither model.
      "warning public-page-closed-records",
      "warning public-page-closed-records",
    ]);
    expect(
      codes(
        "smithableAuth: 0.1\nsignIn: { providers: [google], selfSignUp: maybe }\ndefaultAccess: private\n",
      ),
    ).toEqual(["warning role-opens-nothing", "error expected-boolean"]);
  });

  test("without sign-in, users cannot be referred to and only public pages open", () => {
    expect(codes("smithableAuth: 0.1\nsignIn: none\npublic: { pages: [notes] }\n")).toEqual([
      "error no-sign-in",
      "warning unreachable-page",
      "warning public-page-closed-records",
    ]);
  });

  test("a role's grants name pages, models and actions that exist", () => {
    const { auth } = load(
      `${SPEC}actions:\n  archive: { on: Customer, set: { name: x } }\n`,
      `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: shared
roles:
  admin: all
  sales: { pages: [custmers], write: [Customr], actions: [archive, merge], read: [Note] }
  viewer: { description: Looks. }
defaultRole: sales
`,
    );
    expect(auth.diagnostics.map((d) => [d.severity, d.code, d.hint])).toEqual([
      [
        "warning",
        "open-shared-access",
        'Restrict sign-in with "allowedDomains" or "selfSignUp: false" under "signIn", or use "defaultAccess: private".',
      ],
      ["error", "unknown-page", 'Did you mean "customers"?'],
      ["error", "unknown-model", 'Did you mean "Customer"?'],
      ["error", "unknown-action", "The actions: archive."],
      [
        "warning",
        "read-with-shared",
        'Remove it, or use "defaultAccess: private" and grant reading to the roles that read everyone\'s records.',
      ],
      [
        "warning",
        "role-never-given",
        "Add a users page, where an administrator gives roles: smithable op addUsersPage.",
      ],
      [
        "warning",
        "role-opens-nothing",
        'Add "pages: all" (or a list of pages) under roles.viewer in smithable.auth.yml.',
      ],
    ]);
  });

  test("who may do what is not said in smithable.yml any more", () => {
    const spec = `${SPEC.replace("fields: { text: string }", "fields: { text: string }\n    access: { write: [admin] }")}  team: { users: manage, access: [admin] }
actions:
  merge: { custom: true, input: {}, allow: [admin] }
`;
    const { diagnostics } = load(
      spec,
      "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\n",
    );
    expect(diagnostics.map((d) => d.code)).toEqual(["moved-key", "moved-key", "moved-key"]);
    expect(diagnostics[0]?.message).toContain("roles.<role>.write: [Note]");
  });

  test("a role is all, or a block; administrators are always all", () => {
    const parsed = (roles: string) =>
      validateAuth({
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles:\n${roles}`,
      });
    expect(parsed("  admin: all\n  staff: all\n").auth?.roles).toEqual([
      { name: "admin", grants: "all" },
      { name: "staff", grants: "all" },
    ]);
    expect(
      parsed("  admin: { description: Runs it. }\n  staff: { pages: all, create: [Note] }\n").auth
        ?.roles,
    ).toEqual([
      { name: "admin", grants: "all", description: "Runs it." },
      { name: "staff", grants: { pages: "all", create: ["Note"] } },
    ]);
    expect(parsed("  admin: { pages: all }\n").diagnostics.map((d) => d.code)).toEqual([
      "invalid-key",
    ]);
    expect(parsed("  staff: some\n").diagnostics.map((d) => d.code)).toEqual(["invalid-value"]);
    expect(parsed("  staff: { write: Note }\n").diagnostics.map((d) => d.code)).toEqual([
      "expected-list",
    ]);
  });
});

test("a public page's contact form needs visitors to be allowed to add its records", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Message:
    fields: { name: string!, message: text! }
pages:
  home: { route: /, landing: { contact: { form: Message } } }
`,
  }).ir;
  const auth = (create: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: {} }\npublic: { pages: [home]${create} }\n`,
      },
      ir,
    ).diagnostics.map((d) => d.code);
  expect(auth("")).toContain("contact-form-closed");
  expect(auth(", create: [Message]")).not.toContain("contact-form-closed");
});

test("a public record page's contact block needs visitors to be allowed to add the copy it keeps", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Project:
    fields: { title: string! }
  Enquiry:
    fields: { name: string!, email: email!, message: text!, project: Project }
pages:
  projects: { crud: Project, contact: { to: owner, keep: Enquiry } }
`,
  }).ir;
  const auth = (create: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic: { pages: [projects], read: [Project]${create} }\n`,
      },
      ir,
    ).diagnostics.map((d) => d.code);
  expect(auth("")).toContain("contact-form-closed");
  expect(auth(", create: [Enquiry]")).not.toContain("contact-form-closed");
});

test("outgoing mail meets the access rules: a visitor-typed address is not mailed, a role must read the model", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: X }
models:
  Message:
    fields: { name: string!, email: email, message: text!, topic: Topic }
  Topic:
    fields:
      name: string!
      messages: Message[]
outgoing:
  thanks: { when: Message created, to: mail, recipient: email }
  told: { when: Message created, to: mail, recipient: staff }
  topicRenamed: { when: Topic changed, to: mail, recipient: messages.email }
`,
  }).ir;
  if (!ir) throw new Error("spec");
  const auth = (text: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: {}, staff: {} }\ndefaultRole: staff\n${text}`,
      },
      ir,
    ).diagnostics.map((d) => d.code);
  const withVisitors = auth("public: { create: [Message] }\n");
  // Typed on the record, and typed on each record of a list of them: both are warned about.
  expect(withVisitors.filter((c) => c === "visitor-typed-recipient")).toHaveLength(2);
  expect(withVisitors).toContain("recipient-cannot-read");
  expect(auth("")).not.toContain("visitor-typed-recipient");
  expect(auth("")).toContain("recipient-cannot-read");
});

test("a public page's shortcut to a page visitors cannot open is warned about", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Class:
    fields: { name: string! }
pages:
  home: { route: /, landing: { hero: { button: classes, shortcuts: [classes] } } }
  classes: { crud: Class }
`,
  }).ir;
  const auth = (pages: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: {} }\npublic: { pages: [${pages}], read: [Class] }\n`,
      },
      ir,
    ).diagnostics.map((d) => d.code);
  expect(auth("home")).toContain("shortcut-closed");
  expect(auth("home, classes")).not.toContain("shortcut-closed");
});

test("a public page of the viewer's own records is warned about: a visitor owns nothing", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Market }
models:
  Item:
    fields: { title: string! }
pages:
  items: { crud: Item }
  myItems: { crud: Item, mine: true }
`,
  }).ir;
  const codes = (pages: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: {} }\npublic: { pages: [${pages}], read: [Item] }\n`,
      },
      ir,
    ).diagnostics.map((d) => d.code);
  expect(codes("items, myItems")).toContain("mine-public");
  expect(codes("items")).not.toContain("mine-public");
});

test("a standard action is run by whoever may change the record: a role granted write, or the owner", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Booking:
    fields: { status: booked | canceled }
actions:
  cancel:
    on: Booking
    when: { status: booked }
    set: { status: canceled }
`,
  }).ir as SpecIR;
  const access = (roles: string) =>
    actionAccess(
      ir.actions[0] as SpecIR["actions"][0],
      validateAuth(
        {
          path: "smithable.auth.yml",
          text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles:\n${roles}defaultRole: member\n`,
        },
        ir,
      ).auth as AuthIR,
      ir.models,
    );
  // Members cancel their own bookings; staff anyone's; a guest none.
  expect(access("  admin: all\n  member: { create: [Booking] }\n  guest: {}\n")).toEqual({
    public: false,
    roles: ["admin"],
    owner: true,
  });
  expect(access("  admin: all\n  staff: { write: [Booking] }\n  member: {}\n").roles).toEqual([
    "admin",
    "staff",
  ]);
});

test("an administrator outside allowedDomains is warned about: nobody else from their domain may sign in", () => {
  const codes = (admins: string) =>
    validateAuth({
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email], allowedDomains: [acme.com] }\ndefaultAccess: shared\nadmins: [${admins}]\n`,
    }).diagnostics.map((d) => d.code);
  expect(codes("you@gmail.com")).toContain("admin-outside-domains");
  expect(codes("you@acme.com")).not.toContain("admin-outside-domains");
});

test("allowedDomains on a domain nobody has is warned about, instead of the admin being outside it", () => {
  const codes = (domains: string) =>
    validateAuth({
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\nsignIn: { providers: [email], allowedDomains: [${domains}] }\ndefaultAccess: shared\nadmins: [you@gmail.com]\n`,
    }).diagnostics.map((d) => d.code);
  expect(codes("acme.example")).toContain("example-domain");
  expect(codes("acme.example")).not.toContain("admin-outside-domains");
  expect(codes("acme.com")).toEqual(["admin-outside-domains"]);
  // A mixed list: the sample domain is to be removed; the real one still lets people in.
  const mixed = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [email], allowedDomains: [acme.example, mine.ax] }\ndefaultAccess: shared\nadmins: [you@mine.ax]\n",
  }).diagnostics;
  expect(mixed.map((d) => d.message)).toEqual([
    "acme.example in allowedDomains is a domain nobody has an account at: remove it.",
  ]);
});

test("an action that adds a related record needs the right to create one", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Status }
models:
  Incident:
    fields: { title: string!, status: open | resolved, updates: "Update[]" }
  Update:
    fields: { incident: Incident!, message: text! }
actions:
  resolve:
    on: Incident
    set: { status: resolved }
    add:
      Update: { message: Resolved. }
`,
  }).ir as SpecIR;
  const { auth } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all, staff: { write: [Incident], create: [Update] }, viewer: { write: [Incident] } }\ndefaultRole: staff\n",
    },
    ir,
  );
  // A viewer may change incidents but not add updates, so the action is staff's (and the owner's).
  expect(actionAccess(ir.actions[0] as SpecIR["actions"][0], auth as AuthIR, ir.models)).toEqual({
    public: false,
    roles: ["admin", "staff"],
    owner: true,
  });
});

test("a public page that shows records visitors may not read is warned about", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Tool library }
models:
  Tool:
    fields: { name: string! }
  Loan:
    fields: { tool: Tool! }
  Message:
    fields: { text: text! }
pages:
  home:
    route: /
    landing:
      hero:
      tools: { records: Tool }
      contact: { form: Message }
      footer:
  catalog: { crud: Tool }
  loans: { crud: Loan }
`,
  }).ir;
  const warnings = (rest: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\nroles: { admin: {} }\npublic: { ${rest} }\n`,
      },
      ir,
    ).diagnostics.filter((d) => d.code === "public-page-closed-records");
  // The landing page shows tools as cards: a visitor who may not read them sees none.
  const closed = warnings("pages: [home], create: [Message]");
  expect(closed).toHaveLength(1);
  expect(closed[0]?.message).toBe(
    "Visitors can open home, but may not read Tool, so the page shows them none: add it under public.read, or remove the section of home that shows it.",
  );
  // Readable, it is quiet; a contact form adds records and needs no reading.
  expect(warnings("pages: [home, catalog], read: [Tool], create: [Message]")).toEqual([]);
  // A page that is not public is not a visitor's business.
  expect(warnings("pages: [home], read: [Tool], create: [Message]")).toEqual([]);
  expect(warnings("pages: [home, loans], read: [Tool], create: [Message]")).toHaveLength(1);
});

test("a role for keys opens no page without a warning; write without read under private access is warned", () => {
  const api = "api: { models: [Note] }\n";
  const roles = (r: string, top = "") =>
    `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n${top}roles:\n  admin: all\n${r}`;
  // Granted on a model the API offers: used through keys, no page needed.
  expect(codes(roles("  bot: { create: [Note] }\n", api))).toEqual([]);
  // Granted nothing the API offers: still the warning.
  expect(codes(roles("  bot: { create: [Customer] }\n", api))).toEqual([
    "warning role-opens-nothing",
  ]);
  // No api block: the warning as before.
  expect(codes(roles("  bot: { create: [Customer] }\n"))).toEqual(["warning role-opens-nothing"]);
  // write on others' records the role cannot read.
  expect(codes(roles("  sales: { pages: all, write: [Customer] }\n"))).toEqual([
    "warning write-without-read",
  ]);
  expect(codes(roles("  sales: { pages: all, delete: all }\n"))).toEqual([
    "warning write-without-read",
  ]);
  // With read, or create alone, nothing.
  expect(codes(roles("  sales: { pages: all, read: [Customer], write: [Customer] }\n"))).toEqual(
    [],
  );
  expect(codes(roles("  sales: { pages: all, read: all, delete: all }\n"))).toEqual([]);
  expect(codes(roles("  sales: { pages: all, create: [Customer] }\n"))).toEqual([]);
});

test("a kind visitors read all of is not one a role cannot read", () => {
  const spec = `smithable: 0.1
app: { name: Boats }
models:
  Boat: { fields: { name: string!, ready: bool } }
  Hire: { fields: { day: date! } }
pages:
  boats: { crud: Boat }
`;
  const { ir } = validateSpec({ path: "smithable.yml", text: spec });
  const unread = (grant: string, read: string) =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: staff
roles:
  admin: all
  staff: { pages: all, ${grant} }
public: { pages: [boats], read: ${read} }
`,
      },
      ir,
    )
      .diagnostics.filter((d) => d.code === "write-without-read")
      .map((d) => d.message);
  expect(unread("write: [Boat], delete: [Boat]", "[Boat]")).toEqual([]);
  // Read in part, or another kind beside it, or every kind: still unseen.
  expect(unread("write: [Boat]", "[{ Boat: { where: { ready: true } } }]")).toHaveLength(1);
  expect(unread("write: [Boat, Hire]", "[Boat]")).toEqual([
    expect.stringMatching(/^staff may change others' Hire it cannot read/),
  ]);
  expect(unread("write: all", "[Boat]")).toHaveLength(1);
});

test("a standard action is run too by the roles whose actions grant names it, without write on its model", () => {
  const spec = `smithable: 0.1
app: { name: Gym }
models:
  Booking:
    fields:
      title: string!
      status: confirmed | canceled
actions:
  cancel: { on: Booking, set: { status: canceled } }
pages:
  bookings: { crud: Booking, actions: [cancel] }
`;
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const checked = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
roles:
  admin: all
  staff: { pages: all, read: [Booking], write: [Booking] }
  customer: { pages: all, actions: [cancel] }
  viewer: { pages: all, actions: all }
defaultRole: customer
`,
    },
    ir,
  );
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const auth = checked.auth as AuthIR;
  const cancel = ir.actions[0] as ActionIR;
  expect(actionAccess(cancel, auth, ir.models)).toEqual({
    public: false,
    roles: ["admin", "staff", "customer", "viewer"],
    owner: true,
  });
});

test("a role told about records visitors read only where a condition holds must read them itself (T803)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: X }
models:
  Post:
    fields: { title: string!, status: draft | published }
outgoing:
  told: { when: Post created, to: mail, recipient: staff }
`,
  }).ir;
  if (!ir) throw new Error("spec");
  const codes = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: private\nroles: { admin: {}, staff: {} }\ndefaultRole: staff\npublic:\n  read: [{ Post: { where: { status: published } } }]\n",
    },
    ir,
  ).diagnostics.map((d) => d.code);
  // Visitors read only published posts; staff are told of drafts too.
  expect(codes).toContain("recipient-cannot-read");
});

test("a copy action needs create on each list it copies, and a role with actions: none runs none (T803)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: X }
models:
  Invoice:
    fields:
      number: string
      lines: Line[]
  Line:
    fields: { text: string!, invoice: Invoice }
actions:
  duplicate:
    on: Invoice
    copy: { number: "" }
    with: [lines]
`,
  }).ir;
  if (!ir) throw new Error("spec");
  const access = (roles: string) => {
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  admin: {}\n${roles}`,
      },
      ir,
    ).auth;
    if (!auth) throw new Error("auth");
    return actionAccess(ir.actions.find((a) => a.name === "duplicate") as ActionIR, auth, ir.models)
      .roles;
  };
  // Clerk may add invoices but not their lines: copying would add lines all the same.
  expect(access("  clerk: { create: [Invoice] }\n")).toEqual(["admin"]);
  // A role that runs no action does not copy either.
  expect(access("  viewer: { create: [Invoice, Line], actions: none }\n")).toEqual(["admin"]);
  // One that may add both copies.
  expect(access("  clerk: { create: [Invoice, Line] }\n")).toEqual(["admin", "clerk"]);
});

test("public read with a mapping needs a real condition, and a kind is listed once (T803)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: X }\nmodels:\n  Post:\n    fields: { title: string!, status: draft | published }\n",
  }).ir;
  if (!ir) throw new Error("spec");
  const read = (list: string) => {
    const result = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic:\n  read:\n${list}`,
      },
      ir,
    );
    return {
      errors: result.diagnostics.filter((d) => d.severity === "error").map((d) => d.code),
      open: result.auth?.public.read ?? [],
    };
  };
  // A mapping without a condition, or with an empty one, would open every post.
  for (const list of ["    - Post: {}\n", "    - Post: { where: {} }\n"]) {
    const { errors, open } = read(list);
    expect(errors, list).toContain("missing-key");
    expect(open, list).toEqual([]);
  }
  // Listed twice, open and conditional: refused.
  expect(read("    - Post\n    - Post: { where: { status: published } }\n").errors).toContain(
    "duplicate-name",
  );
  // A real condition still reads, and keeps its condition.
  expect(read("    - Post: { where: { status: published } }\n")).toEqual({
    errors: [],
    open: ["Post"],
  });
  const kept = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {} }\npublic:\n  read:\n    - Post: { where: { status: published } }\n",
    },
    ir,
  ).auth;
  expect(kept?.public.readWhere).toEqual({ Post: { status: "published" } });
});

test("a users or review page is never public, whatever public.pages says (T803)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: X }
models:
  Item:
    fields:
      title: string!
      photos: pictures
    review: [photos]
pages:
  home: { route: /, landing: { hero: {} } }
  people:
    users: manage
  waiting:
    review: all
`,
  }).ir;
  if (!ir) throw new Error("spec");
  const result = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {}, member: { pages: all } }\ndefaultRole: member\npublic: { pages: [home, people, waiting] }\n",
    },
    ir,
  );
  const refused = result.diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => d.message)
    .join("\n");
  expect(refused).toMatch(/people is a users page/);
  expect(refused).toMatch(/waiting is a review page/);
  // And should an auth file get past the validator so (written by hand, read as it is),
  // the access rule still keeps them closed.
  const valid = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles: { admin: {}, member: { pages: all } }\ndefaultRole: member\npublic: { pages: [home] }\n",
    },
    ir,
  ).auth;
  if (!valid) throw new Error("auth");
  const opened = { ...valid, public: { ...valid.public, pages: ["home", "people", "waiting"] } };
  for (const id of ["people", "waiting"]) {
    const page = ir.pages.find((p) => p.id === id);
    if (!page) throw new Error(id);
    const allowed = pageAccess(page, opened);
    expect(allowed.public, id).toBe(false);
    expect(allowed.roles, id).not.toContain("member");
  }
});

test("what visitors add and nobody sees is warned about (T5349)", () => {
  const unseen = (
    more: { models?: string; pages?: string; rest?: string; auth?: string; signIn?: string } = {},
  ) => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Lessons }
models:
  Message:
    fields: { name: string!, email: email!, text: text!${more.models ? ", course: Course!" : ""} }
${more.models ?? ""}pages:
  home: { route: /, landing: { ${more.models ? "hero: {}" : "contact: { form: Message }"} } }
${more.pages ?? ""}${more.rest ?? ""}`,
    });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: ${more.signIn ?? "{ providers: [google] }"}\ndefaultAccess: shared\npublic: { pages: [home], create: [Message] }\n${more.auth ?? ""}`,
      },
      ir,
    ).diagnostics.filter((d) => d.code === "public-create-unseen");
  };
  const mail = (to: string) =>
    `outgoing:\n  told: { when: Message created, to: mail, recipient: ${to} }\n`;
  const course = '  Course:\n    fields: { title: string!, messages: "Message[]" }\n';
  const custom = 'queries:\n  hot: { custom: true, returns: "Message[]" }\n';
  const said = unseen();
  expect(said.map((d) => d.severity)).toEqual(["warning"]);
  expect(said[0]?.message).toContain("Visitors may add a Message, but the spec has no page");
  // The page to add is the administrators', not a list every member opens.
  expect(said[0]?.hint).toContain('"data: [Message]"');
  expect(said[0]?.hint).not.toContain("crud");
  // Without sign-in too, where no page could keep the messages from other visitors.
  const open = unseen({ signIn: "none" });
  expect(open).toHaveLength(1);
  expect(open[0]?.hint).toContain("turn on sign-in");
  // A receipt to the visitor's own address, a list no page shows, a number of them, the viewer's
  // own ones, a page of other code, and what a query or a program could read show nobody a message.
  for (const hidden of [
    { rest: mail("email") },
    { models: course },
    { pages: "  numbers: { dashboard: { sent: { count: Message } } }\n" },
    { pages: "  mine: { crud: Message, mine: true }\n" },
    { pages: "  prices: { custom: Prices }\n" },
    { rest: custom },
    { auth: "api: { models: [Message] }\n" },
  ])
    expect(unseen(hidden), JSON.stringify(hidden)).toHaveLength(1);
  // Shown by itself, on a dashboard, in a record's list or to administrators; or told of.
  for (const seen of [
    { pages: "  messages: { crud: Message }\n" },
    { pages: "  admin: { data: [Message] }\n" },
    { pages: "  start: { dashboard: { latest: { list: Message } } }\n" },
    { models: course, pages: "  courses: { crud: Course }\n" },
    { rest: mail("admin") },
  ])
    expect(unseen(seen), JSON.stringify(seen)).toEqual([]);
});

test("a message seen when sent in one place and lost in another is warned about (T5349)", () => {
  const unseen = (spec: {
    ask?: string;
    more?: string;
    project?: string;
    pages: string;
    rest?: string;
  }) => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Joinery }
models:
  Project:
    fields: { title: string!${spec.project ?? ""} }
  Ask:
    fields: { name: string!, email: email!, message: text!${spec.ask ?? ""} }
${spec.more ?? ""}pages:
${spec.pages}${spec.rest ?? ""}`,
    });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { pages: [home, projects], read: [Project], create: [Ask] }\n",
      },
      ir,
    ).diagnostics.filter((d) => d.code === "public-create-unseen").length;
  };
  const form = "  home: { route: /, landing: { contact: { form: Ask } } }\n";
  const home = "  home: { route: /, landing: { hero: {} } }\n";
  const block = (contact: string) => `  projects: { crud: Project, contact: { ${contact} } }\n`;
  const ask = ", project: Project";
  const project = ', asks: "Ask[]"';
  // The block's own mail, or the project's list of what it kept; not what the home page's form adds.
  expect(unseen({ ask, pages: home + block("to: owner, keep: Ask") })).toBe(0);
  expect(unseen({ ask, pages: form + block("to: owner, keep: Ask") })).toBe(1);
  expect(unseen({ ask, project, pages: home + block("keep: Ask") })).toBe(0);
  expect(unseen({ ask, project, pages: form + block("keep: Ask") })).toBe(1);
  expect(unseen({ ask, pages: home + block("keep: Ask") })).toBe(1);
  // What waits for review is files; a calendar and a due list leave out one without its date.
  const review = "  waiting: { review: all }\n";
  expect(
    unseen({ ask: ", photo: picture", more: "    review: [photo]\n", pages: form + review }),
  ).toBe(1);
  const calendar = "  days: { calendar: { model: Ask, starts: day } }\n";
  expect(unseen({ ask: ", day: date", pages: form + calendar })).toBe(1);
  expect(unseen({ ask: ", day: date!", pages: form + calendar })).toBe(0);
  // A records section shows them to those who open its page.
  const start = "  start: { sections: { latest: { records: Ask } } }\n";
  expect(unseen({ pages: form + start })).toBe(0);
  // A new one is told of to the team or a service; a change of it is not a new one.
  const told = (when: string, to: string) => `outgoing:\n  told: { when: ${when}, ${to} }\n`;
  expect(unseen({ pages: form, rest: told("Ask created", "to: desk") })).toBe(0);
  expect(unseen({ pages: form, rest: told("Ask changed", "to: desk") })).toBe(1);
});

test("a model visitors may add that no public form, page or API reaches is warned about (T2587)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Lessons }
models:
  Course:
    fields: { title: string! }
  Request:
    fields: { note: text! }
pages:
  courses: { crud: Course }
  requests: { crud: Request }
  home: { route: /, landing: { contact: { form: Request } } }
`,
  }).ir;
  expect(ir).toBeDefined();
  const codes = (pub: string, extra = "") =>
    validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\npublic: { ${pub}, read: [Course], create: [Request] }\n${extra}`,
      },
      ir,
    ).diagnostics.map((d) => d.code);
  expect(codes("pages: [courses]")).toContain("public-create-unreached");
  expect(codes("pages: [courses, home]")).not.toContain("public-create-unreached");
  expect(codes("pages: [courses, requests]")).not.toContain("public-create-unreached");
  expect(codes("pages: [courses]", "api: { models: [Request] }\n")).not.toContain(
    "public-create-unreached",
  );
});

test("an action that says who runs it is not offered to a key, by name or among all, and that is said", () => {
  const read = (action: string, api = "{ models: all, actions: all }") => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Works }
models:
  Request:
    fields: { title: string!, asker: User, decidedBy: User, state: open | approved }
pages:
  requests: { crud: Request, actions: [approve] }
actions:
  approve: { on: Request, ${action} }
`,
    });
    if (!ir) throw new Error(diagnostics.map((d) => d.message).join());
    const checked = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: shared
roles: { admin: all }
api: ${api}
`,
      },
      ir,
    );
    if (!checked.auth) throw new Error(checked.diagnostics.map((d) => d.message).join());
    return {
      offered: apiOffers(checked.auth, ir).actions,
      said: checked.diagnostics.filter((d) => d.code === "key-no-person").map((d) => d.message),
    };
  };
  const eyes = "when: { state: open, asker: not ME() }, set: { state: approved, decidedBy: ME() }";
  const said = (why: string) => [
    `"approve" is not offered to other programs: ${why}, so a person must run it, and a key is no person.`,
  ];
  const both = said('its "when" has asker: not ME(), and it puts ME() in decidedBy');
  expect(read(eyes)).toEqual({ offered: [], said: both });
  expect(read(eyes, "{ models: all, actions: [approve] }")).toEqual({ offered: [], said: both });
  expect(read("set: { decidedBy: ME() }")).toEqual({
    offered: [],
    said: said("it puts ME() in decidedBy"),
  });
  expect(read("when: { asker: ME() }, set: { state: approved }").offered).toEqual([]);
  // Never offered, nothing to say; naming no person, offered as before.
  expect(read(eyes, "{ models: all }")).toEqual({ offered: [], said: [] });
  expect(read("set: { state: approved }")).toEqual({ offered: ["approve"], said: [] });
});

test("a role given an action it can never complete, for whose record it is, is said (T5810)", () => {
  const warned = (action: string, grants: string, owner = "worker: User") => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Shifts }
models:
  Sheet:
    ownedBy: ${owner.split(":")[0]}
    fields: { title: string!, second: email, ${owner} }
pages:
  sheets: { crud: Sheet, actions: [run] }
actions:
  run: { on: Sheet, ${action} }
`,
    });
    if (!ir) throw new Error(diagnostics.map((d) => d.message).join());
    return validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
defaultRole: helper
roles:
  admin: all
  helper: { pages: all, ${grants} }
`,
      },
      ir,
    )
      .diagnostics.filter((d) => ["owner-not-to-give", "action-never-fits"].includes(d.code))
      .map((d) => `${d.code}: ${d.message}`);
  };
  const take = "when: { worker: none }, set: { worker: ME() }";
  expect(warned(take, "read: all, actions: all")).toEqual([]);
  expect(warned(take, "actions: all")).toEqual([
    'action-never-fits: helper may run "run" only on a Sheet nobody owns (worker: none), and may not read one: it can never run it.',
  ]);
  // Not given the action, nothing is said of it.
  expect(warned(take, "create: all")).toEqual([]);
  const mail = "email: email";
  const refused =
    "but only a role that may change everyone's Sheet records may give it to someone else: it is refused.";
  expect(warned("set: { email: }", "read: all, actions: all", mail)).toEqual([
    `owner-not-to-give: helper may run "run", which asks whose the Sheet is (email), ${refused}`,
  ]);
  expect(warned("set: { email: (second) }", "read: all, actions: all", mail)).toEqual([
    `owner-not-to-give: helper may run "run", which works out whose the Sheet is (email), ${refused}`,
  ]);
  expect(warned("set: { email: a@example.com }", "read: all, actions: all", mail)).toEqual([]);
  // Left as it is, or empty for a copy, the rest is done.
  expect(warned("set: { email: , title: }", "read: all, actions: all", mail)).toEqual([]);
  expect(warned("copy: { email: }", "read: all, create: all, actions: all", mail)).toEqual([]);
  expect(warned("set: { email: }", "read: all, write: all, actions: all", mail)).toEqual([]);
});

test("a role that adds records, or runs an action, needing a person it may not choose is said", () => {
  const warned = (foreman: string, roles: string, owned = "") => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Works }
models:
  Task:
${owned}    fields: { title: string!, foreman: ${foreman} }
pages:
  tasks: { crud: Task }
actions:
  handOver: { on: Task, set: { foreman: } }
`,
    });
    if (!ir) throw new Error(diagnostics.map((d) => d.message).join());
    return validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
defaultRole: worker
roles:
  admin: all
  worker: { ${roles} }
`,
      },
      ir,
    )
      .diagnostics.filter((d) => d.code === "person-not-to-choose")
      .map((d) => d.message.split(",")[0]);
  };
  const adds = "worker may add a Task";
  expect(warned("User!", "pages: all, create: [Task]")).toEqual([adds]);
  expect(warned("User!", "pages: all, create: [Task], actions: [handOver]")).toEqual([
    adds,
    'worker may run "handOver"',
  ]);
  // Who may change everyone's is given the people; a person may be left out, or be the owner.
  expect(
    warned("User!", "pages: all, create: [Task], read: [Task], write: [Task], actions: [handOver]"),
  ).toEqual([]);
  expect(warned("User", "pages: all, create: [Task]")).toEqual([]);
  expect(warned("User!", "pages: all, create: [Task]", "    ownedBy: foreman\n")).toEqual([]);
  // A role that opens no page has no form.
  expect(warned("User!", "create: [Task]")).toEqual([]);
});

test("a role that adds a record needing another it may never read is said (T7335)", () => {
  const warned = (worker: string, { house = "House!", owned = "", rest = "", site = "" } = {}) => {
    const { ir, diagnostics } = validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Repairs }
models:
  House:
${owned}    fields: { name: string!, notes: text, keeper: User${site && ", site: Site!"} }
${site}  Issue: { fields: { title: string!, house: ${house} } }
pages:
  issues: { crud: Issue }
  houses: { crud: House }
`,
    });
    if (!ir) throw new Error(diagnostics.map((d) => d.message).join());
    const { auth, diagnostics: said } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [google] }
defaultAccess: private
defaultRole: worker
roles:
  admin: all
  foreman: { pages: all, create: all, read: all }
  worker: { ${worker} }
${rest}`,
      },
      ir,
    );
    // A warning, never an error: an app that has it goes on building.
    expect(auth).toBeDefined();
    return said.filter((d) => d.code === "record-not-to-choose");
  };
  const reports = "pages: [issues], create: [Issue]";
  const [said, ...more] = warned(reports);
  expect(more).toEqual([]);
  expect(said).toMatchObject({
    severity: "warning",
    message:
      "worker may add an Issue, which needs house, but may neither read every House nor add one: unless it has some of its own from before, there is nothing to choose and the form cannot be saved.",
  });
  expect(said?.hint).toContain("it opens the whole record, not only its name");
  // Reading its own issues gives no house.
  expect(warned(`${reports}, read: [Issue]`)).toHaveLength(1);
  // Who reads houses, adds them or may be given one has something to choose.
  expect(warned(`${reports}, read: [House]`)).toEqual([]);
  expect(warned("pages: [issues], create: [Issue, House]")).toEqual([]);
  expect(warned(reports, { owned: "    ownedBy: keeper\n" })).toEqual([]);
  expect(warned(reports, { rest: "public: { read: [House] }\n" })).toEqual([]);
  // A house it may add needs a site it may not: said once, of the house, whose mending mends both.
  const chain = warned("pages: all, create: [Issue, House]", {
    site: "  Site: { fields: { name: string! } }\n",
  });
  expect(chain.map((d) => d.message.slice(0, 48))).toEqual([
    "worker may add a House, which needs site, but ma",
  ]);
  // A house may be left out; a role that opens no page has no form; one that adds nothing neither.
  expect(warned(reports, { house: "House" })).toEqual([]);
  expect(warned("create: [Issue]")).toEqual([]);
  expect(warned("pages: [issues], read: [Issue]")).toEqual([]);
});

test("the onboarding a new user is led to and may not open is told", () => {
  const spec = `smithable: 0.1
app: { name: X }
models:
  Profile: { fields: { name: string! } }
pages:
  welcome: { onboarding: { model: Profile, steps: { you: [name] } } }
  profiles: { crud: Profile }
  people: { users: manage }
`;
  const told = (roles: string, signIn = "providers: [google]") =>
    load(
      spec,
      `smithableAuth: 0.1
signIn: { ${signIn} }
admins: [owner@acme.dev]
defaultAccess: private
defaultRole: guest
roles:
${roles}`,
    )
      .auth.diagnostics.filter((d) => d.code === "onboarding-not-open")
      .map((d) => [d.severity, d.message, d.hint]);
  expect(told("  guest: { pages: [profiles] }\n")).toEqual([
    [
      "warning",
      "New users get the role guest, which may not open the onboarding page welcome: they never see it.",
      "Add welcome to the pages of guest.",
    ],
  ]);
  expect(told("  guest: { pages: [profiles, welcome] }\n")).toEqual([]);
  expect(told("  guest: all\n")).toEqual([]);
  // Only another role lacks it: whoever gives that role knows.
  expect(told("  guest: { pages: all }\n  staff: { pages: [profiles] }\n")).toEqual([]);
  // Nobody signs up by themselves.
  expect(
    told("  guest: { pages: [profiles] }\n", "providers: [google], selfSignUp: false"),
  ).toEqual([]);
});
