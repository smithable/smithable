// The project is read once at Studio's start, and again whenever the stream may have missed a change.
import { expect, test, vi } from "vitest";
import { streamOpened } from "./stream-opened";

test("nothing told between the first read and the stream's opening asks for no second read", () => {
  for (const order of ["stream first", "read first"]) {
    const catchUp = vi.fn();
    const opened = streamOpened(catchUp);
    opened.open();
    if (order === "read first") opened.read("run.3");
    opened.at("run.3");
    if (order === "stream first") opened.read("run.3");
    expect(catchUp, order).not.toHaveBeenCalled();
  }
});

test("a change told between the two, or a server started again, asks once more", () => {
  for (const at of ["run.4", "another.3"]) {
    const catchUp = vi.fn();
    const opened = streamOpened(catchUp);
    opened.open();
    opened.read("run.3");
    opened.at(at);
    expect(catchUp, at).toHaveBeenCalledTimes(1);
  }
});

test("a first read that failed is made up for once the stream is open", () => {
  const catchUp = vi.fn();
  const opened = streamOpened(catchUp);
  opened.read(undefined);
  expect(catchUp).not.toHaveBeenCalled();
  opened.open();
  opened.at("run.0");
  expect(catchUp).toHaveBeenCalledTimes(1);
});

test("each reconnect asks again, once", () => {
  const catchUp = vi.fn();
  const opened = streamOpened(catchUp);
  opened.open();
  opened.at("run.0");
  opened.read("run.0");
  for (const times of [1, 2]) {
    opened.open();
    opened.at("run.0");
    expect(catchUp).toHaveBeenCalledTimes(times);
  }
});
