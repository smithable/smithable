// The generated app's own text-provider function and page component, rendered together.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { createElement, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformWithOxc } from "vite";
import { afterEach, expect, test, vi } from "vitest";

const kit = new URL("../../../packages/adapter-tanstack/templates/src/kit/", import.meta.url);
const source = (name: string) => readFileSync(new URL(name, kit), "utf8");

const provider =
  source("sms.server.ts").match(/^export function smsProvider[\s\S]*?^}/m)?.[0] ?? "";
const smsProvider = new Function(
  `${stripTypeScriptTypes(provider.replace("export ", ""))}; return smsProvider;`,
)() as () => string | null;

async function page(sms: string | null) {
  const { code } = await transformWithOxc(source("LegalPage.tsx"), "LegalPage.tsx", {
    jsx: { runtime: "classic" },
  });
  const words = new URL("words/en.ts", kit).href;
  const { w } = await import(/* @vite-ignore */ words);
  const LegalPage = new Function(
    "React",
    "w",
    "contactHref",
    `${code.replace(/^import .*$/gm, "").replace(/^export /gm, "")}; return LegalPage;`,
  )({ createElement, Fragment }, w, () => undefined);
  const facts = { app: "X", records: [], uploads: false, mailAbout: [], smsAbout: ["orders"] };
  return renderToStaticMarkup(createElement(LegalPage, { facts, title: "T", running: { sms } }));
}

afterEach(() => vi.unstubAllEnvs());

test.each([
  ["46elks", true],
  ["pasted-key-secret", false],
  [undefined, false],
])("the page names the text provider only when it is a supported one (%s)", async (set, named) => {
  vi.stubEnv("SMS_PROVIDER", set);
  const html = await page(smsProvider());
  expect(html).toContain('data-kit="legal"');
  expect(html.includes("the SMS provider is 46elks.")).toBe(named);
  expect(html).not.toContain("pasted-key-secret");
});
