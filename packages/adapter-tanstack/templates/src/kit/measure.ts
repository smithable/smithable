// Smithable app kit: the height of each bar that stays on the screen, as it is drawn, for the page
// to keep clear of it (styles.css).

/** A bar that came or grew over what already has the focus, or pushed it out of the window: the
    page moves it clear. */
function uncover(grown: number) {
  const el = document.activeElement;
  if (!el || el === document.body) return;
  const { left, width, top, bottom } = el.getBoundingClientRect();
  // Scrolled out of sight by the person before the bar changed: the page stays where they put it.
  if (bottom <= 0 || top - grown >= window.innerHeight) return;
  const covered = [top + 1, bottom - 1].some((y) => {
    const hit = document.elementFromPoint(left + width / 2, y);
    return !hit || !el.contains(hit);
  });
  if (covered) el.scrollIntoView({ block: "nearest" });
}

const keeps = (name: string) => (bar: HTMLElement | null) => {
  if (!bar) return;
  const root = document.documentElement.style;
  let height = 0;
  const size = new ResizeObserver(() => {
    const grown = Math.max(bar.offsetHeight - height, 0);
    height = bar.offsetHeight;
    root.setProperty(name, `${height}px`);
    uncover(grown);
  });
  size.observe(bar, { box: "border-box" });
  return () => {
    size.disconnect();
    root.removeProperty(name);
  };
};

export const consentHeight = keeps("--consent-height");
export const noticeHeight = keeps("--notice-height");
export const selectionHeight = keeps("--selection-height");
