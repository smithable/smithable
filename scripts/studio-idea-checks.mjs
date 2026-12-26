// Smith's ideas in Studio (docs/design/ideas.md): asked for by the suggested topic, nothing changed
// until Add it, one change that Undo takes back whole; and the preview's word that it is used, which
// the unasked ones are counted by. When one comes unasked is tested with a clock (ideas.test.ts).
import assert from "node:assert/strict";

const files = async (base) => (await (await fetch(`${base}/api/project`)).json()).files;
const changes = async (base) =>
  (await (await fetch(`${base}/api/project`)).json()).trace.filter((t) => !t.undone && !t.isUndo);

export async function checkStudioIdea(page, base, { topics, undo, patience = 1 }) {
  const [before, made] = [await files(base), await changes(base)];
  await (await topics()).getByRole("button", { name: "Do you have an idea for my app?" }).click();
  const card = page.getByRole("region", { name: "An idea", exact: true });
  await card.getByText("What it changes in your app").waitFor({ timeout: 30000 * patience });
  const id = await card.getAttribute("data-idea");
  assert.deepEqual(await files(base), before, "showing an idea changed the app");
  // Its picture says whose app it is of, or there is none.
  const picture = card.locator("img");
  if (await picture.count()) {
    await card.getByText("From an example app, not yours.").waitFor();
    assert.ok(
      await picture.evaluate((img) => img.decode().then(() => img.naturalWidth > 0)),
      `the picture of ${id} does not load`,
    );
  }
  // The first answer when it asks, else Add it: both come before Not now.
  await card.locator("button").first().click();
  await page
    .locator('[data-idea="said"]', { hasText: "Undo takes all of it back" })
    .waitFor({ timeout: 120000 * patience });
  assert.equal((await changes(base)).length, made.length + 1, "an idea is not one change");
  await undo();
  assert.deepEqual(await files(base), before, "undoing an idea left something of it");
  // A click in the app is told to Studio, as nothing more than that.
  const told = page.evaluate(
    (wait) =>
      new Promise((resolve, reject) => {
        const late = setTimeout(
          () => reject(new Error("the preview did not say it is used")),
          wait,
        );
        window.addEventListener("message", (e) => {
          if (e.data?.source !== "smithable-preview" || e.data.type !== "used") return;
          clearTimeout(late);
          resolve(Object.keys(e.data).sort());
        });
      }),
    20000 * patience,
  );
  // The page's title, where a click does nothing else.
  const title = page.frameLocator("iframe[title='App preview']").locator("h1").first();
  const click = setInterval(() => void title.click({ timeout: 1000 }).catch(() => {}), 1500);
  try {
    assert.deepEqual(await told, ["source", "type"]);
  } finally {
    clearInterval(click);
  }
  console.log(`Smith's idea (${id}) shown, added as one change and undone`);
}
