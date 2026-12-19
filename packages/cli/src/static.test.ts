import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { indexPage, type StaticPage, savePages, staticFrames } from "./static.js";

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
