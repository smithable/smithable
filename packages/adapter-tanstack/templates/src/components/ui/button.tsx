import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "#/lib/utils";

// A contrast theme takes a fill away: the edge then tells a filled button from plain text.
const edge = "forced-colors:border forced-colors:border-[ButtonBorder]";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-(--button-radius) text-sm font-(--button-weight) transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:inset-ring-2 active:inset-ring-foreground/20 disabled:pointer-events-none disabled:border-transparent disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none [&_svg]:pointer-events-none [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: `${edge} bg-primary text-primary-foreground hover:bg-primary-hover`,
        destructive: `${edge} bg-destructive text-destructive-foreground hover:bg-destructive-hover`,
        outline: "border border-input bg-card hover:bg-hover",
        secondary: `${edge} bg-secondary text-secondary-foreground hover:bg-secondary/80`,
        ghost: "hover:bg-hover",
      },
      size: {
        default: "h-control px-4",
        sm: "h-9 px-3 pointer-coarse:h-11",
        icon: "size-control",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

const never = () => () => {};

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const ticks = (field: Field): field is HTMLInputElement => /^(checkbox|radio)$/.test(field.type);

/** The forms whose early values a submit button has taken. */
const taken = new WeakSet<HTMLFormElement>();

/** What was entered in the form's fields before the page was ready, and what each held at first. */
function enteredEarly(form: HTMLFormElement) {
  return (
    [...form.elements]
      .filter(
        (e): e is Field =>
          e instanceof HTMLInputElement ||
          e instanceof HTMLTextAreaElement ||
          e instanceof HTMLSelectElement,
      )
      // A file is chosen through a button, which works only once the page is ready. A list of several
      // choices has more than its one value, so it is left as it is.
      .filter((field) => field.type !== "file" && field.type !== "select-multiple")
      .map((field) => ({
        field,
        entered: field.value,
        // Where somebody is in the text; a number or a date has no such place.
        place:
          field === document.activeElement && !(field instanceof HTMLSelectElement)
            ? ([field.selectionStart, field.selectionEnd] as const)
            : undefined,
        first:
          field instanceof HTMLSelectElement
            ? (
                [...field.options].find((o) => o.defaultSelected) ??
                [...field.options].find((o) => !o.disabled)
              )?.value
            : field.defaultValue,
      }))
      .filter(({ field, entered, first }) =>
        ticks(field)
          ? // Of a group's radio buttons the one chosen says it all.
            field.checked !== field.defaultChecked && (field.type !== "radio" || field.checked)
          : entered !== first,
      )
  );
}

/** Tells the form's fields what was entered in them before the page was ready. */
function handOver(early: ReturnType<typeof enteredEarly>) {
  for (const { field, entered, first, place } of early) {
    if (ticks(field)) {
      field.checked = field.defaultChecked;
      field.click();
      continue;
    }
    // Changed since, when React was there to hear of it.
    if (field.value !== entered && field.value !== first) continue;
    // React hears of a value only when it differs from the last one set through the field itself.
    field.value = first ?? "";
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(
      field,
      entered,
    );
    const event = field instanceof HTMLSelectElement ? "change" : "input";
    field.dispatchEvent(new Event(event, { bubbles: true }));
    if (place && place[0] !== null && !(field instanceof HTMLSelectElement))
      field.setSelectionRange(...place);
  }
}

/** A submit button is ready when its page is: until then it is disabled, as is sending by Enter. */
export function Button({
  className,
  variant,
  size,
  disabled,
  ref,
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  const own = React.useRef<HTMLButtonElement>(null);
  React.useImperativeHandle(ref, () => own.current as HTMLButtonElement);
  const here = React.useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  // Only a form that came with the page can have been filled in before it was ready.
  const [early] = React.useState(!here && props.type === "submit");
  const [ready, setReady] = React.useState(!early);
  // Read before anything draws the form again: the fields would be empty then.
  const entered = React.useRef<ReturnType<typeof enteredEarly>>([]);
  React.useLayoutEffect(() => {
    const form = own.current?.form;
    // Of a form's submit buttons the first one does it.
    if (!early || !form) return;
    if (!taken.has(form)) entered.current = enteredEarly(form);
    taken.add(form);
    // Somebody types on in a field emptied by a redraw: its text is back before the next letter.
    const before = ({ isTrusted, target }: Event) => {
      if (isTrusted)
        handOver(entered.current.filter((e) => e.field === target && e.field.value !== e.entered));
    };
    // What the person changes from here on React hears of itself, and it counts.
    const since = ({ isTrusted, target }: Event) => {
      if (isTrusted)
        entered.current = entered.current.filter(
          ({ field }) =>
            field !== target &&
            !(field.type === "radio" && field.name === (target as HTMLInputElement).name),
        );
    };
    form.addEventListener("beforeinput", before);
    form.addEventListener("input", since);
    return () => {
      form.removeEventListener("beforeinput", before);
      form.removeEventListener("input", since);
    };
  }, [early]);
  React.useEffect(() => {
    if (!early) return;
    const soon = setTimeout(() => {
      try {
        handOver(entered.current);
      } finally {
        setReady(true);
      }
    });
    return () => clearTimeout(soon);
  }, [early]);
  return (
    <button
      ref={own}
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled || !ready}
      {...props}
    />
  );
}

export { buttonVariants };
