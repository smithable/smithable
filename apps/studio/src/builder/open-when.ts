type Path = (string | number)[];

/** Whether `path` is `target` or on the way to it. */
export const leadsTo = (path: Path, target: Path | undefined) =>
  target !== undefined && path.length <= target.length && path.every((p, i) => p === target[i]);

/**
 * How entries were left as the form was taken down, by scope and path. React takes the old
 * entries off and puts the new ones on in one commit, so the new form reads this at once; what is
 * left is cleared as that commit ends (settleOpen), and nothing outlives a rebuild.
 */
const leaving = new Map<string, { open: boolean; opened?: string }>();

type Entry = { open: boolean; dataset: Record<string, string | undefined> };

/**
 * A ref for an entry's `details`: it opens the entry when it is on the way to what is asked for,
 * once for each target, and never closes one. An `open` prop would close what the maker opened by
 * hand as soon as the target moves on (the preview following a page), and opening it again on every
 * render would undo the maker closing it. When the form is built again (a new target remounts it),
 * an entry starts as the one with its scope and path was left: open or closed, and with the target
 * it last opened for, so a close by hand stays. `scope` is the project and file.
 */
export const openWhen =
  (path: Path, target: Path | undefined, scope = "") =>
  (node: Entry | null) => {
    if (!node) return;
    const key = `${scope}\n${JSON.stringify(path)}`;
    const was = leaving.get(key);
    // A new entry, or one React kept while the project or file changed under it, starts afresh:
    // as the entry it replaces was left; one kept from another project or file, closed.
    if (node.dataset.scope !== scope) {
      const moved = node.dataset.scope !== undefined;
      node.dataset.scope = scope;
      if (was || moved) {
        node.open = was?.open ?? false;
        if (was?.opened === undefined) delete node.dataset.opened;
        else node.dataset.opened = was.opened;
      }
    }
    leaving.delete(key);
    // A target elsewhere forgets the last one, so coming back to it opens the entry again.
    if (!leadsTo(path, target)) delete node.dataset.opened;
    else {
      const asked = JSON.stringify(target);
      if (node.dataset.opened !== asked) {
        node.dataset.opened = asked;
        node.open = true;
      }
    }
    return () => {
      if (leaving.size === 0) queueMicrotask(() => settleOpen());
      leaving.set(key, { open: node.open, opened: node.dataset.opened });
    };
  };

/**
 * Ends a rebuild's hand-over: the form calls it as its commit ends (a layout effect, after its
 * entries' refs), so an entry gone in one commit gives nothing to one made in the next.
 */
export const settleOpen = (scope?: string) => {
  if (scope === undefined) return leaving.clear();
  for (const key of leaving.keys()) if (key.startsWith(scope)) leaving.delete(key);
};
