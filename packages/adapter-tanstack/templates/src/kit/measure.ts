// Smithable app kit: the height of each bar that stays on the screen, as it is drawn, for the page
// to keep clear of it (styles.css).

/** A bar that came or grew over what already has the focus: the page moves it clear. */
function uncover() {
  const el = document.activeElement;
  if (!el || el === document.body) return;
  const { left, width, top, bottom } = el.getBoundingClientRect();
  // Scrolled out of sight by the person: the page stays where they put it.
  if (bottom <= 0 || top >= window.innerHeight) return;
  const covered = [top + 1, bottom - 1].some((y) => {
    const hit = document.elementFromPoint(left + width / 2, y);
    return hit && !el.contains(hit);
  });
  if (covered) el.scrollIntoView({ block: "nearest" });
}

const keeps = (name: string) => (bar: HTMLElement | null) => {
  if (!bar) return;
  const root = document.documentElement.style;
  const size = new ResizeObserver(() => {
    root.setProperty(name, `${bar.offsetHeight}px`);
    uncover();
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
