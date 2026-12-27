### Fixes

- An undo that is stopped halfway (the machine sleeps or restarts, the process is killed) no longer leaves the development database apart from the files: the next change or undo first puts both back as they were, as it does for any other change.
- When a change or an undo fails and the development database cannot be put back, for example on a full disk, the answer says so, and nothing else runs until the database is back. Before, the answer was "Nothing was changed."
- The newest import can no longer be "undone" with its records left behind when the copy of the database from before it is gone. The answer says where to delete the records.
