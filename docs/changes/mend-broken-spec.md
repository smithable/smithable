### Fixes

- A `smithable.yml` with errors can be mended in Studio's Code page, or with `smithable op editSpec`: a whole new text without errors replaces it, and can be undone. What it takes away is asked for first, compared with the last version that had no errors. Before, saving the mended file was refused because of the errors it mended.
- A change refused because of errors a content, access, look or language file already had now says so. Before, it said that the change would make the file invalid. A file whose YAML cannot be read no longer stops the operation that replaces it.
