// Smithable app kit: a landing page's contact details. To change it, copy this file into
// src/custom/components/ and edit the copy.
import { useEffect, useRef, useState } from "react";
import { Card } from "#/components/ui/card";
import { cn } from "#/lib/utils";
import { focusTarget } from "./focus";
import { type Banded, ContactDetails, mark, Section, translated } from "./LandingSection";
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
  const details = hasDetails && (
    <ContactDetails texts={texts} address={address} phone={phone} email={email} hours={hours} />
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
