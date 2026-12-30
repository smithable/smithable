// A click while Studio's preview loads again: a person's click (the real mouse, at the place they
// see) at chosen moments around the reload, on a made-up CRM. A change is made, Studio's read of
// the project is held until the chosen moment, and what came of the click is read afterwards.
// Nothing is replayed and no product file is changed.
//   node scripts/studio-reload-click.mjs <signout|menu|email> [--offsets=none,-500,0,500] [--tries=5]
//     [--linger=30] [--undo] [--shots] [--port=9100] [--out=<folder>]
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { op, seenPage, startStudio, stop, studioEnv, write } from "./studio-fixture.mjs";
import { openPreviewAddress, toolbarAction } from "./studio-form-checks.mjs";

const which = process.argv[2];
const flag = (name, otherwise) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? otherwise;
const offsets = flag("offsets", "-500,-100,-20,0,50,150,300,600,1200,2500")
  .split(",")
  .map((o) => (o === "none" ? null : Number(o)));
const tries = Number(flag("tries", "5"));
const port = Number(flag("port", "9100"));
const out = flag("out", join(tmpdir(), "reload-click"));
mkdirSync(out, { recursive: true });
const record = join(out, `${which}.jsonl`);

const root = mkdtempSync(join(tmpdir(), "smithable-reload-click-"));
const dir = join(root, "crm");
const run = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
};
run("node", ["packages/cli/dist/bin.js", "new", dir, "--admin", "walk@example.test"]);
const studio = await startStudio({ dir, port, env: studioEnv(root) });
const { base } = studio;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let browser;
try {
  await op(base, "addLandingPage", { page: "home" });
  await op(base, "addSampleUser", { name: "Maja", role: "sales" });
  await sleep(8000);
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1000 } });
  await seenPage(page, "crm");
  // Every frame says when it was made, when it hydrated, and what clicks reached it.
  const said = [];
  page.on("console", (m) => {
    if (m.text().startsWith("RC ")) said.push({ t: Date.now(), ...JSON.parse(m.text().slice(3)) });
  });
  await page.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      return String(key).startsWith("lookPickerSeen:") ? "1" : get.call(this, key);
    };
    if (window === window.parent) {
      // Studio takes a message only from the frame that is current.
      window.addEventListener("message", (e) => {
        if (e.data?.source !== "smithable-preview" || e.data.type !== "signed-out") return;
        const frame = document.querySelector('iframe[title="App preview"]');
        console.log(
          `RC ${JSON.stringify({ what: "told", fromCurrent: e.source === frame?.contentWindow })}`,
        );
      });
      return;
    }
    const doc = Math.random().toString(36).slice(2, 7);
    const tell = (what, more) =>
      console.log(`RC ${JSON.stringify({ what, doc, path: location.pathname, ...more })}`);
    tell("new");
    const watch = setInterval(() => {
      if (document.body?.dataset.hydrated !== "true") return;
      clearInterval(watch);
      tell("hydrated");
    }, 10);
    document.addEventListener(
      "click",
      (e) =>
        tell("click", {
          hydrated: document.body.dataset.hydrated === "true",
          selecting: document.documentElement.hasAttribute("data-sm-selecting"),
          on:
            e.target
              .closest?.("[data-part],[data-sm-concept],button,a,input")
              ?.outerHTML.slice(0, 90) ?? e.target.tagName,
        }),
      true,
    );
  });

  // Studio's read of the project, held while `held` is set: the reload then starts when let go.
  let held;
  await page.route("**/api/project", async (route) => {
    if (held) await held.promise;
    await route.continue().catch(() => {});
  });
  await page.goto(`${base}/?guide=off`);
  const preview = page.frameLocator('iframe[title="App preview"]');
  const studioStatus = page.getByRole("status").filter({ hasText: "Previewing as" });
  const current = () => page.locator('iframe[title="App preview"]').elementHandle();
  const settled = async () => {
    await page
      .locator('section[aria-busy="true"]', { has: page.getByRole("heading", { name: "Preview" }) })
      .waitFor({ state: "detached", timeout: 60000 });
    await preview.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 });
  };
  const open = async (path) => {
    await settled();
    const address = await openPreviewAddress(page);
    await address.fill(path);
    await address.press("Enter");
    await sleep(400);
    await settled();
    await sleep(400);
  };
  const select = page.getByRole("button", { name: "Select", exact: true });
  const selectMode = async (on) => {
    if (((await select.getAttribute("aria-pressed")) === "true") !== on) await select.click();
    await preview
      .locator("html[data-sm-selecting]")
      .waitFor({ state: on ? "attached" : "detached", timeout: 30000 });
  };

  // A change the shown page is loaded again for: a new text on it, each try.
  // --undo (signout only) takes every second change back: what an undo alone does to the session.
  const undoing = process.argv.includes("--undo");
  let made = false;
  let counter = 0;
  const change = async () => {
    if (made && undoing) {
      const answer = await (await write(`${base}/api/undo`, { body: "{}" })).json();
      if (!answer.ok) throw new Error(`undo: ${answer.output}`);
    } else {
      // A text each, on the shown page: the page is laid out as before and does not scroll.
      const path = {
        signout: ["pages", "home", "hero", "title"],
        menu: ["pages", "customers", "subtitle"],
        email: ["models", "Customer", "fields", "email", "label"],
      }[which];
      const word = { signout: "Acme CRM", menu: "Everyone we sell to", email: "Email" }[which];
      await op(base, "setText", { path, text: `${word} ${++counter}` });
    }
    made = !made;
  };

  const email = preview.locator('[data-sm-concept="field:Customer.email"]');
  const menuItem = preview
    .locator('[data-sm-part="menu-item"]')
    .filter({ hasText: "Orders", visible: true })
    .first();
  const behaviorEmail = page
    .getByRole("region", { name: "What the app does" })
    .locator("details[open] > summary")
    .filter({ hasText: /^Email( \d+)?$/ });
  const session = async () => {
    const frame = await (await current()).contentFrame();
    return frame.evaluate(async () =>
      (await fetch("/api/auth/get-session", { cache: "no-store" })).json(),
    );
  };
  const signedInAsMaja = async () => {
    for (const end = Date.now() + 30000; Date.now() < end; await sleep(200))
      if ((await session().catch(() => null))?.user?.name === "Maja") return;
    throw new Error("Follow did not sign the preview in as Maja");
  };
  const cases = {
    signout: {
      // Signed in as Maja, on the landing page.
      async ready() {
        await settled();
        if (!(await studioStatus.count()) || (await session())?.user?.name !== "Maja") {
          await (await toolbarAction(page, "Sample users")).click();
          const panel = page.getByRole("dialog", { name: "Sample users" });
          await panel.getByRole("button", { name: /^Follow(ing)?$/ }).click();
          await studioStatus.waitFor({ timeout: 30000 });
          await panel.getByRole("button", { name: "Close sample users", exact: true }).click();
          await signedInAsMaja();
        }
        await open("/home");
        await selectMode(false);
        await preview.locator('[data-part="sign-out"]').first().waitFor({ timeout: 30000 });
      },
      target: () => preview.locator('[data-part="sign-out"]').first(),
      async result() {
        return {
          signedInAs: (await session())?.user?.name ?? null,
          appOffersSignOut: (await preview.locator('[data-part="sign-out"]').count()) > 0,
          studioSaysPreviewingAs: (await studioStatus.count()) > 0,
        };
      },
    },
    menu: {
      async ready() {
        await open("/customers");
        await selectMode(true);
        await menuItem.waitFor({ timeout: 30000 });
      },
      target: () => menuItem,
      // The selection's form in Studio, watched from the click on.
      shown: () => preview.locator("[data-sm-selected]").count(),
      async result() {
        return {
          selectedAtEnd: (await preview.locator("[data-sm-selected]").count()) > 0,
          formAtEnd: await page.getByRole("textbox", { name: "Menu item text" }).count(),
          path: new URL((await (await current()).contentFrame()).url()).pathname,
        };
      },
    },
    email: {
      async ready() {
        await open("/customers/new");
        await selectMode(true);
        await email.waitFor({ timeout: 30000 });
        await preview.locator("html").evaluate(() => window.scrollTo(0, 0));
        // The field opened by the try before is closed, so this click's own opening is seen.
        if (await behaviorEmail.count()) await behaviorEmail.first().click();
      },
      target: () => email.getByRole("textbox"),
      shown: () => preview.locator("[data-sm-selected]").count(),
      async result() {
        return {
          selectedAtEnd: (await preview.locator("[data-sm-selected]").count()) > 0,
          behaviorOpensEmail: (await behaviorEmail.count()) > 0,
          inputFocused: await preview
            .locator("html")
            .evaluate(() => document.activeElement?.tagName === "INPUT"),
        };
      },
    },
  };
  const c = cases[which];
  if (!c) throw new Error("say signout, menu or email");
  if (which === "email") {
    // Behavior's form, where a picked field opens.
    const settings = await toolbarAction(page, "All settings");
    if ((await settings.getAttribute("aria-pressed")) !== "true") await settings.click();
    await page.getByRole("tab", { name: "Behavior", exact: true }).click();
  }

  for (let n = 0; n < tries; n++)
    for (const offset of offsets) {
      const at = { offset, n };
      try {
        await c.ready();
        const box = await c.target().boundingBox();
        const point = [box.x + box.width / 2, box.y + box.height / 2];
        const oldDoc = said.filter((s) => s.what === "new").at(-1)?.doc;
        held = Promise.withResolvers();
        await change();
        await sleep(2500);
        said.length = 0;
        let released;
        const release = () => {
          released = Date.now();
          held.resolve();
          held = undefined;
        };
        let clicked;
        let under;
        const click = async () => {
          clicked = Date.now();
          // What the pointer is on in Studio's own page at that moment: a frame, or something over it.
          under = await page.evaluate(([x, y]) => {
            const e = document.elementFromPoint(x, y);
            return e ? (e.getAttribute("title") ?? e.outerHTML.slice(0, 80)) : null;
          }, point);
          if (process.argv.includes("--shots"))
            await page.screenshot({ path: join(out, `${which}-${offset}-${n}.png`) });
          await page.mouse.click(...point);
        };
        // "none" is the control: the reload alone, with no click.
        if (offset === null) release();
        else if (offset < 0) {
          await click();
          await sleep(-offset);
          release();
        } else {
          release();
          await sleep(offset);
          await click();
        }
        let everSelected = false;
        for (const end = Date.now() + 6000; Date.now() < end; await sleep(100))
          if (c.shown && !everSelected) everSelected = (await c.shown().catch(() => 0)) > 0;
        await settled();
        // --linger=<seconds>: the outcome is read that much later, to tell late from lost.
        await sleep(Number(flag("linger", "0")) * 1000);
        const first = said.find((s) => s.what === "new");
        const hydrated = said.find((s) => s.what === "hydrated");
        const clicks = said.filter((s) => s.what === "click");
        const line = {
          ...at,
          point: point.map(Math.round),
          under,
          clickAfterReloadStart: clicked ? clicked - released : null,
          newDocAfter: first ? first.t - released : null,
          hydratedAfter: hydrated ? hydrated.t - released : null,
          reached: clicks.map((k) => ({
            doc: k.doc === oldDoc ? "old" : "new",
            hydrated: k.hydrated,
            selecting: k.selecting,
            on: k.on.slice(0, 40),
          })),
          ...(c.shown ? { everSelected } : {}),
          ...(which === "signout"
            ? { studioTold: said.filter((s) => s.what === "told").map((s) => s.fromCurrent) }
            : {}),
          ...(await c.result()),
        };
        appendFileSync(record, `${JSON.stringify(line)}\n`);
        console.log(JSON.stringify(line));
      } catch (error) {
        held?.resolve();
        held = undefined;
        const line = { ...at, failed: error.message.split("\n")[0] };
        appendFileSync(record, `${JSON.stringify(line)}\n`);
        console.log(JSON.stringify(line));
        await page.screenshot({ path: join(out, `${which}-${offset}-${n}.png`) });
        await page.reload();
      }
    }
} finally {
  await browser?.close();
  await stop(studio);
}
