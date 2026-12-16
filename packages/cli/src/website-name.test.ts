import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { generateApp } from "@smithable/adapter-tanstack";
import { YamlEditor } from "@smithable/core";
import { expect, test } from "vitest";
import { cardFiles } from "./card.js";
import { extractImageContexts } from "./image-context.js";
import { templateKitRevision } from "./maintenance.js";
import { extractSiteFacts } from "./site-facts.js";
import { parseSitePersonalMap, projectSitePersonal } from "./site-personal.js";
import { tempDir } from "./test-dir.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
import type { WebsiteContext } from "./website-context.js";
import {
  replaceWebsitePersonalArtifacts,
  replaceWebsitePersonalFiles,
} from "./website-generation.js";
import { digest } from "./website-input.js";

const url = "https://school.example/";
const TYPED = "Anna Berglund Driving";

/** A site called Harbour Lessons, with a person Anna Berglund. */
function site(authoritativeName?: string): WebsiteContext {
  const html =
    `<script type="application/ld+json">${JSON.stringify({ "@type": "LocalBusiness", name: "Harbour Lessons", url })}</script>` +
    '<img src="/1.jpg" alt="Anna Berglund"><p>Learn with us.</p>';
  const { personalMap } = projectSitePersonal({
    facts: extractSiteFacts(html, url),
    images: extractImageContexts(html, url, "p1"),
    sourceCorpus: {
      version: 1,
      pages: [{ id: "p1", text: "Learn with us.", sha256: digest("Learn with us.") }],
    },
    pages: [{ id: "p1", url, html }],
  });
  return {
    contentMode: "sample",
    personal: { version: 1, counts: { name: 1, email: 0, phone: 0, address: 0, identity: 0 } },
    personalMap,
    businessName: "Harbour Lessons",
    ...(authoritativeName ? { authoritativeName } : {}),
  } as unknown as WebsiteContext;
}
const spec = (name: string, description = "Lessons for everyone.") =>
  `smithable: 0.1\napp:\n  name: ${name}\n  description: ${description}\nmodels:\n  Lesson: { fields: { name: string! } }\npages:\n  lessons: { crud: Lesson }\n`;
const AUTH =
  "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\nadmins: [staff@example.invalid]\n";
const masked = (files: Record<string, string>, context: WebsiteContext) => {
  const text = replaceWebsitePersonalFiles(files, context)["smithable.yml"] ?? "";
  return new YamlEditor(text).get(["app"]) as { name: string; description: string };
};

/** The app compiled from this spec, then the last check. */
function lastCheck(
  context: WebsiteContext,
  name: string,
  after: (dir: string) => void = () => {},
): string {
  const dir = tempDir("website-name-");
  const write = (files: Record<string, string>) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text);
    }
  };
  write({ "smithable.yml": spec(name), "smithable.auth.yml": AUTH });
  mkdirSync(join(dir, "public"));
  const { ir, auth } = loadSpec(dir, { out() {}, err() {} });
  if (!ir || !auth) throw new Error("spec invalid");
  const app = generateApp(ir, {
    smithableVersion: VERSION,
    kitRevision: templateKitRevision,
    auth,
    cardFiles: cardFiles(dir, {}),
  });
  write(Object.fromEntries(app.map((file) => [file.path, file.content])));
  expect(readFileSync(join(dir, "README.md"), "utf8")).toContain(name);
  after(dir);
  try {
    replaceWebsitePersonalArtifacts(dir, context, true);
    return "passes";
  } catch (error) {
    return (error as Error).message;
  }
}

test("the owner's typed name stays exact as the app's name, and nowhere else (T3709)", () => {
  const context = site(TYPED);
  const app = masked({ "smithable.yml": spec(TYPED, `${TYPED} teaches.`) }, context);
  expect(app.name).toBe(TYPED);
  expect(app.description).not.toContain("Anna");
  expect(app.description).not.toContain("Berglund");
  const others = replaceWebsitePersonalFiles(
    {
      "smithable.content.yml": `smithableContent: 0.1\npages:\n  lessons: { title: ${TYPED} }\n`,
      "samples/Lesson.yml": `- name: ${TYPED}\n`,
      "smithable.auth.yml": `smithableAuth: 0.1\nroles:\n  staff: { description: ${TYPED} }\n`,
    },
    context,
  );
  for (const text of Object.values(others)) expect(text).not.toContain("Berglund");
});

test("without a typed name only the site's own name is kept", () => {
  expect(masked({ "smithable.yml": spec("Harbour Lessons") }, site()).name).toBe("Harbour Lessons");
  expect(masked({ "smithable.yml": spec(TYPED) }, site()).name).not.toContain("Berglund");
});

test("another name than the typed one is checked as any text", () => {
  for (const name of ["Anna Berglund", `${TYPED} School`, TYPED.toUpperCase()])
    expect(masked({ "smithable.yml": spec(name) }, site(TYPED)).name).not.toMatch(/berglund/i);
  // The typed name wins over the site's, so the site's is no longer anyone's word for the app.
  const context = site(TYPED);
  context.businessName = "Anna Berglund";
  expect(masked({ "smithable.yml": spec("Anna Berglund") }, context).name).not.toContain("Anna");
});

test("the compiled app carries the typed name, and the same name written elsewhere stops", () => {
  expect(lastCheck(site(TYPED), TYPED)).toBe("passes");
  expect(lastCheck(site(), TYPED)).toContain("source contact details");
  const add = (file: string, text: string) => (dir: string) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  };
  for (const [file, text] of [
    ["src/custom/who.ts", `export const who = "${TYPED}";\n`],
    ["public/who.html", `<p>${TYPED}</p>`],
  ] as const)
    expect(lastCheck(site(TYPED), TYPED, add(file, text))).toContain(
      `source contact details (${file})`,
    );
  expect(lastCheck(site(TYPED), TYPED, add("samples/Lesson.yml", `- name: ${TYPED}\n`))).toContain(
    "website content still contains source contact details",
  );
}, 60_000);

test("a saved map and a resumed draft keep the typed name, not a name changed since", () => {
  const context = site(TYPED);
  context.personalMap = parseSitePersonalMap(JSON.parse(JSON.stringify(context.personalMap)));
  const resumed = JSON.parse(JSON.stringify(context)) as WebsiteContext;
  expect(lastCheck(resumed, TYPED)).toBe("passes");
  expect(lastCheck(resumed, "Anna Berglund")).toContain(
    "website content still contains source contact details",
  );
}, 60_000);
