import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { readSpec } from "../engine";
import { Languages } from "./Languages";
import { TextBox } from "./TextBox";

vi.mock("./TextBox", async (importOriginal) => {
  const original = await importOriginal<typeof import("./TextBox")>();
  return { ...original, TextBox: vi.fn(original.TextBox) };
});

test("an address and hours on one line can be translated on several (T4802)", () => {
  const spec = readSpec({
    spec: `smithable: 0.1
app:
  name: Painter
models:
  Job:
    fields:
      title: string!
pages:
  jobs:
    crud: Job
`,
    content: `smithableContent: 0.1
language: en
languages: [sv]
business:
  name: Fairweather Painters
  address: 1 Harbour Street
  hours: Weekdays 9 to 5
`,
  } as never);
  const html = renderToStaticMarkup(<Languages spec={spec} run={(async () => ({})) as never} />);
  const labels = (tag: string) =>
    [...html.matchAll(new RegExp(`<${tag}\\b[^>]*aria-label="([^"]*) in Swedish"`, "g"))].map(
      (m) => m[1],
    );
  expect(labels("textarea").sort()).toEqual(["1 Harbour Street", "Weekdays 9 to 5"]);
  expect(labels("input")).toContain("Fairweather Painters");
});

test("a language's text is the shared box, so typing during its save is kept", async () => {
  const spec = readSpec({
    spec: "smithable: 0.1\napp:\n  name: Painter\n",
    content: `smithableContent: 0.1
language: en
languages: [sv]
business:
  name: Fairweather Painters
`,
  } as never);
  const run = vi.fn(async () => true);
  vi.mocked(TextBox).mockClear();
  renderToStaticMarkup(<Languages spec={spec} run={run} />);
  const row = vi
    .mocked(TextBox)
    .mock.calls.map(([props]) => props)
    .find(({ label }) => label === "Fairweather Painters in Swedish");
  const onRead = () => {};
  await row?.onCommit("Målarna", onRead);
  // Emptied, the translation is taken away.
  await row?.onCommit(undefined, onRead);
  const path = ["business", "name"];
  for (const text of ["Målarna", ""])
    expect(run).toHaveBeenCalledWith(
      "setText",
      { path, text, language: "sv" },
      undefined,
      undefined,
      undefined,
      { onRead },
    );
});
