// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).

export {
  askedFields,
  askedKeys,
  askOptions,
  fitsCode,
  makesRecords,
  whenKeys,
  whenNamesViewer,
} from "./actions/asked.js";
export { actionModule, customActionServer, touchesParts } from "./actions/custom.js";
export {
  actionInputModule,
  actionNames,
  earlierActionName,
  outputType,
  usesWords,
  withEarlierNames,
  zodFor,
} from "./actions/inputs.js";
export { actionRoute } from "./actions/route.js";
export { standardActionModule, standardActionServer } from "./actions/standard.js";
export { actionStub, queryContract, queryStub } from "./actions/stubs.js";
