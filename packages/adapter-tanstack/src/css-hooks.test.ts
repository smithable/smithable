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
    ["Landing", "landing"],
    ["Users", "users"],
    ["SignIn", "sign-in"],
    ["Onboarding", "onboarding"],
  ])
    expect(hooks[`src/kit/${file}.tsx`]).toContain(`data-kit="${kit}"`);
});

test("the app shell is a screen less Ask's row, which pads the body: a short page does not scroll", () => {
  const shell = TEMPLATES["src/kit/AppShell.tsx"] ?? "";
  expect(shell).not.toContain("min-h-screen");
  expect(shell.match(/min-h-\[calc\(100dvh-var\(--ask-lane,0px\)\)\]/g)).toHaveLength(2);
  expect(TEMPLATES["src/styles.css"]).toMatch(
    /body:has\(\[data-kit="ask-launch"\]\) \{\s*padding-bottom: var\(--ask-lane\);/,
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
    /\(100cqi - var\(--name-logo, 0px\)\) \/\s*\(\s*var\(--name-upper\) \* var\(--font-brand-upper\)/,
  );
  // Only the drawer's row lets it grow: in the sidebar's column it would push the menu down.
  expect(branded).toContain('[data-kit="drawer"] [data-part="app-name"] {\n  flex: 1 1 0%;');
  // Under headings in capitals the small letters are drawn as capitals.
  expect(css("caps")).toContain("--font-brand-lower: 0.54;");
  // No brand face: nothing of it, so the name wraps as it always has.
  expect(css("plain")).not.toContain("app-name");
  expect(css("plain")).not.toContain("font-brand-upper");
});

test("the name's widest word is counted by kind of letter, whole characters, at breaking spaces only (T3180)", async () => {
  // The kit's app-name.ts, as the generated apps get it (a path the build does not follow).
  const path: string = "../templates/src/kit/app-name.ts";
  const { nameLetters } = (await import(path)) as {
    nameLetters: (name: string, logo: boolean) => Record<string, number | string>;
  };
  const vars = (name: string) => nameLetters(name, false);
  expect(vars("Stillwater Yoga")).toEqual({
    "--name-upper": 1,
    "--name-lower": 9,
    "--name-digits": 0,
    "--name-wide": 0,
  });
  // Seven capitals outweigh eight small letters.
  expect(vars("iiiiiiii WWWWWWW")["--name-upper"]).toBe(7);
  // A no-break space keeps the words together, as the line does.
  expect(vars("Café Lumière")["--name-lower"]).toBe(10);
  // Digits apart; a letter without case (CJK) counted wide; an astral character once.
  expect(vars("Yoga 2049")["--name-digits"]).toBe(4);
  expect(vars("東京ヨガ")["--name-wide"]).toBe(4);
  // Three astral letters (two UTF-16 units each) are three characters.
  expect(Object.values(vars("𝐀𝐁𝐂")).reduce((a: number, b) => a + Number(b), 0)).toBe(3);
  expect(nameLetters("Yoga", true)["--name-logo"]).toBe("2rem");
});
