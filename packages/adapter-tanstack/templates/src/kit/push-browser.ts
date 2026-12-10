// Smithable app kit: this browser's side of push (docs/design/notifications.md §4). The worker,
// the key and a kept subscription are made ready before any tap, so a tap asks the browser in
// its own turn: Safari refuses an ask that comes after waiting on something else.

export const supported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/**
 * An iPhone or iPad browser that is not the app added to the home screen: it takes no push
 * until the app is added (an iPad says it is a Mac, but has touch).
 */
export function homeScreenFirst(): boolean {
  if (typeof window === "undefined") return false;
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  const installed =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  return apple && !installed;
}

export interface Prepared {
  registration: ServiceWorkerRegistration;
  key: Uint8Array<ArrayBuffer>;
  kept: PushSubscription | null;
}

const b64 = (buffer: ArrayBuffer | null) =>
  buffer
    ? btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
    : "";

/** This browser made ready: never asks it anything. */
export async function prepare(publicKey: string): Promise<Prepared> {
  await navigator.serviceWorker.register("/sw.js");
  // Active before any tap: a worker still installing cannot be subscribed through.
  const registration = await navigator.serviceWorker.ready;
  if (!registration?.pushManager) throw new Error("no push here");
  let kept = await registration.pushManager.getSubscription();
  // Made with an earlier key pair of the app's: no longer good, so made again on the next tap.
  if (kept && b64(kept.options.applicationServerKey as ArrayBuffer | null) !== publicKey) {
    await kept.unsubscribe();
    kept = null;
  }
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (c) =>
    c.charCodeAt(0),
  );
  return { registration, key, kept };
}

/**
 * In a tap: this browser's subscription as it is now (another tab may have ended the kept one),
 * asking the browser first, at once, when it has not allowed notifications yet.
 */
export function askInTheTap(ready: Prepared): Promise<PushSubscription | null> {
  const asked =
    Notification.permission === "granted"
      ? Promise.resolve<NotificationPermission>("granted")
      : Notification.requestPermission();
  return asked.then((answer) =>
    answer === "granted"
      ? ready.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: ready.key,
        })
      : null,
  );
}
