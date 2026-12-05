type Path = (string | number)[];

/** Whether `path` is `target` or on the way to it. */
export const leadsTo = (path: Path, target: Path | undefined) =>
  target !== undefined && path.length <= target.length && path.every((p, i) => p === target[i]);

/** The entries open now, by path: one built again (the form after a change) opens as it was. */
const kept = new Set<string>();

type Entry = {
  open: boolean;
  dataset: Record<string, string | undefined>;
  addEventListener?: (type: "toggle", listener: () => void) => void;
};

/**
 * A ref for an entry's `details`: it opens the entry when it is on the way to what is asked for,
 * once for each target, and never closes one. An `open` prop would close what the maker opened by
 * hand as soon as the target moves on (the preview following a page), and opening it again on every
 * render would undo the maker closing it. An entry built again opens as the last one with its path
 * was left, so a change that rebuilds the form folds nothing.
 */
export const openWhen = (path: Path, target: Path | undefined) => (node: Entry | null) => {
  if (!node) return;
  const key = JSON.stringify(path);
  if (node.dataset.kept === undefined) {
    node.dataset.kept = "";
    if (kept.has(key)) node.open = true;
    node.addEventListener?.("toggle", () => {
      if (node.open) kept.add(key);
      else kept.delete(key);
    });
  }
  // A target elsewhere forgets the last one, so coming back to it opens the entry again.
  if (!leadsTo(path, target)) {
    delete node.dataset.opened;
    return;
  }
  const asked = JSON.stringify(target);
  if (node.dataset.opened === asked) return;
  node.dataset.opened = asked;
  node.open = true;
};
