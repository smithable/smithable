### Fixes

- A field, a model or an action named as something the app uses itself is refused at once, with a name to use instead: a field `deletedAt` on a model with a trash, a model `Activity` in an app with sign-in, an action `download` on a page. Such an app was generated before, and then did not build.
- Renaming a field that shares its name with a column of the app's own, such as `ownerId`, moves the name and leaves the column to the app: every record keeps its owner, its place in the trash or its time on show. The renamed field starts empty, and the change says so.
