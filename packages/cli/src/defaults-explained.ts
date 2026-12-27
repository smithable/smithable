import { calendarBlockName, landingCardFields, scalarField } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type ContentIR,
  defaultColumns,
  emptyUx,
  type LookOrigin,
  lookAuthorship,
  type PageIR,
  partSections,
  resolveLook,
  type SpecIR,
  type ThemeIR,
  type UxIR,
  type YamlEditor,
} from "@smithable/core";

export interface DefaultSources {
  spec?: YamlEditor;
  auth?: YamlEditor;
  uxText?: string;
  content?: ContentIR;
  themes?: readonly ThemeIR[];
}

type Say = (text: string, inferred: boolean | string) => void;

/** A full explanation and, separately, the choices that still follow a rule. */
function sayChoices(
  say: Say,
  label: string,
  choices: readonly (readonly [text: string, inferred: boolean])[],
  suffix = "",
) {
  const all = choices.map(([text]) => text).join(", ");
  const remaining = choices
    .filter(([, inferred]) => inferred)
    .map(([text]) => text)
    .join(", ");
  say(`${label}: ${all}${suffix}`, remaining ? `${label}: ${remaining}` : false);
}

export function explainSignUp(auth: AuthIR, source: YamlEditor | undefined, say: Say) {
  if (auth.signIn === "none") {
    say("sign-up: no accounts (signIn: none)", false);
    return;
  }
  const { allowedDomains, selfSignUp } = auth.signIn;
  const domain = allowedDomains
    ? `, with email domains limited to ${allowedDomains.join(", ")}`
    : "";
  const said = source?.has(["signIn", "selfSignUp"]);
  const origin = said
    ? "selfSignUp in smithable.auth.yml"
    : source
      ? "by rule: selfSignUp is true when omitted"
      : "effective selfSignUp";
  say(
    `sign-up: ${selfSignUp ? "open to anyone who can sign in" : "invited people and configured administrators only"}${domain} (${origin})`,
    Boolean(source && !said),
  );
}

export function explainThemes(ux: UxIR | undefined, source: DefaultSources, say: Say) {
  const app = ux ?? emptyUx();
  const authorship =
    source.uxText !== undefined || !ux ? lookAuthorship(source.uxText ?? "") : undefined;
  const origin = (value: LookOrigin): string => {
    switch (value.kind) {
      case "app-ux":
      case "page-ux":
        return `${value.path.join(".")} in smithable.ux.yml`;
      case "theme":
        return `${value.scope} theme ${value.name}`;
      case "default":
        return "platform default";
      case "resolved-ux":
        return "effective UX";
    }
  };
  const pages = Object.entries(app.pages)
    .filter(([, page]) => page.theme)
    .map(([id]) => id);
  for (const page of [undefined, ...pages]) {
    const { theme, settings, font, provenance } = resolveLook(app, source.themes, page, authorship);
    const from = (key: keyof typeof provenance) => origin(provenance[key]);
    const followsRule = (key: keyof typeof provenance) =>
      provenance[key].kind === "default" || provenance[key].kind === "theme";
    const selected =
      provenance.preset.kind === "default" ? "platform theme modern" : `theme ${theme.name}`;
    const heading = theme.style.headingFont;
    sayChoices(say, `${page ?? "app"} theme`, [
      [`preset ${theme.name} (${from("preset")})`, followsRule("preset")],
      [`body font ${font} (${from("font")})`, followsRule("font")],
      [
        `heading font ${heading ?? font} (${heading ? selected : from("font")})`,
        followsRule(heading ? "preset" : "font"),
      ],
      [`density ${settings.density} (${from("density")})`, followsRule("density")],
      [`motion ${settings.motion} (${from("motion")})`, followsRule("motion")],
      [`modes ${theme.modes} (${selected})`, followsRule("preset")],
    ]);
  }
}

export function explainPageDefaults(
  page: PageIR,
  ir: SpecIR,
  auth: AuthIR,
  ux: UxIR | undefined,
  source: DefaultSources,
  say: Say,
) {
  const p = page.pattern;
  const look = ux?.pages[page.id];
  const model = "model" in p ? ir.models.find((m) => m.name === p.model) : undefined;
  const origin = (key: string) => {
    const said = source.spec?.has(["pages", page.id, p.kind, key]);
    return said ? p.kind : source.spec ? "by rule" : "resolved";
  };
  if (p.kind === "calendar" && model) {
    const { field, composed } = calendarBlockName(model, p.title);
    const title = composed
      ? model.nameParts
          ?.map((part) => (part.through ? `${part.through}.${part.field}` : part.field))
          .join(" · ")
      : field?.name;
    say(
      `${page.id} calendar: starts ${p.starts} (${origin("starts")}), block title ${title ?? "record number"} (${origin("title")})`,
      origin("starts") === "by rule" || origin("title") === "by rule",
    );
  }
  if (p.kind === "order") {
    const from = ir.models.find((m) => m.name === p.from);
    const keys = ["price", "quantity", "available", "wanted", "group"] as const;
    const parts = keys.map((key) => `${key} ${p[key] ?? "none"} (${origin(key)})`);
    say(
      `${page.id} order: ${parts.join(", ")}`,
      keys.some((key) => origin(key) === "by rule"),
    );
    if (from) {
      const description = scalarField(from, "text", "markdown")?.name ?? "none";
      const picture = scalarField(from, "picture")?.name ?? "none";
      say(
        `${page.id} order cards of ${from.name}: text ${description}, picture ${picture} (by rule)`,
        true,
      );
    }
  }
  if (p.kind === "crud" && model) {
    const columns = look?.columns ?? defaultColumns(model);
    say(
      `${page.id} list columns: ${columns.join(", ") || "none"} (${look?.columns ? "columns in smithable.ux.yml" : "by rule"})`,
      !look?.columns,
    );
    say(
      `${page.id} list order: ${look?.sort ? `${look.sort} (sort in smithable.ux.yml)` : "newest first (by rule)"}`,
      !look?.sort,
    );
  }
  for (const section of partSections(page)) {
    if (section.kind !== "records" || section.view === "table" || section.view === "calendar")
      continue;
    const record = ir.models.find((m) => m.name === section.model);
    if (!record) continue;
    const titled = Boolean(source.content?.pages[page.id]?.sections?.[section.name]?.title);
    const { choice, money, count, summary, picture, figure } = landingCardFields(
      record,
      section.where,
      look?.looks?.[section.name],
      titled,
    );
    // The landing renderer omits this choice badge on cards with the one value visitors may see.
    const filter = choice && auth.public.readWhere[record.name]?.[choice.name];
    const [value, another] = Array.isArray(filter) ? filter : [filter];
    const hidden = typeof value === "string" && value.length > 0 && another === undefined;
    const badge = `${choice?.name ?? "none"}${hidden ? ` (hidden for ${value}, the only value allowed by the public filter)` : ""}`;
    const amount = figure === false ? "hidden (figure: false)" : ((money ?? count)?.name ?? "none");
    sayChoices(
      say,
      `${page.id} ${section.name} cards of ${record.name}`,
      [
        [`badge ${badge}`, Boolean(choice)],
        [`amount ${amount}`, Boolean(money ?? count)],
        [`text ${summary?.name ?? "none"}`, Boolean(summary)],
        [`picture ${picture?.name ?? "none"}`, Boolean(picture)],
      ],
      " (by rule where unsaid)",
    );
  }
}
