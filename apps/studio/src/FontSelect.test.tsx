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
