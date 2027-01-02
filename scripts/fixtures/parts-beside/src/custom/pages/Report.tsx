import type { CustomPageProps, PageInput } from "#/generated/custom";
import { PageHeader } from "#/kit/AppShell";
import { SearchBox } from "#/kit/SearchBox";
import type { load } from "./Report.load.server";

type Data = Awaited<ReturnType<typeof load>>;
type Input = PageInput["custompage"];
type Props = CustomPageProps & {
  data: Data;
  refresh: () => Promise<Data>;
  input: Input;
  setInput: (next: Input) => void;
};

export function Report({ page, title, subtitle, data, refresh, input, setInput }: Props) {
  return (
    <>
      <PageHeader page={page} title={title} subtitle={subtitle} />
      <input
        type="date"
        aria-label="Day"
        value={input.day ?? ""}
        onChange={(e) => setInput({ day: e.target.value || undefined })}
      />
      <SearchBox
        value={input.search ?? ""}
        placeholder="Search"
        onSearch={(search) => setInput({ search })}
      />
      <p>{data.titles.join(", ")}</p>
      <button type="button" onClick={() => refresh().catch(() => {})}>
        Read again
      </button>
    </>
  );
}
