// Studio's Reading view rows (docs/design/reading-view.md §7, step 3): the Layout tab of a new
// CRM, on its Customers page, sets and undoes each key. Part of test-studio.mjs.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { P } from "./patience.mjs";
import { openPreviewAddress } from "./studio-form-checks.mjs";

export async function checkStudioReading(page, dir) {
  const ux = () => readFileSync(join(dir, "smithable.ux.yml"), "utf8");
  const until = async (what, done) => {
    for (let i = 0; !done(); i++) {
      if (i === 90 * P) throw new Error(`${what}:\n${ux()}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  };
  const written = (re) => until(`no ${re} in smithable.ux.yml`, () => re.test(ux()));
  const settled = () =>
    page.getByText("Updating…").waitFor({ state: "hidden", timeout: 120000 * P });
  const undo = async (before) => {
    await settled();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    // Undo asks first when the preview has signed in since the change: that goes with it.
    const anyway = page.getByRole("button", { name: "Apply anyway", exact: true });
    for (let i = 0; ux() !== before; i++) {
      if (i === 90 * P) throw new Error(`Undo did not restore smithable.ux.yml:\n${ux()}`);
      if (await anyway.isVisible()) await anyway.click();
      await new Promise((r) => setTimeout(r, 1000));
    }
    await settled();
  };
  // The preview goes there too: a reload names the preview's page, and "Page to style" follows it.
  const address = await openPreviewAddress(page);
  await address.fill("/customers");
  await address.press("Enter");
  await page.locator('[data-preview-current="/customers"]').waitFor({ timeout: 60000 * P });
  await page.getByLabel("Page to style").selectOption("customers");
  const pages = page.getByRole("region", { name: "Pages" });
  const start = ux();
  const group = (name) => pages.getByRole("group", { name, exact: true });

  // The list: on, a key of its own, undone, and off.
  const list = pages.getByLabel("Reading view of the Customers list");
  await list.selectOption("on");
  await written(/read: true/);
  await undo(start);
  await list.selectOption("on");
  await written(/read: true/);
  await settled();
  const listed = ux();
  const listSettings = group("Reading view settings of the Customers list");
  await listSettings.getByRole("button", { name: "At once for readers" }).click();
  await written(/opens: page/);
  await undo(listed);
  await list.selectOption("off");
  await until("the list's reading view stayed", () => !/\bread:/.test(ux()));
  await settled();

  // A record's parts: orders have no text a screen takes unsaid, so one is named as it goes on.
  const record = pages.getByLabel("Reading view of a record of Customers");
  const off = ux();
  await record.selectOption("orders");
  await written(/parts: orders/);
  await written(/text: number/);
  await undo(off);
  await record.selectOption("followUps");
  await written(/read: followUps/);
  await settled();
  const read = ux();
  const settings = group("Reading view settings of a record of Customers");
  await settings.getByLabel("Order of the parts").selectOption("dueOn");
  await written(/order: dueOn/);
  await undo(read);
  await settings.getByRole("button", { name: "Also by itself" }).click();
  await written(/turn: timed/);
  const seconds = settings.getByLabel("Seconds a screen stays");
  await seconds.fill("30");
  await seconds.press("Enter");
  await written(/seconds: 30/);
  await settled();
  await record.selectOption("_off");
  await until("the record's reading view stayed", () => !/\bread:/.test(ux()));
  await settled();
}
