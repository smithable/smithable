import type { CustomSectionProps, SectionInput } from "#/generated/custom";

type Input = SectionInput["shopfront.picker"];

export function Picker({ input }: CustomSectionProps & { input: Input }) {
  return <p>{input.day ?? "any day"}</p>;
}
