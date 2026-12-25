// Smithable app kit: the zone a component writes its times in where the app names none (app.timezone
// in the spec). They are then on the browser's clock, which the server cannot know: both write them
// in UTC until the page has loaded, so the page as sent is the page the browser first draws. For
// what is shown; an input keeps the app's own zone.
import { useSyncExternalStore } from "react";
import type { AppUi } from "./model";

const nothing = () => () => {};

/** The app's zone, else UTC until the page has loaded and then none: the browser's. */
export function useTextZone(appZone?: string): string | undefined {
  const loaded = useSyncExternalStore(
    nothing,
    () => true,
    () => false,
  );
  return appZone ?? (loaded ? undefined : "UTC");
}

/** The app with that zone, for `formatValue`. */
export function useTextApp(app: AppUi): AppUi {
  return { ...app, timeZone: useTextZone(app.timeZone) };
}
