### The engine

- A section with a load file can call its `refresh()` prop to read its data again. The kiosk uses it to update the schedule when a stop ends and to retry if the connection drops.
