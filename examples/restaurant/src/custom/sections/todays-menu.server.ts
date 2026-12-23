// The menu of today, for whoever may open the menu page. Visitors may not read menus and dishes, since
// some are drafts or still to come, so this reads the one that is on past that rule. It is the
// owner's own file (.smithable/custom-code.json): what it lets out is decided here and in its test.
import { eq } from "drizzle-orm";
import { db } from "#/db";
import { dishes, menus } from "#/db/schema";
import { app } from "#/generated/app";
import { pageAccess } from "#/generated/pages";
import type { Caller } from "#/generated/use/caller.server";
import { accepted } from "#/kit/caller.server";
import { now } from "#/kit/now";
import { guardPage } from "#/kit/page-guard";
import { activeMenu, localServiceDay } from "./service";

export async function todaysMenu(caller: Caller | null) {
  guardPage(pageAccess.menu, accepted(caller), "/menu");
  const { date } = localServiceDay(now(), app.timeZone);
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
