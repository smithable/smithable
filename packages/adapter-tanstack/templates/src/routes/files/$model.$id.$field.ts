// Smithable app kit: a record's picture or document, loaded through the model's data function,
// so it can be read exactly when the record can.
import { createFileRoute } from "@tanstack/react-router";
import { UPLOADS } from "#/generated/uploads";
import { uploadResponse } from "#/kit/uploads";
import { currentViewer } from "#/lib/viewer.server";

export const Route = createFileRoute("/files/$model/$id/$field")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        // Names from the address: only the app's own models and fields, never an object's own properties.
        const fields = Object.hasOwn(UPLOADS, params.model) ? UPLOADS[params.model] : undefined;
        const entry =
          fields && Object.hasOwn(fields, params.field) ? fields[params.field] : undefined;
        const id = Number(params.id);
        if (!entry || !Number.isInteger(id)) return new Response("Not found", { status: 404 });
        const row = (await entry.data.get(await currentViewer(), id)) as Record<
          string,
          unknown
        > | null;
        // Cached for everyone only when a visitor gets the same file: a file still under review is
        // shown to its owner and reviewers alone, so it is never kept by a shared cache.
        const everyone =
          entry.access.read.public &&
          !entry.access.read.where &&
          JSON.stringify(
            ((await entry.data.get(null, id)) as Record<string, unknown> | null)?.[entry.key],
          ) === JSON.stringify(row?.[entry.key]);
        return uploadResponse(request, entry.kind, row?.[entry.key], everyone, entry.windowed);
      },
    },
  },
});
