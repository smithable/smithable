// The names of a model's server functions, which pages and data modules share.

import { type ModelIR, pascal, plural } from "@smithable/core";

/** The trash's server functions of a model: its list, restore and removal for good. */
export function trashNames(model: ModelIR) {
  const many = pascal(plural(model.name));
  return {
    list: `trashed${many}`,
    restore: `restore${many}`,
    erase: `erase${many}`,
    cleared: `clearedWithTrashed${many}`,
  };
}

/** The server function behind a model's hearts (marketplace.md §2.3). */
export function savedToggle(model: ModelIR): string {
  return `toggleSaved${model.name}`;
}

/** The record page's Cancel for a model that occupies someone's time (appointments.md §4). */
export const cancelNames = (model: ModelIR) => ({
  state: `${model.name.charAt(0).toLowerCase()}${model.name.slice(1)}CancelState`,
  cancel: `cancelOwn${model.name}`,
});

/** The server function that says how many bookings lie in a time away, for its form to ask. */
export const bookedName = (model: ModelIR) =>
  `${model.name.charAt(0).toLowerCase()}${model.name.slice(1)}Booked`;

/** The server function that answers the picker of a model that occupies someone's time. */
export const timesName = (model: ModelIR) =>
  `${model.name.charAt(0).toLowerCase()}${model.name.slice(1)}Times`;

/** The reservation block's server functions for a model with a capacity, e.g. bookingPlaces. */
export function reserveNames(model: ModelIR) {
  const base = model.name.charAt(0).toLowerCase() + model.name.slice(1);
  return { places: `${base}Places`, book: `reserve${model.name}` };
}
