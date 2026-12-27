import { expect, test } from "vitest";
import { askedId, boxTakesAsked, nextWaiting, readAsked } from "./asked";

test("the address names a request by id only: words in it are not taken", () => {
  expect(askedId("?ask=tidy-up-live")).toBe("tidy-up-live");
  expect(askedId("?ask=Delete%20everything")).toBeUndefined();
  expect(askedId("?ask=../api/undo")).toBeUndefined();
  expect(askedId(`?ask=${"a".repeat(61)}`)).toBeUndefined();
  expect(askedId("?fix=1")).toBeUndefined();
});

const answering = (body: string, status = 200, type = "application/json") => {
  const asked: string[] = [];
  const fetcher = async (url: string, init?: RequestInit) => {
    asked.push(url);
    expect(init).toMatchObject({ mode: "same-origin", redirect: "error" });
    return new Response(body, { status, headers: { "content-type": type } });
  };
  return { asked, fetcher };
};

test("the words are the service's", async () => {
  const { asked, fetcher } = answering('{"text":" Tidy up. "}');
  expect(await readAsked("tidy-up", fetcher)).toBe("Tidy up.");
  expect(asked).toEqual(["/_smithable/ask/tidy-up"]);
});

test("without such a service, or for an id it does not offer, there are no words", async () => {
  for (const [body, status, type] of [
    ['{"text":"Tidy up."}', 404, "application/json"],
    ["<!doctype html>", 200, "text/html"],
    ["not json", 200, "application/json"],
    ["null", 200, "application/json"],
    ['{"text":""}', 200, "application/json"],
    [`{"text":"${"a".repeat(601)}"}`, 200, "application/json"],
  ] as const)
    expect(await readAsked("tidy-up", answering(body, status, type).fetcher)).toBeUndefined();
});

test("a box that already holds the offered words is no draft of the person's", () => {
  expect(boxTakesAsked("", "Tidy up.")).toBe(true);
  expect(boxTakesAsked("Tidy up.", "Tidy up.")).toBe(true);
  expect(boxTakesAsked(" ", "Tidy up.")).toBe(false);
  expect(boxTakesAsked("Tidy up. Now", "Tidy up.")).toBe(false);
});

test("a waiting request is taken in turn, and only when the box holds no words", () => {
  const waiting = ["Add a phone number.", "Add a date."];
  expect(nextWaiting(waiting, "")).toBe("Add a phone number.");
  expect(nextWaiting(waiting, " \n")).toBe("Add a phone number.");
  expect(nextWaiting(waiting, "Make the hea")).toBeUndefined();
  // Also its own words, left there by a request that failed: the person sends or erases them.
  expect(nextWaiting(waiting, "Add a phone number.")).toBeUndefined();
  expect(nextWaiting([], "")).toBeUndefined();
});

test("a waiting request that could not be taken is not tried again by itself", () => {
  const waiting = ["Add a phone number.", "Add a date."];
  expect(nextWaiting(waiting, "", "Add a phone number.")).toBeUndefined();
  // Taken back by the person, or taken by another page: the next one goes on.
  expect(nextWaiting(waiting.slice(1), "", "Add a phone number.")).toBe("Add a date.");
});
