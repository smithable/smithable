// A page of the app's own, as one made before T5710: it takes an action's parts by their earlier names.
import { chosen, chosenAskUi, chosenUi } from "#/generated/actions/chosen";
import { download, downloadAccess, downloadFits } from "#/generated/actions/download";
import { into, intoKeep, intoPreview } from "#/generated/actions/into";
import { sort, sortQuestion, sortMany as sortSeveral } from "#/generated/actions/sort";
import { split, splitUndo } from "#/generated/actions/split";

export function MarksPage() {
  const run = async () => {
    await sortQuestion({ data: 1 });
    await Promise.all([sort({ data: 1 }), download({ data: 1 }), sortSeveral({ data: [1] })]);
    await chosen({ data: { parcels: [1], word: "sent" } });
    await intoPreview({ data: { ids: [1, 2] } });
    await into({ data: { ids: [1, 2], choices: {} } });
    await split({ data: { id: 1, picked: [1] } });
    await splitUndo({ data: 1 });
  };
  return (
    <button type="button" onClick={run} disabled={!downloadFits({ state: "packed" }, null)}>
      {[chosenUi.name, chosenAskUi.name, intoKeep, downloadAccess.allow].join(" ")}
    </button>
  );
}
