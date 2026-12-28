import { describe, expect, it } from "vitest";
import type { Project } from "./api";
import { keepNewerBeta } from "./beta-read";

const beta = { until: "2026-12-06T12:00:00Z" } as Project["beta"];
const read = { name: "read", beta } as unknown as Project;

describe("keepNewerBeta", () => {
  it("a read asked for before the beta file's deletion does not bring the intro back", () => {
    expect(keepNewerBeta(read, { beta: null })).toEqual({ name: "read" });
  });
  it("a stale read takes the beta a later event brought", () => {
    expect(keepNewerBeta({ name: "read" } as unknown as Project, { beta })).toEqual({
      name: "read",
      beta,
    });
  });
  it("a read with no beta event since is taken as it is", () => {
    expect(keepNewerBeta(read, undefined)).toBe(read);
  });
});
