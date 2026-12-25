// Smithable app kit: the zone a component writes its times in where the app names none (app.timezone
// in the spec). They are then on the browser's clock, which the server cannot know: both write them
// in UTC until the page has loaded, so the page as sent is the page the browser first draws. For
// what is shown; an input keeps the app's own zone.
import { type ReactNode, useSyncExternalStore } from "react";
import type { AppUi } from "./model";

const nothing = () => () => {};

/**
 * The app's zone, else UTC until the page has loaded and then none: the browser's. Whatever calls
 * this is drawn once more then, where the app names no zone.
 */
export function useTextZone(appZone?: string): string | undefined {
  const loaded = useSyncExternalStore(
    nothing,
    () => true,
    () => appZone !== undefined,
  );
  return appZone ?? (loaded ? undefined : "UTC");
}

/** The app with that zone, for `formatValue`. */
export function useTextApp(app: AppUi): AppUi {
  return { ...app, timeZone: useTextZone(app.timeZone) };
}

/**
 * What is written in that zone, for a component that also holds inputs: this alone is drawn again.
 * An input drawn again gets the value the form knows, and loses what was typed before it loaded.
 */
export function InTextZone({ app, children }: { app: AppUi; children: (app: AppUi) => ReactNode }) {
  return children(useTextApp(app));
}
