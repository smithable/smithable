import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { brief, present, walk } from "./present.js";

// Smith's presentation (docs/design/smith-first.md §3): five parts from the files, by rule.
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Stillwater Yoga, description: A studio's site where visitors see the schedule and members book classes }
models:
  ClassType:
    fields: { name: string!, level: beginner | advanced }
  Session:
    fields: { classType: ClassType!, startsAt: datetime!, capacity: int }
  Booking:
    fields: { session: Session!, name: string! }
  Message:
    fields: { name: string!, email: email!, message: text! }
pages:
  home:
    landing:
      hero: { button: schedule }
      contact: { form: Message }
  schedule: { crud: Session }
  bookings: { crud: Booking }
`,
}).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: member
roles:
  member: { description: Books classes., pages: [bookings] }
  team: { pages: all, read: all, write: [Session] }
public:
  pages: [home, schedule]
  read: [Session]
  create: [Message]
`,
  },
  ir,
).auth as AuthIR;
const content = validateContent(
  {
    path: "smithable.content.yml",
    text: "smithableContent: 0.1\npages:\n  schedule: { title: Schedule }\n",
  },
  ir,
).content as ContentIR;

test("the five parts say what the app is, its pages, the roles, visitors and the signed in", () => {
  const parts = present(ir, auth, content);
  expect(parts.map((p) => p.part)).toEqual(["app", "pages", "roles", "visitors", "signedIn"]);
  expect(parts[0]?.text).toBe(
    "This is Stillwater Yoga. A studio's site where visitors see the schedule and members book classes.",
  );
  // Public pages first, in the visitor's words; the signed-in ones after.
  expect(parts[1]?.text).toBe(
    "It has the home page and schedule for everyone, and for those who sign in: bookings.",
  );
  expect(parts[1]?.concepts).toEqual(["page:home", "page:schedule", "page:bookings"]);
  expect(parts[2]?.text).toBe(
    "People sign in with a code sent to their email. There is an admin role, which can do everything; a member role, which books classes; and a team role.",
  );
  expect(parts[3]?.text).toBe(
    "Anyone on the internet can see the home page and schedule, read sessions and add messages. Everything else needs an account.",
  );
  expect(parts[3]?.concepts).toEqual(["public"]);
  expect(parts[4]?.text).toBe(
    "The member role opens the “Bookings” page and sees only their own records; the team role opens every page, sees everyone's records and changes everyone's sessions. Admins do everything.",
  );
  expect(parts[4]?.text).toMatch(/Admins do everything\.$/);
  expect(parts.map((p) => p.expression)).toEqual([
    "happy",
    "pointing",
    "pointing",
    "waiting",
    "proud",
  ]);
});

test("without an auth file there are two parts, and an app with no description names its kinds", () => {
  const plain = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Tools }\nmodels:\n  Tool:\n    fields: { name: string! }\npages:\n  tools: { crud: Tool }\n",
  }).ir as SpecIR;
  const parts = present(plain);
  expect(parts.map((p) => p.part)).toEqual(["app", "pages"]);
  expect(parts[0]?.text).toBe("This is Tools, an app with tools.");
  expect(parts[1]?.text).toBe("It has tools, open to everyone.");
});

test("a role's description reads after its name by its shape, with the article its name takes", () => {
  const roles = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: agent
roles:
  agent: { description: A support person who answers tickets., pages: [bookings] }
  team: { description: Runs the studio., pages: all }
`,
    },
    ir,
  ).auth as AuthIR;
  const parts = present(ir, roles, content);
  const part = parts.find((p) => p.part === "roles");
  expect(part?.text).toContain(
    "There is an admin role, which can do everything; an agent role, a support person who answers tickets; and a team role, which runs the studio.",
  );
});

test("a description of several sentences is kept as written, in parentheses", () => {
  const roles = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
defaultRole: staff
roles:
  staff: { description: Reception. Runs the day and reads the messages., pages: all }
`,
    },
    ir,
  ).auth as AuthIR;
  const part = present(ir, roles, content).find((p) => p.part === "roles");
  expect(part?.text).toContain("a staff role (Reception. Runs the day and reads the messages)");
});

test("two pages that would read the same are named by their ids", () => {
  const two = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Booking:\n    fields: { name: string! }\npages:\n  my-bookings: { crud: Booking }\n  bookings: { crud: Booking }\n",
  }).ir as SpecIR;
  expect(present(two)[1]?.text).toBe("It has my bookings and bookings, open to everyone.");
  // Pages titled like another's new name are named by their ids in turn (T1689).
  const three = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Booking:\n    fields: { name: string! }\npages:\n  my-bookings: { crud: Booking }\n  bookings: { crud: Booking }\n  mine: { crud: Booking }\n  archive: { crud: Booking }\n",
  }).ir as SpecIR;
  const titled = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\npages:\n  mine: { title: My bookings }\n  archive: { title: Mine }\n",
    },
    three,
  ).content as ContentIR;
  expect(present(three, undefined, titled)[1]?.text).toBe(
    "It has my bookings, bookings, mine and archive, open to everyone.",
  );
  // Two ids that read alike, on routes of their own, are written as they are (T1770).
  const twins = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Desk }\nmodels:\n  Booking:\n    fields: { name: string! }\npages:\n  myBookings: { crud: Booking, route: /mine }\n  my-bookings: { crud: Booking }\n",
  }).ir as SpecIR;
  expect(present(twins)[1]?.text).toBe("It has myBookings and my-bookings, open to everyone.");
});

test("private records: 'their own records only' is said of the roles it holds for, from the grants", () => {
  const said = (roles: string) =>
    present(
      ir,
      validateAuth(
        {
          path: "smithable.auth.yml",
          text: `smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: guest\nroles:\n${roles}`,
        },
        ir,
      ).auth as AuthIR,
      content,
    ).find((p) => p.part === "signedIn")?.text;
  // The booking starter's shape: one role reads everyone's sessions and bookings, one reads none.
  expect(
    said(
      "  desk: { pages: [schedule, bookings], read: [Session, Booking] }\n  guest: { pages: [bookings], create: [Booking] }\n",
    ),
  ).toBe(
    "The desk role opens the pages “Schedule” and “Bookings”, sees everyone's sessions and bookings and sees only their own records of the rest; the guest role opens the “Bookings” page, adds bookings and sees only their own records. Admins do everything.",
  );
  // A write grant changes others' records; it does not show them.
  expect(said("  guest: { pages: [bookings], write: [Booking] }\n")).toMatch(
    /^Everyone who signs in sees only their own records; /,
  );
  // A read list naming every kind is everyone's records, not "their own of the rest".
  const every = ir.models.map((m) => m.name).join(", ");
  expect(
    said(`  desk: { pages: [schedule], read: [${every}] }\n  guest: { pages: [bookings] }\n`),
  ).not.toMatch(/desk role[^;]*own records/);
  // No role reads beyond its own: the rule is said once for everyone, as before.
  expect(said("  guest: { pages: [bookings] }\n")).toBe(
    "Everyone who signs in sees only their own records; the guest role opens the “Bookings” page. Admins do everything.",
  );
});

test("the short presentation says what the app is for and who uses it, in one part that stands for the five (Johan, 2026-12-05)", () => {
  const parts = brief(ir, auth, content);
  expect(parts).toHaveLength(1);
  expect(parts[0]?.text).toBe(
    "This is Stillwater Yoga. A studio's site where visitors see the schedule and members book classes. Anyone can see its public pages; people sign in as member or team.",
  );
  // The questions of every part are asked with it, and the concepts of every part are its own.
  expect(parts[0]?.covers).toEqual(["app", "pages", "roles", "visitors", "signedIn"]);
  expect(parts[0]?.concepts).toContain("page:bookings");
  expect(parts[0]?.concepts).toContain("role:member");
  // With no sign-in, nobody signs in; with no auth file, nothing is said of who.
  const open = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  expect(brief(ir, open, content)[0]?.text).toMatch(/Anyone can use it, without signing in\.$/);
  expect(brief(ir, undefined, content)[0]?.text).toBe(
    "This is Stillwater Yoga. A studio's site where visitors see the schedule and members book classes.",
  );
});

test("the short presentation of an internal app with a public notice names only its users", () => {
  const desk = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desk }
models:
  Ticket: { fields: { subject: string! } }
pages:
  tickets: { crud: Ticket }
  notice: { route: /information, legal: privacy }
`,
  }).ir as SpecIR;
  const rules = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: all, agent: { pages: all } }
public: { pages: [notice] }
`,
    },
    desk,
  ).auth as AuthIR;
  expect(brief(desk, rules)[0]?.text).toBe(
    "This is Desk, an app with tickets. People sign in as agent.",
  );
});

// Smith's walk through the preview (T3184): the way in first, then the open pages, then the rest.
test("the walk shows a few main pages, the way in first, each with who it is for", () => {
  expect(walk(ir, auth, content)).toEqual([
    {
      path: "/home",
      name: "the home page",
      text: "This is the home page, the first thing visitors see.",
    },
    { path: "/schedule", name: "“Schedule”", text: "This is “Schedule”, open to everyone." },
    {
      path: "/bookings",
      name: "the bookings page",
      text: "This is the bookings page, for those who sign in as member or team.",
    },
  ]);
  // Without sign-in nothing is said of who a page is for; untitled, a list is named by its kind.
  expect(walk(ir).map((s) => s.text)).toEqual([
    "This is the home page, the first thing visitors see.",
    "This is the sessions page.",
    "This is the bookings page.",
  ]);
});

test("the walk leaves out pages in no menu but the way in, and names two pages titled alike apart", () => {
  const menu = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { number: string! }
  Return:
    fields: { number: string! }
pages:
  orders: { crud: Order }
  returns: { crud: Return }
  hidden: { crud: Order }
navigation: [orders, returns]
`,
  }).ir as SpecIR;
  const titled = validateContent(
    {
      path: "smithable.content.yml",
      text: "smithableContent: 0.1\npages:\n  orders: { title: Orders }\n  returns: { title: Orders }\n",
    },
    menu,
  ).content as ContentIR;
  const stops = walk(menu, undefined, titled);
  expect(stops.map((s) => s.path)).toEqual(["/orders", "/returns"]);
  expect(new Set(stops.map((s) => s.name)).size).toBe(2);
});

test("the walk tells apart pages whose names read alike once written out", () => {
  const twins = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { number: string! }
pages:
  orders: { crud: Order }
  ordersPage: { crud: Order }
navigation: [orders, ordersPage]
`,
  }).ir as SpecIR;
  const stops = walk(twins);
  expect(new Set(stops.map((s) => s.name)).size).toBe(stops.length);
});

test("the walk says a page's own description as written: it may start with a name (T3212)", () => {
  const described = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Shop }
models:
  Order:
    fields: { number: string! }
pages:
  orders: { crud: Order, description: "DHL and PostNord parcels, as sent." }
  bookings: { crud: Order }
navigation: [orders, bookings]
`,
  }).ir as SpecIR;
  expect(walk(described).map((s) => s.text)).toEqual([
    "This is the orders page. DHL and PostNord parcels, as sent.",
    "This is the bookings page.",
  ]);
});

test("the short presentation tells who sees a list only to choose from it (T7335)", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: House Repairs }
models:
  House: { fields: { name: string! } }
  Trade: { fields: { name: string! } }
  Issue: { fields: { title: string!, house: House!, trade: Trade! } }
pages:
  issues: { crud: Issue }
  houses: { crud: House }
  trades: { crud: Trade }
  team: { users: manage }
`,
  });
  const said = (worker: string) => {
    const { auth } = validateAuth(
      {
        path: "smithable.auth.yml",
        text: `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: false }
defaultAccess: private
roles:
  admin: all
  foreman: { pages: all, create: all, read: all, write: all }
  worker: { ${worker} }
defaultRole: worker
admins: [owner@example.com]
`,
      },
      ir,
    );
    if (!ir || !auth) throw Error("the app is not valid");
    return brief(ir, auth)[0]?.text;
  };
  const told = "Workers see every house, to choose one for an issue.";
  expect(said("pages: [issues], read: [House], create: [Issue]")).toContain(told);
  expect(said("pages: [issues], read: [House], write: [House], create: [Issue]")).not.toContain(
    told,
  );
  expect(said("pages: [issues], read: [House]")).not.toContain(told);
  expect(said("pages: [issues], read: [House, Trade], create: [Issue]")).toContain(
    "Workers see every house, to choose one for an issue. Workers see every trade, to choose one for an issue.",
  );
});
