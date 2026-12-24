import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { loadPlugins, refusedSpec } from "./engine";
import { ValidationNotice } from "./validation-notice";

const own = { name: "own", path: "/app/smithable/plugins/own/plugin.mjs", version: 1 };
const plugin = (key: string) => ({ key, description: "", schema: { type: "string" } });

test("plugins that load are handed on in the order declared", async () => {
  const loaded = await loadPlugins([own, { ...own, name: "more" }], async (name) => plugin(name));
  expect(loaded).toMatchObject({ plugins: [{ key: "own" }, { key: "more" }] });
});

test("one plugin that fails is an answer, each with its reason, and no plugin is handed on", async () => {
  const loaded = await loadPlugins(
    [own, { ...own, name: "bad" }, { refused: "Not here." }],
    async (name) => {
      if (name === "bad") throw new Error("no luck");
      return plugin(name);
    },
  );
  expect(loaded).toEqual({ refused: ["no luck", "Not here."] });
});

test("the reason is shown in Builder and in Code, at the line that declares the plugins", () => {
  const spec = refusedSpec(["no luck"], "smithableContext: 0.1\nplugins: [bad]\n");
  expect(spec.ir).toBeUndefined();
  expect(spec.plugins).toBeUndefined();
  for (const code of [false, true]) {
    const shown = renderToStaticMarkup(
      <ValidationNotice diagnostics={spec.diagnostics ?? []} code={code} onOpen={() => {}} />,
    );
    expect(shown).toContain("no luck");
    expect(shown.includes("smithable.context.yml:2:1")).toBe(code);
  }
});
