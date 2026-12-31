// Smithable app kit: a landing page's contact details. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { Clock, Mail, MapPin, Phone } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { contactHref } from "./contact-href";
import { focusTarget } from "./focus";
import { type Banded, mark, Section, translated } from "./LandingSection";
import { w } from "./words";

/**
 * Contact details (address with a map link, phone, email, opening hours one per line) and,
 * when the app has one, a form visitors send; `thanks` replaces it once sent.
 */
function ContactView({
  id,
  texts,
  band = "none",
  cardLook,
  eyebrow,
  title,
  text,
  address,
  phone,
  email,
  hours,
  thanks,
  form,
}: Banded & {
  title?: string;
  text?: string;
  address?: string;
  phone?: string;
  email?: string;
  hours?: string;
  thanks?: string;
  /**
   * The form; it calls `sent` once the message is stored, and stores it only when `human()`:
   * a field people never see stays empty, while form-filling bots fill it.
   */
  form?: (sent: () => void, human: () => boolean) => React.ReactNode;
  /** Where a button that leads to this part points. */
  id?: string;
  texts?: string;
  /** A short line over the title, e.g. what the section is ("Visit us"). */
  eyebrow?: string;
}) {
  const [sent, setSent] = useState(false);
  const trap = useRef<HTMLInputElement>(null);
  // The thanks replace a form that may have been taller than the screen: on a phone they would
  // land out of view. Brought into view and focused, so a screen reader reads them too (T2093).
  const thanksRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sent) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    thanksRef.current?.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
    focusTarget(thanksRef.current, { preventScroll: true });
  }, [sent]);
  const hasDetails = Boolean(address || phone || email || hours);
  const details = Boolean(address || phone || email || hours) && (
    <dl className="space-y-5">
      {address && (
        <div className="flex gap-3">
          <dt>
            <MapPin aria-hidden className="mt-0.5 size-5 text-primary-text" />
            <span className="sr-only">{w.address}</span>
          </dt>
          <dd>
            <p className="whitespace-pre-line" {...mark(texts, "address")}>
              {address}
            </p>
            {/* A plain link to Google Maps' search: nothing loads from
                Google before the click, so it needs no consent and no CSP entry. */}
            <a
              href={contactHref(
                `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`,
                address,
              )}
              className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0 text-sm text-primary-text underline-offset-4 hover:underline"
              rel="noopener noreferrer"
              target="_blank"
            >
              {w.openInGoogleMaps}
            </a>
          </dd>
        </div>
      )}
      {phone && (
        <div className="flex gap-3">
          <dt>
            <Phone aria-hidden className="mt-0.5 size-5 text-primary-text" />
            <span className="sr-only">{w.phone}</span>
          </dt>
          <dd>
            <a
              href={contactHref(`tel:${phone.replace(/[^+\d]/g, "")}`, phone)}
              className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0"
              {...mark(texts, "phone")}
            >
              {phone}
            </a>
          </dd>
        </div>
      )}
      {email && (
        <div className="flex gap-3">
          <dt>
            <Mail aria-hidden className="mt-0.5 size-5 text-primary-text" />
            <span className="sr-only">{w.email}</span>
          </dt>
          <dd>
            <a
              href={contactHref(`mailto:${email}`, email)}
              className="inline-flex min-h-11 min-w-11 items-center lg:min-h-0 lg:min-w-0"
              {...mark(texts, "email")}
            >
              {email}
            </a>
          </dd>
        </div>
      )}
      {hours && (
        <div className="flex gap-3">
          <dt>
            <Clock aria-hidden className="mt-0.5 size-5 text-primary-text" />
            <span className="sr-only">{w.openingHours}</span>
          </dt>
          <dd className="whitespace-pre-line" {...mark(texts, "hours")}>
            {hours}
          </dd>
        </div>
      )}
    </dl>
  );
  return (
    // A form without a heading of its own still says what it is.
    <Section
      id={id ?? "contact"}
      texts={texts}
      band={band}
      cardLook={cardLook}
      eyebrow={eyebrow}
      title={title ?? (form ? w.contactUs : undefined)}
      text={text}
    >
      {/* Details beside the form; a form alone is centred rather than left beside an empty column,
          while details alone keep to the start, as an address is read. */}
      <div
        className={cn(
          "grid gap-10",
          form && hasDetails ? "lg:grid-cols-2" : form ? "mx-auto max-w-2xl" : "max-w-2xl",
        )}
      >
        {details}
        {form &&
          (sent ? (
            <Card
              ref={thanksRef}
              tabIndex={-1}
              className="p-card focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <p role="status" className="text-lg" {...mark(texts, "thanks")}>
                {thanks ?? w.thankYou}
              </p>
            </Card>
          ) : (
            <div>
              {/* Off screen and out of the tab order: only a bot fills it in. */}
              <div aria-hidden className="absolute -left-[9999px] h-px w-px overflow-hidden">
                <label>
                  {w.leaveThisEmpty}
                  <input ref={trap} tabIndex={-1} autoComplete="off" name="company-website" />
                </label>
              </div>
              {/* The form draws its own card. */}
              {form(
                () => setSent(true),
                () => !trap.current?.value,
              )}
            </div>
          ))}
      </div>
    </Section>
  );
}

export function Contact(props: Parameters<typeof ContactView>[0]) {
  return ContactView(translated(props));
}
