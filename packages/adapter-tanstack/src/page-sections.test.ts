import {
  type AuthIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { describe, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

// The kit's site frame is drawn with stand-ins for React and the parts around it.
vi.mock("react", () => ({
  createContext: (value: unknown) => ({ value }),
  useState: (initial?: unknown) => [initial, () => {}],
  useRef: (current: unknown) => ({ current }),
  useId: () => "id",
  useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
  useEffect: () => {},
}));
const element = vi.hoisted(() => (type: unknown, props: Record<string, unknown>) => ({
  type,
  props,
}));
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("@tanstack/react-router", () => ({ Link: "a", useRouter: () => ({ invalidate() {} }) }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "ArrowLeft Check ChevronDown Clock Mail MapPin Menu Phone X".split(" ").map((n) => [n, "svg"]),
  ),
);
vi.mock("#/components/ui/badge", () => ({ Badge: "span" }));
vi.mock("#/components/ui/button", () => ({ buttonVariants: () => "" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));
vi.mock("../templates/src/kit/AppearancePicker.tsx", () => ({ AppearancePicker: "button" }));
vi.mock("../templates/src/kit/drawn-path.ts", () => ({ useDrawnPath: () => "/about" }));
vi.mock("../templates/src/kit/ModelTable.tsx", () => ({
  ModelTable: "table",
  PicturePlaceholder: "span",
}));

/** The link in the header of a page in the site's frame, as the generated root works it out for a
 * viewer who may open every page of the workspace. */
function siteHeader(root = "") {
  const way = /sitePageRoutes\.some\(.*?\n\s*<LandingLayout .*? link=\{(.*?)\} site=/.exec(root);
  const link = new Function("viewer", "workspacePages", "allows", "w", `return ${way?.[1]};`);
  const words = { signIn: "Sign in", workspace: "Workspace" };
  return (viewer: object | null): { to: string; label: string } | undefined =>
    link(
      viewer,
      [{ to: root.match(/const workspacePages = \[\s*\{ to: "([^"]+)"/)?.[1] }],
      () => true,
      words,
    );
}

/** The kit's site frame, drawn with these props. */
async function siteFrame(props: Record<string, unknown>) {
  const path: string = "../templates/src/kit/Landing.tsx";
  const { LandingLayout } = (await import(path)) as {
    LandingLayout: (props: Record<string, unknown>) => unknown;
  };
  return LandingLayout({ children: null, ...props });
}

/** Every link in what was drawn: the header's, and any the footer has. */
function links(node: unknown): { to: unknown; label: unknown }[] {
  if (Array.isArray(node)) return node.flatMap(links);
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as { type: unknown; props: Record<string, unknown> };
  const own = type === "a" && props.to ? [{ to: props.to, label: props.children }] : [];
  return [...own, ...links(props.children)];
}

// Pages as a list of sections (docs/design/page-sections.md): a page of sections alone is laid
// out as a landing page's parts are, in the frame the root gives it; a page of a kind with parts
// beside it generates as before.
test("a page of sections generates a route of its parts; a kind's page with parts still generates", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Instructor:
    fields:
      name: string
pages:
  about:
    sections:
      story: { text: }
      team: { records: Instructor }
      faq:
  instructors:
    crud: Instructor
    sections:
      notice: { text: }
      faq:
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [about, instructors], read: [Instructor] }\n",
    },
    ir,
  ).auth as AuthIR;
  const content = validateContent(
    {
      path: "smithable.content.yml",
      text: 'smithableContent: 0.1\npages:\n  about:\n    story: { title: Our story, text: "One room.\\n\\nNow two." }\n    team: { title: Who teaches }\n    faq: { items: [{ question: When?, answer: Mornings. }] }\n  instructors:\n    notice: { title: Closed on Friday }\n',
    },
    ir,
  ).content;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  const file = (path: string) => files.find((f) => f.path === path)?.content;
  const about = file("src/routes/about/index.tsx");
  expect(about).not.toContain("LandingLayout");
  expect(about).toContain('<div data-kit="sections">');
  // Without a hero, the page is headed by its title, as other pages are.
  expect(about).toContain('<PageHeader page="about" title={pageUi["about"].title} />');
  expect(about).toContain(
    '<TextSection\n          texts="pages.about.story"\n          id="story"\n          title="Our story"',
  );
  expect(about).toContain('texts="pages.about.team"');
  expect(about).toContain('texts="pages.about.faq"');
  expect(file("src/kit/Landing.tsx")).toBeDefined();
  // The crud page is its list as before, with its parts around it: the notice and the questions
  // after the list, since the sections do not place it.
  const instructors = file("src/routes/instructors/index.tsx") ?? "";
  expect(instructors).toContain("ModelTable");
  expect(instructors).toContain(
    `import { After as PartsAfter, Before as PartsBefore } from "./-instructors-parts";`,
  );
  expect(instructors).toContain("<PartsBefore />\n      <InstructorsPage />\n      <PartsAfter />");
  const parts = file("src/routes/instructors/-instructors-parts.tsx") ?? "";
  expect(parts).toMatch(/export function Before\(\) \{\n {2}return null;\n\}/);
  expect(parts).toContain(`<TextSection\n          texts="pages.instructors.notice"`);
  // The list is the kind's own: the parts load nothing of it.
  expect(parts).not.toContain("listInstructors");
  expect(file("src/generated/pages.ts")).toContain("about: {");
});

describe("a records section's view", () => {
  const spec = `smithable: 0.1
app: { name: Studio, timezone: Europe/Mariehamn }
models:
  ClassType: { fields: { name: string!, durationMinutes: int! } }
  Session: { fields: { classType: ClassType!, startsAt: datetime!, status: open | full, note: string } }
pages:
  planning:
    sections:
      story: { text: }
      types: { records: ClassType, view: table, limit: 4 }
      week: { records: Session, view: calendar, where: { status: open } }
      later: { records: Session, view: calendar }
  sessions: { crud: Session, search: [note], filters: [status] }
`;
  const page = (
    text = spec,
    access = "signIn: { providers: [google] }\ndefaultAccess: private\nroles: { admin: all, member: { pages: all, read: all } }\ndefaultRole: member\nadmins: [o@studio.ax]\npublic: { pages: [planning], read: [ClassType, Session] }\n",
    looks = "",
  ) => {
    const { ir, diagnostics } = validateSpec({ path: "smithable.yml", text });
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const signIn = validateAuth(
      { path: "smithable.auth.yml", text: `smithableAuth: 0.1\n${access}` },
      ir as SpecIR,
    );
    expect(signIn.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const { ux, diagnostics: said } = validateUx(
      { path: "smithable.ux.yml", text: `smithableUx: 0.1\n${looks}` },
      ir as SpecIR,
    );
    expect(said.filter((d) => d.severity === "error")).toEqual([]);
    const files = generateApp(ir as SpecIR, {
      smithableVersion: "0.0.0",
      auth: signIn.auth as AuthIR,
      ux,
    });
    return (path: string) => files.find((f) => f.path === path)?.content ?? "";
  };
  const route = "src/routes/planning/index.tsx";

  test("a table is the app's own, with the cards' rows and the list page's columns", () => {
    const planning = page()(route);
    expect(planning).toContain('"types": await classTypeData.list(viewer, undefined, 4)');
    expect(planning).toContain('{data["types"].length > 0 && (\n            <ModelTable');
    expect(planning).toContain("ui={classTypeUi}");
    expect(planning).not.toContain('cards={data["types"]');
    const sessions = page(
      spec.replace("records: ClassType, view: table, limit: 4", "records: Session, view: table"),
      undefined,
      "pages: { sessions: { table: { columns: [startsAt, status] } } }\n",
    )(route);
    expect(sessions).toMatch(/columns=\{\[\s*"startsAt",\s*"status"\s*\]\}/);
  });

  test("a table keeps the search box and the filters, and opens records visitors may open", () => {
    const planning = page(
      spec.replace(
        "records: ClassType, view: table, limit: 4",
        "records: Session, view: table, search: true, filters: [status]",
      ),
      "signIn: none\npublic: { pages: [planning, sessions], read: [ClassType, Session] }\n",
    )(route);
    expect(planning).toContain("door={{");
    expect(planning).toContain("href={(row) => `/sessions/$" + "{row.id}`}");
  });

  test("a calendar reads only the range shown, through the model's data function", () => {
    const planning = page()(route);
    expect(planning).toContain("const getPlanningWeekRange = createServerFn()");
    expect(planning).toContain(
      'sessionData.list(viewer, and(and(gte(schema.sessions.startsAt, new Date(data.from)), lt(schema.sessions.startsAt, new Date(data.to))), eq(schema.sessions.status, "open")))',
    );
    // The whole list is never read, and the rows of the other sections are as they were.
    expect(planning).not.toContain('"week": await sessionData.list');
    expect(planning).toContain("...(await getPlanningRows())");
    expect(planning).toContain('items={data["week"].items}');
    expect(planning).toContain("resetScroll: false");
  });

  test("the first calendar keeps the bare address, the next one its section's name", () => {
    const planning = page()(route);
    expect(planning).toContain('"week": shaped(s.week, /^\\d{4}-W\\d{2}$/)');
    expect(planning).toContain('"later.week": shaped(s["later.week"], /^\\d{4}-W\\d{2}$/)');
    expect(planning).toContain('"open": _open, "later.open": _open1, ...period');
  });

  test("a section named calendar does not take the name of the kit's own function", () => {
    const planning = page(spec.replace("week: { records", "calendar: { records"))(route);
    expect(planning).toContain("const calendarShown = calendarRange({");
  });

  test("a model with a calendar page looks as it does there", () => {
    const planning = page(
      `${spec}  schedule: { calendar: { model: Session, duration: classType.durationMinutes, title: classType } }\n`,
    )(route);
    expect(planning).toContain("minutes.get(row.classTypeId)");
  });

  test("visitors who may not read the records get the page without them", () => {
    const planning = page(
      undefined,
      "signIn: { providers: [google] }\ndefaultAccess: private\nroles: { admin: all, member: { pages: all, read: all } }\ndefaultRole: member\nadmins: [o@studio.ax]\npublic: { pages: [planning], read: [ClassType] }\n",
    )(route);
    expect(planning).toContain(".catch(unlessRefused);\n    if (!rows) return null;");
    expect(planning).toContain('{data["week"] && (');
  });

  test("a landing page draws both views as a page of sections does", () => {
    const planning = page(
      spec.replace("    sections:\n      story: { text: }\n", "    landing:\n      hero:\n"),
    )(route);
    expect(planning).toContain("LandingLayout");
    expect(planning).toContain('{data["types"].length > 0 && (\n            <ModelTable');
    expect(planning).toContain('items={data["week"].items}');
    expect(planning).toContain('"later.week": shaped(s["later.week"], /^\\d{4}-W\\d{2}$/)');
    expect(planning).not.toContain('"week": await sessionData.list');
    // In the section's own frame and heading, with no card.
    expect(planning).not.toContain("cards={");
  });

  test("calendars placed by different dates each start a new record with their own", () => {
    const text = spec
      .replace("startsAt: datetime!,", "startsAt: datetime!, endsAt: datetime!, held: date,")
      .replace("view: calendar, where: { status: open }", "view: calendar, starts: startsAt")
      .replace(
        "later: { records: Session, view: calendar }",
        "later: { records: Session, view: calendar, starts: endsAt }\n      days: { records: Session, view: calendar, starts: held }",
      );
    const file = page(text);
    expect(file(route)).toContain('to: "/sessions/new", search: { startsAt: start }');
    expect(file(route)).toContain('to: "/sessions/new", search: { endsAt: start }');
    expect(file(route)).toContain('to: "/sessions/new", search: { held: start.slice(0, 10) }');
    const form = file("src/routes/sessions/new.tsx");
    expect(form).toContain(
      "optional({ startsAt: text(s.startsAt, 40), endsAt: text(s.endsAt, 40), held: text(s.held, 40) })",
    );
    expect(form).toContain(
      "...(search.endsAt ? { endsAt: instantOf(search.endsAt, shownZone(app.timeZone)) } : {})",
    );
    expect(form).toContain("...(search.held ? { held: search.held } : {})");
    // Two calendar pages of one model as well.
    const pages = page(
      `${spec.slice(0, spec.indexOf("pages:"))}pages:\n  planning: { calendar: { model: Session, starts: startsAt } }\n  ends: { calendar: { model: Session, starts: endsAt } }\n  sessions: { crud: Session }\n`.replace(
        "startsAt: datetime!,",
        "startsAt: datetime!, endsAt: datetime!,",
      ),
    );
    expect(pages("src/routes/ends/index.tsx")).toContain("search: { endsAt: start }");
    expect(pages("src/routes/sessions/new.tsx")).toContain("endsAt: text(s.endsAt, 40)");
  });

  test("the kit's calendar is in an app that draws one, and in no other", () => {
    expect(page()("src/kit/Calendar.tsx")).not.toBe("");
    expect(page(spec.replaceAll("view: calendar", "view: cards"))("src/kit/Calendar.tsx")).toBe("");
    // A new record can start at the hour chosen there.
    expect(page()("src/routes/sessions/new.tsx")).toContain("startsAt: text(s.startsAt, 40)");
  });
});

test("a page's frame: site for everyone, with the workspace for one who may open it; none bare", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
models:
  Session:
    fields:
      startsAt: datetime
  Booking:
    fields:
      session: Session
pages:
  schedule:
    calendar: Session
  mine:
    crud: Booking
  sessions:
    crud: Session
  board:
    sections:
      today: { records: Session }
navigation:
  main: [schedule, mine, sessions, board]
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles:\n  admin: {}\n  member:\n    pages: [mine]\npublic: { pages: [schedule], read: [Session] }\n",
    },
    ir,
  ).auth as AuthIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  schedule: { frame: site }\n  mine: { frame: site }\n  board: { frame: none }\n",
    },
    ir,
  ).ux;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux });
  const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";
  const root = file("src/routes/__root.tsx");
  expect(root).toContain('const sitePageRoutes = ["/schedule", "/mine"];');
  expect(root).toContain('const bareRoutes = ["/board"];');
  // The site frame links to the workspace (sessions, the first app page the viewer may open).
  expect(root).toContain('{ to: "/sessions", access: pageAccess["sessions"] }');
  expect(root).not.toContain('{ to: "/board"');
  expect(root).toContain("onSignOut={viewer ? signOut : undefined}");
  // A guest may open the schedule, a page of the workspace once it has no frame of its own: the
  // header still asks them to sign in, and Workspace is for those signed in (T3902).
  const unframed = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    ux: ux && { ...ux, pages: { ...ux.pages, schedule: {} } },
  }).find((f) => f.path === "src/routes/__root.tsx")?.content;
  const header = siteHeader(unframed);
  expect(header(null)).toEqual({ to: "/sign-in", label: "Sign in" });
  expect(header({ id: "1" })).toEqual({ to: "/schedule", label: "Workspace" });
  // The members' page is in the site's menu for those who may open it.
  expect(file("src/generated/site.ts")).toContain('access: pageAccess["mine"]');
});

// The site's menu in groups (§4): each with its links and their access, in the spec's order.
test("siteNavigation's groups are in the site's frame, with who may open each link", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Studio }
pages:
  about: { sections: { story: { text: } } }
  prices: { sections: { list: { text: } } }
  mine: { sections: { own: { text: } } }
siteNavigation:
  studio: [prices, mine]
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all, member: { pages: [mine] } }\npublic: { pages: [about, prices] }\n",
    },
    ir,
  ).auth as AuthIR;
  const text = "smithableUx: 0.1\npages:\n  about: { frame: site }\n  mine: { frame: site }\n";
  const ux = validateUx({ path: "smithable.ux.yml", text }, ir, [], auth).ux;
  const site = generateApp(ir, { smithableVersion: "0.0.0", auth, ux }).find(
    (f) => f.path === "src/generated/site.ts",
  )?.content;
  expect(site).toMatch(/menu: \[\s*\{ to: "\/about"/);
  expect(site).toMatch(
    /label: "Studio",\s*items: \[\s*\{ to: "\/prices"[^}]*\},\s*\{[^}]*to: "\/mine"/,
  );
  expect(site).toContain('import { pageAccess, pageUi } from "#/generated/pages";');
});

// T7021: a link to a part of a page, and the header's one filled button, with the part's anchor there.
test("the site's menu leads to a section, and its button is in the frame with its own words", () => {
  const spec = (more: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1
app: { name: Studio }
pages:
  home: { landing: { hero: { hero: }, ourStory: { text: }, prices: { pricing: } } }
  about: { sections: { story: { text: } } }
${more}`,
    }).ir as SpecIR;
  const files = (more: string, said = "") => {
    const ir = spec(more);
    const auth = validateAuth(
      {
        path: "smithable.auth.yml",
        text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\nroles: { admin: all }\npublic: { pages: [home, about] }\n",
      },
      ir,
    ).auth as AuthIR;
    const content = validateContent(
      { path: "smithable.content.yml", text: `smithableContent: 0.1\n${said}` },
      ir,
    ).content;
    const app = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
    return (path: string) =>
      app.flatMap((f) => (f.path.startsWith(path) ? [f.content] : [])).join("\n");
  };
  const plain = files("siteNavigation: [about]\n")("src/generated/site.ts");
  expect(plain).not.toMatch(/hash|button/);
  const more =
    "siteNavigation: { main: [{ page: home, section: ourStory }, about], button: { page: home, section: prices } }\n";
  const own = files(more);
  const site = own("src/generated/site.ts");
  expect(site).toMatch(/menu: \[\s*\{\s*to: "\/home",\s*hash: "ourStory",\s*label: "Our story"/);
  expect(site).toMatch(/button: \{\s*to: "\/home",\s*hash: "pricing",\s*label: "Prices"/);
  // The anchors those links name are on the page.
  for (const id of ["ourStory", "pricing"]) expect(own("src/routes/")).toContain(`id="${id}"`);
  const named = files(
    more,
    "menus: { button: { label: See prices } }\npages: { home: { ourStory: { menu: Who we are } } }\n",
  )("src/generated/site.ts");
  expect(named).toContain('label: "Who we are"');
  expect(named).toMatch(/button: \{[^}]*label: "See prices"/);
});

test("the header draws the filled button for who may open it, and a section's link by its anchor", async () => {
  const anchors = (node: unknown): Record<string, unknown>[] => {
    if (Array.isArray(node)) return node.flatMap(anchors);
    if (!node || typeof node !== "object") return [];
    const { type, props } = node as { type: unknown; props: Record<string, unknown> };
    // The menu is a component of its own, drawn here with what the header gives it.
    if (typeof type === "function" && type.name === "SiteMenu") return anchors(type(props));
    return [...(type === "a" ? [props] : []), ...anchors(props?.children)];
  };
  const part = { to: "/", hash: "prices", label: "Prices" };
  const draw = async (button?: object) =>
    anchors(
      await siteFrame({
        appName: "Studio",
        site: { menu: [{ to: "/", label: "Home" }, part], ...(button ? { button } : {}) },
      }),
    );
  const filled = (all: Record<string, unknown>[]) =>
    all.filter((a) => a["data-part"] === "site-button");
  const plain = await draw();
  expect(filled(plain)).toEqual([]);
  // Two links to one page: the section's is the open one only while the address names it.
  expect(plain.filter((a) => a.hash)).toContainEqual(
    expect.objectContaining({ to: "/", hash: "prices", activeOptions: { includeHash: true } }),
  );
  const [button, ...more] = filled(await draw({ to: "/", hash: "contact", label: "Write to us" }));
  expect(button).toMatchObject({ to: "/", hash: "contact", children: "Write to us" });
  expect(more).toEqual([]);
  const guarded = { to: "/mine", label: "Mine", access: { roles: ["member"] } };
  expect(filled(await draw(guarded))).toEqual([]);
});

// The frame leaves out a link to signing in when the look file says so (Landing.tsx), so a guest
// sees neither Sign in nor Workspace only while signing in is the one way they are offered (T3902).
test("with Sign in hidden from visitors, a guest's header offers no other way in", async () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Quay }\nmodels:\n  Session: { fields: { startsAt: datetime } }\npages:\n  about: { sections: { story: { text: } } }\n  sessions: { crud: Session }\nnavigation:\n  main: [sessions]\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all }\npublic: { pages: [about, sessions], read: [Session] }\n",
    },
    ir,
  ).auth as AuthIR;
  const ux = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\nheader: { signIn: false }\npages:\n  about: { frame: site }\n",
    },
    ir,
  ).ux;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux });
  const file = (path: string) => files.find((f) => f.path === path)?.content;
  expect(file("src/generated/site.ts")).toContain('hidden: ["signIn"]');
  const header = siteHeader(file("src/routes/__root.tsx"));
  const offered = async (hidden: string[]) =>
    links(await siteFrame({ appName: "Quay", link: header(null), site: { hidden } }));
  expect(await offered(["signIn"])).toEqual([]);
  expect(await offered([])).toContainEqual({ to: "/sign-in", label: "Sign in" });
});

test("the site's frame says what its top bar leaves out, and nothing when all is shown (T3868)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Quay }\npages:\n  home: { route: /, landing: { hero: } }\n",
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const site = (text: string) => {
    const ux = validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir).ux;
    return generateApp(ir, { smithableVersion: "0.0.0", auth, ux }).find(
      (f) => f.path === "src/generated/site.ts",
    )?.content;
  };
  expect(site("")).not.toContain("hidden");
  expect(site("header: { signIn: false, bar: false }\n")).toContain('hidden: ["bar", "signIn"]');
});
