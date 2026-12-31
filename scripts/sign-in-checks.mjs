import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The app's own sign-in card, mounted beside its page: each action ends when the check says so. */
const FIXTURE = `import { createRoot } from "react-dom/client";
import { SignIn } from "#/kit/SignIn";

export function mount() {
  const place = document.createElement("div");
  place.id = "sign-in-fixture";
  document.body.prepend(place);
  const calls: string[] = [];
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const action = (name: string) => () => {
    calls.push(name);
    return new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }));
  };
  createRoot(place).render(
    <SignIn
      appName="Fixture"
      providers={["email", "google"]}
      missing={[]}
      devRoles={["admin", "member"]}
      codes
      onProvider={action("provider")}
      onDevRole={action("role")}
      onSendCode={action("send")}
      onCode={action("code")}
    />,
  );
  const settle = (refusal?: string) => {
    const next = waiting.shift();
    if (!next) throw new Error("no action is waiting");
    if (refusal) next.reject(new Error(refusal));
    else next.resolve();
  };
  Object.assign(window, { signInFixture: { calls, settle } });
}
`;

/**
 * The sign-in page's buttons (T3630): off while an action is under way, on again once it is over
 * with the page still here. On the app's dev server.
 */
export async function checkSignInButtons(browser, dir, base, { P = 1, to = "/customers" } = {}) {
  const file = join(dir, "src/sign-in-fixture.tsx");
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 } });
  context.setDefaultTimeout(15_000 * P);
  try {
    writeFileSync(file, FIXTURE);
    const page = await context.newPage();
    const ready = async () => {
      await page.goto(`${base}/sign-in?redirect=${encodeURIComponent(to)}`);
      await page.locator('body[data-hydrated="true"]').waitFor({ state: "attached" });
    };
    await ready();
    await page.evaluate(async () => (await import("/src/sign-in-fixture.tsx")).mount());
    const card = page.locator("#sign-in-fixture");
    const button = (name) => card.getByRole("button", { name, exact: true });
    const calls = () => page.evaluate(() => window.signInFixture.calls.splice(0));
    const settle = (refusal) => page.evaluate((r) => window.signInFixture.settle(r), refusal);
    const off = async (on, when) => {
      await page.waitForTimeout(200);
      const states = await card.getByRole("button").evaluateAll((all) =>
        all
          // It starts no sign-in: never off.
          .filter((b) => b.textContent !== "Use another address")
          .map((b) => [b.textContent, b.disabled]),
      );
      assert.ok(states.length >= 3, "the card shows its buttons");
      for (const [name, disabled] of states)
        assert.equal(disabled, on, `${name} is ${disabled ? "off" : "on"} ${when}`);
    };
    const admin = button("Sign in as admin");
    await off(false, "at first");

    // Over, the page still here: they work again. Pressed twice, it is one sign-in.
    await admin.dblclick();
    await off(true, "during a sign-in");
    assert.deepEqual(await calls(), ["role"]);
    await settle();
    await off(false, "after a sign-in that left the page here");
    await admin.click();
    assert.deepEqual(await calls(), ["role"], "the button did not sign in a second time");
    await settle("Fixture refusal");
    await card.getByText("Fixture refusal").waitFor();
    await off(false, "after a refusal");

    // A provider's action is over before the browser has left for its site.
    const google = button("Continue with Google");
    await google.dblclick();
    assert.equal(await card.getByText("Fixture refusal").count(), 0, "the old refusal stayed");
    await settle();
    await off(true, "on the way to a provider");
    assert.deepEqual(await calls(), ["provider"]);
    const shown = (persisted) =>
      page.evaluate(
        (kept) => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: kept })),
        persisted,
      );
    await shown(false);
    await off(true, "at a page shown anew");
    await shown(true);
    await off(false, "back from a provider on the page as it was left");
    await google.click();
    await settle("Fixture refusal");
    await off(false, "after a provider's refusal");
    await calls();

    // A code by mail: Enter pressed again while it is looked at sends nothing twice.
    await card.getByLabel("Email address").fill("ada@example.com");
    await card.getByLabel("Email address").press("Enter");
    await card.getByLabel("Email address").press("Enter");
    await off(true, "while a code is sent");
    await settle();
    const code = card.locator("#sign-in-code");
    // Each step replaces the other, and its field takes the focus.
    const focused = (id) =>
      page.waitForFunction((at) => document.activeElement?.id === at, id, { polling: 20 });
    await focused("sign-in-code");
    await button("Use another address").press("Enter");
    await focused("sign-in-email");
    await card.getByLabel("Email address").press("Enter");
    await settle();
    await focused("sign-in-code");
    await code.fill("123456");
    await code.press("Enter");
    await code.press("Enter");
    await off(true, "while a code is looked at");
    assert.deepEqual(await calls(), ["send", "send", "code"]);
    await settle();
    await off(false, "after a code that left the page here");

    // The app itself, its session not kept by the browser: back on the page, which still works.
    await ready();
    let dropped = 0;
    await context.route(/\/_serverFn\//, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      await context.clearCookies();
      const { "set-cookie": _, ...headers } = response.headers();
      dropped++;
      await route.fulfill({ response, headers });
    });
    const own = page.getByRole("button", { name: "Sign in as admin", exact: true });
    const pressed = page.waitForRequest(
      (r) => r.method() === "POST" && r.url().includes("/_serverFn/"),
    );
    await own.click();
    await pressed;
    await page.waitForFunction(
      () => [...document.querySelectorAll("[data-dev-role]")].some((b) => b.disabled),
      null,
      { polling: 20 },
    );
    await page.waitForFunction(
      () =>
        location.pathname === "/sign-in" &&
        document.querySelector("[data-dev-role]") &&
        [...document.querySelectorAll("[data-dev-role]")].every((b) => !b.disabled),
    );
    assert.equal(dropped, 1, "the session was not dropped");
    await context.unroute(/\/_serverFn\//);
    await own.click();
    await page.waitForURL((url) => url.pathname === to);
    console.log(
      "  ✓ sign-in: buttons off during a sign-in and on the way to a provider, on again after a refusal, Back, or a session that did not hold",
    );
  } finally {
    await context.close();
    rmSync(file, { force: true });
  }
}
