import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import { keepNewerBeta } from "./beta-read";

const beta = { until: "2026-12-06T12:00:00Z" } as Project["beta"];
const shown = { name: "shown" } as unknown as Project;
const read = { name: "read", beta } as unknown as Project;

describe("keepNewerBeta", () => {
  it("a read asked for before the beta file's deletion does not bring the intro back", () => {
    expect(keepNewerBeta(shown, read, true)).toEqual({ name: "read" });
  });
  it("a stale read keeps the beta a later event brought", () => {
    expect(keepNewerBeta({ ...shown, beta }, { name: "read" } as unknown as Project, true)).toEqual(
      { name: "read", beta },
    );
  });
  it("a read with no beta event since is taken as it is", () => {
    expect(keepNewerBeta(shown, read, false)).toBe(read);
  });
});
