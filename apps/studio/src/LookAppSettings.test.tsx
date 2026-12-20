import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { menuNote } from "./builder/MenuChoices";
import {
  AppLook,
  appSettingValues,
  authoredAt,
  backgroundRefusal,
  HEADER_STYLES,
  HeaderStyle,
  headerStyleRefusal,
  keepsOwn,
  MenuLook,
  menuWrite,
  ownBackgrounds,
  PageMenuLook,
} from "./LookAppSettings";

const text = `smithableUx: 0.1
theme:
  preset: modern
  motion: lively
  brand:
    background: "#101820"
navigation: topbar
`;
const never = () => Promise.resolve(true);

test("what the ux file says for each app-wide setting, and nothing for the rest", () => {
  expect(authoredAt(text, ["theme", "motion"])).toBe("lively");
  expect(authoredAt(text, ["theme", "density"])).toBe("");
  expect(authoredAt(undefined, ["theme", "motion"])).toBe("");
  expect(appSettingValues(text)).toEqual({
    background: "#101820",
    field: "",
    headerLook: "",
    menuPlacement: "",
    menuTone: "",
    motion: "lively",
    "menu.navigation": "topbar",
    "menu.chrome": "",
    "menu.menuActive": "",
  });
});

test("Base color and Motion show what the file says and a way back to the theme's own", () => {
  const markup = renderToStaticMarkup(<AppLook text={text} write={never} id="x" />);
  expect(markup).toContain("Base color");
  expect(markup).toContain("#101820".toUpperCase());
  expect(markup).toContain("Theme&#x27;s own");
  expect(markup).toMatch(/<option value="lively" selected/);
  const own = renderToStaticMarkup(<AppLook text={undefined} write={never} id="x" />);
  expect(own).toMatch(/<option value="" selected/);
  expect(own).not.toContain("Theme&#x27;s own</button>");
});

test("the menu offers its layout, surface and active item, each with the theme's own", () => {
  const markup = renderToStaticMarkup(<MenuLook text={text} write={never} />);
  for (const label of ["Menu layout", "Menu surface", "Active menu item"])
    expect(markup).toContain(label);
  expect(markup).toMatch(/<option value="topbar" selected/);
  // Three settings with the theme's own, and the placement and background with what they inherit.
  expect(markup.match(/<option value=""/g)).toHaveLength(5);
});

test("Menu placement and background say what is inherited, offer Automatic as a choice and explain the effect (T4299)", () => {
  const said = `${text}menu: { placement: none, tone: soft }\nheader: { menu: false }\n`;
  const markup = renderToStaticMarkup(<MenuLook text={said} write={never} />);
  expect(markup).toContain("Menu placement");
  expect(markup).toContain("Menu background");
  expect(markup).toContain("Inherited from the theme");
  for (const word of ["Automatic", "Top", "Side", "None", "As header", "Plain", "Soft", "Contrast"])
    expect(markup).toContain(`>${word}</option>`);
  expect(markup).toMatch(/<option value="none" selected/);
  expect(markup).toMatch(/<option value="soft" selected/);
  // The cause of the hidden links is named, both keys, and the way to the explanation is a button.
  expect(markup).toContain("either hides them");
  expect(markup).toContain('aria-label="How the menu choices work"');
  expect(appSettingValues(said)).toMatchObject({ menuPlacement: "none", menuTone: "soft" });
  // Unsaid: inherited, and nothing selected but the theme's.
  const own = renderToStaticMarkup(<MenuLook text={text} write={never} />);
  expect(own).not.toContain("either hides them");
  expect(own).toContain("Each page uses the menu its kind has");
});

const names = (markup: string) => {
  const from = markup.indexOf('id="x-field"');
  const select = markup.slice(from, markup.indexOf("</select>", from));
  return [...select.matchAll(/<option value="[^"]*"[^>]*>([^<]*)</g)].map((m) => m[1]);
};

test("Background sits between Base color and Motion, in the order Look names them (T4163)", () => {
  const markup = renderToStaticMarkup(<AppLook text={text} write={never} id="x" />);
  expect(markup.indexOf("Base color")).toBeLessThan(markup.indexOf("Background"));
  expect(markup.indexOf("Background")).toBeLessThan(markup.indexOf("Motion"));
  expect(names(markup)).toEqual([
    "Theme&#x27;s own",
    "Plain",
    "Soft pools",
    "Aurora",
    "Soft rays",
    "Bold rays",
    "Horizon",
    "Slopes",
    "Fan",
  ]);
  expect(markup).toContain(
    "Applies to landing pages. Soft pools, Horizon, Slopes and Fan appear only on a plain hero.",
  );
});

test("an explicit none is told from the app saying nothing, and each is read as stored", () => {
  const plain = renderToStaticMarkup(<AppLook text={"field: none\n"} write={never} id="x" />);
  expect(plain).toMatch(/<option value="none" selected/);
  const pools = renderToStaticMarkup(<AppLook text={"field: soft-pools\n"} write={never} id="x" />);
  expect(pools).toMatch(/<option value="soft-pools" selected/);
  const own = renderToStaticMarkup(<AppLook text={"navigation: topbar\n"} write={never} id="x" />);
  const field = own.slice(own.indexOf('id="x-field"'));
  expect(field.slice(0, field.indexOf("</select>"))).toMatch(/<option value="" selected/);
  expect(appSettingValues("field: none\n").field).toBe("none");
  expect(appSettingValues("").field).toBe("");
});

test("pages and sections with a background of their own are told apart, and keep it", () => {
  const ux = [
    "pages:",
    "  home:",
    "    field: none",
    "  about:",
    "    sections: { hero: { field: aurora } }",
    "  items:",
    "    cards: glass-clear",
    "  mixed:",
    "    field: aurora",
    "    sections: { hero: { field: none } }",
    "",
  ].join("\n");
  expect(ownBackgrounds(ux)).toEqual({ pages: ["home", "mixed"], sections: ["about", "mixed"] });
  expect(ownBackgrounds(undefined)).toEqual({ pages: [], sections: [] });
  expect(keepsOwn(ownBackgrounds(ux))).toBe(
    "Pages with a background of their own keep it: home, mixed. Sections with a background of their own keep it, on: about, mixed.",
  );
  const markup = renderToStaticMarkup(<AppLook text={ux} write={never} id="x" />);
  expect(markup).toContain("Pages with a background of their own keep it: home, mixed.");
  expect(markup).not.toContain("Layout");
});

test("a section-only override does not claim the page hides the change", () => {
  const ux = "pages:\n  home:\n    sections: { hero: { field: none } }\n";
  const markup = renderToStaticMarkup(<AppLook text={ux} write={never} id="x" />);
  expect(markup).toContain("Sections with a background of their own keep it, on: home.");
  expect(markup).not.toContain("Pages with a background");
});

test("nothing is added when no page or section has its own", () => {
  expect(keepsOwn(ownBackgrounds("field: aurora\n"))).toBe("");
});

test("a refused background is said beside Background, with the engine's words and the header's part in it", () => {
  const engine =
    'setAppLook would make smithable.ux.yml invalid. smithable.ux.yml:8:21 error "over: hero" needs a cover or photo hero.';
  const markup = renderToStaticMarkup(
    <AppLook
      text={undefined}
      write={never}
      id="x"
      refusal={{ message: engine, uncertain: false }}
    />,
  );
  const at = markup.indexOf("data-background-refusal");
  expect(at).toBeGreaterThan(markup.indexOf("Background"));
  expect(at).toBeLessThan(markup.indexOf("Motion"));
  expect(markup).toContain('role="alert"');
  expect(markup).toContain("Background not changed; the last choice stays.");
  expect(markup).toContain(
    "This app&#x27;s header sits over the hero, which needs a background or a cover photo.",
  );
  expect(markup).toContain("setAppLook would make smithable.ux.yml invalid");
  expect(backgroundRefusal("Another change came between.")).toBe(
    "Background not changed; the last choice stays. (Another change came between.)",
  );
  // When Look cannot say what the file holds, it does not claim the last choice stays.
  expect(backgroundRefusal("Offline.", true)).toBe(
    "The background could not be confirmed. (Offline.) Close Look and open it again to read the app again.",
  );
  expect(renderToStaticMarkup(<AppLook text={undefined} write={never} id="x" />)).not.toContain(
    "data-background-refusal",
  );
});

test("Header style offers the theme's own and the six styles, then plain and floating glass, each as stored (T4211)", () => {
  expect(HEADER_STYLES.map(([, label]) => label)).toEqual([
    "Glass",
    "Own design",
    "Seamless + line",
    "Translucent own",
    "Flat tint",
    "Flat contrast",
    "Plain",
    "Floating glass",
  ]);
  const own = renderToStaticMarkup(<HeaderStyle text={undefined} write={never} id="x" />);
  const options = own.slice(own.indexOf("<select"), own.indexOf("</select>"));
  expect([...options.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])).toEqual([
    "",
    "translucent",
    "own-design",
    "seamless-line",
    "translucent-own",
    "flat-tint",
    "flat-contrast",
    "none",
    "floating-glass",
  ]);
  expect(options).toMatch(/<option value="" selected/);
  // An explicit plain is told from the theme's own, and a style is read as the file stores it.
  const plain = renderToStaticMarkup(
    <HeaderStyle text={"header: { look: none }\n"} write={never} id="x" />,
  );
  expect(plain).toMatch(/<option value="none" selected/);
  const flat = renderToStaticMarkup(
    <HeaderStyle text={"header: { look: flat-tint, bar: false }\n"} write={never} id="x" />,
  );
  expect(flat).toMatch(/<option value="flat-tint" selected/);
  expect(appSettingValues("header: { look: seamless-line }\n").headerLook).toBe("seamless-line");
  expect(appSettingValues("").headerLook).toBe("");
});

test("a refused header style is said beside the control and keeps the last choice (T4211)", () => {
  const markup = renderToStaticMarkup(
    <HeaderStyle
      text={"header: { look: flat-tint }\n"}
      write={never}
      id="x"
      refusal={{ message: "setAppLook would make it invalid.", uncertain: false }}
    />,
  );
  expect(markup).toContain("data-header-style-refusal");
  expect(markup).toContain('role="alert"');
  expect(markup).toContain("Header style not changed; the last choice stays.");
  expect(headerStyleRefusal("Offline.", true)).toBe(
    "The header style could not be confirmed. (Offline.) Close Look and open it again to read the app again.",
  );
  expect(renderToStaticMarkup(<HeaderStyle text={undefined} write={never} id="x" />)).not.toContain(
    "data-header-style-refusal",
  );
});

test("the menu note names the effective cause in every placement, and the page's control restores a hidden menu (T4299)", () => {
  const base = { inheritedPlacement: "auto", siteFrame: false };
  // Both keys hide: either hides, and the bar's switch is named when the placement allows links.
  expect(menuNote({ ...base, placement: "none", headerMenuHidden: true })).toContain(
    "either hides",
  );
  expect(menuNote({ ...base, placement: "none", headerMenuHidden: false })).not.toContain("either");
  for (const placement of ["top", "auto", ""])
    expect(menuNote({ ...base, placement, headerMenuHidden: true })).toContain("switch is off");
  expect(menuNote({ ...base, placement: "top", headerMenuHidden: false })).not.toContain("off");
  // An inherited placement says what it inherits: the theme's or the app's none.
  expect(
    menuNote({ ...base, placement: "", inheritedPlacement: "none", headerMenuHidden: false }),
  ).toContain("hidden here");
  // The open page's own control offers Automatic and Top, not Side on a public page, and Inherited.
  const page = renderToStaticMarkup(
    <PageMenuLook
      text={
        "smithableUx: 0.1\nmenu: { placement: none }\npages:\n  home:\n    menu: { placement: auto }\n"
      }
      write={never}
      page="home"
      appPlacement="none"
    />,
  );
  expect(page).toContain("Menu on this page");
  expect(page).toMatch(/<option value="auto" selected/);
  expect(page).not.toContain('<option value="side"');
  expect(page).toContain("Inherited from the whole app");
  expect(page).not.toContain("Menu background");
});

test("the open page's menu control reaches a workspace page: tone and Side, and Inherited writes the restoring operation (T4299)", () => {
  const text =
    "smithableUx: 0.1\nmenu: { placement: top }\npages:\n  customers:\n    menu: { placement: none, tone: soft }\n";
  const markup = renderToStaticMarkup(
    <PageMenuLook
      text={text}
      write={never}
      page="customers"
      appPlacement="top"
      siteFrame={false}
      label="the open page (Customers)"
    />,
  );
  expect(markup).toContain("Menu on the open page (Customers)");
  expect(markup).toContain('aria-label="Menu placement for the open page (Customers)"');
  expect(markup).toContain('aria-label="Menu background for the open page (Customers)"');
  expect(markup).toContain('<option value="side"');
  expect(markup).toMatch(/<option value="none" selected/);
  expect(markup).toMatch(/<option value="soft" selected/);
  // Restoring: Inherited removes the page's own key, for placement and tone, on that page.
  expect(menuWrite("customers", "placement", "")).toEqual([
    "menuPlacement:customers",
    "",
    "setMenuPlacement",
    { page: "customers", placement: "inherit" },
  ]);
  expect(menuWrite("customers", "tone", "plain")[3]).toEqual({ page: "customers", tone: "plain" });
  expect(menuWrite(undefined, "tone", "")[3]).toEqual({ tone: "inherit" });
  // An inherited Side still warns when the public bar's own switch is off.
  expect(
    menuNote({
      placement: "",
      inheritedPlacement: "side",
      headerMenuHidden: true,
      siteFrame: false,
    }),
  ).toContain("switch is off");
  // A site-frame page offers no Side and no tone.
  const site = renderToStaticMarkup(
    <PageMenuLook text={text} write={never} page="customers" appPlacement="" siteFrame />,
  );
  expect(site).not.toContain('<option value="side"');
  expect(site).not.toContain("Menu background");
});
