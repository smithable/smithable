type Path = (string | number)[];

/** Whether `path` is `target` or on the way to it. */
export const leadsTo = (path: Path, target: Path | undefined) =>
  target !== undefined && path.length <= target.length && path.every((p, i) => p === target[i]);

/**
 * A ref for an entry's `details`: it opens the entry when it is on the way to what is asked for,
 * once for each target, and never closes one. An `open` prop would close what the maker opened by
 * hand as soon as the target moves on (the preview following a page), and opening it again on every
 * render would undo the maker closing it.
 */
export const openWhen =
  (path: Path, target: Path | undefined) =>
  (node: { open: boolean; dataset: Record<string, string | undefined> } | null) => {
    const asked = JSON.stringify(target);
    if (!node || !leadsTo(path, target) || node.dataset.opened === asked) return;
    node.dataset.opened = asked;
    node.open = true;
  };
