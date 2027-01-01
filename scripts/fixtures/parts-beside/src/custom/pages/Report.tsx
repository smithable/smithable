import { useState } from "react";
import type { CustomPageProps } from "#/generated/custom";
import { PageHeader } from "#/kit/AppShell";
import type { load } from "./Report.load.server";

type Data = Awaited<ReturnType<typeof load>>;
type Props = CustomPageProps & { data: Data; refresh: () => Promise<Data> };

export function Report({ page, title, subtitle, data, refresh }: Props) {
  const [shown, setShown] = useState(data);
  return (
    <>
      <PageHeader page={page} title={title} subtitle={subtitle} />
      <p>{shown.titles.join(", ")}</p>
      <button type="button" onClick={() => refresh().then(setShown, () => {})}>
        Read again
      </button>
    </>
  );
}
