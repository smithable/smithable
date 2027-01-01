import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { ActionButton } from "./src/kit/ActionButton";
import { AppShell } from "./src/kit/AppShell";
import { Ask } from "./src/kit/Ask";
import { Calendar, type CalendarSearch } from "./src/kit/Calendar";
import { Combobox } from "./src/kit/Combobox";
import { ConfirmDialog } from "./src/kit/ConfirmDialog";
import { Consent } from "./src/kit/Consent";
import { afterConsent } from "./src/kit/consent";
import { Filters } from "./src/kit/Filters";
import { type ImportAnswer, ImportDialog } from "./src/kit/ImportDialog";
import { LandingLayout } from "./src/kit/LandingLayout";
import { Live } from "./src/kit/Live";
import { MergeButton } from "./src/kit/MergeDialog";
import type { ModelUi } from "./src/kit/model";
import { NameDialog } from "./src/kit/NameDialog";
import { Overflow } from "./src/kit/Overflow";
import { PictureDialog } from "./src/kit/PictureDialog";
import { Reading } from "./src/kit/Reading";
import { SearchBox } from "./src/kit/SearchBox";
import { SettingsButton } from "./src/kit/Settings";
import { SplitButton } from "./src/kit/SplitDialog";
import { TogetherDialog } from "./src/kit/Together";
import "./src/styles.css";

declare global {
  interface Window {
    finishOverlayWrite: (success: boolean) => void;
  }
}

const app = { name: "Workshop", currency: "USD", timeZone: "UTC" };
const ui: ModelUi = {
  label: "Record",
  pluralLabel: "Records",
  titleField: "name",
  columns: ["name"],
  fields: [{ name: "name", label: "Record name", kind: "string", required: true }],
};
const actionUi: ModelUi = {
  ...ui,
  fields: Array.from({ length: 20 }, (_, i) => ({
    name: i === 0 ? "name" : `extra${i}`,
    label: i === 0 ? "Record name" : `Extra field ${i}`,
    kind: "string",
  })),
};
const first = { id: 1, title: "First" };
const sides = [first, { id: 2, title: "Second" }];
const csv: ImportAnswer = {
  columns: [{ column: "name", field: "name" }],
  ignored: [],
  refusals: [],
  mapping: ["name"],
  count: 1,
};
const day = "2026-03-16";
const start = `${day}T10:00:00Z`;
const end = `${day}T11:00:00Z`;
const searchNow = (): CalendarSearch => {
  const id = new URL(location.href).searchParams.get("open");
  return id ? { day, open: Number(id) } : { day };
};
const waitForSave = () =>
  new Promise<void>((resolve, reject) => {
    window.finishOverlayWrite = (ok) => {
      if (ok) resolve();
      else reject(new Error("Fixture write rejected"));
    };
  });

function Fixture() {
  const [stored, setStored] = useState("Original");
  const [nameOpen, setNameOpen] = useState(false);
  const [inUse, setInUse] = useState(false);
  const [photo, setPhoto] = useState(0);
  const [search, setSearch] = useState(searchNow);
  const [picked, setPicked] = useState("1");
  const [searchText, setSearchText] = useState("");
  const [filters, setFilters] = useState({});
  const picture = useRef<HTMLDialogElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);
  const parts = new URL(location.href).searchParams;
  const mode = parts.get("menu");
  const ask = (
    <Ask
      who="fixture"
      ask={async () => ({
        source: "records",
        steps: [],
        ms: 0,
        text: "Fixture answer",
        suggestions: [],
      })}
      ai={{ provider: "Fixture AI" }}
    />
  );
  useEffect(() => {
    const back = () => setSearch(searchNow());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  if (mode) {
    const link = { to: "/overlay.html", label: "Home" };
    const menu = mode === "group" ? [{ label: "Group", items: [link] }] : [link];
    return (
      <LandingLayout appName={app.name} header={{ position: "sticky" }} site={{ menu }}>
        <main>Sample content</main>
      </LandingLayout>
    );
  }
  if (parts.has("drawer")) {
    return (
      <AppShell
        appName={app.name}
        navigation="topbar"
        menus={[]}
        viewer={{
          id: "fixture",
          name: "Synthetic viewer",
          email: "fixture@example.test",
          role: "member",
        }}
        onSignOut={async () => {}}
        onRename={async () => {}}
        onTime={waitForSave}
      >
        <h1>Workshop</h1>
      </AppShell>
    );
  }
  if (parts.has("chat")) {
    return (
      <main>
        <h1>Workshop</h1>
        <p data-fixture="saved">{stored}</p>
        {ask}
      </main>
    );
  }
  if (parts.has("exceptions")) {
    return (
      <main>
        <h1>Workshop</h1>
        <p data-fixture="saved">{stored}</p>
        <Live />
      </main>
    );
  }

  return (
    <main className="space-y-5 p-3">
      <h1>Workshop</h1>
      <p data-fixture="saved">{stored}</p>
      <button type="button" onClick={() => afterConsent(() => setStored("Consented"))}>
        Offer consent
      </button>
      <Consent />
      <div>
        <label htmlFor="fixture-reference">Reference</label>
        <Combobox
          id="fixture-reference"
          value={picked}
          options={[
            { value: 1, label: "First choice" },
            { value: 2, label: "Second choice" },
          ]}
          onChange={setPicked}
        />
      </div>
      <SearchBox placeholder="Find records" value={searchText} onSearch={setSearchText} />
      <button type="button" onClick={() => setNameOpen(true)}>
        Edit name
      </button>
      {nameOpen && (
        <NameDialog
          label="Person name"
          name={stored}
          onSave={async (name) => {
            await waitForSave();
            setStored(name);
          }}
          onClose={() => setNameOpen(false)}
        />
      )}
      <Overflow all>
        <ActionButton
          label="Edit record"
          ask={{
            ui: actionUi,
            schema: z.object({ name: z.string() }),
            app,
            initial: { name: stored },
          }}
          onRun={async (value) => {
            await waitForSave();
            setStored(String(value?.name));
          }}
        />
      </Overflow>
      <ActionButton
        label="Review save"
        ask={{
          ui: { ...ui, asks: async () => "This save would tell someone." },
          app,
          schema: z.object({ name: z.string() }),
          initial: { name: stored },
        }}
        onRun={async (value) => setStored(String(value?.name))}
      />
      <ActionButton
        label="Copy record"
        ask={{ ui, schema: z.object({ name: z.string() }), app, initial: { name: stored } }}
        onRun={async () => {
          await waitForSave();
          await router.navigate({ to: "/copied/$recordId", params: { recordId: "2" } });
        }}
      />
      <Overflow all>
        <ActionButton
          label="Send notice"
          confirm={{ text: "Send the notice?" }}
          onRun={async () => setStored("Sent")}
        />
      </Overflow>
      <button type="button" onClick={() => confirm.current?.showModal()}>
        Ask to remove
      </button>
      <ConfirmDialog
        dialog={confirm}
        title="Remove record?"
        action="Remove"
        onConfirm={() => setStored("Removed")}
      />
      <button type="button" onClick={() => setInUse(true)}>
        Show related records
      </button>
      {inUse && (
        <TogetherDialog
          facts={{
            id: 1,
            title: "Record",
            model: "item",
            label: "Record",
            with: [{ count: 2, label: "Line", plural: "Lines", model: "line", depth: 1 }],
            loose: [],
            missing: [],
            together: true,
          }}
          what="Record"
          rootLabel="record"
          onTogether={() => setStored("Removed together")}
          onClose={() => setInUse(false)}
        />
      )}
      <button type="button" onClick={() => picture.current?.showModal()}>
        Open picture
      </button>
      <PictureDialog
        dialog={picture}
        pictures={[{ image: { src: "/fixture.svg", alt: "Square picture" }, caption: "A square" }]}
        open={photo}
        show={setPhoto}
      />
      <SettingsButton onTime={async () => waitForSave()} />
      <Filters
        values={filters}
        filters={[
          {
            kind: "chips",
            name: "status",
            label: "Status",
            folded: true,
            options: [{ value: "draft", label: "Draft" }],
          },
        ]}
        onChange={setFilters}
      />
      <ImportDialog
        ui={ui}
        run={async (input) => {
          if (!input.dryRun) {
            await waitForSave();
            setStored("Imported");
          }
          return csv;
        }}
        undo={async () => ({ undone: 0, changed: 0, kept: [], blocked: [] })}
      />
      <SplitButton
        label="Split record"
        model="item"
        title="Record"
        plural="Lines"
        children={sides}
        run={async () => {
          setStored("Split");
          return 3;
        }}
        onDone={async () => {}}
      />
      <MergeButton
        label="Merge record"
        mode="chosen"
        into={{ record: first, loadOptions: async () => [{ label: "Second", value: 2 }] }}
        ui={ui}
        app={app}
        model="item"
        preview={async () => ({
          asked: [],
          records: sides,
          titles: sides.map((side) => side.title),
          refs: {},
          taken: [],
          moves: [],
          goes: "stays",
          emptied: [],
          removable: false,
          refused: null,
        })}
        run={async () => {
          setStored("Merged");
          return 3;
        }}
        onDone={async () => {}}
      />
      <Calendar
        search={search}
        items={[{ id: 1, title: "Calendar entry", start, end }]}
        dateOnly
        timeZone="UTC"
        newLabel="New event"
        onNavigate={(move, replace) => {
          const next = move(searchNow());
          const url = new URL(location.href);
          if (next.open) url.searchParams.set("open", String(next.open));
          else url.searchParams.delete("open");
          if (replace) history.replaceState(null, "", url);
          else history.pushState(null, "", url);
          setSearch(next);
        }}
      />
      <Reading
        title="Fixture reading"
        ui={ui}
        rows={[{ id: 1, name: "Fixture words" }]}
        text="name"
      />
    </main>
  );
}

const rootRoute = createRootRoute();
const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/overlay.html" }),
  createRoute({ getParentRoute: () => rootRoute, path: "/copied/$recordId" }),
]);
const router = createRouter({ routeTree, history: createBrowserHistory() });
const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <RouterContextProvider router={router}>
      <Fixture />
    </RouterContextProvider>,
  );
