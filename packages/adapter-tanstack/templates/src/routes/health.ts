// Smithable app kit: the health endpoint of the deployment contract.
import { createFileRoute } from "@tanstack/react-router";
import { sql } from "drizzle-orm";
import { db } from "#/db";
import { log } from "#/kit/log.server";

export const Route = createFileRoute("/health")({
  server: {
    handlers: {
      GET: () => {
        db.run(sql`select 1`);
        // The app's clocks, also when nobody has visited since a restart; whether they could start
        // is not the app's health.
        import("#/generated/clocks.server").catch((error) =>
          log.error("The app's clocks did not start", { error }, "clocks.start"),
        );
        return Response.json({ status: "ok" });
      },
    },
  },
});
