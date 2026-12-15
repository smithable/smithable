/** Fails unless the whole box is inside the window with nothing over it: its corners and middle. */
export async function wholeInWindow(box, what) {
  const wrong = await box.evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight)
      return `is at ${[left, top, right, bottom].map(Math.round)} in ${innerWidth}x${innerHeight}`;
    // In from the edge, past the rounded corners.
    const points = [
      [left + 8, top + 8],
      [right - 8, top + 8],
      [left + 8, bottom - 8],
      [right - 8, bottom - 8],
      [(left + right) / 2, (top + bottom) / 2],
    ];
    const hidden = points.find(([x, y]) => !el.contains(document.elementFromPoint(x, y)));
    return hidden && `is covered or cut off at ${hidden.map(Math.round)}`;
  });
  if (wrong) throw new Error(`${what} ${wrong}`);
}

/** Fails unless the focus is on the one element the locator finds. */
export async function focusOn(button, what) {
  if (!(await button.evaluate((el) => el === document.activeElement)))
    throw new Error(`the focus is not on ${what}`);
}
