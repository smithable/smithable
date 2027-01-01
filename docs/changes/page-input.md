### The engine

- A page or a section of your own can be asked for something in the page's address, such as a day or a search: `custom: Planner, input: { day: date, search: string }`. Its `load(caller, input)` is given the checked values, and the component `input` and `setInput`. The operation `setPageInput` sets them.
