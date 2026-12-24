### Fixes

- A merge no longer leaves the kept record without a reference that its state requires. A reference between the merged records is cleared, and where the kept one needs it, the merge is now refused with the field named (fix `merge-keeps-required`).
