import { app } from "#/generated/app";
import type { CustomSectionProps } from "#/generated/custom";
import { Hero, type LandingLink } from "#/kit/Landing";
import type { load } from "./RestaurantHero.load.server";

export function RestaurantHero({
  title,
  text,
  data: booking,
}: CustomSectionProps & { data: Awaited<ReturnType<typeof load>> }) {
  // The router renders absolute destinations as anchors. The kit types refer to app routes.
  const bookingLink = booking
    ? { to: booking as LandingLink["to"], label: "Book a table" }
    : undefined;

  return (
    <Hero
      layout="photo"
      title={title ?? app.name}
      subtitle={text}
      eyebrow="Waterfront restaurant"
      image={{
        src: "/images/restaurant-interior-p.webp",
        alt: "A light dining room with round tables and upholstered chairs, a wall lamp lit",
        kind: "photograph",
      }}
      link={{ to: "/menu", label: "See the menu" }}
      secondLink={bookingLink}
    />
  );
}
