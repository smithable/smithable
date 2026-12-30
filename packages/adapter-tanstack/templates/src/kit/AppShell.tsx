// Smithable app kit: the application frame with navigation menus and the signed-in user; the
// menu stays in view while the page scrolls (a sidebar on wide screens, a bar at the top on a phone).
import { Link, type LinkProps } from "@tanstack/react-router";
import { LogOut, type LucideIcon, Menu, X } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Input, Label } from "#/components/ui/input";
import { AppearancePicker } from "./AppearancePicker";
import { AppLink } from "./AppLink";
import { allows, type Rule, type Viewer } from "./access";
import { nameLetters } from "./app-name";
import { ConsentSettings } from "./Consent";
import { useDrawnPath } from "./drawn-path";
import { formatValue } from "./format";
import { type AppUi, menuItemMarker, navigationMarker, textMarker } from "./model";
import { MAIN } from "./SkipLink";
import { useTextApp } from "./text-zone";
import { type Person, personNow } from "./time-text";
import { tx, w } from "./words";

export interface MenuUi {
  name: string;
  label?: string;
  /** Only pages the viewer may open are shown. */
  items: { to: LinkProps["to"]; label: string; page?: string; icon?: LucideIcon; access: Rule }[];
}

/** One menu choice (the ux file's menu): auto is the context's own, a choice that wins over the app's. */
export interface MenuRule {
  placement?: "auto" | "top" | "side" | "none";
  tone?: "match" | "plain" | "soft" | "contrast";
}

/**
 * What the open page's menu is: its own choice, else the app's, key by key, the page found by its
 * route (a page's record routes, /items/new, belong to it; the longest route wins).
 */
function menuOf(
  rules: { app?: MenuRule; pages?: Record<string, MenuRule> } | undefined,
  pathname: string,
): MenuRule {
  const routes = Object.keys(rules?.pages ?? {}).filter(
    (r) => pathname === r || (r !== "/" && pathname.startsWith(`${r}/`)),
  );
  const page = rules?.pages?.[routes.sort((a, b) => b.length - a.length)[0] ?? ""];
  return {
    placement: page?.placement ?? rules?.app?.placement,
    tone: page?.tone ?? rules?.app?.tone,
  };
}

interface ShellProps {
  /** The menu's placement and background, the app's and each page's (T4299); unsaid, navigation and chrome decide. */
  menuRules?: { app?: MenuRule; pages?: Record<string, MenuRule> };
  appName: string;
  /** The app's mark, drawn before its name (the name says what it is, so its alt is empty). */
  logo?: string;
  /** The page at "/", if the app has one: the name leads there when the viewer may open it. */
  home?: { to: LinkProps["to"]; access: Rule };
  menus: MenuUi[];
  viewer: Viewer | null;
  /** Without it the app has no sign-in. */
  onSignOut?: () => Promise<void>;
  /** Sets the signed-in person's own name, the one others see (an invited person has none yet). */
  onRename?: (name: string) => Promise<void>;
  /** Keeps the person's own time zone and clock. */
  onTime?: (time: Person) => Promise<void>;
  /** More of the person's own settings, under their name (the chime of live notices). */
  settings?: React.ReactNode;
  /** A number beside a menu entry, by its route: the files waiting on the review page. */
  counts?: Record<string, number>;
  /**
   * Where the menu sits on a wide screen (the ux file's navigation): the sidebar, or a bar across
   * the top with the name at the start or centred between the links. Phones always have the bar.
   */
  navigation?: "sidebar" | "topbar" | "topbar-centered";
  /** How the open page is marked (the ux file's active); unsaid, filled in the sidebar, underlined in a bar. */
  active?: "filled" | "subtle" | "underline";
}

/** The open page's mark, in the bar across the top and in the sidebar. */
const ACTIVE = {
  filled: {
    bar: "bg-primary font-semibold text-primary-foreground hover:bg-primary hover:text-primary-foreground",
    side: "bg-primary font-semibold text-primary-foreground hover:bg-primary hover:text-primary-foreground",
  },
  subtle: { bar: "bg-hover font-semibold", side: "bg-hover font-semibold" },
  underline: {
    bar: "font-semibold underline decoration-2 underline-offset-8",
    side: "font-semibold underline decoration-2 underline-offset-4",
  },
} as const;

// Links and buttons on the sidebar's own colors, with 44 px targets.
const sidebarItem =
  "flex min-h-11 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-foreground";

export function AppShell({ children, ...shell }: ShellProps & { children: React.ReactNode }) {
  const drawer = useRef<HTMLDialogElement>(null);
  // A visitor to an app with no page for visitors (an invite-only CRM): the menu would hold only
  // Sign in, the page they are on, so there is none.
  const anyPage = shell.menus.some((m) => m.items.some((i) => allows(i.access, shell.viewer)));
  const menu = Boolean(shell.viewer) || anyPage;
  const pathname = useDrawnPath();
  const rule = menuOf(shell.menuRules, pathname);
  // Top and side change where the links sit; auto and unsaid are the app's navigation. None draws
  // no links: the bar or sidebar keeps the name and the person's own part.
  const navigation =
    rule.placement === "top"
      ? shell.navigation === "topbar-centered"
        ? "topbar-centered"
        : "topbar"
      : rule.placement === "side"
        ? "sidebar"
        : shell.navigation;
  const bare = rule.placement === "none" ? { ...shell, menus: [] } : shell;
  const top = navigation === "topbar" || navigation === "topbar-centered";
  const centered = navigation === "topbar-centered";
  return (
    <div
      data-kit="app-shell"
      data-menu-tone={rule.tone && rule.tone !== "match" ? rule.tone : undefined}
      className={top ? "min-h-dvh" : "min-h-dvh lg:flex"}
    >
      {/* Desktop: a sidebar, unless the menu sits in the bar across the top. */}
      {!top && (
        <aside
          {...navigationMarker()}
          className="hidden border-r bg-sidebar text-sidebar-foreground lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-56 lg:shrink-0 lg:flex-col"
        >
          <p
            data-part="app-name"
            className="px-6 pt-7 pb-6 text-2xl font-bold [overflow-wrap:anywhere]"
          >
            <AppName {...shell} wrap />
          </p>
          <Navigation {...bare} />
        </aside>
      )}
      {/* Phones and tablets: a header whose menu opens the same navigation as a drawer, over the
          rows' checkboxes and actions (z-10) that scroll under it (A 201). With the menu at the
          top, the same header on a wide screen too, its links in a row and the rest (the person,
          the appearance) behind the menu button at its end. */}
      <header
        {...navigationMarker()}
        data-part="header"
        data-navigation={top ? navigation : "sidebar"}
        className={`sticky top-0 z-30 flex min-h-18 items-center gap-2 border-b bg-sidebar px-2 text-sidebar-foreground ${top ? `lg:gap-6 lg:px-6 ${centered ? "lg:grid lg:grid-cols-[1fr_auto_1fr]" : ""}` : "lg:hidden"}`}
      >
        {menu && (
          <button
            type="button"
            aria-label={w.openMenu}
            data-part="open-menu"
            className={`${sidebarItem} size-11 justify-center px-0 ${top ? "lg:hidden" : ""}`}
            onClick={() => drawer.current?.showModal()}
          >
            <Menu aria-hidden className="size-6" />
          </button>
        )}
        {top ? (
          // One landmark around the name and the links, however they are laid out.
          <nav aria-label={w.mainMenu} data-kit="nav-top" className="contents">
            {centered && <TopLinks {...bare} half="start" />}
            <p className="min-w-0 text-lg leading-6 font-bold [overflow-wrap:anywhere]">
              <AppName {...shell} />
            </p>
            <TopLinks
              {...bare}
              half={centered ? "end" : undefined}
              onMenu={menu ? () => drawer.current?.showModal() : undefined}
            />
          </nav>
        ) : (
          <p className="min-w-0 text-lg leading-6 font-bold [overflow-wrap:anywhere]">
            <AppName {...shell} />
          </p>
        )}
      </header>
      <dialog
        ref={drawer}
        aria-label={w.menu}
        data-kit="drawer"
        className={`m-0 h-dvh max-h-none w-72 max-w-[85vw] flex-col rounded-r-xl bg-sidebar text-sidebar-foreground backdrop:bg-black/50 open:flex ${top ? "" : "lg:hidden"}`}
      >
        <div className="flex min-h-18 shrink-0 items-center justify-between gap-2 pr-2 pl-5">
          <p data-part="app-name" className="min-w-0 text-lg font-bold [overflow-wrap:anywhere]">
            <AppName {...shell} wrap onNavigate={() => drawer.current?.close()} />
          </p>
          <button
            type="button"
            aria-label={w.closeMenu}
            className={`${sidebarItem} size-11 justify-center px-0`}
            onClick={() => drawer.current?.close()}
          >
            <X aria-hidden className="size-6" />
          </button>
        </div>
        <Navigation {...bare} onNavigate={() => drawer.current?.close()} />
      </dialog>
      {/* The header grows with a long name: a whole screen's margin has the skip land at the page's top. */}
      <main
        id={MAIN}
        tabIndex={-1}
        className="min-w-0 flex-1 scroll-mt-[100dvh] px-5 py-6 lg:px-9 lg:py-8"
      >
        {children}
      </main>
    </div>
  );
}

// A link in the bar across the top: the page's name, the open one marked under it.
const topItem =
  "flex min-h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm whitespace-nowrap transition-colors hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sidebar-foreground";

/**
 * The menu's pages in a row, for the bar across the top on a wide screen: all of them, or half
 * on each side of a centred name. The rest of the menu (the person, the appearance, signing out)
 * stays behind the menu button, which ends the row.
 */
function TopLinks({
  menus,
  viewer,
  counts,
  half,
  onMenu,
  active,
}: ShellProps & { half?: "start" | "end"; onMenu?: () => void }) {
  const items = menus.flatMap((m) => m.items).filter((item) => allows(item.access, viewer));
  const cut = Math.ceil(items.length / 2);
  const shown = half === "start" ? items.slice(0, cut) : half === "end" ? items.slice(cut) : items;
  const routes = items.map((item) => String(item.to));
  const hasBelow = (to: string) =>
    routes.some((other) => other !== to && other.startsWith(to.endsWith("/") ? to : `${to}/`));
  return (
    <div
      className={`hidden min-w-0 items-center gap-1 lg:flex ${half === "start" ? "justify-end" : "flex-1"}`}
    >
      <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
        {shown.map((item) => (
          <Link
            key={String(item.to)}
            to={item.to}
            className={topItem}
            activeOptions={{ exact: hasBelow(String(item.to)) }}
            inactiveProps={{ className: "font-medium" }}
            activeProps={{ className: ACTIVE[active ?? "underline"].bar }}
          >
            {import.meta.env.DEV && item.page ? (
              <span {...menuItemMarker(item.page)}>{tx(item.label)}</span>
            ) : (
              tx(item.label)
            )}
            {(counts?.[String(item.to)] ?? 0) > 0 && (
              <>
                <span
                  aria-hidden
                  data-part="count"
                  className="rounded-full bg-primary px-2 text-xs text-primary-foreground"
                >
                  {counts?.[String(item.to)]}
                </span>
                <span className="sr-only">{w.countWaiting(counts?.[String(item.to)] ?? 0)}</span>
              </>
            )}
          </Link>
        ))}
      </div>
      {onMenu && (
        <button
          type="button"
          aria-label={w.openMenu}
          data-part="open-menu"
          className={`${sidebarItem} ml-auto size-11 shrink-0 justify-center px-0`}
          onClick={onMenu}
        >
          <Menu aria-hidden className="size-6" />
        </button>
      )}
    </div>
  );
}

/** The app's name, a way back to its start: the page at "/", else the first the viewer may open. */
function AppName({
  appName,
  logo,
  home,
  menus,
  viewer,
  onNavigate,
  wrap,
}: ShellProps & { onNavigate?: () => void; wrap?: boolean }) {
  const start =
    home && allows(home.access, viewer)
      ? home.to
      : menus.flatMap((m) => m.items).find((item) => allows(item.access, viewer))?.to;
  const name = logo ? (
    <span
      className={`inline-flex max-w-full gap-2 align-middle ${wrap ? "items-start" : "items-center"}`}
    >
      {/* Not marked: the logo, not a picture that could pass for a photograph. */}
      <img
        data-photo="plain"
        src={logo}
        alt=""
        data-part="logo"
        width={24}
        height={24}
        className={`size-6 shrink-0 rounded-[4px] object-contain ${wrap ? "mt-1.5" : ""}`}
      />
      {/* A long name wraps, in the sidebar and in the bar. */}
      <span className="min-w-0">
        <span data-part="wordmark" style={wrap ? nameLetters(appName, true) : undefined}>
          {appName}
        </span>
      </span>
    </span>
  ) : (
    <span data-part="wordmark" style={wrap ? nameLetters(appName, false) : undefined}>
      {appName}
    </span>
  );
  if (!start) return name;
  return (
    <Link
      to={start}
      onClick={onNavigate}
      className="rounded-sm underline-offset-4 focus-visible:outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-sidebar-foreground"
    >
      {name}
    </Link>
  );
}

function Navigation({
  menus,
  viewer,
  onSignOut,
  onRename,
  onTime,
  settings,
  counts,
  onNavigate,
  active,
}: ShellProps & { onNavigate?: () => void }) {
  // A link with another under it (Team over Team's activity) is lit only on its own page: by
  // default a link is lit on every page under it, which would light both.
  const routes = menus.flatMap((menu) => menu.items.map((item) => String(item.to)));
  const hasBelow = (to: string) =>
    routes.some((other) => other !== to && other.startsWith(to.endsWith("/") ? to : `${to}/`));
  const groupId = useId();
  return (
    <>
      <nav
        aria-label={w.mainMenu}
        data-kit="nav"
        className="flex flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4"
      >
        {menus.map((menu) => {
          const items = menu.items.filter((item) => allows(item.access, viewer));
          if (items.length === 0) return null;
          return (
            <div key={menu.name} className="flex flex-col gap-1">
              {menu.label && (
                <p
                  id={`${groupId}-${menu.name}`}
                  className="px-3 pb-1 text-xs font-semibold label-text"
                  {...textMarker(`menus.${menu.name}.label`)}
                >
                  {tx(menu.label)}
                </p>
              )}
              <ul
                aria-labelledby={menu.label ? `${groupId}-${menu.name}` : undefined}
                className="flex flex-col gap-1"
              >
                {items.map((item) => (
                  <li key={String(item.to)} className="flex flex-col">
                    <Link
                      to={item.to}
                      onClick={onNavigate}
                      className={sidebarItem}
                      activeOptions={{ exact: hasBelow(String(item.to)) }}
                      activeProps={{ className: ACTIVE[active ?? "filled"].side }}
                    >
                      {item.icon && <item.icon aria-hidden className="size-5 shrink-0" />}
                      {import.meta.env.DEV && item.page ? (
                        <span {...menuItemMarker(item.page)}>{tx(item.label)}</span>
                      ) : (
                        tx(item.label)
                      )}
                      {(counts?.[String(item.to)] ?? 0) > 0 && (
                        <>
                          <span
                            aria-hidden
                            data-part="count"
                            className="ml-auto rounded-full bg-primary px-2 text-xs text-primary-foreground"
                          >
                            {counts?.[String(item.to)]}
                          </span>
                          <span className="sr-only">
                            {w.countWaiting(counts?.[String(item.to)] ?? 0)}
                          </span>
                        </>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>
      <ConsentSettings className="mx-3 px-3 pb-2 text-left text-xs underline-offset-4 hover:underline" />
      <AppearancePicker className="mx-3 px-3 pb-2 text-xs" />
      {onSignOut && (
        <div className="mx-3 border-t border-sidebar-foreground/30 px-3 py-4 text-sm">
          {viewer ? (
            <>
              {onRename ? (
                <YourName
                  name={viewer.name}
                  email={viewer.email}
                  onRename={onRename}
                  onTime={onTime}
                  settings={settings}
                />
              ) : (
                <>
                  <p className="font-semibold [overflow-wrap:anywhere]">{viewer.name}</p>
                  <p className="[overflow-wrap:anywhere]">{viewer.email}</p>
                </>
              )}
              <p className="capitalize">{viewer.role}</p>
              <button
                type="button"
                data-part="sign-out"
                onClick={onSignOut}
                className={`${sidebarItem} -mx-3 mt-2`}
              >
                <LogOut aria-hidden className="size-5" />
                {w.signOut}
              </button>
            </>
          ) : (
            <AppLink href="/sign-in" className={`${sidebarItem} -mx-3`}>
              {w.signIn}
            </AppLink>
          )}
        </div>
      )}
    </>
  );
}

/** The signed-in person's name, which they set themselves: an invited person starts with none. */
function YourName({
  name,
  email,
  onRename,
  onTime,
  settings,
}: {
  name: string;
  email: string;
  onRename: (name: string) => Promise<void>;
  /** Keeps the person's own time zone and clock. */
  onTime?: (time: Person) => Promise<void>;
  settings?: React.ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  // Drawn twice, in the sidebar and in the phone's menu: each its own id.
  const inputId = useId();
  const [value, setValue] = useState(name);
  const [time, setTime] = useState<Person>({});
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const zoneId = useId();
  const clockId = useId();
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await onRename(value.trim());
      const before = personNow();
      if (onTime && (time.zone !== before.zone || time.clock !== before.clock)) await onTime(time);
      dialog.current?.close();
    } catch {
      setFailure(w.tryAgain);
    }
    setBusy(false);
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setValue(name);
          setTime(personNow());
          setOpened(true);
          dialog.current?.showModal();
        }}
        className="block min-h-6 max-w-full [overflow-wrap:anywhere] rounded-sm text-left font-semibold underline-offset-4 focus-visible:outline-hidden hover:underline focus-visible:ring-2 focus-visible:ring-sidebar-foreground"
      >
        {name.trim() || w.addYourName}
      </button>
      <p className="[overflow-wrap:anywhere]">{email}</p>
      <dialog
        ref={dialog}
        aria-label={w.yourName}
        className="m-auto w-[calc(100%-2.5rem)] max-w-md bg-transparent p-0 text-foreground backdrop:bg-black/50"
      >
        <Card className="rounded-xl p-card">
          <form method="post" onSubmit={save} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={inputId}>
                {w.yourName}
                <span aria-hidden className="text-destructive">
                  {" "}
                  *
                </span>
              </Label>
              <Input
                id={inputId}
                required
                maxLength={100}
                value={value}
                autoComplete="name"
                onChange={(e) => setValue(e.target.value)}
                disabled={busy}
              />
              <p className="text-sm text-muted-foreground">{w.yourNameHelp}</p>
            </div>
            {/* Only once it opens: four hundred zones are no part of every page, and the server's
                list and the browser's need not be the same. */}
            {onTime && opened && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor={zoneId}>{w.yourTimeZone}</Label>
                  {/* The browser's own list: it filters as one types, and no dialog's edge clips it. */}
                  <Input
                    id={zoneId}
                    list={`${zoneId}-zones`}
                    autoComplete="off"
                    placeholder={w.search}
                    value={time.zone ?? ""}
                    onChange={(e) =>
                      setTime((t) => ({ ...t, zone: e.target.value.trim() || undefined }))
                    }
                    disabled={busy}
                  />
                  <datalist id={`${zoneId}-zones`}>
                    {Intl.supportedValuesOf("timeZone").map((z) => (
                      <option key={z} value={z} />
                    ))}
                  </datalist>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={clockId}>{w.yourClock}</Label>
                  <select
                    id={clockId}
                    className="h-control w-full rounded-md border border-input bg-background px-2 text-sm"
                    value={time.clock ?? ""}
                    onChange={(e) =>
                      setTime((t) => ({
                        ...t,
                        clock: (e.target.value || undefined) as Person["clock"],
                      }))
                    }
                  >
                    <option value="">{w.asTheApp}</option>
                    <option value="12h">{w.clock12}</option>
                    <option value="24h">{w.clock24}</option>
                  </select>
                </div>
              </>
            )}
            {opened && settings}
            {failure && (
              <p role="alert" className="text-sm text-destructive">
                {failure}
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>
                {busy ? w.saving : w.saveChanges}
              </Button>
              <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>
                {w.cancel}
              </Button>
            </div>
          </form>
        </Card>
      </dialog>
    </>
  );
}

/** Shown while a page's data loads for longer than a moment: the shape of a page, no words. */
export function Loading() {
  return (
    <div
      aria-busy="true"
      aria-label={w.loading}
      className="max-w-3xl animate-pulse motion-reduce:animate-none space-y-6"
      role="status"
    >
      <div className="h-8 w-1/3 rounded-md bg-muted" />
      <div className="space-y-3">
        <div className="h-row rounded-md bg-muted" />
        <div className="h-row rounded-md bg-muted" />
        <div className="h-row rounded-md bg-muted" />
      </div>
    </div>
  );
}

/** Shown instead of a page that failed, e.g. "You are not allowed to do this." A sentence, so never
 *  in the theme's capitals. */
export function ErrorNotice({
  title,
  message,
  hint,
  kind = "error",
}: {
  title: string;
  message?: string;
  hint?: string;
  /**
   * What the page is: an error (the preview loads it again while the app updates), a page not
   * found, or a refusal (a page the viewer's role may not open).
   */
  kind?: "error" | "not-found" | "denied";
}) {
  return (
    <div data-kit={kind} className="max-w-xl">
      <h1
        data-part="title"
        className="mb-6 break-words text-[1.75rem] leading-9 font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)] lg:text-[2rem] lg:leading-10"
      >
        {title}
      </h1>
      {message && <p className="text-muted-foreground">{message}</p>}
      {hint && <p className="mt-2 text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** A record page's way back: its list, by the list's title. */
export function BackTo({ to, title }: { to: LinkProps["to"]; title: string }) {
  return (
    <Link
      to={to}
      data-part="back"
      className="mb-2 inline-flex min-h-11 items-center gap-1 rounded-sm lg:min-h-6 text-sm text-muted-foreground underline-offset-4 focus-visible:outline-hidden hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span aria-hidden>←</span>
      {tx(title)}
    </Link>
  );
}

/** When a record last changed, and by whom when its history may be read. */
export function LastChange({ at, who, app }: { at: Date | string; who?: string; app: AppUi }) {
  const when = formatValue(
    { name: "at", kind: "datetime", label: "", required: false },
    at,
    useTextApp(app),
  );
  return (
    <p data-part="last-change" className="-mt-4 mb-6 text-sm text-muted-foreground">
      {who ? w.changedBy(when, who) : w.changed(when)}
    </p>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
  page,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** The page's name in the spec: its texts can then be changed in the preview. */
  page?: string;
}) {
  return (
    <div
      data-part="header"
      className="mb-6 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <div className="min-w-0">
        <h1
          data-part="title"
          className="break-words text-[1.75rem] leading-9 font-(--heading-weight) tracking-(--heading-tracking) [text-transform:var(--heading-case,none)] lg:text-[2rem] lg:leading-10"
          {...(page ? textMarker(`pages.${page}.title`) : {})}
        >
          {tx(title)}
        </h1>
        {subtitle && (
          <p
            className="mt-1 text-muted-foreground"
            {...(page ? textMarker(`pages.${page}.subtitle`) : {})}
          >
            {tx(subtitle)}
          </p>
        )}
      </div>
      {actions && (
        <div
          data-part="actions"
          className="flex flex-wrap items-center gap-2 max-sm:[&>*:not([data-part=save])]:flex-1"
        >
          {actions}
        </div>
      )}
    </div>
  );
}
