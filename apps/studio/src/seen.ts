import { doneKey, presentedKey } from "./guide";

/** Whether this browser has seen Smith present this app on the overlay. */
export function seenOverlay(app: string): boolean {
  try {
    return localStorage.getItem(presentedKey(app)) === "1";
  } catch {
    return false;
  }
}

/** Whether this browser has seen the guide for this app. */
export function seenGuide(app: string): boolean {
  try {
    return localStorage.getItem(doneKey(app)) === "1";
  } catch {
    return false;
  }
}
