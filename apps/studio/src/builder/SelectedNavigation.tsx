import { humanize, SITE_HEADER_PARTS } from "@smithable/core";
import { type CSSProperties, type RefObject, useId, useRef, useState } from "react";
import { parseDocument } from "yaml";
import type { Spec } from "../engine";
import type { Selection } from "../preview";
import { Button, Select, WindowCloseButton } from "../ui";
import type { Run } from "./ChangeForms";
import { type DraftClose, useDraftClose } from "./draft-close";
import { MenuChoices, type MenuValue } from "./MenuChoices";
import { pageForPreviewPath } from "./preview-follow";
import { SiteHeader } from "./SiteHeader";

const said = (menu: { placement?: string; tone?: string } | undefined): MenuValue => ({
  placement: menu?.placement ?? "",
  tone: menu?.tone ?? "",
});

/**
 * The menu as the file says it (what is authored, so Inherited shows as inherited) and what a
 * theme default gives while the file is silent; without the file's text, the parsed value.
 */
function menuAt(spec: Spec, uxText: string | undefined, page?: string) {
  const parsed = page ? spec.ux?.pages[page]?.menu : spec.ux?.menu;
  if (uxText === undefined) return { menu: said(parsed), theme: undefined };
  const doc = parseDocument(uxText);
  const at = (key: string) => {
    const value = doc.getIn([...(page ? ["pages", page] : []), "menu", key]);
    return value === undefined || value === null ? "" : String(value);
  };
  const menu = { placement: at("placement"), tone: at("tone") };
  return { menu, theme: menu.placement ? undefined : parsed?.placement };
}

export function selectedNavigation(selection: Selection | undefined, spec: Spec, uxText?: string) {
  if (!selection || !spec.ir) return;
  const app = menuAt(spec, uxText);
  const navigation = spec.ux?.navigation ?? "sidebar";
  if (selection.concept === "navigation:workspace") {
    // The menu belongs to no page: the one shown is found from the preview's address.
    const id =
      selection.page ??
      (typeof selection.path === "string"
        ? pageForPreviewPath(spec.ir, selection.path, spec.content?.languages)
        : undefined);
    const page = spec.ir.pages.find((candidate) => candidate.id === id);
    return {
      kind: "workspace",
      label: "App navigation",
      value: navigation,
      navigation,
      menu: app.menu,
      themePlacement: app.theme,
      headerMenuHidden: spec.ux?.header?.menu === false,
      pageMenu: page ? menuAt(spec, uxText, page.id).menu : said(undefined),
      // A page with a frame of its own (landing, onboarding) keeps it: no choice for it alone.
      ...(page && !["landing", "onboarding"].includes(page.pattern.kind)
        ? { page: page.id, frame: spec.ux?.pages[page.id]?.frame }
        : {}),
    } as const;
  }
  const landing = /^navigation:landing\.([\w-]+)$/.exec(selection.concept);
  if (landing) {
    const page = spec.ir.pages.find(({ id }) => id === landing[1]);
    if (page?.pattern.kind !== "landing") return;
    return {
      kind: "landing",
      label: "Top bar",
      page: page.id,
      value: spec.ux?.pages[page.id]?.header?.position ?? "sticky",
      header: spec.ux?.header ?? {},
      signIn: spec.auth !== undefined && spec.auth.signIn !== "none",
      navigation,
      menu: app.menu,
      themePlacement: app.theme,
      headerMenuHidden: spec.ux?.header?.menu === false,
      pageMenu: menuAt(spec, uxText, page.id).menu,
    } as const;
  }
  if (selection.part !== "menu-item") return;
  const item = /^text:pages\.([\w-]+)\.title$/.exec(selection.concept);
  const page = item && spec.ir.pages.find(({ id }) => id === item[1]);
  if (!page) return;
  const label =
    (typeof selection.label === "string" && selection.label.trim()) ||
    spec.content?.pages[page.id]?.title ||
    humanize(page.id);
  return { kind: "item", label, page: page.id, value: label, route: page.route } as const;
}

/** The menu's places for the whole app (setMenuLayout) and a page's frames (setFrame), T1695. */
const PLACES: [string, string][] = [
  ["sidebar", "Side menu"],
  ["topbar", "Top menu"],
  ["topbar-centered", "Top menu centred"],
];
const FRAMES: [string, string][] = [
  ["site", "Public page: top menu and footer"],
  ["app", "Workspace page: the app's menu"],
];

// The form's key: its first choice follows the page's frame, so a frame that changes after the
// click (the spec catching up) starts the form again (T1695).
export function selectedNavigationKey(
  concept: string | undefined,
  part: NonNullable<ReturnType<typeof selectedNavigation>>,
) {
  return `${concept}:${"frame" in part ? (part.frame ?? "") : ""}`;
}

export function SelectedNavigation({
  part,
  run,
  close,
  closeFromStudio,
  go,
  position,
}: {
  part: NonNullable<ReturnType<typeof selectedNavigation>>;
  run: Run;
  close: () => void;
  closeFromStudio: RefObject<DraftClose | undefined>;
  go: (path: string) => void;
  position?: CSSProperties;
}) {
  const [value, setValue] = useState<string>(part.value);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const pageFrame = part.kind === "workspace" && "page" in part ? part : undefined;
  const [scope, setScope] = useState<"app" | "page" | "default">(pageFrame?.frame ? "page" : "app");
  const [frame, setFrame] = useState<string>(pageFrame?.frame ?? "site");
  const [place, setPlace] = useState<string>(part.kind === "item" ? "" : part.navigation);
  const [header, setHeader] = useState(part.kind === "landing" ? part.header : {});
  // The menu's placement and background, staged with Apply: the app's and the open page's (T4299).
  const [appMenu, setAppMenu] = useState<MenuValue>(
    part.kind === "item" ? said(undefined) : part.menu,
  );
  const [pageMenu, setPageMenu] = useState<MenuValue>(
    part.kind === "item" ? said(undefined) : part.pageMenu,
  );
  const heading = useId();
  const control = useId();
  const description = useId();
  const wanted = value.trim();
  // What Apply runs: each an operation, in order.
  const changes: [string, Record<string, unknown>, string][] = [];
  const [saved, setSaved] = useState<string>();
  if (part.kind === "item") {
    if (wanted && wanted !== part.value)
      changes.push([
        "setText",
        { path: ["pages", part.page, "title"], text: wanted },
        "the menu item's text",
      ]);
  } else {
    if (part.kind === "landing" && value !== part.value)
      changes.push([
        "setSectionLook",
        { page: part.page, section: "header", key: "position", value },
        "the top bar's scrolling",
      ]);
    if (part.kind === "landing")
      for (const key of SITE_HEADER_PARTS)
        if (header[key] !== part.header[key])
          changes.push([
            "setSiteHeader",
            { part: key, shown: header[key] === false ? "hide" : "show" },
            "what the top bar shows",
          ]);
    if (scope === "app" && place !== part.navigation)
      changes.push(["setMenuLayout", { navigation: place }, "the menu for the whole app"]);
    if (pageFrame && scope === "page" && frame !== pageFrame.frame)
      changes.push(["setFrame", { page: pageFrame.page, frame }, "this page's menu"]);
    if (pageFrame?.frame && scope === "default")
      changes.push(["setFrame", { page: pageFrame.page, frame: "default" }, "this page's menu"]);
  }
  if (part.kind !== "item") {
    const menuChanges = (now: MenuValue, was: MenuValue, page?: string) => {
      for (const [key, op] of [
        ["placement", "setMenuPlacement"],
        ["tone", "setMenuTone"],
      ] as const)
        if (now[key] !== was[key])
          changes.push([
            op,
            { [key]: now[key] || "inherit", ...(page ? { page } : {}) },
            page ? "the menu for this page" : "the menu for the whole app",
          ]);
    };
    if (part.kind === "landing") menuChanges(pageMenu, part.pageMenu, part.page);
    else {
      if (scope === "app") menuChanges(appMenu, part.menu);
      if (pageFrame && scope === "page") menuChanges(pageMenu, part.pageMenu, pageFrame.page);
    }
  }
  const canSave = changes.length > 0 && !saving;
  const { requestClose, confirmation } = useDraftClose(
    closeFromStudio,
    close,
    changes.length > 0 || (part.kind === "item" && value !== part.value),
    writing,
  );
  // What each scope's placement inherits: the page's from the app's, the app's from the theme (auto).
  const menuFor = (page: boolean, landing: boolean) =>
    part.kind === "item" ? null : (
      <MenuChoices
        idPrefix={`${heading}-${page ? "page" : "app"}`}
        scope={page ? "this page" : "the whole app"}
        value={page ? pageMenu : appMenu}
        inheritedFrom={page ? "the whole app" : "the theme"}
        inheritedPlacement={
          page ? appMenu.placement || part.themePlacement || "auto" : part.themePlacement || "auto"
        }
        siteFrame={landing || (page && (pageFrame?.frame === "site" || frame === "site"))}
        headerMenuHidden={part.headerMenuHidden}
        showTone={!landing}
        onChange={(key, value) =>
          (page ? setPageMenu : setAppMenu)((now) => ({ ...now, [key]: value }))
        }
      />
    );
  const scopes = (
    <fieldset className="space-y-1 text-sm">
      <legend className="mb-1">
        {part.kind === "landing" ? "Menu on workspace pages" : "Menu"}
      </legend>
      {(
        [
          ["app", "Whole app"],
          ...(pageFrame
            ? [
                ["page", "Only this page"],
                ["default", "Default"],
              ]
            : []),
        ] as [typeof scope, string][]
      ).map(([id, label]) => (
        <label key={id} className="flex items-center gap-2">
          <input
            type="radio"
            name={`${heading}-scope`}
            checked={scope === id}
            onChange={() => setScope(id)}
          />
          {label}
        </label>
      ))}
      {scope === "app" ? (
        <Select
          aria-label="Menu for the whole app"
          value={place}
          onChange={(event) => setPlace(event.target.value)}
          options={PLACES}
        />
      ) : scope === "page" ? (
        <Select
          aria-label="Menu for this page"
          value={frame}
          onChange={(event) => setFrame(event.target.value)}
          options={FRAMES}
        />
      ) : (
        <p className="text-xs text-quiet">
          Landing pages and public articles are public pages; the rest are workspace pages.
        </p>
      )}
    </fieldset>
  );
  return (
    <>
      <form
        aria-labelledby={heading}
        aria-busy={saving}
        data-studio-overlay="selection"
        className="fixed inset-x-1.5 bottom-1.5 z-30 max-h-[65dvh] space-y-3 overflow-auto rounded-2xl border border-line bg-panel p-3 shadow-xl lg:inset-x-auto lg:bottom-auto lg:w-80"
        style={position}
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          event.preventDefault();
          event.stopPropagation();
          requestClose();
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!canSave || writing.current) return;
          writing.current = true;
          setSaving(true);
          // A new Apply says only its own outcome (T1701).
          setSaved(undefined);
          try {
            // One Apply may be two changes: when the second is refused, say the first stays.
            const done: string[] = [];
            for (const [name, args, what] of changes) {
              if (!(await run(name, args))) {
                if (done.length) setSaved(`Saved ${done.join(" and ")}; ${what} was not changed.`);
                return;
              }
              done.push(what);
            }
            close();
          } finally {
            writing.current = false;
            setSaving(false);
          }
        }}
      >
        <header className="sticky top-0 z-10 -mx-3 -mt-3 flex items-center gap-1 rounded-t-2xl bg-panel px-3 pt-3">
          <h2 id={heading} className="min-w-0 flex-1 text-sm font-semibold">
            {part.label}
          </h2>
          <WindowCloseButton
            label="Close selection"
            disabled={saving}
            onClose={() => requestClose()}
          />
        </header>
        {saving && <p role="status">Saving navigation…</p>}
        <fieldset disabled={saving} className="min-w-0 space-y-3">
          {part.kind === "landing" ? (
            <>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={value === "sticky"}
                  onChange={(event) => setValue(event.target.checked ? "sticky" : "scrolling")}
                />
                Stays at the top when scrolling
              </label>
              <SiteHeader
                header={header}
                signIn={part.signIn}
                onChange={(key, shown) =>
                  setHeader(({ [key]: _, ...rest }) => (shown ? rest : { ...rest, [key]: false }))
                }
              />
              {scopes}
              {menuFor(true, true)}
            </>
          ) : part.kind === "workspace" ? (
            <>
              {scopes}
              {scope === "app"
                ? menuFor(false, false)
                : scope === "page" && pageFrame
                  ? menuFor(true, false)
                  : null}
            </>
          ) : (
            <div className="space-y-1 text-sm">
              <label htmlFor={control}>Menu item text</label>
              <input
                id={control}
                aria-describedby={description}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                className="block h-8 w-full rounded border border-line bg-panel px-2"
              />
              <p id={description} className="text-xs text-quiet">
                This also changes the page title.
              </p>
            </div>
          )}
          {saved && (
            <p role="status" className="text-xs text-quiet">
              {saved}
            </p>
          )}
          <div className="flex justify-end gap-2">
            {part.kind === "item" && (
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => requestClose(() => go(part.route))}
              >
                Open page
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={saving} onClick={() => requestClose()}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSave}>
              Apply
            </Button>
          </div>
        </fieldset>
      </form>
      {confirmation}
    </>
  );
}
