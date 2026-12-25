// Smithable app kit: the height of each bar that stays on the screen, as it is drawn, for the page
// to keep clear of it (styles.css).

const keeps = (name: string) => (bar: HTMLElement | null) => {
  if (!bar) return;
  const root = document.documentElement.style;
  const size = new ResizeObserver(() => root.setProperty(name, `${bar.offsetHeight}px`));
  size.observe(bar, { box: "border-box" });
  return () => {
    size.disconnect();
    root.removeProperty(name);
  };
};

export const consentHeight = keeps("--consent-height");
export const noticeHeight = keeps("--notice-height");
export const selectionHeight = keeps("--selection-height");
