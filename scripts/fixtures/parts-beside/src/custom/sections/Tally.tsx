import type { CustomSectionProps } from "#/generated/custom";
import type { load } from "./Tally.load.server";

export function Tally({ data }: CustomSectionProps & { data: Awaited<ReturnType<typeof load>> }) {
  return <p>{data.signedIn ? "in" : "out"}</p>;
}
