import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A count over a list of a windowed model (docs/design/show-window.md §4): the builder's services
// count their projects, and a project out of its window is not counted, for anyone.
const raw = import.meta.glob("../../../examples/builder/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const at = (file: string) => raw[`../../../examples/builder/${file}`] as string;

function app(spec: string): Map<string, string> {
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: at("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  return new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, content }).map((f) => [f.path, f.content]),
  );
}
const counting = (spec: string) =>
  spec
    .split("      projects: Project[]\n")
    .join(
      "      projects: Project[]\n      projectsShown: { type: int, formula: COUNT(projects) }\n",
    );

test("a count over a windowed list takes only what is on show at the request's time (T2917)", () => {
  const spec = counting(at("smithable.yml"));
  expect(spec).toContain("COUNT(projects)");
  const service = app(spec).get("src/generated/service.server.ts") ?? "";
  expect(service).toContain(
    "projects: { where: (t, { and, gt, isNull, lte, or }) => { const at = requestNow(); return and(or(isNull(t.windowFrom), lte(t.windowFrom, at)), or(isNull(t.windowUntil), gt(t.windowUntil, at))); } }",
  );
  expect(service).toContain('import { lookingAt, requestNow } from "#/kit/trace.server";');
  // The generated access tests count a parent with one record before, one inside and one after.
  const tests = [...app(spec)].find(([path]) => path.endsWith("access.test.ts"))?.[1] ?? "";
  expect(tests).toContain(
    "Service's projectsShown counts only the projects on show, for a visitor",
  );
  expect(tests).toMatch(/\?\.projectsShown\)\.toBe\(1\);/);
});

test("without a window the list is taken whole, and the module does not ask for the time", () => {
  const spec = counting(at("smithable.yml")).replace(/^ {4}window: true.*\n/m, "");
  const service = app(spec).get("src/generated/service.server.ts") ?? "";
  expect(service).toContain("projects: true");
  expect(service).not.toContain("requestNow");
});

test("outside its window a person reads their own records only where the update rule lets them change them: among narrows it (T2917)", () => {
  const project = app(at("smithable.yml")).get("src/generated/project.server.ts") ?? "";
  expect(project).toContain("const among = projectAccess.write.among;");
  expect(project).toContain(
    'const changesOwn = change === "own" && viewer && (!among || among.includes(viewer.role));',
  );
});

// A case's conversation (the support example, its messages a thread): with windowed messages the
// counts and unread marks take only what a reader would see now (T3083).
const support = import.meta.glob("../../../examples/support/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
// Without the case's count of messages, which asks for the time itself over a windowed list.
const desk = (file: string) =>
  (support[`../../../examples/support/${file}`] as string)
    .replace(/^ {6}fromCustomer: .*\n/m, "")
    .replace(", fromCustomer]", "]");

function caseData(windowed: boolean): string {
  const spec = windowed
    ? desk("smithable.yml").replace("  Message:\n", "  Message:\n    window: true\n")
    : desk("smithable.yml");
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: desk("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: desk("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  const ux = validateUx({ path: "smithable.ux.yml", text: desk("smithable.ux.yml") }, ir).ux;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux });
  return files.find((x) => x.path === "src/generated/support-case.server.ts")?.content ?? "";
}

test("a conversation's counts and unread marks take only the messages the viewer may read (T3083, T3090)", () => {
  // Their own model's read: its read rule, the trash and, when it has one, its show window.
  for (const windowed of [true, false]) {
    const data = caseData(windowed);
    expect(data).toContain("threadCounts(");
    expect(data).toContain(
      "const theirs = and(inArray(parent, ids), messageData.readable(viewer));",
    );
    expect(data).toContain(
      ".where(and(isNotNull(target.supportCaseId), messageData.readable(viewer),",
    );
  }
  // The window itself is weighed in the message model's readable, not here.
  expect(caseData(true)).not.toContain("requestNow");
});

// Each reading page reads through reading(viewer), so a person sees there what visitors see
// unless they chose otherwise, and a record outside its window carries one badge (T2973, T3087):
// the booking example's news (a landing section and an articles page) and its class calendar.
const bookingFiles = import.meta.glob("../../../examples/booking/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const booking = (file: string) => bookingFiles[`../../../examples/booking/${file}`] as string;

function bookingApp(): [string, string][] {
  const spec = booking("smithable.yml")
    .replace("  Post:\n", "  Post:\n    window: true\n")
    .replace("  Session:\n", "  Session:\n    window: true\n");
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: booking("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: booking("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  const ux = validateUx({ path: "smithable.ux.yml", text: booking("smithable.ux.yml") }, ir).ux;
  return generateApp(ir, { smithableVersion: "0.0.0", auth, content, ux }).map((f) => [
    f.path,
    f.content,
  ]);
}

test("each reading page reads through reading(viewer) and badges a record outside its window (T2973)", () => {
  const files = bookingApp();
  const file = (path: string) => files.find(([p]) => p === path)?.[1] ?? "";
  const containing = (text: string) => files.filter(([, c]) => c.includes(text)).map(([p]) => p);
  // The landing section reads by it; a public page is previewed as visitors get it while a person
  // looks at another time (show-window.md §6). The list function offers both to custom code.
  expect(file("src/routes/index.tsx")).toContain(
    "await postData.list(viewer, postData.reading(viewer, true), 6).then((rows) => postData.asVisitors(viewer, rows)),",
  );
  expect(file("src/generated/post.ts")).toContain(
    "postData.list(viewer, data?.reading ? postData.reading(viewer, data.visitors) : data?.visitors ? postData.previewed(viewer) : undefined)",
  );
  expect(file("src/generated/post.server.ts")).toContain(
    "if (visitors) return and(postData.previewed(viewer), postData.reading(viewer));",
  );
  expect(file("src/generated/post.server.ts")).toContain(
    "return lookingAt() && personOf(viewer) ? postData.scoped(null) : undefined;",
  );
  expect(
    containing("postData.articleRows(viewer, postData.previewed(viewer),").length,
  ).toBeGreaterThan(0);
  // The articles page's rows, and the calendar's.
  expect(file("src/generated/post.server.ts")).toMatch(
    /articleRows[\s\S]*postData\.reading\(viewer\)/,
  );
  const calendar = containing("calendarRange").find((p) => p.includes("routes")) ?? "";
  expect(file(calendar)).toMatch(/sessionData\.reading\(viewer(, true)?\)/);
  // reading() reads the person's own choice from their row, never from the request.
  expect(file("src/generated/post.server.ts")).toContain(
    "db.select({ on: schema.user.seesAll }).from(schema.user).where(eq(schema.user.id, viewer.id))",
  );
  // One badge each: the landing card's slot, the article card, the calendar item.
  const mark = "windowMark(row.windowFrom, row.windowUntil, app.timeZone)";
  expect(containing(`badge: ${mark}`).length).toBeGreaterThanOrEqual(3);
  expect(file(calendar)).toContain(`badge: ${mark},`);
});

test("a public article's own page is previewed as its visitors get it at another time (T3129)", () => {
  const files = bookingApp();
  const file = (path: string) => files.find(([p]) => p === path)?.[1] ?? "";
  // The page says it is public; its Edit link is weighed on the owner as kept.
  const page = file("src/routes/blog/$address.tsx");
  expect(page).toMatch(/postData\.around\(viewer, [^)]*address, true\);/);
  expect(page).toContain("allows(postAccess.write, viewer, found.owner)");
  // The article and the ones beside it are narrowed, then shaped as for a visitor.
  const data = file("src/generated/post.server.ts");
  expect(data).toContain("const only = visitors ? postData.previewed(viewer) : undefined;");
  for (const read of ["named", "newer", "older"]) expect(data).toContain(`and(only, ${read})`);
  expect(data).toContain("postData.asVisitors(viewer, [r])[0]");
  // The generated access test reads the page that way.
  expect(file("src/generated/access.test.ts")).toContain(
    "admin previewing an article's own page at another time gets it as visitors do",
  );
});

test("the settings offer the choice to those who keep windowed records, kept on their own row", () => {
  const files = bookingApp();
  const file = (path: string) => files.find(([p]) => p === path)?.[1] ?? "";
  const root = file("src/routes/__root.tsx");
  expect(root).toContain("<SeesAllChoice api={SEES_ALL} />");
  // Two windowed models: the whole either-or before the switch (a second reviewer on #1788).
  expect(root).toMatch(
    /\{\(\(viewer != null[^}]*\) \|\| \(viewer != null[^}]*\)\) && <><SeesAllChoice api=\{SEES_ALL\} \/><LookAtChoice zone=\{app\.timeZone\} \/><\/>\}/,
  );
  const choice = file("src/generated/sees-all.ts");
  expect(choice).toContain(
    'if (!viewer || viewer.id.startsWith("key:")) throw new AccessDenied(viewer !== null);',
  );
  expect(choice).toContain("db.update(user).set({ seesAll: data }).where(eq(user.id, viewer.id))");
  expect(file("src/db/schema.ts")).toContain(
    'seesAll: integer({ mode: "boolean" }).default(false).notNull(),',
  );
  // An app without a window has neither the column nor the choice.
  const plain = caseData(false);
  expect(plain).not.toContain("seesAll");
});

test("a windowed list has the mark, the keepers' filter and the banner; the form closes with On show", () => {
  const files = bookingApp();
  const file = (path: string) => files.find(([p]) => p === path)?.[1] ?? "";
  const data = file("src/generated/session.server.ts");
  expect(data).toContain("standing(states: string)");
  expect(data).toContain("throw new BadInput(w.windowOrder)");
  expect(file("src/generated/session.ts")).toContain("window: true");
  const lists = files.filter(
    ([p, c]) =>
      p.startsWith("src/routes/") &&
      c.includes("sessionData.standing(") &&
      c.includes("<ModelTable"),
  );
  expect(lists.length).toBeGreaterThan(0);
  for (const [, list] of lists) {
    expect(list).toContain('name: "window"');
    expect(list).toContain("keepers: true");
    expect(list).toMatch(/keeping=\{/);
  }
  const record = files.find(
    ([p, c]) => p.startsWith("src/routes/") && c.includes("windowBanner(row.windowFrom"),
  );
  expect(record?.[1]).toContain(
    "{canWrite && windowBanner(row.windowFrom, row.windowUntil, app.timeZone) && (",
  );
});

// A desk: a member reads every topic but only their own notes, the notes a conversation; events
// have a show window, staff keep them, and visitors send one through the landing's form.
function deskApp(): Map<string, string> {
  const spec = `smithable: 0.1
app: { name: Desk }
models:
  Topic:
    fields:
      title: string!
      notes: Note[]
  Note:
    fields:
      body: text!
      topic: Topic!
  Event:
    window: true
    fields:
      title: string!
pages:
  home:
    route: /
    landing:
      contact: { form: Event }
  topics:
    crud: Topic
  events:
    crud: Event
`;
  const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles:
  admin: { description: Runs the desk. }
  staff:
    description: Keeps the events.
    read: [Topic, Event]
    write: [Event]
  member:
    description: Takes part.
    read: [Topic, Event]
    create: [Note]
defaultRole: member
admins: [owner@desk.example]
public:
  pages: [home, events]
  read: [Event]
  create: [Event]
`,
    },
    ir,
  ).auth as AuthIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  topics:\n    record:\n      lists: { notes: thread }\n",
    },
    ir,
  ).ux;
  return new Map(
    generateApp(ir, { smithableVersion: "0.0.0", auth, ux }).map((f) => [f.path, f.content]),
  );
}

test("the generated access test counts only the messages a viewer may read (T3090)", () => {
  const files = deskApp();
  const tests = files.get("src/generated/access.test.ts") ?? "";
  expect(tests).toContain('describe("Topic: its conversation\'s counts"');
  expect(tests).toContain(
    "expect(topicData.threadCounts(viewer, [parent.id])[parent.id]?.count).toBe(1);",
  );
  expect(files.get("src/generated/topic.server.ts")).toContain(
    "const theirs = and(inArray(parent, ids), noteData.readable(viewer));",
  );
});

test("only someone who may change a record sets its window, and only they are sent its times (T3093)", () => {
  const files = deskApp();
  const data = files.get("src/generated/event.server.ts") ?? "";
  // The server: a new record's times from anyone else are refused; rows read by anyone else carry none.
  expect(data).toContain("setsWindow(viewer: Viewer | null) {");
  expect(data).toContain(
    "if ((made.windowFrom || made.windowUntil) && !allows(eventAccess.write, viewer, made.ownerId)) throw new AccessDenied(viewer !== null);",
  );
  expect(data).toMatch(
    /\("windowFrom" in row \|\| "windowUntil" in row\) && !allows\(eventAccess\.write, viewer, \(row as Record<string, string \| null>\)\.ownerId\)/,
  );
  // The forms: the new page asks the server; a visitor's landing form never offers it.
  expect(files.get("src/generated/event.ts")).toContain(
    "export const eventWindowOptions = createServerFn()",
  );
  expect(files.get("src/routes/events/new.tsx")).toContain(
    "...((await eventWindowOptions()) === null ? { windowFrom: null, windowUntil: null } : {})",
  );
  expect(files.get("src/routes/index.tsx")).toContain(
    "options={{ windowFrom: null, windowUntil: null }}",
  );
  // The generated tests: a visitor refused the times, a reader sent none.
  const tests = files.get("src/generated/access.test.ts") ?? "";
  expect(tests).toContain(
    '"a visitor who has not signed in: may not set the window of one they make"',
  );
  expect(tests).toMatch(/: is not sent the times of a record on show"/);
});

test("a list with a window or a conversation, and no filters of its own, has the filters' kit file", () => {
  // Both lists filter (by where a record stands, by what is unread): the kit's Filters must be there.
  const files = deskApp();
  expect(files.get("src/routes/events/index.tsx")).toContain(
    'import { Filters } from "#/kit/Filters";',
  );
  expect(files.get("src/routes/topics/index.tsx")).toContain(
    'import { Filters } from "#/kit/Filters";',
  );
  expect(files.has("src/kit/Filters.tsx")).toBe(true);
});

test("a public page looked at another time is previewed as its visitors get it, ordinary models too (T3116)", () => {
  const files = app(at("smithable.yml"));
  const home = files.get("src/routes/index.tsx") ?? "";
  // The windowed model and the ordinary one on the public landing both ask as visitors.
  expect(home).toMatch(
    /projectData\.list\(viewer, projectData\.reading\(viewer, true\),.*projectData\.asVisitors\(viewer, rows\)/,
  );
  expect(home).toMatch(
    /serviceData\.list\(viewer, serviceData\.previewed\(viewer\),.*serviceData\.asVisitors\(viewer, rows\)/,
  );
  const service = files.get("src/generated/service.server.ts") ?? "";
  const project = files.get("src/generated/project.server.ts") ?? "";
  // An ordinary model narrows to the visitors' whole read; a windowed one to their read scope,
  // so the time chosen still weighs its records.
  expect(service).toContain(
    "return lookingAt() && personOf(viewer) ? serviceData.readable(null) : undefined;",
  );
  expect(project).toContain(
    "return lookingAt() && personOf(viewer) ? projectData.scoped(null) : undefined;",
  );
  // The rows are shaped as for a visitor: a related record they may not read is a dash.
  expect(project).toContain(
    "asVisitors<R extends Record<string, unknown>>(viewer: Viewer | null, rows: R[]): R[] {",
  );
  expect(project).toContain("projectData.shownRefs(null, rows)");
  expect(files.get("src/generated/service.ts") ?? "").toContain(
    "return { rows: data?.visitors ? serviceData.asVisitors(viewer, rows) : rows,",
  );
  // An app with no window has nothing to look at: no preview.
  const plain = app(at("smithable.yml").replace(/\n\s*window: true[^\n]*/, ""));
  expect(plain.get("src/generated/service.server.ts") ?? "").not.toContain("asVisitors");
  expect(plain.get("src/routes/index.tsx") ?? "").toContain("serviceData.list(viewer, ");
  expect(plain.get("src/routes/index.tsx") ?? "").not.toMatch(/previewed|asVisitors/);
});

test("a show window's own words from the content file: the form's group and times, the filter, the marks (T3088)", () => {
  const ir = validateSpec({ path: "smithable.yml", text: at("smithable.yml") }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const made = (text: string) => {
    const read = validateContent({ path: "smithable.content.yml", text }, ir);
    expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return new Map(
      generateApp(ir, { smithableVersion: "0.0.0", auth, content: read.content as ContentIR }).map(
        (f) => [f.path, f.content],
      ),
    );
  };
  const own = made(
    at("smithable.content.yml").replace(
      "  Project:\n",
      "  Project:\n    window: { title: Showing, from: Showing from, until: Taken down }\n",
    ),
  );
  const ui = own.get("src/generated/project.ts") ?? "";
  expect(ui).toContain('label: "Showing from"');
  expect(ui).toContain('label: "Taken down"');
  expect(ui).toContain('windowTitle: "Showing"');
  // The list page's filter, and the landing's card mark, say the maker's words too.
  const list =
    [...own].find(
      ([path, text]) => path.startsWith("src/routes/") && text.includes('name: "window"'),
    )?.[1] ?? "";
  expect(list).toContain('label: "Showing"');
  expect(own.get("src/routes/index.tsx") ?? "").toContain(
    'windowMark(row.windowFrom, row.windowUntil, app.timeZone, undefined, projectUi.fields.find((f) => f.name === "windowFrom")?.label)',
  );
  // With none given, the kit's words, as before.
  const kit = made(at("smithable.content.yml"));
  expect(kit.get("src/generated/project.ts") ?? "").toContain("w.from");
  expect(kit.get("src/generated/project.ts") ?? "").not.toContain("windowTitle");
  expect(kit.get("src/routes/index.tsx") ?? "").toContain(
    "windowMark(row.windowFrom, row.windowUntil, app.timeZone)",
  );
});
