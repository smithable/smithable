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

type Say = (text: string, inferred: boolean) => void;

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
    const selected =
      provenance.preset.kind === "default" ? "platform theme modern" : `theme ${theme.name}`;
    const heading = theme.style.headingFont;
    say(
      `${page ?? "app"} theme: preset ${theme.name} (${from("preset")}), body font ${font} (${from("font")}), heading font ${heading ?? font} (${heading ? selected : from("font")}), density ${settings.density} (${from("density")}), motion ${settings.motion} (${from("motion")}), modes ${theme.modes} (${selected})`,
      true,
    );
  }
}

export function explainPageDefaults(
  page: PageIR,
  ir: SpecIR,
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
    const amount = figure === false ? "hidden (figure: false)" : ((money ?? count)?.name ?? "none");
    say(
      `${page.id} ${section.name} cards of ${record.name}: badge ${choice?.name ?? "none"}, amount ${amount}, text ${summary?.name ?? "none"}, picture ${picture?.name ?? "none"} (by rule where unsaid)`,
      true,
    );
  }
}
