// Opens the folded sections around a control of Studio's forms, for the browser tests. After a save
// or an Undo the form is drawn again, so a section counted may be gone at its turn. Only then is the
// opening tried again, and said: a click that opens nothing in a form that stayed fails (T3761).
export async function reveal(locator, tries = 3) {
  await locator.waitFor({ state: "attached" });
  const drawn = await locator.elementHandle();
  try {
    const parents = locator.locator("xpath=ancestor::details");
    for (let index = 0; index < (await parents.count()); index++) {
      const detail = parents.nth(index);
      if (!(await detail.evaluate((element) => element.open, undefined, { timeout: 5000 })))
        await detail.locator(":scope > summary").click({ timeout: 5000 });
    }
    await locator.waitFor({ state: "visible", timeout: 5000 });
  } catch (error) {
    // A check that cannot be made says nothing: the first failure stands.
    const redrawn = !(await drawn.evaluate((element) => element.isConnected).catch(() => true));
    if (!redrawn || tries <= 1) throw error;
    console.log("The form was drawn again while its sections were opened: opening them once more.");
    await reveal(locator, tries - 1);
  }
}

// Waits until Studio's form shows a value. After an Undo the project's file has it before the form is
// drawn again, so a form read as soon as the file is right may be the old one (T4943).
export async function shows(section, read, wanted, ms = 15000) {
  const until = Date.now() + ms;
  while (true) {
    await reveal(section);
    const value = await read();
    if (value === wanted) return;
    if (Date.now() > until)
      throw Error(`The form shows ${JSON.stringify(value)}, not ${JSON.stringify(wanted)}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
