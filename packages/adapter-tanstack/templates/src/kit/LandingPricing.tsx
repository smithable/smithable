// Smithable app kit: a landing page's prices. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { buttonVariants } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { type Banded, type LandingLink, mark, Section, translated } from "./LandingSection";

function PricingView({
  id,
  texts,
  band = "none",
  cardLook,
  eyebrow,
  title,
  text,
  plans,
  link,
  highlight,
}: Banded & {
  title?: string;
  text?: string;
  /** The plan drawn forward, by its name. */
  highlight?: string;
  plans: {
    name?: string;
    price?: string;
    period?: string;
    text?: string;
    features?: string[];
    button?: string;
  }[];
  link?: LandingLink;
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Plans"). */
  eyebrow?: string;
}) {
  const forward = (name?: string) =>
    Boolean(highlight && name && name.trim().toLowerCase() === highlight.trim().toLowerCase());
  // With no title over them, the cards are the next level under the page's.
  const Under = title ? "h3" : "h2";
  return (
    <Section
      id={id ?? "pricing"}
      texts={texts}
      band={band}
      cardLook={cardLook}
      eyebrow={eyebrow}
      title={title}
      text={text}
    >
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {plans.map((plan, i) => (
          <li key={plan.name}>
            <Card
              data-part={forward(plan.name) ? "highlight" : undefined}
              className={cn(
                "flex h-full flex-col gap-4 p-card",
                forward(plan.name) && "border-primary ring-2 ring-primary",
              )}
            >
              <Under className="text-lg" {...mark(texts, `items.${i}.name`)}>
                {plan.name}
              </Under>
              {plan.price && (
                <p>
                  <span
                    className="text-3xl font-bold tabular-nums"
                    {...mark(texts, `items.${i}.price`)}
                  >
                    {plan.price}
                  </span>{" "}
                  {plan.period && (
                    <span className="text-muted-foreground" {...mark(texts, `items.${i}.period`)}>
                      {plan.period}
                    </span>
                  )}
                </p>
              )}
              {plan.text && (
                <p className="text-muted-foreground" {...mark(texts, `items.${i}.text`)}>
                  {plan.text}
                </p>
              )}
              {plan.features && (
                <ul className="flex-1 space-y-2">
                  {plan.features.map((feature, j) => (
                    <li key={feature} className="flex gap-2">
                      <Check aria-hidden className="mt-0.5 size-5 shrink-0 text-primary-text" />
                      <span {...mark(texts, `items.${i}.features.${j}`)}>{feature}</span>
                    </li>
                  ))}
                </ul>
              )}
              {link && (
                <Link
                  to={link.to}
                  className={buttonVariants({
                    variant: forward(plan.name) ? "default" : "outline",
                  })}
                >
                  <span {...mark(texts, `items.${i}.button`)}>{plan.button ?? link.label}</span>
                </Link>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export function Pricing(props: Parameters<typeof PricingView>[0]) {
  return PricingView(translated(props));
}
