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

type AI = { provider?: string; region?: string; eu?: true } | null;
const { aiFacts } = (await import(/* @vite-ignore */ new URL("assistant.server.ts", kit).href)) as {
  aiFacts: () => AI;
};

async function page(sms: string | null, ai?: AI, running?: object, language = "en") {
  const { code } = await transformWithOxc(source("LegalPage.tsx"), "LegalPage.tsx", {
    jsx: { runtime: "classic" },
  });
  const words = new URL(`words/${language}.ts`, kit).href;
  const { w } = await import(/* @vite-ignore */ words);
  const LegalPage = new Function(
    "React",
    "w",
    "contactHref",
    `${code.replace(/^import .*$/gm, "").replace(/^export /gm, "")}; return LegalPage;`,
  )({ createElement, Fragment }, w, () => undefined);
  const facts = {
    app: "X",
    records: [],
    uploads: false,
    mailAbout: [],
    smsAbout: ["orders"],
    assistant: { for: "members", changes: false },
  };
  return renderToStaticMarkup(
    createElement(LegalPage, {
      facts,
      title: "T",
      running: { days: 90, lines: 365, linesAnnual: true, access: null, sms, ai, ...running },
    }),
  );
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

test("the page says how long an address and a copy are kept, by the app's own setting", async () => {
  const said = await page(null, null, { copies: true });
  expect(said).toContain(
    "Addresses, browsers and the names of deleted records are removed from it after 90 days.</p><p>When the app",
  );
  expect(said).toContain(
    "When the app sends something by itself, such as a mail or a message to another service, it keeps a copy, with where it went, for 90 days. Then the copy is removed. What is saved in the app itself is not affected.",
  );
  const shorter = await page(null, null, { days: 30, copies: true });
  expect(shorter).toContain(
    "Addresses, browsers and the names of deleted records are removed from it after 30 days.",
  );
  expect(shorter).toContain("with where it went, for 30 days.");
  // The access log's own days are not this setting.
  expect(shorter).toContain("Whoever runs the app decides for how long.");
  expect(await page(null, null, { copies: true }, "sv")).toContain(
    "När appen själv skickar något, till exempel ett mejl eller ett meddelande till en annan tjänst, sparar den en kopia, med uppgift om vart det gick, i 90 dagar. Sedan tas kopian bort. Det som är sparat i själva appen påverkas inte.",
  );
  // Nothing of copies where none is kept, or while nothing is sent.
  expect(await page(null, null, { copies: false })).not.toContain("keeps a copy");
  expect(await page(null, null)).not.toContain("keeps a copy");
});

test("the assistant notice distinguishes absent settings from an unnamed model", async () => {
  vi.stubEnv("ASSISTANT_URL", undefined);
  vi.stubEnv("ASSISTANT_MODEL", "example");
  vi.stubEnv("ASSISTANT_PROVIDER", "Example AI");
  vi.stubEnv("ASSISTANT_REGION", "the EU");
  vi.stubEnv("ASSISTANT_EU", "1");
  expect(aiFacts()).toBeNull();
  expect(await page(null, aiFacts())).toContain("no AI model is used");
  vi.stubEnv("ASSISTANT_URL", "https://example.invalid");
  vi.stubEnv("ASSISTANT_MODEL", undefined);
  expect(aiFacts()).toBeNull();
  vi.stubEnv("ASSISTANT_MODEL", "example");
  vi.stubEnv("ASSISTANT_PROVIDER", undefined);
  vi.stubEnv("ASSISTANT_REGION", undefined);
  expect(aiFacts()).toEqual({ eu: true });
  expect(await page(null, aiFacts())).not.toContain("no AI model is used");
});

test.each([
  ["Amazon Bedrock (Claude) and Mistral AI", "the EU", "1"],
  ["Anthropic, Amazon Bedrock (Claude) and Mistral AI", "the USA and the EU", "0"],
  ["Example AI", "Asia Pacific", undefined],
  ["Åland AI", "eu-west-1", undefined],
])("public assistant facts for %s", async (provider, region, eu) => {
  vi.stubEnv("ASSISTANT_URL", "https://example.invalid");
  vi.stubEnv("ASSISTANT_MODEL", "example");
  vi.stubEnv("ASSISTANT_KEY", "synthetic-only");
  vi.stubEnv("ASSISTANT_PROVIDER", provider);
  vi.stubEnv("ASSISTANT_REGION", region);
  vi.stubEnv("ASSISTANT_EU", eu);
  const ai = JSON.parse(JSON.stringify(aiFacts()));
  expect(ai).toEqual({ provider, region, ...(eu === "1" ? { eu: true } : {}) });
  const html = await page(null, ai);
  expect(html).toContain(provider);
  expect(html).toContain(region);
  const { w } = await import(/* @vite-ignore */ new URL("words/en.ts", kit).href);
  expect(w.aiNotice(Boolean(ai.eu)).includes("processed in the EU")).toBe(eu === "1");
});

test("omit unsuitable assistant labels independently before sending the facts", async () => {
  vi.stubEnv("ASSISTANT_URL", "https://example.invalid");
  vi.stubEnv("ASSISTANT_MODEL", "internal-model");
  vi.stubEnv("ASSISTANT_KEY", "SamplePhrase");
  vi.stubEnv("ASSISTANT_EU", undefined);
  for (const value of [
    "SamplePhrase",
    "Bearer example",
    "sk-fake-example",
    "https://private.invalid",
    "a@b.invalid",
    "A\nB",
    "x".repeat(81),
  ]) {
    vi.stubEnv("ASSISTANT_PROVIDER", value);
    vi.stubEnv("ASSISTANT_REGION", "the EU");
    expect(JSON.stringify(aiFacts())).toBe('{"region":"the EU"}');
    vi.stubEnv("ASSISTANT_PROVIDER", "Example AI");
    vi.stubEnv("ASSISTANT_REGION", value);
    expect(JSON.stringify(aiFacts())).toBe('{"provider":"Example AI"}');
  }
  const html = await page(null, aiFacts());
  expect(html).toContain("Example AI");
  expect(html).not.toContain("x".repeat(81));
});
