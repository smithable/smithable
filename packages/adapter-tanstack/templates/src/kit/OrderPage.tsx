// Smithable app kit: the order page (docs/design/orders.md §1, §3): what can be chosen, by
// section, each with + and its price; a bar with the count and the total; the customer's
// details; and the order's number once it is in, with its lines as they were stored. The prices
// shown before that are for choosing: the server reads them again when the order is placed.

import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { CircleMinus, Megaphone, Minus, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import type { z } from "zod";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { AiMarked, type PictureKind } from "./AiMark";
import { PageHeader } from "./AppShell";
import { useStepFocus } from "./focus";
import { moneyText } from "./format";
import { type Hours, hoursText } from "./hours";
import { ModelForm } from "./ModelForm";
import type { AppUi, ModelUi } from "./model";
import type { Once } from "./once";
import { useOpeningRefresh } from "./opening-refresh";
import { clockText, dateText, orderTime, shownZone, whenAt } from "./time-text";
import { w } from "./words";

/** One thing to choose, as the menu gives it. */
export interface Choice {
  id: number;
  name: string;
  /** In cents, as money is stored. */
  price: number;
  section?: string | null;
  description?: string | null;
  picture?: { src: string; alt: string; generated?: boolean; kind?: PictureKind } | null;
  available: boolean;
}

/** What the server says of the menu now. */
export interface Menu {
  choices: Choice[];
  /** Orders are taken now. */
  open: boolean;
  /** When they are next taken, while closed (an ISO time). */
  opens: string | null;
  /** When staff can override hours, refresh at a change and while the page is in use. */
  until?: string | null;
  /** The server time used for "today" and "tomorrow", also during hydration. */
  asOf?: string;
  note?: string | null;
  /** A decision of the staff holds now, for a time or without an end, and not the weekly hours. */
  byHand?: boolean;
  /** The earliest time an order may be wanted for (an ISO time), when the page holds one to it. */
  earliest?: string | null;
}

/** A line of the order as it was stored, its price for one. */
export interface PlacedLine {
  name: string;
  quantity: number;
  price: number;
}

/** What is chosen, by id, kept in the browser's tab: Back, Forward and a reload lose nothing. */
const basket = {
  key: () => `order:${window.location.pathname}`,
  read(): Record<number, number> {
    try {
      const kept: unknown = JSON.parse(sessionStorage.getItem(basket.key()) ?? "{}");
      return Object.fromEntries(
        Object.entries(kept ?? {}).filter(([id, q]) => Number(id) > 0 && Number.isInteger(q)),
      );
    } catch {
      return {};
    }
  },
  keep(chosen: Record<number, number>) {
    try {
      if (Object.keys(chosen).length) sessionStorage.setItem(basket.key(), JSON.stringify(chosen));
      else sessionStorage.removeItem(basket.key());
    } catch {
      // A browser that keeps nothing: the choices last as long as the page.
    }
  },
};

interface OrderPageProps<S extends z.ZodType> {
  title: string;
  menu: Menu;
  /** The sections in their order, each value with its label. */
  sections: [string, string][];
  app: AppUi;
  /** The order's form: the fields the customer fills. */
  ui: ModelUi;
  schema: S;
  /** The least and the most of one thing, as the lines' own field takes them. */
  least: number;
  most: number;
  /** The field that says when the order is wanted. */
  wanted?: string;
  /** When orders are taken, in the app's time zone. */
  hours?: Hours;
  /** Whose shop it is and where, for who comes for the order. */
  shop?: { name: string; address: string };
  place: (
    values: z.output<S>,
    lines: { id: number; quantity: number }[],
    once: Once,
  ) => Promise<{ number: unknown; lines: PlacedLine[]; pay?: string }>;
  /** Paid to be placed (payments.md §4.1): the button pays, and the provider's page follows. */
  pays?: boolean;
  /** Visitors order here: their browser may offer their own details (ModelForm). */
  ownDetails?: boolean;
}

export function OrderPage<S extends z.ZodType>(props: OrderPageProps<S>) {
  const { title, menu, sections, app, ui, schema, least, most, wanted, hours, shop } = props;
  const { place, pays, ownDetails } = props;
  const [chosen, setChosen] = useState<Record<number, number>>({});
  const [placed, setPlaced] = useState<{
    number: string;
    lines: PlacedLine[];
    /** When it is wanted, as the customer sent it. */
    at?: string | Date;
  }>();
  // The tab's basket is read once the page is in the browser: until then, its step is not known.
  const [read, setRead] = useState(false);
  const router = useRouter();
  useOpeningRefresh(placed ? undefined : menu.until, () => router.invalidate());
  // The details are a step in the browser's history, so Back leads to what was chosen.
  // `from` is the record a link came from, chosen as the page opens.
  const search: { step?: string; from?: number } = useSearch({ strict: false });
  const navigate = useNavigate();
  // Only the step changes: what stands beside the order keeps its own place in the address.
  const goTo = (step?: "details") =>
    navigate({ to: ".", search: ((now: object) => ({ ...now, step })) as never, replace: !step });
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the page opens
  useEffect(() => {
    const kept = basket.read();
    // Only what the page offers now; anything else is passed over without a word.
    const asked = menu.open
      ? menu.choices.find((c) => c.id === search.from && c.available)
      : undefined;
    if (asked && !kept[asked.id]) {
      kept[asked.id] = least;
      basket.keep(kept);
    }
    setChosen(kept);
    setRead(true);
    // Taken once: taken away again, a reload must not bring it back.
    if (search.from !== undefined)
      void navigate({
        to: ".",
        search: ((now: object) => ({ ...now, from: undefined })) as never,
        replace: true,
      });
  }, []);
  const choose = (next: Record<number, number>) => {
    basket.keep(next);
    setChosen(next);
  };
  const money = (n: number) => moneyText(n, app.currency);
  const lines = menu.choices.flatMap((c): [Choice, number][] => {
    const q = c.available ? Math.min(most, chosen[c.id] ?? 0) : 0;
    return q >= least ? [[c, q]] : [];
  });
  // Still the details when the last thing chosen has just sold out: the form says so.
  const step = search.step === "details" && Object.keys(chosen).length ? "details" : "choose";
  const root = useStepFocus(
    placed ? "placed" : read ? step : undefined,
    !placed && step === "details" ? "h2" : "h1",
  );
  const count = lines.reduce((sum, [, q]) => sum + q, 0);
  const total = lines.reduce((sum, [c, q]) => sum + c.price * q, 0);
  const change = (id: number, by: 1 | -1) => {
    const { [id]: now = 0, ...rest } = chosen;
    // The first one is the least that can be ordered, and one fewer than that is none.
    const next = by > 0 ? Math.min(most, Math.max(least, now + 1)) : now - 1;
    choose(next < least ? rest : { ...rest, [id]: next });
  };
  const day = (at: string | Date) =>
    dateText(whenAt(at, app.timeZone), { weekday: "short", time: true });
  // The hours are the shop's clock: not beside a field that takes the person's own.
  const open =
    hours && !menu.byHand && shownZone(app.timeZone) === app.timeZone ? hoursText(hours) : "";
  const wish = ui.fields.find((f) => f.name === wanted);
  const form = {
    ...ui,
    fields: ui.fields.map((f) =>
      f === wish
        ? {
            ...f,
            earliest: menu.earliest ?? undefined,
            help: [f.help, open && w.orderHours(open)].filter(Boolean).join(" ") || undefined,
            hint: menu.earliest ? w.orderEarliest(day(menu.earliest)) : undefined,
          }
        : f,
    ),
  };
  const opens = menu.opens
    ? menu.asOf
      ? orderTime(menu.opens, menu.asOf, app.timeZone)
      : (({ weekday, hour, minute }) => `${w.weekdays[weekday]} ${clockText(hour, minute)}`)(
          whenAt(menu.opens, app.timeZone),
        )
    : undefined;

  if (placed)
    return (
      <div ref={root} data-kit="order-placed" className="mx-auto max-w-xl space-y-4 p-5">
        <PageHeader title={w.orderPlaced(placed.number)} />
        <Card>
          <ul className="divide-y divide-divider">
            {placed.lines.map((line, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the lines of a placed order never change
              <li key={i} className="flex justify-between gap-3 p-3">
                <span>
                  {line.quantity} × {line.name}
                </span>
                <span>{money(line.price * line.quantity)}</span>
              </li>
            ))}
            <li className="flex justify-between gap-3 p-3 font-semibold">
              <span>{w.orderTotal}</span>
              <span>
                {money(placed.lines.reduce((s, line) => s + line.price * line.quantity, 0))}
              </span>
            </li>
          </ul>
        </Card>
        {(placed.at || shop) && (
          <Card>
            <dl data-part="pickup" className="divide-y divide-divider">
              {placed.at && (
                <div className="flex justify-between gap-3 p-3">
                  <dt>{wish?.label}</dt>
                  <dd className="text-right font-semibold">{day(placed.at)}</dd>
                </div>
              )}
              {shop && (
                <div className="flex justify-between gap-3 p-3">
                  <dt>{shop.name}</dt>
                  <dd className="text-right whitespace-pre-line wrap-anywhere">{shop.address}</dd>
                </div>
              )}
            </dl>
          </Card>
        )}
      </div>
    );

  const grouped = [
    ...sections.map(
      ([value, label]) => [label, menu.choices.filter((c) => c.section === value)] as const,
    ),
    ["", menu.choices.filter((c) => !sections.some(([value]) => value === c.section))] as const,
  ].filter(([, cs]) => cs.length);
  return (
    <div ref={root} data-kit="order">
      <div className="mx-auto max-w-2xl pb-5">
        <PageHeader title={title} />
        {menu.until === undefined
          ? !menu.open && (
              <p role="status" className="mx-5 rounded-md border bg-muted p-3 text-sm">
                {w.orderClosed(opens)}
              </p>
            )
          : (!menu.open || menu.note) && (
              <div
                role="status"
                className={`mx-5 flex gap-3 rounded-md border p-4 ${menu.open ? "bg-card text-card-foreground" : "border-foreground bg-foreground text-background"}`}
              >
                {menu.open ? (
                  <Megaphone aria-hidden className="size-7 shrink-0 text-primary" />
                ) : (
                  <CircleMinus aria-hidden className="size-7 shrink-0" />
                )}
                <div className="min-w-0 wrap-anywhere">
                  <strong className={menu.open ? "text-sm" : "text-lg"}>
                    {menu.open ? w.orderMessage(app.name) : w.orderClosedForOrders}
                  </strong>
                  {!menu.open && opens && <p className="text-sm">{w.orderReopens(opens)}</p>}
                  {menu.note && (
                    <p
                      className={
                        menu.open
                          ? "whitespace-pre-wrap"
                          : "mt-2 border-t border-current/35 pt-2 whitespace-pre-wrap"
                      }
                    >
                      {menu.note}
                    </p>
                  )}
                  {!menu.open && step === "details" && (
                    <p className="mt-2 text-sm">{w.orderKept}</p>
                  )}
                </div>
              </div>
            )}
        {step === "details" ? (
          <div className="space-y-3 p-5">
            <h2 className="text-lg">{w.orderDetails}</h2>
            <ModelForm
              ui={form}
              hold={!menu.open}
              app={app}
              schema={schema}
              submitLabel={pays ? w.payAmount(money(total)) : w.orderPlace}
              ownDetails={ownDetails}
              onCancel={() => goTo()}
              onSubmit={async (values, once) => {
                if (!lines.length) throw new Error(w.orderEmpty);
                // Refused, the form says why, at the field when it is one's (refusal.ts).
                const made = await place(
                  values,
                  lines.map(([c, quantity]) => ({ id: c.id, quantity })),
                  once,
                ).catch((error) => {
                  // Refused: what can be chosen and the earliest time may be others by now. Not for
                  // an answer lost on the way: sent again it must be the same order (once.ts).
                  if (!(error instanceof TypeError)) void router.invalidate();
                  throw error;
                });
                basket.keep({});
                if (made.pay) {
                  window.location.assign(made.pay);
                  return;
                }
                setChosen({});
                const at = wanted && (values as Record<string, string | Date | null>)[wanted];
                setPlaced({ number: String(made.number), lines: made.lines, at: at || undefined });
              }}
            />
          </div>
        ) : (
          grouped.map(([label, choices]) => (
            <section key={label || "more"} aria-label={label || undefined} className="px-5 pt-5">
              {label && <h2 className="mb-2 text-lg">{label}</h2>}
              <Card>
                <ul className="divide-y divide-divider">
                  {choices.map((c) => (
                    <li key={c.id} data-part="choice" className="flex items-center gap-3 p-3">
                      {c.picture && (
                        <AiMarked
                          generated={c.picture.generated}
                          kind={c.picture.kind}
                          tiny
                          className="shrink-0"
                        >
                          <img
                            data-photo="full"
                            src={c.picture.src}
                            alt={c.picture.alt}
                            className="size-16 shrink-0 [--photo-radius:var(--radius-md)] object-cover"
                          />
                        </AiMarked>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="font-medium">{c.name}</p>
                        {c.description && (
                          <p className="line-clamp-2 text-sm text-muted-foreground">
                            {c.description}
                          </p>
                        )}
                        <p className="text-sm">{money(c.price)}</p>
                      </div>
                      {!c.available ? (
                        <span className="text-sm text-muted-foreground">{w.soldOut}</span>
                      ) : (
                        <div className="flex items-center gap-2">
                          {chosen[c.id] ? (
                            <>
                              <Button
                                variant="outline"
                                size="icon"
                                aria-label={w.orderRemove(c.name)}
                                onClick={() => change(c.id, -1)}
                              >
                                <Minus aria-hidden />
                              </Button>
                              <span className="w-5 text-center tabular-nums">{chosen[c.id]}</span>
                            </>
                          ) : null}
                          <Button
                            size="icon"
                            aria-label={w.addOne(c.name)}
                            disabled={!menu.open || (chosen[c.id] ?? 0) >= most}
                            onClick={() => change(c.id, 1)}
                          >
                            <Plus aria-hidden />
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))
        )}
      </div>
      {step === "choose" && (
        <div
          data-kit="order-total"
          className="sticky bottom-0 z-20 border-t bg-background/95 p-3 backdrop-blur"
        >
          <div className="mx-auto flex max-w-2xl items-center justify-between gap-3">
            <span aria-live="polite">{count ? w.orderBar(count, money(total)) : w.orderEmpty}</span>
            <Button disabled={!count || !menu.open} onClick={() => goTo("details")}>
              {w.orderSend}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
