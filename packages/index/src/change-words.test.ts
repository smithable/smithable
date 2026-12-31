import { type SpecIR, validateSpec } from "@smithable/core";
import { describe, expect, it } from "vitest";
import { describeChange } from "./change-words.js";

const { ir } = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp:\n  name: Support\nmodels:\n  Message:\n    fields:\n      content: text!\n      sender: customer | agent\n",
});

describe("describeChange", () => {
  it("says a choice's values reordered make another one the default", () => {
    if (!ir) throw new Error("no spec");
    expect(
      describeChange(
        "changeField",
        { model: "Message", field: "sender", type: "agent | customer" },
        ir,
      ),
    ).toBe("Messages: agent is now the sender's default (it was customer)");
  });
  it("a text is named by its path: a page's, a kind of record's or a field's", () => {
    const text = (path: string[], text?: string) =>
      describeChange("setText", text === undefined ? { path } : { path, text }, ir as SpecIR);
    expect(text(["pages", "orders", "title"], "All orders")).toBe(
      "Changed the Orders page's title to “All orders”",
    );
    expect(text(["models", "Message", "pluralLabel"], "Notes")).toBe(
      "Changed the messages' plural label to “Notes”",
    );
    expect(text(["models", "Message", "fields", "content", "label"], "Body")).toBe(
      "Changed the label of the messages' content to “Body”",
    );
    expect(text(["pages", "orders", "subtitle"])).toBe(
      "Put back the Orders page's subtitle's default",
    );
    expect(text([], "x")).toBe("Changed a text to “x”");
  });
  it("a picture, records or a page's code changed from Studio is worded like the rest", () => {
    const words = (op: string, args: Record<string, unknown>) =>
      describeChange(op, args, ir as SpecIR);
    expect(words("reloadPicture", { file: "hero.webp" })).toBe(
      "Put another picture at the top of the landing page",
    );
    expect(words("reloadPicture", { file: "logo.webp" })).toBe("Put another mark on every page");
    expect(words("reloadPicture", { file: "samples/message-2.webp" })).toBe(
      "Messages: put another picture in place of picture 2",
    );
    // A kind of record that is gone by now: the change's own description is said.
    expect(words("reloadPicture", { file: "samples/gone-2.webp" })).toBeUndefined();
    expect(words("reloadSamples", { model: "Message" })).toBe("Messages: wrote new sample records");
    expect(words("customizePage", { page: "messages" })).toBe(
      "Made the Messages page's code your own",
    );
  });
  it("a proposal says what it will do, not what it did", () => {
    if (!ir) throw new Error("no spec");
    const both = (op: string, args: Record<string, unknown>) => [
      describeChange(op, args, ir),
      describeChange(op, args, ir, undefined, true),
    ];
    expect(both("addField", { model: "Message", field: "website", type: "url" })).toEqual([
      "Messages: added a website (a web address)",
      "Messages: add a website (a web address)",
    ]);
    expect(both("removeField", { model: "Message", field: "sender" })).toEqual([
      "Messages: removed the sender",
      "Messages: remove the sender",
    ]);
    // Only the page when the plan opens only the page: never that its records can be seen (T4654).
    expect(both("setPublic", { pages: ["inbox"] })).toEqual([
      "Visitors may open the inbox page",
      "Let visitors open the inbox page",
    ]);
    expect(both("setPublic", { pages: [], read: ["Message"] })[0]).toBe(
      "Visitors may open no page, read messages",
    );
    const grant = both("grant", { role: "agent", what: "write", names: ["Message"] });
    expect(grant[0]).toMatch(/ may /);
    expect(grant[1]).toMatch(/^Let agent /);
    expect(both("addPage", { page: "inbox" })[1]).toBe("Add the Inbox page");
    const [done, will] = both("changeField", {
      model: "Message",
      field: "sender",
      type: "agent | customer",
    });
    expect(done).toContain("(it was ");
    expect(will).toContain("(now ");
    expect(will).toContain(" becomes ");
  });
});
