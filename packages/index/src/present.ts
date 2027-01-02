// Smith's presentation of an app (docs/design/smith-first.md §3): five short parts, each built
// from the spec, the auth file and the content file by rule, so nothing Smith says about the app
// can be wrong. Each part names the concepts of Behavior it covers, so "that page" in the next
// line resolves without a model, and the mascot's expression for it.
import {
  type AuthIR,
  article,
  type ContentIR,
  emptyContent,
  type FieldIR,
  humanize,
  listed,
  lowerLabel,
  type ModelIR,
  pageAccess,
  pageModel,
  plural,
  publicSitePages,
  type SpecIR,
} from "@smithable/core";
import { grantWords, pagesNamed, pageTitle, roleWord, wordsFor } from "./summary.js";

/** One part of the presentation, in Smith's words. */
export interface Part {
  part: "app" | "pages" | "roles" | "visitors" | "signedIn";
  /** One to three plain sentences. */
  text: string;
  /** Behavior's concepts the part covers: "app", "page:home", "role:member", "public", "signIn". */
  concepts: string[];
  /** The mascot's expression beside it. */
  expression: "happy" | "pointing" | "waiting" | "proud";
  /** The parts of the full presentation it stands for, whose questions it asks (brief). */
  covers?: Part["part"][];
}

/** A page as a visitor would name it, with its kind in a word where the title does not say it. */
function pageWords(ir: SpecIR, content: ContentIR, id: string): string {
  const page = ir.pages.find((p) => p.id === id);
  if (!page) return humanize(id).toLowerCase();
  const { pluralLabel, modelNamed } = wordsFor(ir, content);
  const title = content.pages[id]?.title;
  const crud = pageModel(page);
  const model = crud === undefined ? undefined : modelNamed(crud);
  if (title) return title.toLowerCase();
  if (page.pattern.kind === "landing") return `the ${humanize(id).toLowerCase()} page`;
  if (model) return pluralLabel(model).toLowerCase();
  const kind = page.pattern.kind;
  const named = humanize(id).toLowerCase();
  return kind === "calendar"
    ? `a ${named} calendar`
    : kind === "dashboard"
      ? `the ${named} dashboard`
      : kind === "articles"
        ? `the ${named}`
        : named;
}

/**
 * The pages as Smith names them, no two alike. Pages that would read the same (my-bookings and
 * bookings, both "bookings") are named by their ids instead, until no two read alike: a renamed
 * page may meet a third page's words (one titled "My bookings"). Two ids that read alike
 * (myBookings and my-bookings, on routes of their own) are written as they are. A page only moves
 * forward (words, the id read out, the id), so the loop ends.
 */
function pageNames(ir: SpecIR, content: ContentIR, pages: SpecIR["pages"]): Map<string, string> {
  const byId = (id: string) => humanize(id).toLowerCase();
  const said = new Map(pages.map((p) => [p.id, pageWords(ir, content, p.id)]));
  for (let changed = true; changed; ) {
    changed = false;
    const all = [...said.values()];
    for (const [id, w] of said) {
      if (w === id || all.filter((x) => x === w).length < 2) continue;
      const twin = pages.some((o) => o.id !== id && byId(o.id) === w);
      if (w === byId(id) && !twin) continue;
      said.set(id, w === byId(id) ? id : byId(id));
      changed = true;
    }
  }
  return said;
}

/** The five parts of Smith's presentation of the app. */
export function present(ir: SpecIR, auth?: AuthIR, content: ContentIR = emptyContent()): Part[] {
  const parts: Part[] = [];
  const name = ir.app.name;
  const { many, modelNamed } = wordsFor(ir, content);
  const kinds = (names: string[]) => names.map((m) => humanize(plural(m)).toLowerCase());

  // 1. The app.
  parts.push({
    part: "app",
    text: ir.app.description
      ? `This is ${name}. ${ir.app.description.replace(/\.?$/, ".")}`
      : ir.models.length
        ? `This is ${name}, an app with ${listed(kinds(ir.models.map((m) => m.name)))}.`
        : `This is ${name}.`,
    concepts: ["app"],
    expression: "happy",
  });

  // 2. The pages: the public ones first, then the signed-in ones.
  if (ir.pages.length) {
    const ordered = [...ir.pages].sort((a, b) => Number(b.route === "/") - Number(a.route === "/"));
    const open = ordered.filter((p) => !auth || auth.public.pages.includes(p.id));
    const closed = ordered.filter((p) => !open.includes(p));
    const said = pageNames(ir, content, ordered);
    const words = (pages: typeof ordered) => listed(pages.map((p) => said.get(p.id) ?? ""));
    const text =
      open.length && closed.length
        ? `It has ${words(open)} for everyone, and for those who sign in: ${words(closed)}.`
        : open.length
          ? `It has ${words(open)}, open to everyone.`
          : `It has ${words(closed)}, for those who sign in.`;
    parts.push({
      part: "pages",
      text,
      concepts: ordered.map((p) => `page:${p.id}`),
      expression: "pointing",
    });
  }

  // 3. The roles, and how one signs in.
  if (auth) {
    if (auth.signIn === "none") {
      parts.push({
        part: "roles",
        text: `Nobody signs in: everything is on the public pages${
          auth.public.read.length ? `, where anyone reads ${listed(kinds(auth.public.read))}` : ""
        }.`,
        concepts: ["signIn"],
        expression: "pointing",
      });
    } else {
      const roles = auth.roles.filter((r) => r.name !== "admin");
      const how = listed(
        auth.signIn.providers.map((p) =>
          p === "email" ? "a code sent to their email" : humanize(p),
        ),
        "or",
      );
      const who = auth.signIn.selfSignUp === false ? "Invited people" : "People";
      // The admin role first, then the others with what they are for (Johan, 2026-10-30), by the
      // description's shape: a noun phrase ("A student who books classes.") as an appositive, a
      // verb phrase ("Works with customers.") after "which".
      const what = (r: (typeof roles)[number]) => {
        const d = r.description?.trim().replace(/\.$/, "");
        if (!d) return "";
        // Several sentences ("Reception. Runs the day.") are kept as written, in parentheses.
        if (/[.!?] /.test(d)) return ` (${d})`;
        // Only the first word changes, and an abbreviation there stays.
        const [first = "", ...rest] = d.split(" ");
        const after = [lowerLabel(first), ...rest].join(" ");
        return /^(A|An|The) /.test(d) ? `, ${after}` : `, which ${after}`;
      };
      const each = roles.map((r) => `${article(r.name)} role${what(r)}`);
      const named =
        roles.length === 1
          ? `There is an admin role, which can do everything, and ${each[0]}.`
          : roles.length
            ? `There is an admin role, which can do everything; ${each.slice(0, -1).join("; ")}; and ${each.at(-1)}.`
            : "Everyone who signs in has the same role; admins do everything.";
      parts.push({
        part: "roles",
        text: `${who} sign in with ${how}. ${named}`,
        concepts: ["signIn", ...auth.roles.map((r) => `role:${r.name}`)],
        expression: "pointing",
      });
    }
  }

  // 4. Visitors: what is open without signing in (with no sign-in at all, part 3 said it).
  if (auth && auth.signIn !== "none") {
    const open = [
      ...(auth.public.pages.length
        ? [`see ${listed(auth.public.pages.map((p) => pageWords(ir, content, p)))}`]
        : []),
      ...(auth.public.read.length ? [`read ${listed(kinds(auth.public.read))}`] : []),
      ...(auth.public.create.length ? [`add ${listed(kinds(auth.public.create))}`] : []),
    ];
    const rest = ir.pages.filter((p) => !auth.public.pages.includes(p.id)).length
      ? " Everything else needs an account."
      : "";
    parts.push({
      part: "visitors",
      text: open.length
        ? `Anyone on the internet can ${listed(open)}.${rest}`
        : "Nothing is open without signing in.",
      concepts: ["public"],
      expression: "waiting",
    });
  }

  // 5. Signed in: what each role may do, the record rule included.
  if (auth && auth.signIn !== "none") {
    // With private records, "their own records only" is said of the roles it holds for: a role
    // whose read grant names kinds sees everyone's of those, its own of the rest (T1685). It is
    // what they see: a write grant changes records, it does not show them.
    const others = auth.roles.filter((r) => r.name !== "admin");
    const reads = (r: (typeof others)[number]) =>
      r.grants === "all" ||
      r.grants.read === "all" ||
      (r.grants.read?.length &&
        ir.models.every((m) => r.grants !== "all" && r.grants.read?.includes(m.name)))
        ? "all"
        : r.grants.read?.length
          ? r.grants.read
          : undefined;
    const perRole = auth.defaultAccess !== "shared" && others.some((r) => reads(r));
    const own = (r: (typeof others)[number]) => {
      const read = reads(r);
      if (!read) return ["sees only their own records"];
      return read === "all" ? [] : ["sees only their own records of the rest"];
    };
    const rule =
      auth.defaultAccess === "shared"
        ? "Everyone who signs in sees all records and changes the ones they own"
        : "Everyone who signs in sees only their own records";
    const roles = others.map((r) => {
      const granted = grantWords(r, {
        pages: (ids) => pagesNamed(ids.map((id) => pageTitle(ir, content, id))),
        kinds: (n) => {
          const model = modelNamed(n);
          return model ? many(model) : n;
        },
      });
      const said = granted === "only their own records" ? [] : granted.split("; ");
      return `the ${r.name} role ${listed(perRole ? [...said, ...own(r)] : said.length ? said : [granted])}`;
    });
    const lead = perRole
      ? roles.join("; ").replace(/^t/, "T")
      : `${rule}${roles.length ? `; ${roles.join("; ")}` : ""}`;
    const pages = auth.roles.length
      ? ir.pages.filter(
          (p) => !auth.public.pages.includes(p.id) && pageAccess(p, auth).roles.length,
        )
      : [];
    parts.push({
      part: "signedIn",
      text: `${lead}. Admins do everything.`,
      concepts: [...auth.roles.map((r) => `role:${r.name}`), ...pages.map((p) => `page:${p.id}`)],
      expression: "proud",
    });
  }
  return parts;
}

/**
 * Smith's short presentation of the app (Johan, 2026-12-05: "the app very shortly"): one part, what
 * the app is for and who uses it, in two or three sentences, by rule from the spec. It stands for
 * the five parts of `present`, so their questions are asked with it; what each role may open and
 * do is said on request (the ready prompts), not here.
 */
export function brief(ir: SpecIR, auth?: AuthIR, content: ContentIR = emptyContent()): Part[] {
  const full = present(ir, auth, content);
  const app = full[0];
  if (!app) return [];
  const who = whoUses(ir, auth);
  return [
    {
      part: "app",
      text: [app.text, who, ...choosers(ir, auth, content)].filter(Boolean).join(" "),
      concepts: [...new Set(full.flatMap((p) => p.concepts))],
      expression: "happy",
      covers: full.map((p) => p.part),
    },
  ];
}

/**
 * A role that sees everyone's records of a kind only to choose one, for a record it adds: said, with
 * every record it may choose one for, since a first build may give it that unasked (T7335).
 */
function choosers(ir: SpecIR, auth: AuthIR | undefined, content: ContentIR): string[] {
  const label = (m: ModelIR) => lowerLabel(content.models[m.name]?.label ?? humanize(m.name));
  return (auth?.roles ?? []).flatMap(({ name, grants }) => {
    if (name === "admin" || grants === "all" || !Array.isArray(grants.read)) return [];
    const has = (names: string[] | "all" | undefined, kind: string) =>
      names === "all" || !!names?.includes(kind);
    const people = roleWord(humanize(name).toLowerCase());
    return ir.models.flatMap((kind) => {
      const points = (f: FieldIR) =>
        !f.byApp && f.type.kind === "relation" && !f.type.many && f.type.model === kind.name;
      const added = ir.models.filter((m) => has(grants.create, m.name) && m.fields.some(points));
      return has(grants.read, kind.name) &&
        added.some((m) => m.fields.some((f) => f.required && points(f))) &&
        ![grants.create, grants.write, grants.delete].some((names) => has(names, kind.name))
        ? [
            `${people.charAt(0).toUpperCase()}${people.slice(1)} see every ${label(kind)}, to choose one for ${listed(
              added.map((m) => article(label(m))),
              "or",
            )}.`,
          ]
        : [];
    });
  });
}

/** Who uses the app, in one sentence: the role names as they are (no plurals to get wrong). */
function whoUses(ir: SpecIR, auth?: AuthIR): string {
  if (!auth) return "";
  if (auth.signIn === "none") return "Anyone can use it, without signing in.";
  const roles = auth.roles
    .filter((r) => r.name !== "admin")
    .map((r) => humanize(r.name).toLowerCase());
  const signers = roles.length
    ? `people sign in as ${listed(roles, "or")}`
    : "admins sign in to run it";
  return publicSitePages(ir, auth).length
    ? `Anyone can see its public pages; ${signers}.`
    : `${signers.charAt(0).toUpperCase()}${signers.slice(1)}.`;
}

/** One stop of Smith's walk through the preview: the page's address and his line there. */
export interface WalkStop {
  /** The preview path the stop opens. */
  path: string;
  /** The page as the chip that proposes it names it ("the bookings page"). */
  name: string;
  /** One short sentence. */
  text: string;
}

/** How many pages the walk shows: a few, not all (T3184). */
const WALK_PAGES = 4;

/**
 * Smith's walk through the preview after "Show me the app" (T3184; Johan, 2026-12-05): a few of
 * the app's main pages, by rule from the spec, one line at each. The way in comes first (the page
 * at "/", then landing pages, which the menu leaves out), then the menus' pages in their order,
 * those open to everyone before those for people who sign in (the preview is signed in as the
 * owner, so it shows them all). Pages whose address takes a value (a record's own) are left out.
 */
export function walk(ir: SpecIR, auth?: AuthIR, content: ContentIR = emptyContent()): WalkStop[] {
  const signs = auth !== undefined && auth.signIn !== "none";
  const access = (p: SpecIR["pages"][number]) => (auth ? pageAccess(p, auth) : undefined);
  const rank = (p: SpecIR["pages"][number]) =>
    p.route === "/" ? 3 : p.pattern.kind === "landing" ? 2 : !signs || access(p)?.public ? 1 : 0;
  const menus = new Set(ir.navigation.flatMap((m) => m.pages));
  // Pages in no menu are not main pages, except the way in.
  const wayIn = ir.pages.filter((p) => !menus.has(p.id) && rank(p) >= 2).map((p) => p.id);
  const order = [...menus, ...wayIn]
    .map((id) => ir.pages.find((p) => p.id === id))
    .filter((p): p is SpecIR["pages"][number] => p !== undefined && !p.route.includes("$"))
    .sort((a, b) => rank(b) - rank(a));
  const said = pageNames(ir, content, order);
  const stops = order.slice(0, WALK_PAGES).map((page, at) => {
    // A page with a title of its own is named by it, as written, unless another page has it too.
    const own = content.pages[page.id]?.title;
    const title =
      own &&
      order.filter((p) => content.pages[p.id]?.title?.toLowerCase() === own.toLowerCase())
        .length === 1
        ? own
        : undefined;
    const words = said.get(page.id) ?? "";
    const name = title
      ? `“${title}”`
      : /^(the|a|an) /.test(words) || / page$/.test(words)
        ? words
        : `the ${words} page`;
    const open = !signs || access(page)?.public;
    const description = page.description?.trim().replace(/\.$/, "");
    const roles = (access(page)?.roles ?? []).filter((r) => r !== "admin");
    // A description is said as written, a sentence of its own: it may start with a name.
    const tail = description
      ? `. ${description}`
      : at === 0 && rank(page) >= 2 && open
        ? ", the first thing visitors see"
        : !signs
          ? ""
          : open
            ? ", open to everyone"
            : roles.length
              ? `, for those who sign in as ${listed(roles, "or")}`
              : ", for admins";
    return { path: page.route, name, tail };
  });
  // Names that still read alike once written out are told apart by their addresses.
  return stops.map(({ path, name, tail }) => {
    const named = stops.filter((o) => o.name === name).length > 1 ? `the page at ${path}` : name;
    return { path, name: named, text: `This is ${named}${tail}.` };
  });
}
