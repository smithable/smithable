import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { ThemeColor } from "./LookTheme";
import { UxSource } from "./UxSource";

const origin = (ux: string, value?: string) => {
  const html = renderToStaticMarkup(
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
  const at = html.indexOf("data-override-origin");
  return html
    .slice(html.indexOf(">", at) + 1)
    .replace(/<button.*/, "")
    .replace(/<[^>]*>/g, "")
    .replaceAll("&#x27;", "'");
};

test("the app's own theme color says it is an app-wide override", () => {
  const ux = 'smithableUx: 0.1\ntheme:\n  brand:\n    primary: "#2f6f4e"\n';
  expect(origin(ux, "#2f6f4e")).toBe("#2F6F4E App-wide override");
});

test("a color the app does not set says it is the theme's own", () => {
  expect(origin("smithableUx: 0.1\n")).toBe("#2563EB Inherited (theme's own)");
});
