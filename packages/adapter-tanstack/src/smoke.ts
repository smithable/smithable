// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import { type AuthIR, pageAccess, roleMay, type SpecIR, type UxIR } from "@smithable/core";
import { devDomain, hasSignIn } from "./auth.js";
import { startPages } from "./pages/root.js";
import { HEADER, join, type Texts } from "./shared.js";

// Keep this retry loop independent of project text so its test can run it on a fake page.
export const openForMailedCode = `  for (let attempt = 1; ; attempt++) {
    try {
      await page.goto("/sign-in", { timeout: 20_000 });
      await page.locator('body[data-hydrated="true"]').waitFor({ timeout: 20_000 });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }`;

/**
 * Smoke tests generated from the pages (ARCHITECTURE §12): public pages open for a visitor,
 * protected ones send a visitor to sign-in, and every role opens each page it may, without
 * errors, through the development sign-in.
 */
export function smokeTests(ir: SpecIR, t: Texts, auth: AuthIR, ux: UxIR): string {
  const signIn = hasSignIn(auth);
  const pages = ir.pages.map((p) => {
    const access = pageAccess(p, auth);
    return {
      route: p.route,
      title: t.pageTitle(p.id),
      public: access.public || !signIn,
      roles: access.roles,
    };
  });
  // An app without pages (a draft that made none) still starts: that is all there is to try.
  if (pages.length === 0)
    return `${HEADER}import { expect, test } from "@playwright/test";

test("the app starts", async ({ request }) => {
  expect((await request.get("/health")).ok()).toBe(true);
});
`;
  // Where sign-in leads by itself: a role that may not open it goes on to a page of its own.
  const start = (ir.pages.find((p) => p.pattern.kind === "onboarding") ?? { route: "/" }).route;
  const at = pages.find((p) => p.route === start);
  const ledOn = (role: string) =>
    at &&
    !at.public &&
    !at.roles.includes(role) &&
    startPages(ir, ux, auth).some((p) => roleMay(pageAccess(p, auth), role));
  const publicRecords = ir.pages.find(
    (p, index) => p.pattern.kind === "crud" && pages[index]?.public,
  );
  const invalidRecord = publicRecords && join(publicRecords.route, "1.5");
  const roles = signIn ? auth.roles.map((r) => r.name) : [];
  // The warm-up: public pages as a visitor, then each other page as the first role that may open it.
  const warmed = new Set(pages.filter((p) => p.public).map((p) => p.route));
  const list = (routes: string[]) => `[${routes.map((r) => JSON.stringify(r)).join(", ")}]`;
  const warmups = [
    ...(warmed.size ? [`  await warm(undefined, ${list([...warmed])});`] : []),
    ...roles.flatMap((role) => {
      const routes = pages
        .filter((p) => !p.public && p.roles.includes(role) && !warmed.has(p.route))
        .map((p) => p.route);
      for (const r of routes) warmed.add(r);
      return routes.length ? [`  await warm(${JSON.stringify(role)}, ${list(routes)});`] : [];
    }),
  ].join("\n");
  const email = auth.signIn !== "none" && auth.signIn.providers.includes("email");
  return `${HEADER}${email ? 'import { readdirSync, readFileSync } from "node:fs";\nimport { join } from "node:path";\n' : ""}import { expect, type Page, test } from "@playwright/test";

/** Opens a page and fails on any error in the browser, e.g. a script the policy blocked. */
async function visit(page: Page, route: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(route);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("h1").first()).toBeVisible();
  expect(errors).toEqual([]);
}

${
  roles.length
    ? `/**
 * Signs in through the development sign-in. A click before the page has hydrated reaches no
 * handler, and the development server may reload the page for a library it just found: try again.
 */
async function signIn(page: Page, role: string) {
  for (let attempt = 1; ; attempt++) {
    let clicked = false;
    try {
      await page.goto("/sign-in", { timeout: 20_000 });
      await page.locator('body[data-hydrated="true"]').waitFor({ timeout: 20_000 });
      await page.locator(\`[data-dev-role="\${role}"]\`).click({ timeout: 10_000 });
      clicked = true;
      await page.waitForURL((url) => url.pathname !== "/sign-in", { timeout: 15_000 });
      return;
    } catch (error) {
      // After the click, a slow redirect may still land: signed in by then, nothing to try again.
      if (clicked && new URL(page.url()).pathname !== "/sign-in") return;
      if (attempt === 3) throw error;
    }
  }
}

`
    : ""
}// Every page once before the tests: the development server compiles a page on its first visit
// (and may reload for a new library), which on a busy machine takes most of a test's minute.
test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const slow: string[] = [];
  const warm = async (role: string | undefined, routes: string[]) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const open = async (route: string) => {
      try {
        await page.goto(route, { timeout: 90_000 });
        await page.waitForLoadState("networkidle", { timeout: 45_000 });
      } catch {
        slow.push(role ? \`\${route} (as \${role})\` : route);
      }
    };
${roles.length ? "    if (role) await signIn(page, role).catch(() => {});\n" : ""}    for (const route of routes) await open(route);
    await context.close();
  };
${warmups}
  if (slow.length) throw new Error(\`Pages that did not open while warming up: \${slow.join(", ")}\`);
});
${pages
  .filter((p) => p.public)
  .map(
    (p) => `
test(${JSON.stringify(`${p.title} opens for a visitor`)}, async ({ page }) => {
  await visit(page, ${JSON.stringify(p.route)});
});`,
  )
  .join("")}${
  invalidRecord
    ? `

test("an invalid record address returns 404", async ({ request }) => {
  const response = await request.get(${JSON.stringify(invalidRecord)});
  expect(response.status()).toBe(404);
});`
    : ""
}
${pages
  .filter((p) => !p.public)
  .map(
    (p) => `
test(${JSON.stringify(`${p.title} needs sign-in`)}, async ({ page }) => {
  await page.goto(${JSON.stringify(p.route)});
  await expect(page).toHaveURL(/sign-in/);
});`,
  )
  .join("")}${roles
  .map(
    (role) => `

test.describe(${JSON.stringify(`signed in as ${role}`)}, () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, ${JSON.stringify(role)});
  });
${pages
  .filter((p) => !p.public && p.roles.includes(role))
  .map(
    (p) => `
  test(${JSON.stringify(`${p.title} opens`)}, async ({ page }) => {
    await visit(page, ${JSON.stringify(p.route)});
  });`,
  )
  .join("")}${
  ledOn(role)
    ? `
  test("signing in leads to a page of theirs", async ({ page }) => {
    await visit(page, ${JSON.stringify(start)});
  });`
    : ""
}
});`,
  )
  .join("")}${
  email
    ? `

/** The sign-in code mailed to an address, from the smoke tests' outbox (no mail is sent). */
function codeFor(address: string): string | undefined {
  const outbox = join("data", "smoke", "mail", "outbox");
  let files: string[] = [];
  try {
    // A mail being written is a dot file until it is renamed: never read one.
    files = readdirSync(outbox)
      .filter((file) => !file.startsWith("."))
      .sort()
      .reverse();
  } catch {}
  for (const file of files) {
    const mail = readFileSync(join(outbox, file), "utf8").replace(/=\\r?\\n/g, "");
    if (mail.includes(\`To: \${address}\`)) return /(?<!\\d)\\d{3} \\d{3}(?!\\d)/.exec(mail)?.[0];
  }
  return undefined;
}

test("signing in with a code from the outbox", async ({ page }) => {
  const address = \`dev-code-\${Date.now()}@${devDomain(auth)}\`;
  // A script that did not load leaves the page without its handlers: open it again, as signIn does.
  test.setTimeout(180_000); // three openings of at most 40 s each, and the minute a test has
${openForMailedCode}
  await page.locator("#sign-in-email").fill(address);
  await page.locator('form[data-part="email"] button[type="submit"]').click();
  // The page asks for the code (its words differ when the mail stays in the outbox).
  await expect(page.locator("#sign-in-code")).toBeVisible();
  await expect.poll(() => codeFor(address), { timeout: 15_000 }).toBeTruthy();
  await page.locator("#sign-in-code").fill(codeFor(address) as string);
  await page.locator('form[data-part="code"] button[type="submit"]').click();
  await page.waitForURL((url) => url.pathname !== "/sign-in");
});`
    : ""
}
`;
}
