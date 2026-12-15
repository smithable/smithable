import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { colorOrigin, ThemeColor } from "./LookTheme";
import { UxSource } from "./UxSource";

const render = (ux: string, value?: string) =>
  renderToStaticMarkup(
    <UxSource text={ux}>
      <ThemeColor
        which="primary"
        label="Brand color"
        value={value}
        fallback="#2563eb"
        run={(async () => true) as never}
      />
    </UxSource>,
  );

test("the app's own theme color says it is an app-wide override", () => {
  const html = render('smithableUx: 0.1\ntheme:\n  brand:\n    primary: "#2f6f4e"\n', "#2f6f4e");
  expect(html).toContain(">#2F6F4E</span>");
  expect(html).toContain(">App-wide override</span>");
  expect(html).not.toContain("Inherited");
});

test("a color the app does not set says it is the theme's own", () => {
  const html = render("smithableUx: 0.1\n");
  expect(html).toContain(">#2563EB</span>");
  expect(html).toContain(">Inherited (theme&#x27;s own)</span>");
  expect(html).not.toContain("App-wide override");
});

test("a picked color that is not applied yet claims neither origin", () => {
  for (const present of [true, false])
    expect(colorOrigin({ present, inherited: "Inherited (theme's own)" }, true)).toBe(
      "Not applied yet",
    );
});
