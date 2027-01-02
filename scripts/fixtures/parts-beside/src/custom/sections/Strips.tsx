import type { CustomSectionProps } from "#/generated/custom";
import type { load } from "./Strips.load.server";

type Data = Awaited<ReturnType<typeof load>>;
type Props = CustomSectionProps & {
  data: Data;
  refresh: (own?: { adults?: boolean }) => Promise<Data>;
};

export function Strips({ name, data, refresh }: Props) {
  return (
    <button id={name} type="button" onClick={() => refresh({ adults: true }).catch(() => {})}>
      {data.adults ? "All" : "For everyone"}
    </button>
  );
}
