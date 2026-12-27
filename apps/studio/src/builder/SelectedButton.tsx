import { humanize, partSections, SECTION_LOOKS } from "@smithable/core";
import {
  type CSSProperties,
  type RefObject,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type { Spec } from "../engine";
import type { Selection } from "../preview";
import { OverlayPositionControl, useOverlayPosition } from "../StudioOverlay";
import { Button, Select, Tabs, useMedia, WindowCloseButton } from "../ui";
import type { Run } from "./ChangeForms";
import { type DraftClose, useDraftClose } from "./draft-close";
import { SectionChoice } from "./Look";

export function selectedButton(selection: Selection | undefined, spec: Spec) {
  if (!selection || !spec.ir) return;
  const picked = /^text:pages\.([^.]+)\.([^.]+)\.(button|secondButton)$/.exec(selection.concept);
  if (!picked) return;
  const [, pageId, sectionName, key] = picked;
  const page = spec.ir.pages.find((item) => item.id === pageId);
  const hero = page?.sections.find((section) => section.kind === "hero");
  if (!page || hero?.name !== sectionName || hero.kind !== "hero") return;
  const second = key === "secondButton";
  const to = second ? hero.secondButton : hero.button;
  const part = second ? hero.secondButtonSection : hero.buttonSection;
  const label =
    (typeof selection.label === "string" && selection.label.trim()) ||
    (second ? "Second button" : "Button");
  const target = to ? (part ? `${to}#${part}` : to) : "none";
  return {
    label,
    page: pageId,
    section: sectionName,
    key,
    target,
    // Each page, then the parts of it the button can lead to ("page#section").
    destinations: spec.ir.pages.flatMap((to): [string, string][] => {
      const title = spec.content?.pages[to.id]?.title ?? humanize(to.id);
      return [
        [to.id, title],
        ...partSections(to)
          // Not the footer, nor the hero the button sits in unless the spec already names it.
          .filter(
            (s) =>
              s.kind !== "footer" &&
              !(to.id === pageId && s.kind === "hero" && target !== `${pageId}#${s.name}`),
          )
          .map((s): [string, string] => [
            `${to.id}#${s.name}`,
            `${title}: ${spec.content?.pages[to.id]?.sections?.[s.name]?.title ?? humanize(s.name)}`,
          ]),
      ];
    }),
    // Destinations a visitor who presses the button here would be sent to sign in by.
    closed: spec.auth?.public.pages.includes(pageId)
      ? spec.ir.pages.map(({ id }) => id).filter((id) => !spec.auth?.public.pages.includes(id))
      : [],
    layout: spec.ux?.pages[pageId]?.looks?.[sectionName]?.layout,
  };
}

export function SelectedButton({
  button,
  run,
  close,
  closeFromStudio,
  host,
  position,
  reveal,
}: {
  button: NonNullable<ReturnType<typeof selectedButton>>;
  run: Run;
  close: () => void;
  closeFromStudio: RefObject<DraftClose | undefined>;
  host?: HTMLDivElement | null;
  position?: CSSProperties;
  reveal: (sheetTop: number) => void;
}) {
  const [tab, setTab] = useState<"look" | "text" | "behavior">("look");
  const [layout, setLayout] = useState<string>();
  const [text, setText] = useState(button.label);
  const [target, setTarget] = useState(button.target);
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const heading = useId();
  const control = useId();
  const panel = useRef<HTMLDivElement>(null);
  const narrow = useMedia("(max-width: 1023px)");
  const standalone = host === undefined;
  const movement = useOverlayPosition("selection", panel, standalone && !narrow);
  useLayoutEffect(() => {
    const sheet = panel.current;
    if (!narrow || !standalone || !sheet) return;
    const align = () => reveal(sheet.getBoundingClientRect().top);
    align();
    const observer = new ResizeObserver(align);
    observer.observe(sheet);
    window.addEventListener("resize", align);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [narrow, standalone, reveal]);
  const layouts = SECTION_LOOKS.hero?.layout;
  const layoutChanged = layout !== undefined && layout !== String(button.layout ?? "inherit");
  const textChanged = text !== button.label;
  const targetChanged = target !== button.target;
  const { requestClose, confirmation } = useDraftClose(
    closeFromStudio,
    close,
    layoutChanged || textChanged || targetChanged,
    writing,
  );
  const meaningful =
    tab === "look"
      ? layoutChanged
      : tab === "text"
        ? Boolean(text.trim() && text.trim() !== button.label)
        : targetChanged;
  if (host === null) return null;
  const form = (
    <form
      aria-labelledby={heading}
      aria-busy={saving}
      className="space-y-3 p-3"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
      }}
      onSubmit={async (event) => {
        event.preventDefault();
        if (!meaningful || writing.current) return;
        writing.current = true;
        setSaving(true);
        try {
          const ok =
            tab === "look"
              ? await run("setSectionLook", {
                  page: button.page,
                  section: button.section,
                  key: "layout",
                  value: layout,
                })
              : tab === "text"
                ? await run("setText", {
                    path: ["pages", button.page, button.section, button.key],
                    text: text.trim(),
                  })
                : await run("setHeroButtons", {
                    page: button.page,
                    [button.key]: target.split("#")[0],
                    ...(target.includes("#")
                      ? { [`${button.key}Section`]: target.split("#")[1] }
                      : {}),
                  });
          if (
            ok &&
            (tab === "look" || !layoutChanged) &&
            (tab === "text" || !textChanged) &&
            (tab === "behavior" || !targetChanged)
          )
            close();
        } finally {
          writing.current = false;
          setSaving(false);
        }
      }}
    >
      {standalone ? (
        <header className="sticky top-0 z-10 -mx-3 -mt-3 rounded-t-2xl bg-panel px-3 pt-2 lg:static lg:mx-0 lg:mt-0 lg:p-0">
          {narrow && (
            <div aria-hidden="true" className="mx-auto mb-1 h-1 w-9 rounded-full bg-line-strong" />
          )}
          <div className="flex items-center gap-1">
            <h2 id={heading} className="min-w-0 flex-1 text-sm font-semibold">
              {button.label}
            </h2>
            {!narrow && <OverlayPositionControl label="selection" movement={movement} />}
            <WindowCloseButton
              label="Close selection"
              disabled={saving}
              onClose={() => requestClose()}
            />
          </div>
        </header>
      ) : (
        <h2 id={heading} className="text-sm font-semibold">
          {button.label}
        </h2>
      )}
      {saving && <p role="status">Saving button…</p>}
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        <Tabs
          tabs={[
            ["look", "Look"],
            ["text", "Text"],
            ["behavior", "What it does"],
          ]}
          value={tab}
          onChange={setTab}
        />
        {tab === "look" && Array.isArray(layouts) && (
          <SectionChoice
            page={button.page}
            section={button.section}
            name="layout"
            label="Hero layout"
            values={layouts}
            current={button.layout}
            value={layout}
            set={setLayout}
          />
        )}
        {tab === "text" && (
          <label htmlFor={control} className="block space-y-1 text-sm">
            <span>Button text</span>
            <input
              id={control}
              value={text}
              onChange={(event) => setText(event.target.value)}
              className="block h-8 w-full rounded border border-line bg-panel px-2"
            />
          </label>
        )}
        {tab === "behavior" && (
          <label htmlFor={control} className="flex items-center justify-between gap-2 text-sm">
            <span>Opens</span>
            <Select
              id={control}
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              options={[
                ["none", button.key === "secondButton" ? "Hide second button" : "Default page"],
                ...button.destinations,
              ]}
            />
          </label>
        )}
        {tab === "behavior" && button.closed.includes(target.split("#")[0] as string) && (
          <p role="note" className="text-sm text-muted">
            Visitors must sign in to open this page.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => requestClose()} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !meaningful}>
            Apply
          </Button>
        </div>
      </fieldset>
    </form>
  );
  return host ? (
    createPortal(
      <>
        {form}
        {confirmation}
      </>,
      host,
    )
  ) : (
    <div
      ref={panel}
      data-studio-overlay="selection"
      className="fixed inset-x-1.5 bottom-1.5 z-30 max-h-[65dvh] overflow-auto overscroll-contain rounded-2xl border border-line bg-panel shadow-xl lg:inset-x-auto lg:bottom-auto lg:w-80 lg:overflow-visible"
      style={movement.position ?? position}
    >
      {form}
      {confirmation}
    </div>
  );
}
