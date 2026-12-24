### Fixes

- The check of an app's own code reads three places it passed over, each a way to the database without the access rules: a file added to `src/components/ui/`, `src/custom` as a link, and code in a `.d.ts` file. What an app already has there is written down once, as the first time, and stays allowed; what is new is refused.
