// What visitors are given past their right to read menus: the one that is on today, and nothing else.
import { afterEach, expect, test, vi } from "vitest";
import { dishes } from "#/generated/use/dish.server";
import { menus } from "#/generated/use/menu.server";
import { caller } from "#/kit/testing";
import { activeMenu, todaysMenu } from "./todays-menu.server";

const regular = { id: 1, kind: "regular", startsOn: null, endsOn: null } as const;
const holiday = { id: 2, kind: "seasonal", startsOn: "2026-12-24", endsOn: "2027-01-06" } as const;
const listed = [regular, holiday];

test("uses an inclusive holiday range before returning to the regular menu", () => {
  expect(activeMenu(listed, "2026-12-23")).toEqual(regular);
  expect(activeMenu(listed, "2026-12-24")).toEqual(holiday);
  expect(activeMenu(listed, "2027-01-06")).toEqual(holiday);
  expect(activeMenu(listed, "2027-01-07")).toEqual(regular);
});

test("selects the newest date in an overlap and leaves an empty catalog empty", () => {
  const feature = { ...holiday, id: 3, startsOn: "2026-12-31" } as const;
  expect(activeMenu([feature, holiday, regular], "2026-12-31")).toEqual(feature);
  expect(activeMenu([holiday], "2027-01-07")).toBeUndefined();
});

const page = vi.hoisted(() => ({ staffOnly: false }));
vi.mock("#/generated/pages", async (original) => {
  const pages = (await original()) as { pageAccess: Record<string, unknown> };
  return {
    ...pages,
    get pageAccess() {
      return page.staffOnly
        ? { ...pages.pageAccess, menu: pages.pageAccess.menus }
        : pages.pageAccess;
    },
  };
});
afterEach(() => {
  page.staffOnly = false;
});

const admin = caller("admin");
const menu = async (name: string, values: object) => {
  const made = await menus.create(admin, { name, kind: "regular", status: "published", ...values });
  await dishes.create(admin, {
    name: `${name}'s soup`,
    menuId: made.id,
    service: "lunch",
    price: 1200,
  });
};

test("a draft and a menu still to come give a visitor nothing", async () => {
  await menu("Draft", { status: "draft" });
  await menu("Next century", { kind: "seasonal", startsOn: "2126-01-01", endsOn: "2126-02-01" });
  expect(await todaysMenu(null)).toBeNull();
});

test("the menu that is on is given, with its own dishes only", async () => {
  await menu("Everyday", {});
  const given = await todaysMenu(null);
  expect(given).toMatchObject({ name: "Everyday", period: null });
  expect(given?.dishes.map((d) => d.name)).toEqual(["Everyday's soup"]);
});

test("someone who may not open the menu page is given nothing", async () => {
  page.staffOnly = true;
  await expect(todaysMenu(null)).rejects.toBeDefined();
  expect(await todaysMenu(admin)).toMatchObject({ name: "Everyday" });
});
