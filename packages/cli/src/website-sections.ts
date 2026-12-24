// The local crawl is the only input with page boundaries and HTML. Never reconstruct
// them from a hosted text corpus, and never send the sample track's source words on.
import {
  applyOperations,
  type OperationArgs,
  type SpecIR,
  validateAuth,
  YamlEditor,
  type YamlValue,
} from "@smithable/core";
import { parse } from "node-html-parser";
import { type SiteReadPage, sameSiteAddress } from "./site-bundle.js";
import { inlineHidden } from "./site-validation.js";

type Block = {
  title: string;
  lines: string[];
  items: string[];
  prose: boolean;
  photos: number;
  form: boolean;
  lead: boolean;
};
type Action = { path: string; label: string; phone?: string };
const pathOf = (url: URL) =>
  (url.pathname.replace(/\/index\.html?$/iu, "/").replace(/\/+$/u, "") || "/") + url.search;
const clean = (value: string) => value.replace(/\s+/gu, " ").trim();

export function websitePages(pages: SiteReadPage[], full: boolean) {
  return pages.map(({ html, url }, index) => {
    const root = parse(html, { comment: false });
    for (const node of root.querySelectorAll(
      'script,style,template,footer,[hidden],[aria-hidden="true"]',
    ))
      node.remove();
    for (const node of root.querySelectorAll("[style]"))
      if (inlineHidden(node.getAttribute("style") ?? "")) node.remove();
    const body = root.querySelector("main") ?? root.querySelector("body") ?? root;
    const path = pathOf(new URL(url));
    const blocks: Block[] = [];
    const actions: Action[] = [];
    let current: Block | undefined;
    const start = (title: string, lead = false) => {
      current = {
        title: full ? title : "",
        lines: [],
        items: [],
        prose: false,
        photos: 0,
        form: false,
        lead,
      };
      blocks.push(current);
    };
    for (const el of root.querySelectorAll("h1,h2,h3,p,img,form,li,a[href]")) {
      const inside = body === root || el.closest("main,body") === body;
      if (el.tagName === "A") {
        if (!el.closest("header") && (!inside || blocks.length > 1)) continue;
        const href = el.getAttribute("href")?.trim();
        if (!href) continue;
        const label = full ? clean(el.text).slice(0, 150) : "";
        if (/^tel:\+?[\d ().-]{4,24}$/i.test(href)) {
          actions.push({ path: "tel", label, phone: full ? href.slice(4) : "" });
          continue;
        }
        if (!URL.canParse(href, url)) continue;
        const to = new URL(href, url);
        if (!sameSiteAddress(to.href, url) || to.username || to.password) continue;
        actions.push({ path: pathOf(to), label });
        continue;
      }
      if (
        !inside ||
        el.closest("nav") ||
        (el.closest("header") && !el.closest("main") && el.tagName !== "H1")
      )
        continue;
      const card = el.closest("article");
      if (
        current &&
        card?.parentNode &&
        card.parentNode.children.filter((child) => child.tagName === "ARTICLE").length >= 2 &&
        card.querySelector("h3")
      ) {
        if (el === card.querySelector("h3"))
          current.items.push(full ? clean(card.structuredText) : "");
        continue;
      }
      if (/^H[123]$/.test(el.tagName) && !el.closest("li")) {
        const title = clean(el.text);
        if (title) start(title, !blocks.length && el.tagName === "H1");
        continue;
      }
      if (el.tagName === "FORM" && !current) start("");
      if (!current) continue;
      if (el.tagName === "FORM") current.form = true;
      if (el.tagName === "IMG") current.photos++;
      if (el.tagName === "P" && !el.closest("li,form") && clean(el.text)) {
        current.prose = true;
        if (full) current.lines.push(clean(el.text));
      }
      if (el.tagName === "LI" && !el.parentNode?.closest("li") && clean(el.text))
        current.items.push(full ? clean(el.text) : "");
    }
    return { index, path, blocks, actions };
  });
}

type Page = ReturnType<typeof websitePages>[number];
function mainAction(pages: Page[]) {
  const forms = new Set(pages.filter((p) => p.blocks.some((b) => b.form)).map((p) => p.path));
  const counts = new Map<string, number>();
  const choices = new Map<string, Action>();
  for (const page of pages) {
    const seen = new Set<string>();
    for (const a of page.actions) {
      if (
        a.phone === undefined &&
        !forms.has(a.path) &&
        !/(?:book|reserv|appointment|quote|boka)/i.test(a.path)
      )
        continue;
      if (seen.has(a.path)) continue;
      seen.add(a.path);
      counts.set(a.path, (counts.get(a.path) ?? 0) + 1);
      if (!choices.has(a.path)) choices.set(a.path, a);
    }
  }
  return [...choices.values()].sort(
    (a, b) => (counts.get(b.path) ?? 0) - (counts.get(a.path) ?? 0),
  )[0];
}

/** An address the app can take as it is. */
const PLAIN = /^\/(?:[a-z][a-z0-9-]*)?$/;

/**
 * The site's pages and blocks in the draft. A sample has none of the source's words, so there a
 * page or a section is placed only where a visitor finds something: a form the draft lacks, or a
 * section the draft wrote itself (T3720). `placed` is given the crawl's numbers of the pages not
 * made for that reason, and the app's page for each one that was. The full track places every page
 * and block.
 */
export function placeWebsitePages(
  files: Record<string, string>,
  ir: SpecIR,
  pages: Page[],
  full: boolean,
  placed: (leftOut: number[], made: Map<number, string>) => void = () => {},
) {
  if (!pages.length) return files;
  if (pages.reduce((n, p) => n + p.blocks.length, 0) > 200)
    throw new Error(
      "This website has more than 200 heading blocks. Import a smaller set of pages.",
    );
  const auth = validateAuth({
    path: "smithable.auth.yml",
    text: files["smithable.auth.yml"] ?? "",
  }).auth;
  const steps: { op: string; args: OperationArgs }[] = [];
  const add = (op: string, args: OperationArgs) => steps.push({ op, args });
  const content = new YamlEditor(files["smithable.content.yml"] ?? "smithableContent: 0.1\n");
  const names = new Set([...ir.pages.map((p) => p.id), ...ir.models.map((m) => m.name)]);
  function unique(base: string) {
    let id = base;
    for (let i = 2; names.has(id); i++) id = base + i;
    names.add(id);
    return id;
  }
  const assigned = new Map<string, string>();
  const routes = new Set(ir.pages.map((p) => p.route));
  function addPage(page: string, path: string) {
    let route = !routes.has(path) && PLAIN.test(path) ? path : `/${page.toLowerCase()}`;
    while (routes.has(route)) route += "x";
    routes.add(route);
    add("addLandingPage", { page, route });
  }
  /** A contact page's address: the first that no page has, of the draft or (the full track) the site. */
  const contactPath = (mayShare: (path: string) => boolean = () => false) =>
    ["/contact", "/contact-us", "/get-in-touch"].find(
      (path) =>
        !(full && pages.some((p) => p.path === path)) && (!routes.has(path) || mayShare(path)),
    ) ?? "/contact";
  const menu = ir.navigation.find((n) => n.name === "main")?.pages.slice() ?? [];
  const create = auth?.public.create.slice() ?? [];
  const action = mainAction(pages);
  const isPublic = (id: string) =>
    !auth || auth.signIn === "none" || auth.public.pages.includes(id);
  // Where a visitor can write already: one form is enough for a sample.
  let formPage = full
    ? undefined
    : ir.pages.find(
        (p) =>
          isPublic(p.id) &&
          p.sections.some(
            (s) =>
              s.form && (!auth || auth.signIn === "none" || auth.public.create.includes(s.form)),
          ),
      )?.id;
  const left: number[] = [];
  const made = new Map<number, string>();
  const forms: string[] = [];
  let home = "",
    hero = "";
  for (const source of pages) {
    const first = source.index === 0;
    if (!first && !source.blocks.length) {
      if (!full) left.push(source.index);
      continue;
    }
    const form = source.blocks.some((b) => b.form) && !formPage;
    const drafted = (path: string) =>
      ir.pages.find(
        (p) =>
          p.route === path &&
          p.pattern.kind === "landing" &&
          (!auth || auth.signIn === "none" || auth.public.pages.includes(p.id)) &&
          !Array.from(assigned.values()).includes(p.id),
      );
    // A page with a form is the app's contact page, whatever the site called it, unless the site's
    // own address can be kept (the full track).
    const path = first
      ? "/"
      : full && (PLAIN.test(source.path) || !form)
        ? source.path
        : form
          ? contactPath((p) => drafted(p) !== undefined)
          : `/website${source.index + 1}`;
    const existing = drafted(path);
    // The start page is made even so when the draft has none at "/".
    if (!full && !existing && !form && !(first && !routes.has("/"))) {
      left.push(source.index);
      continue;
    }
    const page = existing?.id ?? unique(`website${source.index + 1}`);
    assigned.set(source.path, page);
    made.set(source.index, page);
    if (!existing) addPage(page, path);
    if (!menu.includes(page)) menu.push(page);
    const at = ["pages", page];
    const sections = existing?.sections ?? [];
    const existingHero = sections.find((s) => s.kind === "hero");
    let heading = existingHero?.name ?? "hero";
    if (existing && !existingHero) {
      // A custom section can already own the name "hero".
      while (sections.some((s) => s.name === heading)) heading += "x";
      add("addSection", {
        page,
        section: heading,
        kind: "hero",
        ...(sections[0] ? { before: sections[0].name } : {}),
      });
    }
    if (existingHero && sections[0] && sections[0].name !== heading)
      add("moveSection", { page, section: heading, before: sections[0].name });
    if (first) {
      home = page;
      hero = heading;
      const ux = new YamlEditor(files["smithable.ux.yml"] ?? "");
      if (ux.get(["pages", home, "sections", hero, "layout"]) === "plain")
        add("setSectionLook", {
          page: home,
          section: hero,
          key: "layout",
          value: ux.get(["pages", home, "header", "over"]) === "hero" ? "cover" : "split",
        });
    }
    const lead = source.blocks[0]?.lead ? source.blocks[0] : undefined;
    // A sample's start page is headed by the app's own name, which may still change: unsaid.
    const title =
      lead?.title ||
      source.blocks[0]?.title ||
      (full ? `Overview ${source.index + 1}` : first ? undefined : "Get in touch");
    if (title && !existing) content.put([...at, "title"], title);
    if (title && (!existing || lead?.title || !content.has([...at, heading, "title"])))
      content.put([...at, heading, "title"], title);
    if (lead?.lines.length) content.put([...at, heading, "subtitle"], lead.lines.join("\n\n"));
    let previous = heading;
    const used = new Set([heading]);
    for (const [i, block] of source.blocks.entries()) {
      if (block === lead && !block.form && !block.items.length) continue;
      const kind = block.form
        ? "contact"
        : block.photos >= 3 && !block.prose
          ? "gallery"
          : block.items.length
            ? "features"
            : block.photos
              ? "mediaText"
              : "text";
      const match = sections.find(
        (s) => !used.has(s.name) && s.kind === kind && (kind !== "contact" || s.form),
      );
      if (!full && !match && (kind !== "contact" || formPage)) continue;
      let section = match?.name ?? `block${i + 1}`;
      if (!match) {
        while (sections.some((s) => s.name === section) || used.has(section)) section += "x";
        let form: string | undefined;
        if (kind === "contact") {
          form = unique("WebsiteEnquiry");
          add("addModel", {
            model: form,
            fields: { name: "string!", email: "email!", message: "text!" },
          });
          create.push(form);
          forms.push(form);
          if (auth) add("setPublic", { create: [...create] });
        }
        add("addSection", {
          page,
          section,
          after: previous,
          ...(kind === "text" ? { text: true } : { kind }),
          ...(form ? { form } : {}),
        });
      } else add("moveSection", { page, section, after: previous });
      used.add(section);
      previous = section;
      const node = [...at, section];
      // What the draft wrote for its own section is the sample.
      if (!full && match) continue;
      if (!full) formPage = page;
      const sample = {
        features: "Services",
        contact: "Get in touch",
        gallery: "In pictures",
        mediaText: "Our work",
        text: "More information",
      }[kind];
      content.put([...node, "title"], block.title || sample);
      if (block.lines.length) content.put([...node, "text"], block.lines.join("\n\n"));
      if (kind === "features")
        content.put(
          [...node, "items"],
          block.items.map((text, j) => ({
            title: text || `Service ${j + 1}`,
          })) as YamlValue,
        );
    }
  }
  // What visitors send needs a reader (T5349): a page for administrators alone, since a list anyone
  // signed in opens could show one visitor's message to another.
  if (
    forms.length &&
    auth &&
    auth.signIn !== "none" &&
    !ir.pages.some((p) => p.pattern.kind === "data" && p.pattern.all)
  ) {
    const enquiries = unique("enquiries");
    let route = `/${enquiries}`;
    while (routes.has(route)) route += "x";
    routes.add(route);
    add("addDataPage", { page: enquiries, route, models: forms });
    menu.push(enquiries);
  }
  // A sample has no number to show, so its page would hold nothing.
  if (full && action?.phone !== undefined) {
    const contact = unique("websiteContact");
    addPage(contact, contactPath());
    add("addSection", { page: contact, section: "contact" });
    content.put(["pages", contact], {
      title: "Contact",
      hero: { title: "Contact" },
      contact: {
        title: "Call us",
        phone: action.phone,
      },
    });
    assigned.set("tel", contact);
  }
  const target =
    action && (assigned.get(action.path) ?? (formPage === home ? undefined : formPage));
  const current = ir.pages.find((p) => p.id === home)?.sections.find((s) => s.kind === "hero");
  const button =
    target ??
    current?.button ??
    [...assigned.values()].find((p) => p !== home) ??
    menu.find(
      (p) => p !== home && (!auth || auth.signIn === "none" || auth.public.pages.includes(p)),
    );
  if (home) {
    // A button that already led to a part of its page keeps leading there.
    const part = !target && current?.buttonSection;
    add("setHeroButtons", {
      page: home,
      ...(button ? { button } : {}),
      ...(part ? { buttonSection: part } : {}),
      secondButton: "none",
    });
    if (target) content.put(["pages", home, hero, "button"], action?.label || "Contact us");
    content.put(["pages", home, hero, "secondButton"], undefined);
  }
  if (menu.length) add("setNavigation", { menu: "main", pages: menu });
  const result = applyOperations(
    {
      spec: files["smithable.yml"] ?? "",
      auth: files["smithable.auth.yml"],
      content: files["smithable.content.yml"],
      ux: files["smithable.ux.yml"],
    },
    steps,
  );
  if (!result.ok) {
    const reason =
      result.diagnostics.find((d) => d.severity === "error")?.message ?? result.message;
    throw new Error(`Could not place the website sections in the draft. ${reason}`);
  }
  placed(left, made);
  return {
    ...files,
    "smithable.yml": result.files.spec,
    "smithable.content.yml": content.text,
    ...(result.files.auth ? { "smithable.auth.yml": result.files.auth } : {}),
    ...(result.files.ux ? { "smithable.ux.yml": result.files.ux } : {}),
  };
}
