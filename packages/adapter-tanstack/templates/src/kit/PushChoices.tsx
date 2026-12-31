// Smithable app kit: Notifications in the person's settings (docs/design/notifications.md §4). Each
// entry that may push to them is a toggle, off until they turn it on, in each browser they want
// it in: the first one on asks the browser and subscribes it; the last one off, or signing out
// here, removes this browser's subscription. Nobody turns it on for someone else.
import { useEffect, useState } from "react";
import { askInTheTap, homeScreenFirst, type Prepared, prepare, supported } from "./push-browser";
import { refusalText } from "./refusal";
import { w } from "./words";

interface Browser {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushApi {
  list: () => Promise<{
    publicKey: string;
    entries: { entry: string; label: string; on: boolean }[];
  }>;
  set: (data: { entry: string; on: boolean; browser?: Browser }) => Promise<{ on: string[] }>;
  forget: (data: { endpoint: string }) => Promise<void>;
}

const b64 = (buffer: ArrayBuffer | null) =>
  buffer
    ? btoa(String.fromCharCode(...new Uint8Array(buffer)))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "")
    : "";

const asBrowser = (s: PushSubscription): Browser => ({
  endpoint: s.endpoint,
  p256dh: b64(s.getKey("p256dh")),
  auth: b64(s.getKey("auth")),
});

/** Signing out: this browser's subscription goes, before the session does. */
export async function forgetThisBrowser(api: Pick<PushApi, "forget">): Promise<void> {
  if (!supported()) return;
  try {
    const kept = await (
      await navigator.serviceWorker.getRegistration("/sw.js")
    )?.pushManager.getSubscription();
    if (!kept) return;
    await api.forget({ endpoint: kept.endpoint });
    await kept.unsubscribe();
  } catch {
    // Signing out goes on; a subscription left behind is removed at its first push (gone).
  }
}

export function PushChoices({ api }: { api: PushApi }) {
  const [list, setList] = useState<Awaited<ReturnType<PushApi["list"]>>>();
  // This browser made ready before any tap (its worker, the key, a kept subscription), so the
  // tap asks the browser at once: Safari refuses an ask that is not the tap's own (T2142).
  const [ready, setReady] = useState<Prepared | "none">();
  const [problem, setProblem] = useState<string>();
  const homeScreen = homeScreenFirst();
  useEffect(() => {
    if (!supported() && !homeScreen) return;
    void (async () => {
      const found = await api.list();
      if (homeScreen) return setList(found);
      const here = await prepare(found.publicKey).catch(() => "none" as const);
      setReady(here);
      // On here only where this browser is subscribed: another browser of the person's turns
      // them on for itself.
      setList(
        here !== "none" && here.kept
          ? found
          : { ...found, entries: found.entries.map((e) => ({ ...e, on: false })) },
      );
    })().catch(() => undefined);
  }, [api, homeScreen]);
  if (!list?.entries.length) return null;
  const toggle = async (entry: string, on: boolean) => {
    setProblem(undefined);
    if (!ready) return;
    // A browser that cannot keep the app's worker (some headless or private windows) says so
    // in the app's words, not a script error.
    if (ready === "none") return setProblem(on ? w.pushUnavailable : undefined);
    try {
      // Before any await: the ask belongs to this tap.
      const sub = on
        ? await askInTheTap(ready)
        : await ready.registration.pushManager.getSubscription();
      if (on && !sub) return setProblem(w.pushRefused);
      const { on: left } = await api.set({
        entry,
        on,
        ...(sub ? { browser: asBrowser(sub) } : {}),
      });
      if (!left.length) await sub?.unsubscribe();
      setList({
        ...list,
        entries: list.entries.map((e) => ({ ...e, on: left.includes(e.entry) })),
      });
    } catch (error) {
      setProblem(refusalText(error, w.tryAgain));
    }
  };
  return (
    <fieldset data-kit="push-choices" className="space-y-1.5">
      <legend className="text-sm font-medium">{w.notifications}</legend>
      {homeScreen ? (
        <p className="text-xs text-muted-foreground">{w.pushHomeScreen}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{w.notificationsHelp}</p>
          {list.entries.map((e) => (
            <label key={e.entry} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={e.on}
                disabled={!ready}
                onChange={(ev) => void toggle(e.entry, ev.target.checked)}
              />
              {e.label}
            </label>
          ))}
        </>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </fieldset>
  );
}
