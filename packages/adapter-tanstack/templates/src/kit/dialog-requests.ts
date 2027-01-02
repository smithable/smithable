const allowed = new WeakSet<HTMLDialogElement>();
const requests = new WeakMap<HTMLDialogElement, () => void>();
const open = new Set<HTMLDialogElement>();
let listening = false;

/** Call once a save succeeds, or after the window's dismissal checks allow it. */
export function closeDialog(dialog: HTMLDialogElement | null) {
  if (!dialog?.open) return;
  allowed.add(dialog);
  dialog.close();
}

export function wasAllowedToClose(dialog: HTMLDialogElement) {
  return allowed.delete(dialog);
}

function track(event: Event) {
  if (!(event.target instanceof HTMLDialogElement)) return;
  open.delete(event.target);
  if ((event as ToggleEvent).newState === "open") open.add(event.target);
}

function dismissOnEscape(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
  let top: HTMLDialogElement | undefined;
  for (const dialog of open) {
    if (!dialog.isConnected) open.delete(dialog);
    else if (dialog.matches(":modal")) top = dialog;
  }
  const focused = event.target instanceof Element && event.target.closest("dialog:modal");
  if (!top || (focused && focused !== top) || top.querySelector(":popover-open")) return;
  const dismiss = requests.get(top);
  if (!dismiss) return;
  event.preventDefault();
  event.stopPropagation();
  dismiss();
}

/** The browser can make successive cancel events noncancelable. Take keyboard Escape before then. */
export function watchDialogRequests(dialog: HTMLDialogElement, dismiss: () => void) {
  if (!listening) {
    document.addEventListener("beforetoggle", track, true);
    // Let inputs and menus take Escape first, even inside a modal.
    document.addEventListener("keydown", dismissOnEscape);
    listening = true;
  }
  if (dialog.open) open.add(dialog);
  requests.set(dialog, dismiss);
  return () => {
    requests.delete(dialog);
    open.delete(dialog);
  };
}
