import { themeCss as generatorCss } from "@smithable/adapter-tanstack";
import { builtInThemes, emptyUx } from "@smithable/core";
import { build, type Plugin } from "vite";
import { expect, test } from "vitest";
import { lookSize } from "../look-size";

/** Builds the given modules as Studio is built, without writing them, and gives the files. */
async function built(modules: Record<string, string>, plugins: Plugin[] = []) {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    root: import.meta.dirname,
    plugins: [
      {
        name: "modules",
        resolveId: (id) => (id in modules ? `${import.meta.dirname}/${id}.js` : undefined),
        load: (id) => modules[id.slice(import.meta.dirname.length + 1, -".js".length)],
      },
      ...plugins,
    ],
    build: {
      write: false,
      rolldownOptions: { input: "entry", preserveEntrySignatures: "strict" },
    },
  });
  if (!("output" in result)) throw new Error("one build has one output");
  return result.output.flatMap((file) => (file.type === "chunk" ? [file] : []));
}

const long = (letter: string) => `console.log("${letter.repeat(1000)}");`;
const look = [/look\.js$/];

test("Look is held to a size: what it loads, also later, and not what the first page has", async () => {
  const modules = {
    entry: 'import "shared"; import("look"); import("other");',
    shared: `${long("s")} export const shared = 1;`,
    look: `import { shared } from "shared"; ${long("a")} console.log(shared); import("more");`,
    more: long("b"),
    // Another part of Studio: Look reaches the first page's file, never what that one loads later.
    other: long("o"),
  };
  await expect(built(modules, [lookSize(look, 1900)])).rejects.toThrow(/Look loads 2\d{3} bytes/);
  await expect(built(modules, [lookSize(look, 2900)])).resolves.toBeDefined();
});

test("the size check fails when what it holds is no longer a file loaded with Look", async () => {
  const message = "is in no file that loads with Look";
  await expect(built({ entry: long("a") }, [lookSize(look)])).rejects.toThrow(message);
  await expect(
    built({ entry: 'import "look";', look: long("a") }, [lookSize(look)]),
  ).rejects.toThrow(message);
});

test("the themes entry, bundled as Studio has it, writes the generator's CSS for every built-in theme", async () => {
  const [file] = await built({
    entry: 'export { themeCss } from "@smithable/adapter-tanstack/themes";',
  });
  const bundled: { themeCss: typeof generatorCss } = await import(
    /* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(file?.code ?? "").toString("base64")}`
  );
  const themes = builtInThemes();
  expect(themes.length).toBeGreaterThan(0);
  for (const { name } of themes) {
    const ux = { ...emptyUx(), theme: { ...emptyUx().theme, preset: name } };
    expect(bundled.themeCss(ux), name).toBe(generatorCss(ux));
  }
});
