// Opens the folded sections around a control of Studio's forms, for the browser tests. After a save
// or an Undo the form is drawn again, so a section counted may be gone at its turn: the whole
// opening is tried again, each step with a short wait of its own (T3761).
export async function reveal(locator, tries = 3) {
  try {
    await locator.waitFor({ state: "attached", timeout: 5000 });
    const parents = locator.locator("xpath=ancestor::details");
    for (let index = 0; index < (await parents.count()); index++) {
      const detail = parents.nth(index);
      if (!(await detail.evaluate((element) => element.open, undefined, { timeout: 5000 })))
        await detail.locator(":scope > summary").click({ timeout: 5000 });
    }
    await locator.waitFor({ state: "visible", timeout: 5000 });
  } catch (error) {
    if (tries <= 1) throw error;
    await reveal(locator, tries - 1);
  }
}
