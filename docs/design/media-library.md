# Media library in Studio

Status: proposed (T1694).

A person picking a hero picture should see the same library they use to import a folder of pictures. Opening it from a section identifies the destination. Opening it from the Studio top bar lets the person manage files without changing a page.

## What ships today

The [chooser](../../apps/studio/src/builder/PhotoLibrary.tsx) already lists thumbnails, marks the current file and handles hosted uploads, processing errors and deletion. Its input reads the first file, and a click places one item. [Its client](../../apps/studio/src/builder/photo-library.ts) reads the hosted account library or the local project picture list. The hosted list shows at most the newest 500. The local list omits videos. [SectionPicture](../../apps/studio/src/builder/SectionPicture.tsx) and [SectionFilm](../../apps/studio/src/builder/SectionFilm.tsx) each have their own file input as well as access to the chooser.

[Media storage, sections 6 and 7](media-storage.md#6-studio) describes the single-file chooser and stored video. A search of the design notes, Studio inputs and task history found requests for importing existing pictures and an implemented single-file flow. We found no shipped Studio screen that imports a batch of media. Reuse the chooser and its file states as the basis for that screen.

## Choose, manage and import

- **From a section.** Open “Choose media” from the hero settings with the page, section and slot in the dialog title. Show the current selection. Above the owner’s files, reserve a Suggested row for eligible library pictures matching the slot’s subject. Use a still or video poster for each ready item, a play badge and accessible “Video” label for video. Show why an incompatible item cannot fill this slot. “Use picture” or “Use video” applies the chosen reference. Cancel restores focus to the opening control and leaves the form as it was. Keep the picture’s alternative text and the hero’s still fallback editable. Remove the separate Replace file input once the library can import on that platform.
- **Several pictures.** Offer checkboxes and an ordered selection only when a destination declares multiple picture slots. Show the count and exact destination order before applying. Refuse overflow and stale destinations. Apply the slot edits atomically in one undo step. A hero still and its optional video occupy distinct typed slots. Selecting several files for import alone never places them on a page.
- **From the top bar.** Open “Media library” in management mode. Selecting a tile shows its type, processing state and “Used in this project,” with one link per page, section and slot. Include repeated uses, a still and its video, and legacy local paths. Compute this from the active revision, not filenames or the count of distinct assets. Reuse the slot reporting in [core media](../../packages/core/src/media.ts). Its `mediaInUse` list deduplicates by asset for staging. Label published usage separately with the service’s authoritative result; an unavailable lookup must not appear as zero uses.
- **Bulk import.** Drop files or use a keyboard-accessible multiple-file picker in either mode. Give every file its own queued, uploading, processing, ready or failed state with the filename and reason. Bound concurrency, use existing file checks and quota reservations, and retry only failed entries with a stable import identifier. Preserve successful files if the panel closes or another file fails. Importing creates library items; placement is a separate confirmation. Page through the hosted list so older files remain reachable.
- **Vocabulary.** Use “video” throughout the interface, including empty states, action labels, errors and usage descriptions. Preserve `film`, `setSectionFilm` and rendition keys in stored content and operations for compatibility with existing projects.

## Local storage and portability (decided 2026-11-29)

Today local uploads travel with the section change under `public/images/` and library pictures can bring `public/images/pictures.json` into Git. On the hosted service the generated `public/media/` cache stays outside Git.

**Decided (Johan, 2026-11-29): a local project keeps its pictures and videos inside the project folder, in a directory Git ignores.** It is built after the hosted library's pieces. A revision stores the stable asset reference, alt text and placement properties, never the file, as on the hosted service. Undo or checkout restores those values and resolves the library item currently available under that ID.

- **The store** is one ignored directory of the project, holding original bytes, renditions and a manifest; `public/media/` is filled from it as it is filled from the service when hosted. Import once and reuse an item in several slots. The ignore rule names that directory alone: no broad pattern that could hide application files.
- **Copying or zipping the folder carries the pictures.** A `git clone` or a pushed repository carries references only: Studio lists the missing IDs, shows the reserved frame and offers to import a media bundle. An export meant to run on its own includes the referenced permitted renditions, the manifest and relative paths; a clean offline restore is verified before it is called portable.
- **The directory is the only copy.** Nothing stands behind it as the service does when hosted, so removing it, or a Git clean that includes ignored files, loses the pictures. Studio says so where the store is shown, and the media bundle is also the backup.
- **Existing projects** get one offered step: inventory the tracked pictures and videos and their use in current content, copy each into the store and verify its digest, then a single commit that updates the references and stops tracking the files. Skip an ambiguous file with an explanation and keep the page as it is until all its placements resolve. Old history is never rewritten: older commits still hold their tracked files.

Not chosen: a store outside the project folder (the same behaviour, but a store to find, back up and bind to a project ID, a reconnect step, and clearly more work), and files tracked in the checkout as today (every media change grows Git history, and restoring a version restores old bytes).

Before deleting, show affected current placements and any known published uses. Require explicit confirmation and preserve published-release semantics from the storage design. If an older version references a deleted item, show a missing-media frame and offer a replacement; undoing a placement cannot restore deleted bytes. Enforce project grants and authoritative deletion checks on the server.

## Delivery order

1. One Studio change can share the overlay between settings and top bar, add the video labels and badge, and keep existing single-slot operations. Verify cancel, keyboard navigation and a stored video with a still fallback.
2. Add current-project usage links and ordered placement for supported multi-slot sections. Verify one undo for the group and exact links for repeated uses. The hosted service supplies published-use visibility and pagination where the current account API is insufficient.
3. Build bulk import on the shared overlay. The hosted service owns admission, retry identity, quota accounting and durable per-file status. Test duplicate retries, a rejected file in a successful batch and a reopened panel.
4. After the hosted pieces, build the local store (the ignored directory above) and document the clone and export contract in `ARCHITECTURE.md` in the same change that implements it. It needs the migration step, the media bundle and the offline export. Exercise an existing project, two independent clones and a deleted item. Remove legacy upload controls after both hosted and local flows can replace them.
