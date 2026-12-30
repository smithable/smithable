// @vitest-environment jsdom
import { FONT_ASSETS } from "@smithable/adapter-tanstack/fonts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { FontSelect } from "./LookAppSettings";

test("each font is named in its own font, and no stylesheet is linked before the list is used", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await act(async () => root.render(<FontSelect id="font" value="" onChange={() => {}} />));
  const linked = () =>
    [...document.head.querySelectorAll('link[rel="stylesheet"]')].map((link) =>
      link.getAttribute("href"),
    );
  const options = [...box.querySelectorAll("option")];
  expect(options[0]?.style.fontFamily).toBe("");
  expect(options.slice(1).map((o) => [o.value, o.style.fontFamily.replaceAll('"', "")])).toEqual(
    FONT_ASSETS.map((a) => [a.font, a.family]),
  );
  expect(linked()).toEqual([]);
  const select = box.querySelector("select") as HTMLSelectElement;
  await act(async () => select.focus());
  await act(async () => select.dispatchEvent(new Event("pointerdown", { bubbles: true })));
  expect(linked()).toEqual(FONT_ASSETS.map((a) => `/api/fonts/${a.package}/index.css`));
  await act(async () => root.unmount());
});

test("Escape on the open list goes no further; on the closed one it reaches the panel", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  const reached: string[] = [];
  await act(async () =>
    root.render(
      // biome-ignore lint/a11y/noStaticElementInteractions: stands for the panel's key handler.
      <div onKeyDown={(event) => reached.push(event.key)}>
        <FontSelect id="open" value="" onChange={() => {}} />
      </div>,
    ),
  );
  const select = box.querySelector("select") as HTMLSelectElement;
  let open = true;
  Object.assign(select, { matches: (selector: string) => selector === ":open" && open });
  const press = (key: string) =>
    act(async () =>
      select.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })),
    );
  await press("Escape");
  expect(reached).toEqual([]);
  await press("Enter");
  open = false;
  await press("Escape");
  expect(reached).toEqual(["Enter", "Escape"]);
  await act(async () => root.unmount());
});
