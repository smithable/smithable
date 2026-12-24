import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
  indexPage,
  notAnExport,
  type StaticPage,
  savePages,
  staticFrames,
  staticPages,
  swapIn,
} from "./static.js";

const page = (id: string, route: string, kind: string) => ({ id, route, pattern: { kind } });

test("every page is saved; a list's form and first record too; the states when asked", () => {
  const pages = [page("home", "/", "landing"), page("customers", "/customers", "crud")];
  expect(staticFrames(pages).map((f) => [f.file, f.path])).toEqual([
    ["home", "/"],
    ["customers", "/customers"],
    ["customers-form", "/customers/new"],
    ["customers-record", "/customers"],
  ]);
  const states = staticFrames(pages, true);
  expect(states.map((f) => f.state).filter(Boolean)).toEqual(["empty", "errors", "dialog"]);
  expect(states.find((f) => f.state === "empty")?.path).toMatch(/^\/customers\?q=/);
  expect(states.find((f) => f.state === "dialog")?.discoverFrom).toBe("/customers");
});

test("the index page lists the frames and shows the first; texts are escaped", () => {
  const html = indexPage("Nordic <Timber>", [
    { label: "Home", path: "/frames/home.html" },
    { label: "Customers: form with errors", path: "/frames/customers-errors.html" },
  ]);
  expect(html).toContain("<title>Nordic &lt;Timber&gt;: the pages</title>");
  expect(html).toContain('<a href="frames/home.html">Home</a>');
  expect(html).toContain('<a href="frames/customers-errors.html">Customers: form with errors</a>');
  expect(html).toContain('data-mode="dark"');
  expect(html).toContain('data-width="390"');
});

test("a picture is saved beside the page, with or without a tag after its name", async () => {
  const out = mkdtempSync(join(tmpdir(), "static-pictures-"));
  const html = `<html><head></head><body><img src="/images/logo.webp?v=44414b46"><img src="/images/hero.webp"><a href="/files/7">f</a><a href="/about">a</a></body></html>`;
  const asked: string[] = [];
  const fake = {
    goto: async () => null,
    url: () => "http://app.test/",
    locator: () => ({ waitFor: async () => {} }),
    evaluate: async () => ({ html, css: "", title: "Home" }),
    request: {
      get: async (url: string) => {
        asked.push(url);
        return {
          body: async () => Buffer.from(url),
          headers: () => ({ "content-type": "image/webp" }),
        };
      },
    },
  } as unknown as StaticPage;
  try {
    await savePages(fake, "http://app.test", out, [{ label: "Home", path: "/", file: "home" }], {
      imports: false,
    });
    const saved = readFileSync(join(out, "frames", "home.html"), "utf8");
    expect(saved).not.toMatch(/src="\//);
    expect(saved.match(/src="assets\/[0-9a-f]{12}\.webp"/g)).toHaveLength(2);
    expect(saved).toContain('<a href="/about">');
    // The file the logo now names is there, holding what its tagged address answered.
    const logo = /src="(assets\/[^"]+)"/.exec(saved)?.[1] ?? "";
    expect(readFileSync(join(out, "frames", logo), "utf8")).toBe(
      "http://app.test/images/logo.webp?v=44414b46",
    );
    expect(asked).toContain("http://app.test/images/logo.webp?v=44414b46");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the saved sheet has no space at the end of a line", async () => {
  const out = mkdtempSync(join(tmpdir(), "static-sheet-"));
  const fake = {
    goto: async () => null,
    url: () => "http://app.test/",
    locator: () => ({ waitFor: async () => {} }),
    evaluate: async () => ({
      html: "<html><head></head><body></body></html>",
      css: "@keyframes chat-panel-in { \n  from { opacity: 0; }\n}\n.a { color: red; }\t",
      title: "Home",
    }),
    request: { get: async () => ({ body: async () => Buffer.from(""), headers: () => ({}) }) },
  } as unknown as StaticPage;
  try {
    await savePages(fake, "http://app.test", out, [{ label: "Home", path: "/", file: "home" }], {
      imports: false,
    });
    const name = readdirSync(join(out, "frames")).find((f) => f.endsWith(".css")) ?? "";
    const sheet = readFileSync(join(out, "frames", name), "utf8");
    expect(sheet).toBe("@keyframes chat-panel-in {\n  from { opacity: 0; }\n}\n.a { color: red; }");
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

describe("the folder the pages are saved into", () => {
  const root = new URL("../../../", import.meta.url).pathname;
  let app = "";
  let said = "";
  const io = {
    out: (text: string) => {
      said += text;
    },
    err: (text: string) => {
      said += text;
    },
  };

  // An app whose dev server only answers, and whose browser gives every page the text in page.txt,
  // or no page at all when that file is not there. A file named late.txt is put where it says while
  // the pages are saved.
  beforeEach(() => {
    said = "";
    app = realpathSync(mkdtempSync(join(tmpdir(), "static-out-")));
    for (const name of ["", "auth.", "ux.", "content."])
      cpSync(
        join(root, `examples/records/smithable.${name}yml`),
        join(app, `smithable.${name}yml`),
      );
    mkdirSync(join(app, "node_modules/.bin"), { recursive: true });
    writeFileSync(
      join(app, "node_modules/.bin/vite"),
      `#!/usr/bin/env node
const port = process.argv[process.argv.indexOf("--port") + 1];
require("node:http").createServer((_, res) => res.end("ok")).listen(Number(port), "127.0.0.1");
`,
      { mode: 0o755 },
    );
    mkdirSync(join(app, "node_modules/@playwright/test"), { recursive: true });
    writeFileSync(
      join(app, "node_modules/@playwright/test/index.mjs"),
      `import { existsSync, readFileSync, writeFileSync } from "node:fs";
const at = (name) => ${JSON.stringify(app)} + "/" + name;
let url = "";
const page = {
  goto: async (to) => {
    url = to;
    if (existsSync(at("late.txt"))) writeFileSync(readFileSync(at("late.txt"), "utf8"), "late");
    return { status: () => (existsSync(at("page.txt")) ? 200 : 500) };
  },
  url: () => url,
  locator: () => ({ waitFor: async () => {} }),
  evaluate: async (script) =>
    script.includes("cloneNode")
      ? { html: "<head></head>" + readFileSync(at("page.txt"), "utf8"), css: "", title: "Page" }
      : null,
};
export const chromium = {
  launch: async () => ({ newPage: async () => page, close: async () => {} }),
};
`,
    );
    writeFileSync(join(app, "page.txt"), "first");
  });
  afterEach(() => rmSync(app, { recursive: true, force: true }));

  const save = (out?: string) =>
    staticPages(app, io, { as: "visitor", ...(out ? { out: join(app, out) } : {}) });
  /** The saved pages' text, all of them in one. */
  const pages = (out: string) =>
    readdirSync(join(app, out, "frames"))
      .filter((file) => file.endsWith(".html"))
      .map((file) => readFileSync(join(app, out, "frames", file), "utf8"))
      .join("\n");
  /** The folders of an unfinished export left beside the app's own files or in data/. */
  const leftovers = () =>
    [app, join(app, "data")]
      .filter((folder) => existsSync(folder))
      .flatMap((folder) => readdirSync(folder))
      .filter((name) => name.includes(".new-"));

  test("a folder holding another file is refused, and the file is there", async () => {
    mkdirSync(join(app, "precious/inner"), { recursive: true });
    writeFileSync(join(app, "precious/inner/notes.md"), "mine");
    expect(await save("precious")).toBe(1);
    expect(said).toContain(join(app, "precious"));
    expect(said).not.toContain("Starting the app");
    expect(readFileSync(join(app, "precious/inner/notes.md"), "utf8")).toBe("mine");
    expect(readdirSync(join(app, "precious"))).toEqual(["inner"]);
  });

  test("a file put into an earlier export keeps that export, wherever it lies", async () => {
    expect(await save("pages")).toBe(0);
    for (const file of [
      "notes.md",
      "frames/notes.html",
      "frames/assets/photo.png",
      // Named like the export's own, but not by their content.
      "frames/assets/202612241200.jpg",
      "frames/app-123456789012.css",
    ]) {
      writeFileSync(join(app, "pages", file), "mine");
      writeFileSync(join(app, "page.txt"), "second");
      expect(await save("pages")).toBe(1);
      expect(said).toContain(join(app, "pages", file));
      expect(readFileSync(join(app, "pages", file), "utf8")).toBe("mine");
      expect(pages("pages")).toContain("first");
      rmSync(join(app, "pages", file));
    }
  });

  test("a file put there while the pages are saved is kept too", async () => {
    mkdirSync(join(app, "pages"));
    writeFileSync(join(app, "late.txt"), join(app, "pages/late.md"));
    expect(await save("pages")).toBe(1);
    expect(readdirSync(join(app, "pages"))).toEqual(["late.md"]);
    expect(leftovers()).toEqual([]);
  });

  test("a new folder, an empty one and an earlier export are written", async () => {
    mkdirSync(join(app, "empty"));
    expect(await save("empty")).toBe(0);
    expect(pages("empty")).toContain("first");
    expect(await save()).toBe(0);
    writeFileSync(join(app, "page.txt"), "second");
    expect(await save()).toBe(0);
    expect(pages("data/static")).toContain("second");
    expect(pages("data/static")).not.toContain("first");
    expect(leftovers()).toEqual([]);
  });

  test("an export of no pages, as older versions left, is replaced", async () => {
    mkdirSync(join(app, "old/frames/assets"), { recursive: true });
    writeFileSync(join(app, "old/index.html"), indexPage("Old", []));
    writeFileSync(join(app, "old/frames/frame.js"), "");
    writeFileSync(join(app, "old/start.json"), '{ "frames": [] }');
    expect(await save("old")).toBe(0);
    expect(pages("old")).toContain("first");
  });

  /** An export of no pages with one thing changed or added: what is named as in the way. */
  const inTheWay = (files: Record<string, string>) => {
    const out = join(app, "folder");
    rmSync(out, { recursive: true, force: true });
    for (const [file, text] of Object.entries({
      "index.html": indexPage("Old", []),
      "frames/frame.js": "",
      "start.json": '{ "frames": [] }',
      ...files,
    })) {
      mkdirSync(join(out, file, ".."), { recursive: true });
      writeFileSync(join(out, file), text);
    }
    return notAnExport(out)?.slice(out.length + 1);
  };
  const listing = (path: string) => JSON.stringify({ frames: [{ path }] });

  test("a folder is an export only when it shows it", () => {
    expect(inTheWay({})).toBeUndefined();
    // Somebody's own page and an empty list do not make an export.
    expect(inTheWay({ "index.html": "<title>Mine</title>" })).toBeDefined();
    // The list names saved pages under frames/, nothing else.
    for (const path of ["/notes.md", "/frames/notes.md", "/frames/../notes.html"])
      expect(inTheWay({ "start.json": listing(path), "notes.md": "mine" })).toBeDefined();
    expect(
      inTheWay({ "start.json": listing("/frames/a.html"), "frames/a.html": "mine" }),
    ).toBeDefined();
    // Only the Finder's file is passed over, not a folder by its name.
    expect(inTheWay({ ".DS_Store": "" })).toBeUndefined();
    expect(inTheWay({ ".DS_Store/notes.md": "mine" })).toBe(".DS_Store");
  });

  test("a picture named by its content is the export's", () => {
    // The first twelve hex digits of the SHA-256 of "picture".
    const name = createHash("sha256").update("picture").digest("hex").slice(0, 12);
    expect(inTheWay({ [`frames/assets/${name}.jpg`]: "picture" })).toBeUndefined();
    expect(inTheWay({ [`frames/assets/${name}.jpg`]: "mine" })).toBeDefined();
  });

  test("without its runtime a folder is no export", () => {
    const out = join(app, "bare");
    mkdirSync(out);
    writeFileSync(join(out, "index.html"), indexPage("Old", []));
    writeFileSync(join(out, "start.json"), '{ "frames": [] }');
    expect(notAnExport(out)).toBeDefined();
  });

  test("a swap that fails leaves the earlier export where it was", () => {
    const out = join(app, "kept");
    mkdirSync(out);
    writeFileSync(join(out, "index.html"), "earlier");
    expect(() => swapIn(join(app, "missing"), out, join(app, "aside"))).toThrow();
    expect(readFileSync(join(out, "index.html"), "utf8")).toBe("earlier");
    expect(existsSync(join(app, "aside"))).toBe(false);
  });

  test("no page saved is a failure, and the earlier export is there", async () => {
    expect(await save()).toBe(0);
    rmSync(join(app, "page.txt"));
    said = "";
    expect(await save()).toBe(1);
    expect(said).toContain("answered 500");
    expect(said).not.toContain("Saved 0 pages");
    expect(pages("data/static")).toContain("first");
    expect(leftovers()).toEqual([]);
  });
});
