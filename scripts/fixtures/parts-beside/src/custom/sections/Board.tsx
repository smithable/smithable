import type { CustomSectionProps } from "#/generated/custom";
import type { load } from "./Board.load.server";

type Props = CustomSectionProps & {
  data: Awaited<ReturnType<typeof load>>;
  setInput: (next: { week?: number }) => void;
};

export function Board({ name, data, setInput }: Props) {
  return (
    <button id={name} type="button" onClick={() => setInput({ week: data.week + 1 })}>
      {data.week}
    </button>
  );
}
