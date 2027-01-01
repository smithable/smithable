### The engine

- A page of your own can have its records loaded with the page, as a section can: export `load(caller)` from `<Component>.load.server.ts` beside the component and run `smithable generate`. The component gets the result as `data`, and `refresh()` reads it again.
