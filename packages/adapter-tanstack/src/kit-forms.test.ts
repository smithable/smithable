import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

/** Each opening tag of these names in a source, to its own end (an arrow's > is not one). */
function tags(source: string, name: string): string[] {
  return [...source.matchAll(new RegExp(`<${name}(?=[\\s>])`, "g"))].map(({ index }) => {
    let depth = 0;
    let end = index;
    while (end < source.length && !(source[end] === ">" && depth === 0)) {
      if (source[end] === "{") depth++;
      if (source[end] === "}") depth--;
      end++;
    }
    return source.slice(index, end + 1);
  });
}

const forms = Object.entries(TEMPLATES)
  .filter(([path]) => path.endsWith(".tsx"))
  .map(([path, source]) => ({ path, source, forms: tags(source, "form") }))
  .filter((file) => file.forms.length > 0);

test("a form a script sends is sent by POST; only a search goes by GET, to its own page", () => {
  expect(forms.flatMap((file) => file.forms).length).toBeGreaterThan(9);
  const other = forms.flatMap(({ path, forms }) =>
    forms
      .filter((form) =>
        form.includes("onSubmit=")
          ? !form.includes('method="post"')
          : !/action=.*method="get"/s.test(form),
      )
      .map((form) => `${path}: ${form.slice(0, 80)}`),
  );
  expect(other).toEqual([]);
});

test("a form a script sends has the kit's submit button, which waits until the page is ready", () => {
  const scripted = forms.filter((file) => file.forms.some((form) => form.includes("onSubmit=")));
  for (const { path, source } of scripted) {
    const submits = (name: string) => tags(source, name).filter((t) => t.includes('type="submit"'));
    expect(submits("Button").length, path).toBeGreaterThan(0);
    expect(submits("button"), path).toEqual([]);
  }
  const button = Object.entries(TEMPLATES).find(([path]) => path.endsWith("ui/button.tsx"))?.[1];
  expect(button).toContain('disabled={disabled || (props.type === "submit" && !ready)}');
});
