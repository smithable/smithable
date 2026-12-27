### Fixes

- Renaming, changing or removing a field names the files in `src/custom/` that read or change its records with the functions in `#/generated/use/<model>.server`: a query, an action, a hook, a section. Before, only code that used the database's own tables was named, and an assistant was told "No custom code is affected."
