import type { Caller } from "#/generated/use/caller.server";
import { components as componentRecords } from "#/generated/use/component.server";
import { incidents as incidentRecords } from "#/generated/use/incident.server";

/** The services a visitor may read, and when each one's incidents began and ended. */
export async function load(caller: Caller | null) {
  const [components, incidents] = await Promise.all([
    componentRecords.list(caller),
    incidentRecords.list(caller),
  ]);
  return {
    now: Date.now(),
    services: components.map((c) => ({
      id: c.id,
      name: c.name,
      outages: incidents
        .filter((i) => i.componentId === c.id)
        .map((i) => ({ from: i.detectedAt.getTime(), to: i.resolvedAt?.getTime() ?? null })),
    })),
  };
}
