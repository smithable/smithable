import type { CustomPageProps } from "#/generated/custom";

type Props = CustomPageProps & {
  data: boolean;
  refresh: (own?: { adults?: boolean }) => Promise<boolean>;
};

export function Kept({ data, refresh }: Props) {
  return (
    <button type="button" onClick={() => refresh({ adults: !data }).catch(() => {})}>
      {data ? "All" : "For everyone"}
    </button>
  );
}
