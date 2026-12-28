import { createServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { app } from "#/generated/app";
import type { CustomSectionProps } from "#/generated/custom";
import { currentCaller } from "#/generated/use/caller.server";
import { venues } from "#/generated/use/venue.server";
import { contactHref } from "#/kit/contact-href";
import { Hero, type LandingLink } from "#/kit/Landing";

const loadBooking = createServerFn().handler(async () => {
  const venue = await venues.first(await currentCaller());
  return contactHref(venue?.bookingUrl ?? undefined) ?? null;
});

export function RestaurantHero({ title, text }: CustomSectionProps) {
  const [booking, setBooking] = useState<string | null>(null);
  useEffect(() => {
    loadBooking().then(setBooking, () => setBooking(null));
  }, []);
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
