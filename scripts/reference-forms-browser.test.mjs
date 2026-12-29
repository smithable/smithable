import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { reveal } from "./open-details.mjs";
import { op, seenPage, startStudio, stop, studioEnv } from "./studio-fixture.mjs";
import { leaveField, openPreviewAddress } from "./studio-form-checks.mjs";

const { parse } = createRequire(new URL("../apps/studio/package.json", import.meta.url))("yaml");

// A real app and preview runtime: navigation reports are observed, never substituted.
test("typed reference forms write complete operations and protect unfinished drafts", {
  timeout: 300000,
}, async () => {
  const repo = resolve(import.meta.dirname, "..");
  const root = mkdtempSync(join(tmpdir(), "smithable-reference-forms-"));
  const dir = join(root, "crm"),
    cli = join(repo, "packages/cli/dist/bin.js");
  const port = Number(process.env.REFERENCE_TEST_PORT ?? 5840),
    base = `http://localhost:${port}`;
  const env = studioEnv(root);
  const fake = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text || "{}");
    const user = body.messages?.find((item) => item.role === "user")?.content ?? "";
    const asked = /^Request: (.*)$/m.exec(user)?.[1] ?? "";
    const navigationCreation = asked.includes("navigation companion");
    const pageName = navigationCreation ? "referenceNavPage" : "referenceNewPage";
    response.writeHead(200, { "content-type": "application/json" });
    response.end(
      JSON.stringify({
        model: "fixture-model",
        choices: [
          {
            message: {
              role: "assistant",
              content: JSON.stringify({
                kind: "operations",
                operations: [
                  { op: "addPage", args: { page: pageName, model: "Customer" } },
                  ...(navigationCreation
                    ? [
                        {
                          op: "editSpec",
                          args: {
                            file: "smithable.yml",
                            path: ["navigation"],
                            value: ["start", "orders", "customers", "referenceNewPage", pageName],
                          },
                        },
                      ]
                    : []),
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      }),
    );
  });
  await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));
  env.SMITHABLE_LOCAL_MODEL = "fixture-model";
  env.SMITHABLE_LOCAL_URL = `http://127.0.0.1:${fake.address().port}/v1`;
  let diagnosingPayment = false;
  let paymentEvent = 0;
  // Number equivalent change IDs without logging any request or response bodies.
  const paymentChanges = new Map();
  const changeNumber = (id) => {
    if (typeof id !== "string") return null;
    if (!paymentChanges.has(id)) paymentChanges.set(id, paymentChanges.size + 1);
    return paymentChanges.get(id);
  };
  const tracePayment = (event, data, order = ++paymentEvent) =>
    console.log(`T6492 ${JSON.stringify({ order, event, ...data })}`);
  let studio,
    browser,
    page,
    passed = false;
  try {
    execFileSync(
      process.execPath,
      [cli, "new", dir, "--starter", "crm", "--admin", "studio-test@example.invalid"],
      { cwd: repo, env, timeout: 120000, stdio: "pipe" },
    );
    studio = await startStudio({ dir, port, env });
    for (let index = 0; index < 12; index++)
      await op(base, "addField", {
        model: "Customer",
        field: `referenceLabel${index}`,
        type: "string",
      });
    await op(base, "addField", { model: "Customer", field: "referenceLimit", type: "int = 20" });
    await op(base, "setCapacity", { model: "Order", per: "customer", max: "3" });
    await op(base, "addQuery", { query: "referenceRecords", returns: "Customer" });
    await op(base, "addPayment", {
      name: "referencePayment",
      on: "Order",
      amount: "total",
      when: "created",
    });
    await op(base, "addOutgoing", {
      outgoing: "referenceNotice",
      when: "Order created",
      to: "mail",
      recipient: "owner",
    });
    await op(base, "addIncoming", {
      name: "referenceCall",
      create: "Customer",
      set: ["name={name}"],
    });
    await op(base, "addLandingPage", {
      page: "referenceLanding",
      route: "/reference-landing",
      public: false,
    });
    await op(base, "editSpec", {
      file: "smithable.yml",
      path: ["pages", "referenceLanding", "landing", "hero"],
      value: { button: "customers" },
    });
    await op(base, "editSpec", {
      file: "smithable.yml",
      path: ["navigation"],
      value: ["start", "customers"],
    });
    const project = await (await fetch(`${base}/api/project`)).json();
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1920, height: 1100 } });
    page.setDefaultTimeout(15000);
    await seenPage(page, project.name);
    await page.addInitScript(() => {
      localStorage.setItem(
        "smithable:windows",
        JSON.stringify({
          layout: "three",
          slots: ["manual", "preview", "smith+changes"],
          manual: "nocode",
        }),
      );
      localStorage.setItem("smithable:smith", "docked");
      window.followReports = [];
      window.addEventListener("message", (event) => {
        if (event.data?.source === "smithable-preview" && event.data.type === "navigated")
          window.followReports.push(event.data);
      });
    });
    await page.addInitScript(() => {
      document.addEventListener(
        "click",
        (event) => {
          const button = event.target instanceof Element && event.target.closest("button");
          if (button && button.getAttribute("aria-label") === "Undo") {
            const focus = document.activeElement;
            const focused = focus === button ? "undo" : focus === document.body ? "body" : "other";
            console.debug(`T6492-undo-click ${button.disabled} ${focused}`);
          }
        },
        true,
      );
    });
    const operations = [];
    page.on("console", (message) => {
      if (!diagnosingPayment) return;
      const click = /^T6492-undo-click (true|false) (undo|body|other)$/.exec(message.text());
      if (click) tracePayment("click", { disabled: click[1] === "true", focused: click[2] });
    });
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path === "/api/op") operations.push(request.postDataJSON());
      if (diagnosingPayment && path === "/api/undo") {
        const data = request.postDataJSON();
        tracePayment("undo-request", {
          newest: changeNumber(data?.newest),
        });
      }
    });
    page.on("response", async (response) => {
      if (!diagnosingPayment) return;
      const path = new URL(response.url()).pathname;
      if (path !== "/api/op" && path !== "/api/undo" && path !== "/api/project") return;
      const order = ++paymentEvent;
      try {
        const data = await response.json();
        if (path === "/api/project") {
          const last = data.trace?.find((item) => !item.undone && !item.isUndo);
          tracePayment(
            "project-response",
            {
              status: response.status(),
              newest: changeNumber(last?.id),
            },
            order,
          );
        } else {
          tracePayment(
            `${path.slice(5)}-response`,
            {
              status: response.status(),
              ok: Boolean(data.ok),
              change: changeNumber(data.change),
              needsConfirm: Boolean(data.needsConfirm),
              stale:
                path === "/api/undo" &&
                typeof data.output === "string" &&
                data.output.startsWith("Another change came between."),
            },
            order,
          );
        }
      } catch {
        tracePayment("response-unreadable", { path, status: response.status() }, order);
      }
    });
    page.on("requestfailed", (request) => {
      const path = new URL(request.url()).pathname;
      if (diagnosingPayment && path === "/api/undo") tracePayment("undo-request-failed", {});
    });
    await page.goto(`${base}?guide=off`);
    const noCode = page.locator("[data-no-code]");
    const following = page.getByRole("button", {
      name: "Link the editors to the preview",
      exact: true,
    });
    await following.waitFor();
    assert.ok((await following.getAttribute("aria-pressed")) === "true");
    const context = () =>
      page.evaluate(
        () => JSON.parse(sessionStorage.getItem("smithable:place") ?? "{}").nocode?.page,
      );
    const followed = (id) =>
      page.waitForFunction(
        (id) => JSON.parse(sessionStorage.getItem("smithable:place") ?? "{}").nocode?.page === id,
        id,
      );
    const settled = () =>
      page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
    const go = async (path) => {
      const count = await page.evaluate(() => window.followReports.length);
      await openPreviewAddress(page);
      await page.getByLabel("Preview address", { exact: true }).fill(path);
      await page.getByLabel("Preview address", { exact: true }).press("Enter");
      await page.waitForFunction(
        ({ count, path }) =>
          window.followReports.slice(count).some((message) => message.path === path),
        { count, path },
      );
      await settled();
    };
    const outside = () => leaveField(page);
    const area = async (key) => {
      const form = noCode.getByRole("region", { name: "What the app does", exact: true });
      const section = form.locator(`details[data-key="${key}"]`);
      if (!(await section.isVisible()))
        await form.locator(":scope > div > details").last().locator(":scope > summary").click();
      if (!(await section.evaluate((el) => el.open)))
        await section.locator(":scope > summary").click();
      return section;
    };
    const entry = async (areaName, name) => {
      const section = await area(areaName);
      const result = section.locator(`details[data-path='${JSON.stringify([areaName, name])}']`);
      await reveal(result);
      if (!(await result.evaluate((element) => element.open)))
        await result.locator(":scope > summary").click();
      return result;
    };
    const documentNow = async () =>
      parse((await (await fetch(`${base}/api/project`)).json()).files.spec);
    const stored = async (path) => path.reduce((value, key) => value?.[key], await documentNow());
    const waitStored = async (path, wanted) => {
      const until = Date.now() + 15000;
      while (JSON.stringify(await stored(path)) !== JSON.stringify(wanted)) {
        if (Date.now() > until)
          throw Error(`Stored ${JSON.stringify(path)} did not become ${JSON.stringify(wanted)}`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    const save = async (scope, label) => {
      const response = page.waitForResponse(
        (response) =>
          new URL(response.url()).pathname === "/api/op" && response.request().method() === "POST",
      );
      await scope.getByRole("button", { name: label, exact: true }).click();
      const result = await (await response).json();
      assert.ok(result.ok, result.output);
    };
    await go("/customers");
    await followed("customers");
    const customer = await entry("models", "Customer");
    const naming = customer.locator('[data-key="namedBy"]');
    await reveal(naming);
    const search = naming.getByRole("searchbox", { name: "Find Named by", exact: true });
    await search.fill("not a real field");
    assert.equal(operations.length, 0, "search wrote an operation");
    assert.equal(
      await naming.getByRole("combobox").locator('option[value="not a real field"]').count(),
      0,
    );
    await go("/orders");
    await outside();
    await settled();
    assert.equal(await context(), "customers", "reference filter was left by preview-follow");
    assert.equal(await search.inputValue(), "not a real field");
    await search.fill("");
    await outside();
    await followed("orders");
    if ((await following.getAttribute("aria-pressed")) === "true") await following.click();
    console.log("PASS actual preview navigation preserves reference search without any operation");

    await entry("models", "Customer");
    await reveal(naming);
    const firstName = page.waitForResponse(
      (response) => new URL(response.url()).pathname === "/api/op",
    );
    await naming
      .getByRole("combobox", { name: "Add to Named by", exact: true })
      .selectOption("name");
    assert.ok((await (await firstName).json()).ok);
    await page.waitForFunction(() => !document.querySelector('fieldset[aria-busy="true"]'));
    await search.fill("referenceLabel11");
    await naming.getByRole("combobox").selectOption("referenceLabel11");
    await waitStored(["models", "Customer", "namedBy"], ["name", "referenceLabel11"]);
    await naming.locator('fieldset[aria-busy="true"]').waitFor({ state: "detached" });
    await naming
      .getByRole("button", { name: "Move Reference label11 earlier", exact: true })
      .click();
    await waitStored(["models", "Customer", "namedBy"], ["referenceLabel11", "name"]);
    await naming.locator('fieldset[aria-busy="true"]').waitFor({ state: "detached" });
    const removedName = page.waitForResponse((response) => {
      if (new URL(response.url()).pathname !== "/api/op") return false;
      const request = response.request().postDataJSON();
      return (
        request?.name === "setNamedBy" &&
        JSON.stringify(request.args.parts) === JSON.stringify(["name"])
      );
    });
    await naming.getByRole("button", { name: "Remove Reference label11", exact: true }).click();
    assert.ok((await (await removedName).json()).ok);
    const named = await stored(["models", "Customer", "namedBy"]);
    assert.deepEqual([named].flat(), ["name"]);
    console.log("PASS model references search/add/reorder/remove through setNamedBy");

    const orderModel = await entry("models", "Order");
    const capacity = orderModel.getByRole("group", {
      name: "Edit Capacity links",
      exact: true,
    });
    await reveal(capacity);
    const maxFormat = capacity.getByRole("combobox", {
      name: "Largest allowed format",
      exact: true,
    });
    assert.equal(await maxFormat.inputValue(), "literal");
    await maxFormat.selectOption("reference");
    await capacity
      .getByRole("combobox", { name: "Maximum field", exact: true })
      .selectOption("customer.referenceLimit");
    await save(capacity, "Save Capacity");
    await waitStored(["models", "Order", "capacity", "max"], "customer.referenceLimit");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await waitStored(["models", "Order", "capacity", "max"], 3);
    await page.waitForFunction(
      () =>
        document.querySelector('select[aria-label="Largest allowed format"]')?.value === "literal",
    );
    assert.equal(
      await capacity.getByRole("spinbutton", { name: "Maximum records", exact: true }).inputValue(),
      "3",
    );
    await maxFormat.selectOption("reference");
    await capacity.getByRole("button", { name: "Cancel changes", exact: true }).click();
    assert.equal(await maxFormat.inputValue(), "literal");
    assert.equal(
      await capacity.getByRole("spinbutton", { name: "Maximum records", exact: true }).inputValue(),
      "3",
    );
    console.log(
      "PASS capacity format follows saved Undo and Cancel without losing the restored number",
    );

    const payment = await entry("payments", "referencePayment");
    const beforeParent = operations.length;
    await payment.getByRole("combobox", { name: "On", exact: true }).selectOption("Customer");
    assert.equal(operations.length, beforeParent, "parent model wrote before atomic Save");
    assert.ok(
      await payment
        .getByRole("button", { name: "Save Reference payment", exact: true })
        .isDisabled(),
      "parent draft could save an unavailable old amount",
    );
    assert.equal(await stored(["payments", "referencePayment", "on"]), "Order");
    assert.ok(
      (
        await payment
          .getByRole("combobox", { name: "Amount", exact: true })
          .locator('option[value="total"]')
          .innerText()
      ).includes("not available"),
    );
    await payment
      .getByRole("combobox", { name: "Amount", exact: true })
      .selectOption("creditLimit");
    assert.equal(operations.length, beforeParent);
    diagnosingPayment = true;
    await save(payment, "Save Reference payment");
    await waitStored(["payments", "referencePayment", "on"], "Customer");
    assert.equal(await stored(["payments", "referencePayment", "amount"]), "creditLimit");
    assert.equal(
      operations.length,
      beforeParent + 1,
      "dependent model/amount did not use one operation",
    );
    assert.deepEqual(operations.at(-1).args.path, ["payments", "referencePayment"]);
    assert.equal(operations.at(-1).args.value.amount, "creditLimit");
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await waitStored(["payments", "referencePayment", "on"], "Order");
    assert.equal(await stored(["payments", "referencePayment", "amount"]), "total");
    tracePayment("payment-restored", {});
    diagnosingPayment = false;
    console.log("PASS payment parent/dependent draft writes once and real Undo restores both");

    const query = await entry("queries", "referenceRecords");
    await query.getByRole("combobox", { name: "Returns", exact: true }).selectOption("Order[]");
    await waitStored(["queries", "referenceRecords", "returns"], "Order[]");
    const outgoing = await entry("outgoing", "referenceNotice");
    const beforeOutgoing = operations.length;
    await outgoing
      .getByRole("combobox", { name: "Recipient", exact: true })
      .selectOption("customer.email");
    assert.equal(operations.length, beforeOutgoing);
    await save(outgoing, "Save Reference notice");
    await waitStored(["outgoing", "referenceNotice", "recipient"], "customer.email");
    const incoming = await entry("incoming", "referenceCall");
    const mapping = incoming
      .getByRole("group", { name: "Edit Reference call links", exact: true })
      .locator(':scope > div > [data-key="set"]');
    await reveal(mapping);
    await mapping
      .getByRole("combobox", { name: "Field in Set", exact: true })
      .selectOption("email");
    await mapping.getByRole("textbox", { name: "Value in Set", exact: true }).fill("{email}");
    await mapping.getByRole("button", { name: "Add Set", exact: true }).click();
    assert.equal(await stored(["incoming", "referenceCall", "set", "email"]), undefined);
    await save(incoming, "Save Reference call");
    await waitStored(["incoming", "referenceCall", "set", "email"], "{email}");
    console.log(
      "PASS query Model[] serialization, channel-aware recipient and closed incoming field keys",
    );

    const orders = await entry("pages", "orders");
    const searchFields = orders.locator('[data-key="search"]');
    await reveal(searchFields);
    await searchFields
      .getByRole("combobox", { name: "Add to Search", exact: true })
      .selectOption("status");
    assert.equal((await stored(["pages", "orders", "search"])).includes("status"), false);
    await save(orders, "Save Orders");
    assert.equal((await stored(["pages", "orders", "search"])).includes("status"), true);
    const navigation = await area("navigation");
    await navigation
      .getByRole("combobox", { name: "Add to Navigation", exact: true })
      .selectOption("orders");
    await waitStored(["navigation"], ["start", "customers", "orders"]);
    await navigation.locator('fieldset[aria-busy="true"]').waitFor({ state: "detached" });
    await navigation.getByRole("button", { name: "Move Orders earlier", exact: true }).click();
    await waitStored(["navigation"], ["start", "orders", "customers"]);
    await navigation.locator('fieldset[aria-busy="true"]').waitFor({ state: "detached" });
    console.log("PASS page references and ordered navigation through real manifest writers");
    const landing = await entry("pages", "referenceLanding");
    const hero = landing.locator(
      `details[data-path='${JSON.stringify(["pages", "referenceLanding", "landing", "hero"])}']`,
    );
    await reveal(hero);
    if (!(await hero.evaluate((element) => element.open)))
      await hero.locator(":scope > summary").click();
    const destination = hero.locator('[data-key="button"]');
    const secondary = hero.locator('[data-key="secondButton"]');
    await reveal(secondary);
    await secondary.getByRole("combobox", { name: /^second button$/i }).selectOption("orders");
    const beforeNew = operations.length;
    const dialog = page.getByRole("dialog", { name: "Create and select", exact: true });
    await destination.getByRole("button", { name: "New page…", exact: true }).click();
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.equal(
      await secondary.getByRole("combobox", { name: /^second button$/i }).inputValue(),
      "orders",
    );
    assert.equal(
      await destination.getByRole("combobox", { name: "Button", exact: true }).inputValue(),
      "customers",
    );
    assert.equal(operations.length, beforeNew, "cancelling creator wrote a reference");
    await destination.getByRole("button", { name: "New page…", exact: true }).click();
    await dialog
      .getByRole("textbox")
      .first()
      .fill("Another customer catalogue page for the accounts team");
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    const untilSelected = Date.now() + 15000;
    while (
      (await destination.getByRole("combobox", { name: "Button", exact: true }).inputValue()) !==
      "referenceNewPage"
    ) {
      if (Date.now() > untilSelected)
        throw Error("Complete creator did not return to its reference control");
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(
      await secondary.getByRole("combobox", { name: /^second button$/i }).inputValue(),
      "orders",
      "creator discarded another local reference",
    );
    assert.equal(
      await stored(["pages", "referenceLanding", "landing", "hero", "button"]),
      "customers",
      "returned reference bypassed atomic Save",
    );
    assert.equal(
      await stored(["pages", "referenceNewPage", "crud"]),
      "Customer",
      "creator did not make a complete page",
    );
    await save(landing, "Save Reference landing");
    await waitStored(
      ["pages", "referenceLanding", "landing", "hero", "button"],
      "referenceNewPage",
    );
    assert.equal(
      await stored(["pages", "referenceLanding", "landing", "hero", "secondButton"]),
      "orders",
    );
    console.log(
      "PASS complete existing Wizard creation returns a fresh page, Cancel keeps selection, origin draft survives and one Save writes both references",
    );
    await navigation.getByRole("button", { name: "New page…", exact: true }).click();
    await dialog.getByRole("textbox").first().fill("Another navigation companion page");
    await dialog.getByRole("button", { name: "Next", exact: true }).click();
    const navigationReturn = page.waitForResponse((response) => {
      if (new URL(response.url()).pathname !== "/api/op") return false;
      const operation = response.request().postDataJSON();
      return (
        operation?.args?.path?.[0] === "navigation" &&
        operation.args.value?.includes("referenceNavPage")
      );
    });
    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok((await (await navigationReturn).json()).ok);
    await waitStored(
      ["navigation"],
      ["start", "orders", "customers", "referenceNewPage", "referenceNavPage"],
    );
    assert.equal(
      await navigation
        .getByRole("button", {
          name: "Remove Reference nav page",
          exact: true,
        })
        .count(),
      1,
      "creator return duplicated the page already added to navigation",
    );
    console.log(
      "PASS creator return uses current list and preserves creation-side navigation changes without duplicates",
    );
    passed = true;
  } catch (error) {
    if (page)
      console.error(
        "Studio state",
        await page.evaluate(() => ({
          place: sessionStorage.getItem("smithable:place"),
          focused: document.activeElement?.outerHTML.slice(0, 400),
          root: document.querySelector("[data-no-code]")?.getBoundingClientRect().toJSON(),
          transients: [
            ...document.querySelectorAll(
              'dialog[open], [role="dialog"], [role="menu"], [role="listbox"]',
            ),
          ].map((node) => node.outerHTML.slice(0, 200)),
          reports: window.followReports.slice(-4),
        })),
      );
    if (page)
      await page.screenshot({ path: join(root, "failure.png"), fullPage: true }).catch(() => {});
    console.error(`Fixture retained: ${root}\n${studio?.log ?? ""}`);
    throw error;
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve) => fake.close(resolve));
      await stop(studio);
      if (passed) rmSync(root, { recursive: true, force: true });
    }
  }
});
