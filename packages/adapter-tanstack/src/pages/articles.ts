// An articles page (`articles: Post`, docs/design/articles.md): the records newest first, 12 at
// a time, and a page per article at its address. Everything is read through the model's data
// function, so visitors see only what its public read (and its `where`) lets them: a draft is
// not found. A public articles page has the site's frame (the landing pages'), with head tags
// for links shared elsewhere; a signed-in one the app's shell.
import { kebab, type PageIR, type PatternOf, pageModel } from "@smithable/core";
import { hasSignIn } from "../auth.js";
import { looks } from "../data.js";
import { siteValue } from "../menu-rules.js";
import {
  addressOwned,
  attr,
  closedToVisitors,
  type GenContext,
  guard,
  HEADER,
  importList,
  indexPath,
  join,
  keyOf,
  modelNamed,
  names,
  ownerOf,
  recordPages,
  severalPages,
} from "../shared.js";

type ArticlesPage = PageIR & { pattern: PatternOf<"articles"> };

/** Articles in a list: this many to a page. */
const PER_PAGE = 12;

/** Whether visitors open the page (then it has the site's frame, not the app's). */
export const publicArticles = (page: PageIR, { auth }: Pick<GenContext, "auth">) =>
  page.pattern.kind === "articles" && auth.public.pages.includes(page.id);

export function articlesRoutes(page: ArticlesPage, ctx: GenContext): Record<string, string> {
  return {
    "index.tsx": listRoute(page, ctx),
    "$address.tsx": articleRoute(page, ctx),
  };
}

/** The server side both routes share: the readable articles, newest first, as cards. */
function shared(page: ArticlesPage, ctx: GenContext) {
  const { ir, t } = ctx;
  const p = page.pattern;
  const model = modelNamed(ir, p.model);
  const n = names(model, t);
  const author = p.author ? model.fields.find((f) => f.name === p.author) : undefined;
  const dateField = p.date ? model.fields.find((f) => f.name === p.date) : undefined;
  const dated = dateField?.type.kind === "scalar" && dateField.type.name === "date";
  const imports = importList()
    .add("@tanstack/react-start", "createServerFn")
    .add("zod", "z")
    .add(`${n.module}.server`, n.data)
    .add(n.module, `type ${model.name}Row`)
    .add("#/lib/viewer.server", "currentViewer");
  const [crud] = recordPages(model.name, ir);
  if (crud) imports.add("#/generated/pages", "pageAccess");
  if (dateField) imports.add("#/kit/format", dated ? "dayText" : "instantText");
  if (dateField && !dated) imports.add("#/generated/app", "app");
  // An article not on show now carries one badge, for a person who chose to see it (show-window.md §5).
  if (model.window) imports.add("#/generated/app", "app").add("#/kit/show-window", "windowMark");
  const fromWord = model.window ? ctx.t.windowFrom(model, n.ui) : "";
  if (fromWord) imports.add(n.module, n.ui);
  const picture = p.picture
    ? `row.${p.picture} ? { src: \`/files/${kebab(model.name)}/\${row.id}/${p.picture}?v=\${row.${p.picture}.file.slice(-29, -5)}\`, alt: row.${p.picture}.alt, width: row.${p.picture}.width, height: row.${p.picture}.height, generated: row.${p.picture}.generated, kind: row.${p.picture}.kind } : undefined`
    : "undefined";
  const code = `
// The row type from the model's module: a type of the data function would keep its server
// import in the page's code.
type Row = ${model.name}Row;
${
  p.date
    ? `
const dateText = (row: Row) =>
  row.${p.date} ? ${dated ? `dayText(String(row.${p.date}), { month: "long", year: true })` : `instantText(row.${p.date}, app.timeZone, { month: "long", year: true })`} : undefined;`
    : ""
}
/** An article's address under the page: its ${p.address ?? "id"}. */
const addressOf = (row: Row) => ${p.address ? `row.${p.address} || String(row.id)` : "String(row.id)"};
const hrefOf = (row: Row) => \`${page.route === "/" ? "" : page.route}/\${encodeURIComponent(addressOf(row))}\`;
/** The summary, else the body's first paragraph without its marks. */
const summaryOf = (row: Row) => {
  const first = (row.${p.body} ?? "").split(/\\n\\s*\\n/).find((b) => b.trim() && !b.trim().startsWith("#")) ?? "";
  const text = ${p.summary ? `row.${p.summary} || first` : "first"};
  const plain = text.replace(/[#*_\`>[\\]]|\\(https?:[^)]*\\)/g, "").trim();
  return plain.length > 200 ? \`\${plain.slice(0, 199)}…\` : plain || undefined;
};
const cardOf = (row: Row) => ({
  href: hrefOf(row),
  title: String(row.${p.title} ?? ""),
  summary: summaryOf(row),
  date: ${p.date ? "dateText(row)" : "undefined"},${model.window ? `\n  badge: windowMark(row.windowFrom, row.windowUntil, app.timeZone${fromWord}),` : ""}
  picture: ${picture},
});
`;
  // The date the page orders by, as articleRows() and around() take it (its model may have other
  // articles pages).
  const dates = ir.pages.some(
    (x) => x.pattern.kind === "articles" && x.pattern.model === model.name && x.pattern.date,
  );
  const by = dates ? `${p.date ? JSON.stringify(keyOf(model, p.date)) : "undefined"}, ` : "";
  // The field its articles are addressed by, as around() takes it.
  const addressed = ir.pages.some(
    (x) => x.pattern.kind === "articles" && x.pattern.model === model.name && x.pattern.address,
  );
  const at = addressed
    ? `${p.address ? JSON.stringify(keyOf(model, p.address)) : "undefined"}, `
    : "";
  return { imports, code, n, model, author, crud, by, at };
}

function listRoute(page: ArticlesPage, ctx: GenContext): string {
  const { imports, code, n, model, by } = shared(page, ctx);
  const framed = publicArticles(page, ctx);
  imports
    .add("@tanstack/react-router", "createFileRoute")
    .add("#/kit/Articles", "ArticleList")
    .add("#/kit/params", "count", "optional", "type Search")
    .add("#/generated/pages", "pageAccess")
    .add("#/kit/access", "allows")
    .add(`${n.module}.server`, n.access)
    .add("#/kit/page-guard", "guardPage");
  if (framed)
    imports
      .add("#/kit/Landing", "LandingLayout")
      .add("#/generated/app", "app")
      .add("#/generated/site", "site");
  else imports.add("#/kit/AppShell", "PageHeader");
  const header = `<h1 className="mb-6 text-3xl">{${ctx.t.pageTitleOf(page.id)}}</h1>`;
  return `${HEADER}${imports.render()}${code}
const getArticles = createServerFn()
  .validator(z.number().int().min(1))
  .handler(async ({ data: page }) => {
    // In the handler: the data function is the server's alone.
    const viewer = await currentViewer();
    // One more than a page, to know whether there is another.
    const rows = ${framed && looks(ctx.ir) ? `${n.data}.asVisitors(viewer, await ${n.data}.articleRows(viewer, ${n.data}.previewed(viewer)` : `await ${n.data}.articleRows(viewer, undefined`}, true, ${by}${PER_PAGE + 1}, (page - 1) * ${PER_PAGE})${framed && looks(ctx.ir) ? ")" : ""};
    return {
      items: rows.slice(0, ${PER_PAGE}).map(cardOf),
      more: rows.length > ${PER_PAGE},
      canCreate: allows(${n.access}.create, viewer),
    };
  });

export const Route = createFileRoute(${JSON.stringify(indexPath(page.route))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`, closedToVisitors(page, model, ctx.auth))}${ctx.t.head(page)}  validateSearch: (s: Search) => optional({ page: count(s.page) }),
  loaderDeps: ({ search }) => ({ page: search.page ?? 1 }),
  loader: ({ deps }) => getArticles({ data: deps.page }),
  component: ArticlesPage,
});

function ArticlesPage() {
  const { items, more } = Route.useLoaderData();
  const { page = 1 } = Route.useSearch();
  const list = (
    <ArticleList
      items={items}
      older={more ? \`?page=\${page + 1}\` : undefined}
      newer={page > 1 ? (page === 2 ? ${JSON.stringify(page.route)} : \`?page=\${page - 1}\`) : undefined}
    />
  );
  return ${
    framed
      ? `(
    <LandingLayout appName={app.name}${ctx.t.logo} site={${siteValue(ctx.ux, page.id)}}>
      <div className="mx-auto max-w-6xl px-5 py-12">
        ${header}
        {list}
      </div>
    </LandingLayout>
  );`
      : `(
    <>
      <PageHeader page=${attr(page.id)} ${ctx.t.pageHeader(page.id)} />
      {list}
    </>
  );`
  }
}
`;
}

function articleRoute(page: ArticlesPage, ctx: GenContext): string {
  const { imports, code, n, model, author, crud, by, at } = shared(page, ctx);
  const p = page.pattern;
  const framed = publicArticles(page, ctx);
  imports
    .add("@tanstack/react-router", "createFileRoute", "notFound")
    .add("@tanstack/react-start/server", "getRequestHeaders")
    .add("#/kit/Articles", "ArticleView")
    .add("#/kit/page-guard", "guardPage");
  imports.add("#/generated/pages", "pageAccess");
  // The Edit link needs the rules only where there is a page to edit on.
  if (crud) imports.add("#/kit/access", "allows").add(`${n.module}.server`, n.access);
  if (crud && hasSignIn(ctx.auth) && addressOwned(model) && !looks(ctx.ir))
    imports.add("#/kit/access", "addressOwner");
  if (framed)
    imports
      .add("#/kit/Landing", "LandingLayout")
      .add("#/generated/app", "app")
      .add("#/generated/site", "site");
  // A public article looked at another time is previewed as its visitors get it (show-window.md §6).
  const previewing = framed && looks(ctx.ir);
  // Those who may change it (and open the page records are changed on) get an Edit link.
  // Their right is weighed on the record as kept: a public page's row is as visitors get it.
  const owner = hasSignIn(ctx.auth) ? `, ${looks(ctx.ir) ? "found.owner" : ownerOf(model, n)}` : "";
  const several = severalPages(model.name, ctx.ir, ctx.auth);
  if (several) imports.add("#/generated/pages", "pageFor");
  const edit = several
    ? `allows(${n.access}.write, viewer${owner}) ? ((at) => at && \`\${at}\${row.id}\`)(pageFor(${JSON.stringify(model.name)}, viewer)) : undefined`
    : crud
      ? `allows(${n.access}.write, viewer${owner}) && allows(pageAccess[${JSON.stringify(crud.id)}], viewer) ? \`${crud.route === "/" ? "" : crud.route}/\${row.id}\` : undefined`
      : "undefined";
  return `${HEADER}${imports.render()}${code}
const getArticle = createServerFn()
  .validator(z.string().max(200))
  .handler(async ({ data: address }) => {
    // In the handler: the data function is the server's alone.
    const viewer = await currentViewer();
    // The article and the ones just newer and older, a row each in the query.
    const found = await ${n.data}.around(viewer, ${by}${at}address${previewing ? ", true" : ""});
    if (!found) return null;
    const { row, newer, older } = found;
    // The site's address, for the picture in links shared elsewhere (og:image).
    const headers = getRequestHeaders();
    const origin = \`\${headers.get("x-forwarded-proto") ?? "http"}://\${headers.get("x-forwarded-host") ?? headers.get("host")}\`;
    return {
      origin,
      article: {
        ...cardOf(row),
        body: String(row.${p.body} ?? ""),
        author: ${author ? `row.${author.name}?.name ?? undefined` : "undefined"},
      },
      previous: older ? { href: hrefOf(older), title: String(older.${p.title} ?? "") } : undefined,
      next: newer ? { href: hrefOf(newer), title: String(newer.${p.title} ?? "") } : undefined,
      edit: ${edit},
    };
  });

export const Route = createFileRoute(${JSON.stringify(join(page.route, "$address"))})({
${guard(`pageAccess[${JSON.stringify(page.id)}]`)}  loader: async ({ params }) => {
    const found = await getArticle({ data: params.address });
    if (!found) throw notFound();
    return found;
  },
  // What a link to the article shows in chat apps and search: its title, summary and picture.
  head: ({ loaderData }) => ({
    meta: loaderData
      ? [
          { title: loaderData.article.title },
          ...(loaderData.article.summary ? [{ name: "description", content: loaderData.article.summary }] : []),
          { property: "og:title", content: loaderData.article.title },${
            p.picture
              ? `
          ...(loaderData.article.picture
            ? [{ property: "og:image", content: loaderData.origin + loaderData.article.picture.src }]
            : []),`
              : ""
          }
        ]
      : [],
  }),
  component: ArticlePage,
});

function ArticlePage() {
  const { article, previous, next, edit } = Route.useLoaderData();
  const view = (
    <ArticleView
      title={article.title}
      date={article.date}
      author={article.author}
      picture={article.picture}
      body={article.body}
      previous={previous}
      next={next}
      edit={edit}
    />
  );
  return ${
    framed
      ? `(
    <LandingLayout appName={app.name}${ctx.t.logo} site={${siteValue(ctx.ux, page.id)}}>
      <div className="px-5 py-12">{view}</div>
    </LandingLayout>
  );`
      : "view;"
  }
}
`;
}
