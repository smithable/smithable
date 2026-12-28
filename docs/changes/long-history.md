### Fixes

- An app with a long history keeps all of it. Once the record of its changes passed 1 MiB (many themes, long texts), Changes in Studio was empty and undo, redo and earlier versions saw only the newest part. A history that cannot be read is now said, and never taken for a shorter one.
