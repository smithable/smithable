import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Greeting } from "./Presentation";

const greeting = (canSpeak: boolean, sound: boolean) =>
  renderToStaticMarkup(
    createElement(Greeting, {
      ready: { appName: "Bakery" } as never,
      presenting: false,
      speech: { canSpeak, sound },
    }),
  );

describe("Smith's greeting", () => {
  it("says he is heard only when he can speak and the sound is on (T3974)", () => {
    expect(greeting(true, true)).toContain("You hear me as I write");
    expect(greeting(true, false)).not.toContain("You hear me");
    expect(greeting(false, true)).not.toContain("You hear me");
  });
});
