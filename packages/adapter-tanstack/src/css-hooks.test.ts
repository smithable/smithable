// The data-* hooks custom styles rely on (docs/design/look.md §2.2): a snapshot per kit
// component, so a change to one is a visible change in review.
import { emptyUx, parseTheme, type ThemeIR } from "@smithable/core";
import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";
import { themeCss } from "./themes.js";

const HOOK = /"?(data-(?:kit|part|field|section|tone|page))"?(?:=|: )(\{[^}]*\}|"[^"]*"|[^,\n}]+)/g;

test("every kit component's hooks, as they are", () => {
  const hooks: Record<string, string[]> = {};
  for (const [path, source] of Object.entries(TEMPLATES)) {
    if (!/^src\/(kit|components\/ui)\/.*\.tsx$/.test(path)) continue;
    const found = [...source.matchAll(HOOK)].map((m) => `${m[1]}=${m[2]}`);
    if (found.length) hooks[path] = [...new Set(found)];
  }
  expect(hooks).toMatchSnapshot();
  // The components the README's table names all have their root hook.
  for (const [file, kit] of [
    ["AppShell", "app-shell"],
    ["ModelTable", "model-table"],
    ["ModelForm", "model-form"],
    ["SearchBox", "search-box"],
    ["Calendar", "calendar"],
    ["LandingLayout", "landing"],
    ["Users", "users"],
    ["SignIn", "sign-in"],
    ["Onboarding", "onboarding"],
  ])
    expect(hooks[`src/kit/${file}.tsx`]).toContain(`data-kit="${kit}"`);
});

test("Ask floats: no lane in the body, the shell a full screen, local clearance at the foot", () => {
  const shell = TEMPLATES["src/kit/AppShell.tsx"] ?? "";
  const css = TEMPLATES["src/styles.css"] ?? "";
  expect(shell).not.toContain("min-h-screen");
  expect(shell.match(/"min-h-dvh/g)).toHaveLength(2);
  for (const source of [
    shell,
    css,
    TEMPLATES["src/kit/ModelForm.tsx"],
    TEMPLATES["src/kit/OrderPage.tsx"],
  ])
    expect(source).not.toContain("--ask-lane");
  // No strip on the body, and no plate over the page's foot.
  expect(css).not.toMatch(/body:has\(\[data-kit="ask-launch"\]\)(::after)? \{/);
  // What stands at the foot keeps its own end clear of the button; the main column scrolls clear.
  expect(css).toMatch(
    /\[data-part="actions"\][^{]*\[data-kit="order-total"\][^{]*\[data-part="consent"\][^{]*\{\s*padding-inline-end: var\(--ask-clear\);/,
  );
  expect(css).toMatch(
    /\[data-kit="app-shell"\] > main \{\s*padding-bottom: calc\(1.5rem \+ var\(--ask-clear\)\);/,
  );
  // The button tucks to the edge where a control would be under it; hover and focus bring it out.
  expect(css).toMatch(/\[data-chat="corner"\]\[data-tucked\]:not\(:hover, :focus-within\)/);
  // Tucked, the hint folds away and 1.25rem of the button stays in the window for a tap.
  expect(css).toMatch(/\[data-tucked\] > \[data-chat="hint"\] \{\s*display: none;/);
  expect(css).toMatch(
    /\[data-tucked\]:not\(:hover, :focus-within\) \{\s*transform: translateX\(2.75rem\);/,
  );
  // The panel stands over the consent bar (z-50), so Ask is usable before a choice is made.
  expect(css).toMatch(/\[data-part="consent"\]\) \[data-chat="panel"\] \{\s*z-index: 52;/);
});

test("bars that stay on the screen leave what has the focus clear", () => {
  const css = TEMPLATES["src/styles.css"] ?? "";
  // A margin on the controls under the top bars and over the foot's (focus-bars-browser.test.mjs).
  expect(css).toMatch(/scroll-margin-top: calc\(\s*var\(--clear-notice/);
  expect(css).toMatch(/scroll-margin-bottom: calc\(\s*var\(--clear-consent/);
  // The page ends clear of the question about cookies, so its last links can be scrolled above it.
  expect(css).toMatch(
    /\[data-part="consent"\]\) body \{\s*padding-bottom: var\(--clear-consent\);/,
  );
  // On a very short window the bar for chosen rows goes with the page, and nothing keeps clear of it.
  expect(css).toMatch(
    /@media \(height < 30rem\) \{\s*html \[data-kit="selection-bar"\] \{\s*position: relative;\s*top: auto;\s*\}\s*html:has\(\[data-kit="selection-bar"\]\) \{\s*--clear-selection: 0px;/,
  );
  // Its own controls then keep clear of the header and the notice.
  expect(css).toMatch(
    /\[data-kit="selection-bar"\] \* \{\s*scroll-margin-top: calc\(var\(--clear-notice, 0px\) \+ var\(--clear-header, 0px\)\);/,
  );
});

test("a brand face fits the sidebar's name: whole words, its size stepped down by the face's widths (T3180)", () => {
  const shell = TEMPLATES["src/kit/AppShell.tsx"] ?? "";
  // The sidebar's and the menu drawer's name, each with its longest word's letters.
  expect(shell.match(/data-part="app-name"/g)).toHaveLength(2);
  expect(shell).toContain("nameLetters(appName, true)");
  const theme = (name: string, fonts: string, more = "") =>
    parseTheme({
      path: `themes/${name}.yml`,
      text: `smithableTheme: 0.1\nname: ${name}\nfonts: { ${fonts} }\n${more}light: { primary: "#2f5d50", background: "#f7f3ec", foreground: "#1f2420" }\ndark: { primary: "#9fcbb8", background: "#171a18", foreground: "#ebe7df" }\n`,
    }).theme as ThemeIR;
  const themes = [
    theme("branded", "body: Inter, brand: Bungee"),
    theme("caps", "body: Inter, brand: Oswald", "headings: { case: upper, tracking: wide }\n"),
    theme("plain", "body: Inter"),
  ];
  const css = (name: string) =>
    themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: name as never } }, themes);
  const branded = css("branded");
  expect(branded).toContain("--font-brand-upper: 0.72;");
  expect(branded).toContain('[data-part="app-name"] {\n  container-type: inline-size;\n}');
  expect(branded).toMatch(
    /\(100cqi - var\(--name-logo, 0px\)\) \/\s*\(\s*var\(--name-1-upper\) \* var\(--font-brand-upper\)/,
  );
  // Never below a readable size: a longer word wraps there, as the kit lets it.
  expect(branded).toMatch(/font-size: clamp\(\s*0\.875rem,\s*min\(/);
  // Only the drawer's row lets it grow: in the sidebar's column it would push the menu down.
  expect(branded).toContain('[data-kit="drawer"] [data-part="app-name"] {\n  flex: 1 1 0%;');
  // Under headings in capitals the small letters are drawn as capitals.
  expect(css("caps")).toContain("--font-brand-lower: 0.54;");
  // No brand face: nothing of it, so the name wraps as it always has.
  expect(css("plain")).not.toContain("app-name");
  expect(css("plain")).not.toContain("font-brand-upper");
});

test("the name's widest words are counted by kind of letter, whole characters, at breaking spaces only (T3180)", async () => {
  // The kit's app-name.ts, as the generated apps get it (a path the build does not follow).
  const path: string = "../templates/src/kit/app-name.ts";
  const { nameLetters } = (await import(path)) as {
    nameLetters: (name: string, logo: boolean) => Record<string, number | string>;
  };
  /** The candidate words, each once, as [capitals, small letters, digits, letters without case]. */
  const words = (name: string) => {
    const v = nameLetters(name, false);
    const all = [1, 2, 3, 4, 5, 6].map((i) =>
      ["upper", "lower", "digits", "wide"].map((k) => v[`--name-${i}-${k}`]),
    );
    return [...new Set(all.map((w) => JSON.stringify(w)))].map((w) => JSON.parse(w) as number[]);
  };
  // One word wider than the other in every kind: it alone.
  expect(words("Stillwater Yoga")).toEqual([[1, 9, 0, 0]]);
  // Neither is narrower in every kind: both stay, and the face's widths choose (in theme.css).
  // (In any order: the rule takes the smallest size among them.)
  expect(words("NORTHSHORE publications")).toHaveLength(2);
  expect(words("NORTHSHORE publications")).toEqual(
    expect.arrayContaining([
      [0, 12, 0, 0],
      [10, 0, 0, 0],
    ]),
  );
  // Four of a length, none narrower in every kind: all four stay, the widest among them.
  expect(words("publications Publications 123456789012 HEADQUARTERS")).toContainEqual([
    12, 0, 0, 0,
  ]);
  // Seven that may each be the widest: one word of the most of each kind stands for them all.
  expect(
    words(
      "aaaaaaaaaaaaaaaa Aaaaaaaaaaaaaaaa AAaaaaaaaaaaaaaa AAAaaaaaaaaaaaaa AAAAaaaaaaaaaaaa AAAAAaaaaaaaaaaa AAAAAAAAAAAAAAAA",
    ),
  ).toEqual([[16, 16, 0, 0]]);
  // ß is SS in capitals: two letters, so a theme in capitals does not wrap it early.
  expect(words("Großhandel")).toEqual([[1, 10, 0, 0]]);
  expect(words("iiiiiiii WWWWWWW").map((w) => w[0])).toContain(7);
  // A no-break space keeps the words together, as the line does.
  expect(words("Café\u00a0Lumière")[0]).toEqual([2, 10, 0, 0]);
  // Digits apart; a letter without case (CJK) counted wide; an astral character once.
  expect(words("Yoga 2049").map((w) => w[2])).toContain(4);
  expect(words("東京ヨガ")[0]).toEqual([0, 0, 0, 4]);
  expect((words("𝐀𝐁𝐂")[0] ?? []).reduce((a: number, b) => a + Number(b), 0)).toBe(3);
  expect(nameLetters("Yoga", true)["--name-logo"]).toBe("2rem");
});
