import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { generate } from "../packages/cli/dist/generate.js";

const fixture = `
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { FilesInput } from "./src/kit/FileInput";
import { Pager } from "./src/kit/ModelTable";
import { OnboardingLayout } from "./src/kit/Onboarding";
import { OrderPage } from "./src/kit/OrderPage";
import { PicturesInput } from "./src/kit/PictureInput";
import { Reserve } from "./src/kit/Reserve";
import { Review } from "./src/kit/Review";
import { SelectionBar } from "./src/kit/SelectionBar";
import { rememberTrashed, TrashNotice, TrashedBanner } from "./src/kit/Trash";

let booked = false;
const load = async () => ({ signedIn:true, canBook:true, left:2, max:3, own:booked ? [{id:1}] : [] });
function Strip({Input,id}) {
  const [value,onChange] = useState(JSON.stringify(["A","B"].map(file => ({file,name:file,size:12,alt:file}))));
  return <section id={id}><Input id={id+"-input"} value={value} onChange={onChange} max={2} /></section>;
}
function App() {
  const [step,next] = useState(0);
  const [page,to] = useState(1);
  const [count,select] = useState(1);
  const [trashed,restore] = useState(true);
  const [waiting,update] = useState([1,2].map(id => ({id,title:"Item "+id,label:"Row",fieldLabel:"File",sentAt:Date.now()})));
  return <>
    <OnboardingLayout title="Setup" step={step} count={2} stepTitle={step ? "Second" : "First"}>
      {!step && <button onClick={()=>next(1)}>Continue</button>}
    </OnboardingLayout>
    <main>
      <h1>Records</h1>
      <button onClick={()=>select(1)}>Select row</button>
      <SelectionBar count={count} noun={["row","rows"]} actions={[{label:"Move",applies:1,run:async()=>({changed:1, skipped:0})}]}
        deletable={1} onDelete={async()=>({deleted:1,skipped:0})} app={{}} onDone={async()=>select(0)} />
      <button onClick={()=>rememberTrashed("Row",1,"A")}>Trash A</button>
      <TrashNotice model="Row" onUndo={async()=>{if(window.delay) await new Promise(resolve=>window.finishUndo=resolve)}} />
      {trashed && <TrashedBanner app={{}} at={new Date()} until={new Date()} onRestore={async()=>restore(false)} />}
      <Reserve id={1} load={load} book={async()=>{booked=true}} />
      <Review app={{}} waiting={waiting} decided={[]} fileUrl={String} onDecide={async id=>update(waiting.filter(x=>x.id!==id))} />
      <Strip Input={PicturesInput} id="pictures" />
      <Strip Input={FilesInput} id="files" />
      <div style={{height:3000}} />
      <Pager page={page} size={1} total={2} to={(n) => { to(n); window.scrollTo(0, 0); }} />
    </main>
    <OrderPage app={{currency:"USD"}} ui={{label:"Order",fields:[]}} schema={z.object({})} title="Menu" least={1} most={3}
      menu={{open:true,choices:[{id:1,name:"Soup",available:true,price:200}]}} sections={[]}
      place={async()=>({number:42,lines:[]})} />
  </>;
}
const router=createRouter({routeTree:createRootRoute({component:App}),history:createMemoryHistory()});
createRoot(document.getElementById("root")).render(<RouterProvider router={router}/>);
`;

test("focus follows a change of step or a disappearing control", { timeout: 180000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-focus-changes-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  cpSync(new URL("../examples/kiosk", import.meta.url), root, { recursive: true });
  const io = { out: t.diagnostic.bind(t), err: t.diagnostic.bind(t) };
  assert.equal(await generate(root, io, { tools: false, force: false }), 0);
  // Include optional kit components from the other starters in this one browser fixture.
  cpSync(
    new URL("../packages/adapter-tanstack/templates/src/kit", import.meta.url),
    join(root, "src/kit"),
    { recursive: true, force: false },
  );
  execFileSync("pnpm", ["install", "--ignore-scripts"], { cwd: root, timeout: 120000 });
  writeFileSync(join(root, "fixture.tsx"), fixture);
  writeFileSync(
    join(root, "index.html"),
    '<div id="root"></div><script type="module" src="/fixture.tsx"></script>',
  );
  const require = createRequire(join(root, "package.json"));
  const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
  const server = await createServer({
    root,
    configFile: false,
    resolve: { tsconfigPaths: true },
    optimizeDeps: { entries: ["fixture.tsx"] },
    server: { host: "127.0.0.1", port: 0 },
  });
  t.after(() => server.close());
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on("pageerror", (error) => t.diagnostic(error.message));
  page.setDefaultTimeout(3000);
  await page.goto("http://127.0.0.1:" + server.httpServer.address().port);
  const press = async (selector) => page.locator(selector).first().press("Enter");
  const focus = async (selector) => page.locator(selector + ":focus").waitFor();
  await t.test("setup", async () => {
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
    await press("button:text('Continue')");
    await focus("h2:text('Second')");
    assert.equal(
      await page
        .locator("h2:focus")
        .evaluate((h) => document.getElementById(h.getAttribute("aria-describedby")).textContent),
      "Step 2 of 2",
    );
  });
  await t.test("selection", async () => {
    await press("button:has-text('Move')");
    await focus('[data-kit="selection-bar"] p');
  });
  await t.test("delete selection", async () => {
    await press("button:text('Select row')");
    await press("[data-kit=selection-bar] button:text('Delete')");
    await press("[data-kit=selection-bar] dialog[open] button:text-is('Delete')");
    await focus('[data-kit="selection-bar"] p');
  });
  await t.test("trash", async () => {
    await press("button:text('Trash A')");
    await press("[data-part=trash-notice] button");
    await focus("h1:text('Records')");
    await press("[data-part=trashed] button");
    await focus("h1:text('Records')");
  });
  await t.test("a slow undo leaves focus where the person moved it", async () => {
    await page.evaluate(() => {
      window.delay = true;
    });
    await press("button:text('Trash A')");
    await press("[data-part=trash-notice] button");
    await page.keyboard.press("Shift+Tab");
    await page.evaluate(() => window.finishUndo());
    await page.locator("[data-part=trash-notice]").waitFor({ state: "detached" });
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await focus("button:text('Trash A')");
  });
  await t.test("booking", async () => {
    await press("[data-kit=reserve] button");
    await focus("[data-kit=reserve] p:has-text('booked')");
  });
  await t.test("review", async () => {
    await press("[data-part=waiting] button");
    await focus("[data-part=waiting] p:has-text('Item 2')");
    await press("[data-part=waiting] button:last-child");
    await press("[data-part=waiting] button");
    await focus("[data-kit=review] p");
  });
  for (const id of ["pictures", "files"]) {
    await t.test(id, async () => {
      const rows = "#" + id + " li";
      await press(rows + ":last-child button");
      await focus(rows + ":first-child button:nth-of-type(2)");
      await page.locator(rows).first().locator("button").last().press("Enter");
      await focus(rows + ":only-child button[data-part=remove]");
      await page
        .locator(rows + " button")
        .last()
        .press("Enter");
      await focus("#" + id + "-input");
    });
  }
  await t.test("last page", async () => {
    await press("[data-part=pager] button:last-child");
    await focus("[data-part=pager] button:first-child");
    // the new page stays at its top: the focus did not pull the reader down to the pager
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => Math.round(window.scrollY)), 0);
    await press("[data-part=pager] button:first-child");
    await focus("[data-part=pager] button:last-child");
  });
  await t.test("order", async () => {
    await press("[data-kit=order] section button");
    await press("[data-kit=order-total] button");
    await focus("[data-kit=order] h2");
    await press("button:has-text('Send the order')");
    await focus("[data-kit=order-placed] h1:has-text('42')");
  });
  await t.test("a page that does not hold the focus takes none", async () => {
    await page.reload();
    await page.evaluate(() => {
      document.hasFocus = () => false;
    });
    await press("button:text('Continue')");
    await page.locator("h2:text('Second')").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement === document.body), true);
  });
});
