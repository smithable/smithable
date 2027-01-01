import { afterEach, beforeEach, expect, test, vi } from "vitest";

// The kit's picker of free times, drawn with its own state: an effect runs again when what it
// depends on changes, and each look at the page draws it anew.
type Props = Record<string, unknown>;
type Element = { type: unknown; props: Props; key?: unknown };
type Drawn = { type: string; props: Props };
type Held = { deps?: unknown[]; stop?: unknown };
const hooks = vi.hoisted(() => ({ values: new Map<string, unknown>(), at: "", cursor: 0 }));
const told = vi.hoisted(() => vi.fn<(text: string) => void>());
vi.mock("../templates/src/kit/announce", () => ({ announce: told }));

vi.mock("react", () => {
  function useState(initial?: unknown) {
    const at = `${hooks.at}#${hooks.cursor++}`;
    if (!hooks.values.has(at))
      hooks.values.set(at, typeof initial === "function" ? initial() : initial);
    return [
      hooks.values.get(at),
      (next: unknown) =>
        hooks.values.set(at, typeof next === "function" ? next(hooks.values.get(at)) : next),
    ];
  }
  const useRef = (initial: unknown) => useState(() => ({ current: initial }))[0];
  return {
    useState,
    useRef,
    useSyncExternalStore: (_: unknown, now: () => unknown) => now(),
    useLayoutEffect: () => {},
    useEffectEvent: (effect: unknown) => effect,
    useImperativeHandle: () => {},
    useId: () => `${hooks.at}#${hooks.cursor++}`,
    useEffect: (effect: () => unknown, deps: unknown[] = []) => {
      const held = (useRef({}) as { current: Held }).current;
      if (held.deps?.every((d, i) => Object.is(d, deps[i]))) return;
      if (typeof held.stop === "function") held.stop();
      held.deps = deps;
      held.stop = effect();
    },
  };
});
const element = (type: unknown, props: Props, key?: unknown) => ({ type, props, key });
vi.mock("react/jsx-runtime", () => ({ jsx: element, jsxs: element, Fragment: "fragment" }));
vi.mock("react/jsx-dev-runtime", () => ({ jsxDEV: element, Fragment: "fragment" }));
vi.mock("react-dom", () => ({ flushSync: (change: () => unknown) => change() }));
vi.mock("lucide-react", () =>
  Object.fromEntries(
    "Calculator ChevronDown ChevronLeft ChevronRight CircleAlert ImageIcon X"
      .split(" ")
      .map((name) => [name, "i"]),
  ),
);
vi.mock("@tanstack/react-router", () => ({ useBlocker: () => ({ status: "idle" }) }));
vi.mock("#/components/ui/button", () => ({ Button: "button" }));
vi.mock("#/components/ui/card", () => ({ Card: "section" }));
vi.mock("#/components/ui/input", () => ({
  Checkbox: "input",
  Input: "input",
  Label: "label",
  NativeSelect: "select",
  Textarea: "textarea",
  fieldClassName: "",
}));
vi.mock("#/lib/utils", () => ({ cn: () => "" }));

function draw(node: unknown, at = "page"): Drawn[] {
  if (Array.isArray(node))
    return node.flatMap((child, i) => draw(child, `${at}/${(child as Element | null)?.key ?? i}`));
  if (!node || typeof node !== "object") return [];
  const { type, props } = node as Element;
  if (typeof type !== "function")
    return [{ type: String(type), props }, ...draw(props.children, `${at}/${String(type)}`)];
  hooks.at = at;
  hooks.cursor = 0;
  return draw(type(props), `${at}/${type.name}`);
}
/** What stands under a node, as it reads. */
const text = (node: unknown): string => {
  if (Array.isArray(node)) return node.map(text).join("");
  if (typeof node === "object" && node) return text((node as Element).props?.children);
  return typeof node === "string" || typeof node === "number" ? String(node) : "";
};

// The kit's files, as the generated apps get them (paths the build does not follow).
const slotsPath: string = "../templates/src/kit/Slots.tsx";
const formPath: string = "../templates/src/kit/ModelForm.tsx";
type Asked = { resource: number | null; length: number; date: string; first?: boolean };
type Load = (options: { data: Asked }) => Promise<unknown>;
const { bindSlots } = (await import(slotsPath)) as {
  bindSlots(load: Load, keys: { resource: string; length: string; minutes?: number }): unknown;
};

/** The server: 09:00 and 10:00 are free every day, but for what somebody has taken since. */
const taken = new Set<string>();
const load = vi.fn(async ({ data }: { data: Asked }) => ({
  date: data.date,
  times: ["09:00", "10:00"]
    .map((clock) => `${data.date}T${clock}:00.000Z`)
    .filter((at) => !taken.has(at))
    .map((at) => ({ at, resource: 1 })),
}));

/** What a look at the page shows: the days of the strip, the chosen day and the times. */
function seen(page: () => Drawn[]) {
  const buttons = page().filter((d) => d.type === "button");
  const days = buttons.filter(
    (d) => d.props["aria-pressed"] !== undefined && d.props["data-part"] !== "time",
  );
  const times = buttons.filter((d) => d.props["data-part"] === "time");
  const names = (of: Drawn[]) => of.map((d) => text(d.props.children));
  const pressed = (of: Drawn[]) => names(of.filter((d) => d.props["aria-pressed"]));
  return {
    days: names(days),
    day: pressed(days),
    times: names(times),
    time: pressed(times),
    button: (name: string) => {
      const found = buttons.find((d) => text(d.props.children) === name);
      if (!found) throw new Error(`no button ${name}`);
      return { disabled: Boolean(found.props.disabled), press: found.props.onClick as () => void };
    },
  };
}

/** The picker alone, in a form whose other fields and value a test sets. */
function picker(value = "") {
  const form = { value, values: {} as Record<string, string> };
  const Picker = bindSlots(load, { resource: "barberId", length: "serviceId" });
  const page = () =>
    draw(
      element(Picker, {
        id: "startsAt",
        name: "startsAt",
        value: form.value,
        values: form.values,
        timeZone: "UTC",
        onChange: (next: string) => {
          form.value = next;
        },
      }),
    );
  return { form, page, look: () => seen(page) };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-10-05T08:00:00Z") }); // a Monday
});
afterEach(() => {
  hooks.values.clear();
  taken.clear();
  load.mockClear();
  told.mockClear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a time given 90 days ahead keeps its day when the length is chosen after it", async () => {
  const { form, page, look } = picker("2027-01-03T09:00");
  expect(text(page().map((d) => element(d.type, d.props)))).toContain("Choose what to book first.");
  form.values = { serviceId: "1" };
  look();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  expect(load.mock.lastCall?.[0].data).toMatchObject({ date: "2027-01-03", first: false });
  const { days, day, time } = look();
  expect(day).toEqual(["Sun 3 Jan"]);
  expect(time).toEqual(["09:00"]);
  // The two weeks that hold it, counted from today's: day 85 to 98.
  expect([days.length, days[0], days.at(-1)]).toEqual([14, "Mon 28 Dec", "Sun 10 Jan"]);

  // Another length keeps it too.
  form.values = { serviceId: "2" };
  look();
  await vi.waitFor(() => expect(look().time).toEqual(["09:00"]));
  expect(look().day).toEqual(["Sun 3 Jan"]);
});

test("Next shows day 15 to 28 and the times of the same weekday, Previous goes back to today", async () => {
  const { form, look } = picker();
  form.values = { serviceId: "1" };
  look();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  expect(load.mock.lastCall?.[0].data).toMatchObject({ date: "2026-10-05" });
  expect([look().days[0], look().days.at(-1)]).toEqual(["Mon 5 Oct", "Sun 18 Oct"]);
  expect(look().button("Previous").disabled).toBe(true);

  look().button("Next").press();
  const next = look();
  expect([next.days.length, next.days[0], next.days.at(-1)]).toEqual([
    14,
    "Mon 19 Oct",
    "Sun 1 Nov",
  ]);
  expect(next.day).toEqual(["Mon 19 Oct"]);
  expect(load.mock.lastCall?.[0].data).toMatchObject({ date: "2026-10-19", first: false });

  expect(next.button("Previous").disabled).toBe(false);
  next.button("Previous").press();
  expect(look().day).toEqual(["Mon 5 Oct"]);
  expect(look().button("Previous").disabled).toBe(true);
});

test("a past booking opens on its own two weeks, and Previous goes no further back", async () => {
  const { form, look } = picker("2026-09-30T09:15");
  form.values = { serviceId: "1" };
  look();
  await vi.waitFor(() => expect(look().time).toEqual(["09:15"]));
  expect(look().days[0]).toBe("Mon 21 Sep");
  expect(look().day).toEqual(["Wed 30 Sep"]);
  expect(look().button("Previous").disabled).toBe(true);
  look().button("Next").press();
  expect(look().days[0]).toBe("Mon 5 Oct");
  expect(look().button("Previous").disabled).toBe(false);
});

/** A booking's form, whose save the server answers as a test says. */
async function form(onSubmit: () => Promise<void>, asks?: () => Promise<string>) {
  const { ModelForm } = (await import(formPath)) as { ModelForm: unknown };
  vi.stubGlobal("document", { cookie: "", getElementById: () => null });
  const startsAt = {
    name: "startsAt",
    label: "Starts at",
    kind: "datetime",
    input: bindSlots(load, { resource: "barberId", length: "minutes", minutes: 30 }),
  };
  const page = () =>
    draw(
      element(ModelForm, {
        ui: { model: "Visit", label: "Visit", titleField: "startsAt", fields: [startsAt], asks },
        app: { timeZone: "UTC" },
        schema: { safeParse: (data: unknown) => ({ success: true, data }) },
        submitLabel: "Save",
        onSubmit,
      }),
    );
  return {
    look: () => seen(page),
    confirm: () => {
      const found = page().find(
        (d) => d.type === "button" && text(d.props.children) === "Save" && d.props.onClick,
      );
      if (!found) throw new Error("nothing to confirm");
      (found.props.onClick as () => void)();
    },
    alerts: () =>
      page()
        .filter((d) => d.props.role === "alert")
        .map((d) => text(d.props.children)),
    submit: async () => {
      const [sent] = page().filter((d) => d.type === "form");
      if (!sent) throw new Error("no form");
      await (sent.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault() {} });
    },
  };
}

test("a time somebody else has just taken is no longer offered once the save is refused", async () => {
  const { look, alerts, submit } = await form(async () => {
    taken.add("2026-10-05T09:00:00.000Z");
    throw new Error("not-free:2026-10-05T10:00:00.000Z");
  });
  look();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  look().button("09:00").press();
  expect(look().time).toEqual(["09:00"]);
  const asked = load.mock.calls.length;
  await submit();
  expect(alerts()).toEqual(["That time is not free. Free that day: 10:00."]);
  await vi.waitFor(() => expect(look().times).toEqual(["10:00"]));
  expect(load).toHaveBeenCalledTimes(asked + 1);
  expect(look().day).toEqual(["Mon 5 Oct"]);

  // A second refusal in the same words looks again too.
  look().button("10:00").press();
  await submit();
  look();
  expect(load).toHaveBeenCalledTimes(asked + 2);
});

test("a time chosen while the save of another ran stays, and the one refused goes", async () => {
  let refuse = () => {};
  const { look, submit } = await form(
    () =>
      new Promise((_, reject) => {
        refuse = () => {
          taken.add("2026-10-05T09:00:00.000Z");
          reject(new Error("not-free:2026-10-05T10:00:00.000Z"));
        };
      }),
  );
  look();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  look().button("09:00").press();
  // The day found is read once more by itself.
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  const saved = submit();
  look().button("10:00").press();
  look();
  refuse();
  await saved;
  await vi.waitFor(() => expect(look().times).toEqual(["10:00"]));
  expect(look().time).toEqual(["10:00"]);
});

test("a time chosen while the form asked is not taken for the one confirmed and refused", async () => {
  let answer = () => {};
  const { look, submit, confirm } = await form(
    async () => {
      // 10:00 goes from the server's list too: it shows only as the time still chosen.
      taken.add("2026-10-05T09:00:00.000Z").add("2026-10-05T10:00:00.000Z");
      throw new Error("not-free:2026-10-05T10:00:00.000Z");
    },
    () => new Promise((resolve) => (answer = () => resolve("Sure?"))),
  );
  look();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  look().button("09:00").press();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  const asked = submit();
  look().button("10:00").press();
  look();
  answer();
  await asked;
  confirm();
  await vi.waitFor(() => expect(look().times).toEqual(["10:00"]));
  expect(look().time).toEqual(["10:00"]);
});

test("a save refused for something else keeps the time chosen", async () => {
  const { look, submit } = await form(async () => {
    taken.add("2026-10-05T09:00:00.000Z");
    throw new Error("taken:email");
  });
  look();
  await vi.waitFor(() => expect(look().times).toEqual(["09:00", "10:00"]));
  look().button("09:00").press();
  await submit();
  look();
  await vi.waitFor(() => expect(look().time).toEqual(["09:00"]));
});

const words = () => told.mock.calls.map(([text]) => text);
const settled = async (look: () => unknown, count: number) =>
  vi.waitFor(() => {
    look();
    expect(told.mock.calls).toHaveLength(count);
  });

test("a day already chosen tells that it looks, and then what it found", async () => {
  const { form, look } = picker("2026-10-07T09:00");
  form.values = { serviceId: "1" };
  look();
  await settled(look, 2);
  expect(words()).toEqual(["Looking for free times…", "2 free times."]);
});

test("with no day chosen the two looks of the first are told as one", async () => {
  const { form, look } = picker();
  form.values = { serviceId: "1" };
  look();
  await settled(look, 2);
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(words()).toEqual(["Looking for free times…", "2 free times."]);
});

test("a day with none free is told so", async () => {
  taken.add("2026-10-07T09:00:00.000Z").add("2026-10-07T10:00:00.000Z");
  const { form, look } = picker("2026-10-07T11:00");
  form.values = { serviceId: "1" };
  look();
  await settled(look, 2);
  expect(words()).toEqual(["Looking for free times…", "No free times this day."]);
});

test("a look that failed tells no count, and the next one is told", async () => {
  load.mockRejectedValueOnce(new Error("offline"));
  const { form, look } = picker();
  form.values = { serviceId: "1" };
  look();
  await vi.waitFor(() => expect(() => look().button("Look again")).not.toThrow());
  expect(words()).toEqual(["Looking for free times…"]);
  look().button("Look again").press();
  await settled(look, 3);
  expect(words().slice(1)).toEqual(["Looking for free times…", "2 free times."]);
});

test("the strip scrolls sideways to a chosen day that is out of sight", async () => {
  const { form, page } = picker("2026-10-17T09:00");
  form.values = { serviceId: "1" };
  const [chosen, ...others] = page().filter((d) => d.props.ref);
  expect([text(chosen?.props.children), others.length]).toEqual(["Sat 17 Oct", 0]);
  /** A phone's strip, 300 wide, and a day 80 wide at `left`. */
  const at = (left: number) => {
    const strip = {
      scrollLeft: 0,
      getBoundingClientRect: () => ({ left: 0, right: 300, width: 300 }),
    };
    const reveal = chosen?.props.ref as (day: unknown) => void;
    reveal({
      parentElement: strip,
      getBoundingClientRect: () => ({ left, right: left + 80, width: 80 }),
    });
    return strip.scrollLeft;
  };
  expect(at(900)).toBe(790); // In the middle of the strip.
  expect(at(100)).toBe(0); // In sight: left where it is.
});

/** A strip 1400 long with its chosen day 80 wide, `at` from its start, and what moves it later. */
function drawnStrip(width: number, at: number) {
  let resized = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(on: () => void) {
        resized = on;
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const fonts = new EventTarget();
  vi.stubGlobal("document", { cookie: "", fonts });
  const { form, page } = picker("2026-10-17T09:00");
  form.values = { serviceId: "1" };
  const ref = page().find((d) => d.props.ref)?.props.ref as (day: unknown) => () => void;
  const day = { at };
  const strip = Object.assign(new EventTarget(), {
    scrollLeft: 0,
    scrollWidth: 1400,
    clientWidth: width,
    getBoundingClientRect: () => ({ left: 0, right: strip.clientWidth, width: strip.clientWidth }),
  });
  /** What moves the strip, and the browser's word of it after, whoever moved it. */
  const moving = (move: () => void) => {
    const before = strip.scrollLeft;
    move();
    if (strip.scrollLeft !== before) strip.dispatchEvent(new Event("scroll"));
  };
  /** The day button at `day.at` is drawn as the chosen one. */
  const choose = (day: { at: number }) => {
    let stop = () => {};
    moving(() => {
      stop = ref({
        parentElement: strip,
        getBoundingClientRect: () => {
          const left = day.at - strip.scrollLeft;
          return { left, right: left + 80, width: 80 };
        },
      });
    });
    return stop;
  };
  const stop = choose(day);
  return {
    strip,
    day,
    stop,
    disconnect,
    choose,
    /** The person scrolls the strip. */
    scroll: (to: number) =>
      moving(() => {
        strip.scrollLeft = to;
      }),
    /** The browser keeps a strip that widens within its end; it tells of that before or after. */
    resize: (to: number, told: "before" | "after" = "after") => {
      const keep = () => {
        strip.clientWidth = to;
        strip.scrollLeft = Math.min(strip.scrollLeft, strip.scrollWidth - to);
      };
      if (told === "before") {
        moving(keep);
        moving(resized);
      } else
        moving(() => {
          keep();
          resized();
        });
    },
    /** Its labels make it longer or shorter, with no resize: the browser keeps it within its end. */
    length: (to: number) =>
      moving(() => {
        strip.scrollWidth = to;
        strip.scrollLeft = Math.min(strip.scrollLeft, to - strip.clientWidth);
      }),
    fontsLoaded: () => moving(() => fonts.dispatchEvent(new Event("loadingdone"))),
  };
}

test("a strip that narrows later scrolls to the chosen day again", () => {
  const { strip, resize, stop, disconnect } = drawnStrip(900, 500);
  expect(strip.scrollLeft).toBe(0);
  resize(300);
  expect(strip.scrollLeft).toBe(390);
  // Wide again, where the browser moves it back to its end, and narrow once more.
  for (const told of ["after", "before"] as const) {
    resize(1300, told);
    expect(strip.scrollLeft).toBe(100);
    resize(300, told);
    expect(strip.scrollLeft).toBe(390);
  }
  stop();
  expect(disconnect).toHaveBeenCalledOnce();
});

test("labels that grow when a web font has loaded leave the chosen day in sight (T6141)", () => {
  const { strip, day, fontsLoaded, stop } = drawnStrip(300, 200);
  expect(strip.scrollLeft).toBe(0);
  day.at = 260;
  fontsLoaded();
  expect(strip.scrollLeft).toBe(150);
  // A second face that comes later too, until the strip is gone.
  day.at = 420;
  fontsLoaded();
  expect(strip.scrollLeft).toBe(310);
  stop();
  day.at = 700;
  fontsLoaded();
  expect(strip.scrollLeft).toBe(310);
});

test("a strip the person has scrolled is never moved again (T6141)", () => {
  const { strip, day, scroll, fontsLoaded, resize } = drawnStrip(300, 200);
  scroll(600);
  day.at = 260;
  fontsLoaded();
  expect(strip.scrollLeft).toBe(600);
  resize(280);
  expect(strip.scrollLeft).toBe(600);
});

test("a scroll of the person's counts though the strip then widens past it (T6141)", () => {
  const { strip, scroll, resize } = drawnStrip(300, 500);
  expect(strip.scrollLeft).toBe(390);
  scroll(600);
  // To its end, where the strip would be had they not scrolled it.
  resize(1300);
  expect(strip.scrollLeft).toBe(100);
  resize(300);
  expect(strip.scrollLeft).toBe(100);
});

test("a strip the browser moved to its end shows the chosen day again once it is longer (T5624)", () => {
  const { strip, scroll, length, fontsLoaded } = drawnStrip(300, 500);
  expect(strip.scrollLeft).toBe(390);
  length(400);
  expect(strip.scrollLeft).toBe(100);
  length(1400);
  expect(strip.scrollLeft).toBe(100);
  fontsLoaded();
  expect(strip.scrollLeft).toBe(390);
  // From that end too, a scroll of the person's own counts.
  length(400);
  scroll(50);
  length(1400);
  fontsLoaded();
  expect(strip.scrollLeft).toBe(50);
});

test("another day chosen after the person has scrolled the strip is shown, and kept so (T6141)", () => {
  const { strip, scroll, resize, stop, choose } = drawnStrip(300, 500);
  const added = vi.spyOn(strip, "addEventListener");
  scroll(600);
  stop();
  const other = { at: 860 };
  const gone = choose(other);
  expect(strip.scrollLeft).toBe(750);
  // The scroll before it was for the day before: this one is shown again when the strip narrows.
  resize(1300);
  expect(strip.scrollLeft).toBe(100);
  resize(300);
  expect(strip.scrollLeft).toBe(750);
  // Neither day leaves a listener behind.
  gone();
  expect(added).toHaveBeenCalledOnce();
  const signal = (added.mock.calls[0]?.[2] as AddEventListenerOptions | undefined)?.signal;
  expect(signal?.aborted).toBe(true);
});
