import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { AppLook, appSettingValues, authoredAt, MenuLook } from "./LookAppSettings";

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
  expect(markup.match(/<option value=""/g)).toHaveLength(3);
});
