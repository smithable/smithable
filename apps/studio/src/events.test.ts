// Studio's event stream: a connection the browser gave up on is opened again (T5155).
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./api";

const CONNECTING = 0;
const OPEN = 1;
const CLOSED = 2;

/** Every stream the tab asked for, as the browser's own: an error answer closes it for good. */
class Stream extends EventTarget {
  static all: Stream[] = [];
  readyState = CONNECTING;
  close = vi.fn(() => {
    this.readyState = CLOSED;
  });
  constructor(readonly url: string) {
    super();
    Stream.all.push(this);
  }
  opens() {
    this.readyState = OPEN;
    this.dispatchEvent(new Event("open"));
  }
  lost() {
    this.readyState = CONNECTING;
    this.dispatchEvent(new Event("error"));
  }
  refused() {
    this.readyState = CLOSED;
    this.dispatchEvent(new Event("error"));
  }
}
const last = () => Stream.all.at(-1) as Stream;
const page = Object.assign(new EventTarget(), { hidden: false });
const look = (hidden: boolean) => {
  page.hidden = hidden;
  page.dispatchEvent(new Event("visibilitychange"));
};
let events: ReturnType<typeof vi.fn<(event: string, data: unknown) => void>>;
let stop: () => void;
const heard = (what: string) => events.mock.calls.filter(([event]) => event === what).length;

beforeEach(() => {
  vi.useFakeTimers();
  Stream.all = [];
  page.hidden = false;
  vi.stubGlobal("EventSource", Stream);
  vi.stubGlobal("document", page);
  events = vi.fn();
  stop = api.events(events);
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a stream answered with an error is opened again after a pause, and open is said once", () => {
  last().opens();
  last().lost();
  last().refused();
  expect(Stream.all).toHaveLength(1);
  vi.advanceTimersByTime(2_000);
  expect(Stream.all).toHaveLength(2);
  expect(heard("open")).toBe(1);
  last().opens();
  expect(heard("open")).toBe(2);
  last().dispatchEvent(new MessageEvent("changed", { data: '{"change":"a"}' }));
  expect(events).toHaveBeenLastCalledWith("changed", { change: "a" });
  vi.advanceTimersByTime(600_000);
  expect(Stream.all).toHaveLength(2);
});

test("the pause grows to half a minute, and starts short again once it was open", () => {
  for (const pause of [2_000, 4_000, 8_000, 16_000, 30_000, 30_000]) {
    const asked = Stream.all.length;
    last().refused();
    vi.advanceTimersByTime(pause - 1);
    expect(Stream.all).toHaveLength(asked);
    vi.advanceTimersByTime(1);
    expect(Stream.all).toHaveLength(asked + 1);
  }
  last().opens();
  last().refused();
  vi.advanceTimersByTime(2_000);
  expect(Stream.all).toHaveLength(8);
});

test("a lost connection is left to the browser", () => {
  last().opens();
  last().lost();
  vi.advanceTimersByTime(600_000);
  look(true);
  look(false);
  expect(Stream.all).toHaveLength(1);
  last().opens();
  expect(heard("open")).toBe(2);
});

test("a tab out of view asks for nothing until it is seen, and then at once", () => {
  look(true);
  last().refused();
  vi.advanceTimersByTime(600_000);
  expect(Stream.all).toHaveLength(1);
  look(false);
  expect(Stream.all).toHaveLength(2);
  // Seen again within a pause: one stream, not a second when the pause ends.
  last().refused();
  look(true);
  look(false);
  expect(Stream.all).toHaveLength(3);
  vi.advanceTimersByTime(600_000);
  expect(Stream.all).toHaveLength(3);
});

test("nothing is opened once the tab stopped listening", () => {
  last().refused();
  stop();
  vi.advanceTimersByTime(600_000);
  look(false);
  expect(Stream.all).toHaveLength(1);
  expect(last().close).toHaveBeenCalled();
});
