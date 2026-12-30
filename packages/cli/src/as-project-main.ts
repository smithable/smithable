// One call of as-project.ts in a child running as the project's user: the call on standard input,
// the answer on standard output, both JSON. Only the module that holds the function is loaded,
// which registers it: a call is one process start, and the CLI's whole graph would triple it.
import { readFileSync } from "node:fs";
import { answerCall } from "./as-project.js";

const HOME: Record<string, () => Promise<unknown>> = {
  snapshotRows: () => import("./database.js"),
  snapshotDatabase: () => import("./database.js"),
  newestCutOff: () => import("./database.js"),
  keepCutOff: () => import("./database.js"),
  databaseMark: () => import("./database.js"),
  tellCutOff: () => import("./database.js"),
  copyForTrial: () => import("./database.js"),
  dropTrial: () => import("./database.js"),
  sweepTrials: () => import("./database.js"),
  databaseText: () => import("./database.js"),
  replayedMigrations: () => import("./database.js"),
  migratedSince: () => import("./database.js"),
  migrationsWait: () => import("./database.js"),
  addedByHand: () => import("./database.js"),
  snapshotBeforeRepeat: () => import("./database.js"),
  restoreDatabase: () => import("./database.js"),
  signInsGone: () => import("./database.js"),
  countInSnapshot: () => import("./database.js"),
  endSessions: () => import("./database.js"),
  keepForPerson: () => import("./database.js"),
  settleSnapshot: () => import("./database.js"),
  pruneSnapshots: () => import("./database.js"),
  countValue: () => import("./database.js"),
  countValues: () => import("./database.js"),
  countOutside: () => import("./database.js"),
  countTrash: () => import("./database.js"),
  heldRecords: () => import("./database.js"),
  countMisfits: () => import("./convert-fields.js"),
  looseColumns: () => import("./loose-columns.js"),
  roleHolders: () => import("./database.js"),
  prepareImport: () => import("./import.js"),
  insertImport: () => import("./import.js"),
  importOwner: () => import("./import.js"),
  keepImport: () => import("./import.js"),
  dropImport: () => import("./import.js"),
  reseedPictures: () => import("./picture-style.js"),
  sync: () => import("./replace.js"),
  removeTree: () => import("./tree-files.js"),
  copyCoderPackages: () => import("./tree-files.js"),
  changeTree: () => import("./tree-files.js"),
  markChanged: () => import("./tree-files.js"),
  keepMediaOutOfGit: () => import("./media-cache.js"),
  cachedMedia: () => import("./media-cache.js"),
  placeMedia: () => import("./media-cache.js"),
  dropMedia: () => import("./media-cache.js"),
};

const text = readFileSync(0, "utf8");
const name = (JSON.parse(text) as { name?: string }).name ?? "";
// A closed list: any other name loads nothing and is refused.
const load = Object.hasOwn(HOME, name) ? HOME[name] : undefined;
if (load) await load();
const { code, out } = load
  ? answerCall(text)
  : {
      code: 2,
      out: JSON.stringify({
        error: { name: "Error", message: "Not a function run as the project's user." },
      }),
    };
process.stdout.write(out, () => process.exit(code));
