import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { TraceEntry } from "../api";
import { speechOff } from "../speech/useSpeech";
import { Ask } from "./Ask";
import { Thread, threadLines } from "./Thread";

// The closer store has no server snapshot, which a static render asks for.
vi.mock("../closer", async (original) => ({ ...(await original()), useCloser: () => false }));

const entry = (number: number, description: string, more: Partial<TraceEntry> = {}) =>
  ({
    id: String(number),
    description,
    at: "2026-01-01T10:00:00.000Z",
    tokens: 0,
    undone: false,
    isUndo: false,
    number,
    ...more,
  }) as TraceEntry;

const shown = (trace: TraceEntry[]) => renderToStaticMarkup(<Thread trace={trace} said={[]} />);
const times = (html: string, words: string) => html.split(words).length - 1;

test("a request that made several changes is said once, its changes oldest first", () => {
  const request = "add a phone and a town";
  // As the log gives them: newest first, within one second.
  const trace = [
    entry(2, "Add field town", { request }),
    entry(1, "Add field phone", { request, tokens: 900 }),
  ];
  expect(threadLines(trace, []).map((l) => l.reply)).toEqual([
    "Done: Add field phone",
    "Done: Add field town",
  ]);
  const html = shown(trace);
  expect(times(html, request)).toBe(1);
  expect(html.indexOf(request)).toBeLessThan(html.indexOf("Add field phone"));
});

test("the same words asked of a model again, or after an undo, are said again", () => {
  const request = "make the title bigger";
  expect(
    times(
      shown([
        entry(2, "Larger title", { request, tokens: 800 }),
        entry(1, "Large title", { request, tokens: 700 }),
      ]),
      request,
    ),
  ).toBe(2);
  expect(
    times(
      shown([
        entry(3, "Large title", { request }),
        entry(2, "Undid: Large title", { isUndo: true, undoes: 1 }),
        entry(1, "Large title", { request, undone: true }),
      ]),
      request,
    ),
  ).toBe(2);
});

test("a composer with no speech controller of its own claims no reason for it", () => {
  expect(speechOff.why).toBeUndefined();
  expect(renderToStaticMarkup(<Ask making />)).not.toContain("data-speech-off");
});
