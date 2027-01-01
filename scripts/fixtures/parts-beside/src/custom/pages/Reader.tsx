import { useState } from "react";
import type { CustomPageProps, PageInput } from "#/generated/custom";
import { PageHeader } from "#/kit/AppShell";
import type { load } from "./Reader.load.server";

type Data = Awaited<ReturnType<typeof load>>;
type Props = CustomPageProps & {
  data: Data;
  refresh: (own?: { adults?: boolean }) => Promise<Data>;
  setInput: (next: PageInput["reader"]) => void;
};

export function Reader({ page, title, subtitle, data, refresh, setInput }: Props) {
  const [shown, setShown] = useState<Data>();
  return (
    <>
      <PageHeader page={page} title={title} subtitle={subtitle} />
      <p>{(shown ?? data).adults ? "All strips" : "Strips for everyone"}</p>
      <button
        type="button"
        onClick={() =>
          refresh({ adults: true })
            .then(setShown)
            .catch(() => {})
        }
      >
        Show all
      </button>
      <button type="button" onClick={() => setInput({ strip: data.strip + 1 })}>
        Next
      </button>
    </>
  );
}
