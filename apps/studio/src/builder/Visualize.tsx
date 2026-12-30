// Studio's Visualize (A 150, Johan 2026-10-24): the app map's three views in a place of their own,
// the whole window below the header: the kinds of record and how they refer to each other, the
// menus and pages, and what happens by itself or at a button. A name opens it in No code.
// Beside them the app card (A 233, app-card.md), as `smithable card` writes it.
import type { AuthIR, SpecIR } from "@smithable/core";
import { useState } from "react";
import { Tabs } from "../ui";
import { BehaviourMap } from "./BehaviourMap";
import { Card } from "./Card";
import { DataMap } from "./DataMap";
import { NavMap } from "./NavMap";
import { YourCode } from "./YourCode";

type View = "data" | "nav" | "acts" | "card" | "own";

export function Visualize({
  ir,
  auth,
  onOpen,
  dir,
}: {
  ir?: SpecIR;
  auth?: AuthIR;
  /** Opens a part ("model:Customer") in No code's Behavior, leaving Visualize. */
  onOpen: (concept: string) => void;
  /** The project's folder where it is on the person's own computer. */
  dir?: string;
}) {
  const [view, setView] = useState<View>("data");
  return (
    <section aria-label="Map" className="flex h-full min-h-0 flex-col bg-panel">
      {/* The tabs go on a second line on a phone, never cut. */}
      <div className="border-b border-line px-3 pt-1 [&_[role=tab]]:whitespace-nowrap [&_[role=tablist]]:flex-wrap">
        <Tabs
          tabs={[
            ["data", "Data map"],
            ["nav", "Navigation"],
            ["acts", "What happens"],
            ["card", "Card"],
            ["own", "Your code"],
          ]}
          value={view}
          onChange={setView}
        />
      </div>
      <div className="min-h-0 flex-1">
        {view === "own" ? (
          // Also with a mistake in the description: the list says then what it cannot tell.
          <div className="h-full space-y-3 overflow-auto p-3">
            <h2 className="font-semibold">Your own code</h2>
            <YourCode dir={dir} changed={ir} />
          </div>
        ) : !ir ? (
          <p className="p-3 text-sm text-quiet">
            The app's description has a mistake; ask Smith to fix it.
          </p>
        ) : view === "data" ? (
          <DataMap ir={ir} auth={auth} onOpen={onOpen} />
        ) : view === "card" ? (
          <Card ir={ir} />
        ) : view === "nav" ? (
          <NavMap ir={ir} auth={auth} onOpen={onOpen} />
        ) : (
          <BehaviourMap ir={ir} onOpen={onOpen} />
        )}
      </div>
    </section>
  );
}
