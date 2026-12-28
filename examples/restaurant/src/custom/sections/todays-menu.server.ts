// The menu of today, for whoever may open the menu page. Visitors may not read menus and dishes, since
// some are drafts or still to come, so this reads the one that is on past that rule. It is the
// owner's own file (.smithable/custom-code.json), so all that decides what it lets out stands here,
// and nothing of it in another file of src/custom/.
import { eq } from "drizzle-orm";
import { db } from "#/db";
import { dishes, menus } from "#/db/schema";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
import type { Caller } from "#/generated/use/caller.server";
import { accepted } from "#/kit/caller.server";
import { now } from "#/kit/now";
import { guardPage } from "#/kit/page-guard";
import { wallTime } from "#/kit/zoned";

type MenuPeriod = {
  id: number;
  kind: "regular" | "seasonal";
  startsOn: string | null;
  endsOn: string | null;
};

export function activeMenu<Menu extends MenuPeriod>(menus: readonly Menu[], date: string) {
  const seasonal = menus.filter(
    (menu): menu is Menu & { startsOn: string; endsOn: string } =>
      menu.kind === "seasonal" &&
      menu.startsOn !== null &&
      menu.endsOn !== null &&
      menu.startsOn <= date &&
      date <= menu.endsOn,
  );
  // The most recently started seasonal menu takes over, then the regular menu resumes.
  return (
    seasonal.sort((a, b) => b.startsOn.localeCompare(a.startsOn) || b.id - a.id)[0] ??
    menus.filter((menu) => menu.kind === "regular").sort((a, b) => b.id - a.id)[0]
  );
}

export async function todaysMenu(caller: Caller | null) {
  guardPage(pageAccess.menu, accepted(caller), "/menu");
  const date = wallTime(now(), app.timeZone).slice(0, 10);
  // Read together, so that the dishes are the menu's own.
  return db.transaction((tx) => {
    const published = tx.select().from(menus).where(eq(menus.status, "published")).all();
    const menu = activeMenu(published, date);
    if (!menu) return null;

    const rows = tx
      .select({
        id: dishes.id,
        name: dishes.name,
        service: dishes.service,
        section: dishes.section,
        description: dishes.description,
        dietaryTags: dishes.dietaryTags,
        price: dishes.price,
        smallPrice: dishes.smallPrice,
      })
      .from(dishes)
      .where(eq(dishes.menuId, menu.id))
      .orderBy(dishes.id)
      .all();
    return {
      name: menu.name,
      period: menu.kind === "seasonal" ? { from: menu.startsOn, to: menu.endsOn } : null,
      dishes: rows.map(({ dietaryTags, ...dish }) => ({
        ...dish,
        dietaryTags:
          dietaryTags
            ?.split(",")
            .map((tag) => tag.trim())
            .filter(Boolean) ?? [],
      })),
    };
  });
}
