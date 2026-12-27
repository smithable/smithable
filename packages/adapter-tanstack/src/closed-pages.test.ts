// A page visitors may open whose records, or some of them, they may not read (T4676): its own
// records refused is the page's refusal; another model's is left out, and the rest shows.

import {
  type AuthIR,
  type SpecIR,
  type UxIR,
  validateAuth,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

const SPEC = `smithable: 0.1
app: { name: Yard }
models:
  Person:
    fields: { name: string! }
    schedule: { hours: { mon-fri: "09:00-17:00" } }
  Work:
    fields: { name: string!, minutes: int! }
  Visit:
    fields:
      title: string!
      worker: Person!
      work: Work!
      startsAt: datetime!
    occupies: { resource: worker, starts: startsAt, duration: work.minutes }
  Bill:
    fields: { name: string!, amount: int!, paidOn: date! }
pages:
  bills: { crud: Bill }
  visits: { crud: Visit, filters: [work] }
  week: { calendar: { model: Visit, starts: startsAt, duration: work.minutes, title: title }, filters: [work] }
  figures:
    dashboard:
      visits: { count: Visit }
      billed: { sum: Bill.amount }
      latestBills: { list: Bill, limit: 3 }
      perMonth: { sum: Bill.amount, by: paidOn }
  money: { dashboard: { bills: { count: Bill } } }
  asked: { dashboard: { bills: { count: Bill }, open: { query: openBills } } }
queries:
  openBills: { custom: true, returns: "Bill[]", description: Bills not yet paid. }
`;

const app = (
  read: string,
  signIn = "signIn: { providers: [email] }\ndefaultAccess: private",
  looks = "",
) => {
  const ir = validateSpec({ path: "smithable.yml", text: SPEC }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\n${signIn}\npublic: { pages: [bills, visits, week, figures, money, asked], read: [${read}] }\n`,
    },
    ir,
  ).auth as AuthIR;
  const ux = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${looks}` }, ir)
    .ux as UxIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux });
  return (path: string) => files.find((f) => f.path === path)?.content ?? "";
};
const page = (id: string) => `src/routes/${id}/index.tsx`;
const closed = (id: string) =>
  `guardPage(pageAccess["${id}"], context.viewer, location.href, "closed")`;

test("a page whose own records visitors may not read refuses them, before it reads any", () => {
  const file = app("Visit");
  expect(file(page("bills"))).toContain(closed("bills"));
  // A dashboard with nothing else to show, too.
  expect(file(page("money"))).toContain(closed("money"));
  expect(file(page("money"))).not.toContain("unlessRefused");
  for (const id of ["visits", "week", "figures"]) expect(file(page(id))).not.toContain('"closed"');
  // A calendar of such records reads nothing of the others either.
  expect(app("Work, Person")(page("week"))).toContain(closed("week"));
  expect(app("Work, Person")(page("week"))).not.toContain("unlessRefused");
  const guard = file("src/kit/page-guard.ts");
  expect(guard).toContain("refusedStatus(401);\n    throw new AccessDenied(false);");
});

test("a dashboard leaves out what visitors may not read, and never shows it as none", () => {
  const figures = app("Visit")(page("figures"));
  expect(figures).toContain("const visits = await visitData.tally(viewer);");
  expect(figures).toContain("const bills = await billData.tally(viewer).catch(unlessRefused);");
  expect(figures).toContain("visits: visitData.count(viewer) ?? 0,");
  // Who signs in reads their own bills and may not make one: without any, no tile either (T5506).
  expect(figures).toMatch(
    /const noBills = \[.*\]\.includes\(viewer\?\.role \?\? ""\) && bills\?\.\[0\]\?\.records === 0;/,
  );
  expect(figures).toContain(
    "billed: noBills ? undefined : (bills && (await billData.tally(viewer, { value: schema.bills.amount }).then(([all]) => all?.total ?? 0))),",
  );
  expect(figures).toContain(
    "latestBills: noBills ? undefined : (bills && (await billData.list(viewer, undefined, 3))),",
  );
  expect(figures).toContain(
    "perMonth: noBills ? undefined : (bills && (await billData.tally(viewer, { key: ",
  );
  for (const tile of ["billed", "latestBills", "perMonth"])
    expect(figures).toContain(`{data.${tile} !== undefined && (`);
  expect(figures).not.toContain("data.visits !== undefined");
  expect(figures).toContain("empty: visits[0]?.records === 0 && bills?.[0]?.records === 0,");
});

test("a query over such records may still give visitors something, and its refusal leaves its tile out", () => {
  const asked = app("Visit")(page("asked"));
  expect(asked).not.toContain('"closed"');
  expect(asked).toContain(
    "open: (await Promise.resolve().then(() => asCaller(viewer, openBills)).catch(unlessRefused))?.slice(0, 5),",
  );
  expect(asked).toContain("{data.open !== undefined && (");
  expect(app("Visit, Bill")(page("asked"))).toContain(
    "open: (await asCaller(viewer, openBills)).slice(0, 5),",
  );
});

test("a calendar's lanes and lengths, and a filter by records visitors may not read, are left out", () => {
  const week = app("Visit")(page("week"));
  expect(week).toContain("new Map(((await workData.list(viewer).catch(unlessRefused)) ?? []).map(");
  expect(week).toContain("lanes: (await personData.list(viewer).catch(unlessRefused))?.map(");
  for (const id of ["week", "visits"]) {
    const text = app("Visit")(page(id));
    // For who signs in the choices are as they were; a visitor gets none, so no filter is drawn.
    expect(text, id).toMatch(
      /work: viewer \? \(pickWorkMany \? pickWorkChosen : \(await workData\.list\(viewer\)\)\.map\(.*\)\) : undefined, workSearch/,
    );
    expect(text, id).toContain("hidden: !options.work,");
  }
});

test("a filter always found by typing, or always listed, is not drawn for visitors either", () => {
  for (const pick of ["search", "list"]) {
    const looks = `pages:\n  visits: { filters: { pick: { work: ${pick} } } }\n`;
    const visits = app("Visit", undefined, looks)(page("visits"));
    expect(visits, pick).toMatch(/options: \{ work: viewer \? .* : undefined/);
    expect(visits, pick).toContain("hidden: !options.work,");
  }
});

test("where visitors may read it all, the pages are as they were", () => {
  const file = app("Visit, Work, Person, Bill");
  for (const id of ["bills", "visits", "week", "figures", "money"]) {
    expect(file(page(id)), id).toContain("context.viewer, location.href),");
    expect(file(page(id)), id).not.toMatch(/unlessRefused|hidden: !options|!== undefined && \(/);
  }
});

test("an app without sign-in refuses such a page as it does one that is not public", () => {
  const guard = app("Visit", "signIn: none")("src/kit/page-guard.ts");
  expect(guard).toContain("  if (!closed && allows(rule, viewer)) return;");
  expect(guard).not.toMatch(/redirect|\/sign-in|refusedStatus\(401\);/);
});

/** Tables booked by visitors: they may add one, and read them only when `read` says so. */
const booked = (open: string, signIn = "signIn: { providers: [email] }") => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Table }
models:
  Booking:
    fields: { name: string!, guests: int!, at: datetime! }
pages:
  home: { route: /, landing: { hero: {}, footer: {} } }
  book: { crud: Booking }
`,
  }).ir as SpecIR;
  const { auth, diagnostics } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1\n${signIn}\ndefaultAccess: private\npublic: { pages: [home, book], ${open} }\n`,
    },
    ir,
  );
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth: auth as AuthIR });
  return {
    codes: diagnostics.map((d) => d.code),
    file: (path: string) => files.find((f) => f.path === path)?.content ?? "",
  };
};

test("a list visitors add to and may not read is its form to them, with a thanks once it is sent (T5493)", () => {
  for (const signIn of [undefined, "signIn: none"]) {
    const { codes, file } = booked("create: [Booking]", signIn);
    // The address of the list, a hero's button to it included, leads a visitor to the form.
    expect(file(page("book"))).toContain(
      'if (!context.viewer) throw redirect({ to: "/book/new" });',
    );
    expect(file(page("book"))).not.toContain('"closed"');
    const form = file("src/routes/book/new.tsx");
    expect(form).toMatch(/if \(viewer\) await back\(\);\s+else setSent\(true\);/);
    expect(form).toContain("{w.thankYou}");
    // A visitor fills it in about themselves; whoever signs in may be adding someone else.
    expect(form).toContain("ownDetails={!viewer}");
    // Cancel leads whoever signs in to the list; a visitor has none to go to.
    expect(form).toContain("onCancel={viewer ? back : undefined}");
    // Search engines are given the form, not an address that sends them on.
    expect(file("src/routes/sitemap[.]xml.ts")).toContain('const PAGES = ["/","/book/new"];');
    expect(codes).not.toContain("public-page-closed-records");
  }
});

test("a list visitors read, or may not add to, is as it was (T5493)", () => {
  const read = booked("read: [Booking], create: [Booking]");
  expect(read.file(page("book"))).not.toContain("redirect(");
  expect(read.file("src/routes/book/new.tsx")).not.toContain("thankYou");
  // Visitors add here too, though they also read: theirs are offered while nobody is signed in.
  expect(read.file("src/routes/book/new.tsx")).toContain(
    "const { viewer } = Route.useRouteContext();",
  );
  expect(read.file("src/routes/book/new.tsx")).toContain("ownDetails={!viewer}");
  expect(read.file("src/routes/sitemap[.]xml.ts")).toContain('const PAGES = ["/","/book"];');
  const shut = booked("read: []");
  expect(shut.file(page("book"))).toContain(closed("book"));
  expect(shut.file("src/routes/book/new.tsx")).not.toContain("thankYou");
  const staff = booked("read: [Booking]");
  expect(staff.file("src/routes/book/new.tsx")).not.toContain("ownDetails");
  expect(shut.codes).toContain("public-page-closed-records");
});
