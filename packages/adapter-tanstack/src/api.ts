// Part of the TanStack adapter's generator: the API (docs/design/integrations.md §2). For each
// model the auth file's `api` block offers: list (pages of at most 100), get, create, change and
// delete under /api/v1/<models>, its standard actions on a record, and an OpenAPI description.
// Every call is a key's, through the model's data functions, so a key may do what its role may.

export { apiFields, momentWords, readCode } from "./api/fields.js";
export { apiModule } from "./api/module.js";
export { apiParts } from "./api/parts.js";
export { apiRoutes } from "./api/routes.js";
export { askModule, mcpModule, mcpRoute } from "./api/tools.js";
