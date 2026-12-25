### Fixes

- A page or an action that a role names in `smithable.auth.yml` can be removed: it goes out of the roles' `pages` or `actions`, and the confirmation says which roles lost it, and which are left with no page to open. Until now `removePage` and `removeAction` were refused until each role was changed first.
