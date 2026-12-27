### Fixes

- Redo of a logo, a section's picture or a hero's film brings the file back too, with its record. Before, the app named a file that was not there.
- Redo of a change that takes values away asks first, as the change itself did, since records may have been written in between: `smithable redo --yes` on the command line, a question in Studio.
- An edit of one part of the spec, such as a key in Studio's form, can be redone after an undo.
- Redo is still offered when the app's runtime was brought up to date after the undo.
