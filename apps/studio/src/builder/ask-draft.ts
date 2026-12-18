const DRAFT = "smithable:ask-draft";

export interface AskDraft {
  /** The stretches of the text that were dictated (T4186); the words are not kept. */
  heard?: [number, number][];
  key: string;
  text: string;
}

export function askDraftKey(location: string, app: string, making: boolean): string {
  return `${DRAFT}:${JSON.stringify([location, app, making ? "build" : "ready"])}`;
}

export function readAskDraft(key: string): string {
  try {
    return sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function keepAskDraft(key: string, text: string): void {
  try {
    if (text) sessionStorage.setItem(key, text);
    else sessionStorage.removeItem(key);
  } catch {}
}
