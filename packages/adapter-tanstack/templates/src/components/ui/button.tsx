import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";
import { cn } from "#/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-(--button-radius) text-sm font-(--button-weight) transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background active:inset-ring-2 active:inset-ring-foreground/20 disabled:pointer-events-none disabled:border-transparent disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none [&_svg]:pointer-events-none [&_svg]:size-5 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary-hover",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive-hover",
        outline: "border border-input bg-card hover:bg-hover",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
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

/** Tells the form's fields what was typed or ticked in them before the page was ready. */
function takeOver(form: HTMLFormElement) {
  const ticks = (field: HTMLInputElement) => /^(checkbox|radio)$/.test(field.type);
  // All read first: the first one told draws the others anew, empty.
  const filled = [...form.elements]
    .filter((e) => e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement)
    .filter((field) => field.type !== "file")
    .filter((field) =>
      field instanceof HTMLInputElement && ticks(field)
        ? // Of a group's radio buttons the one chosen says it all.
          field.checked !== field.defaultChecked && (field.type !== "radio" || field.checked)
        : field.value !== field.defaultValue,
    )
    .map((field) => ({ field, typed: field.value }));
  for (const { field, typed } of filled) {
    if (field instanceof HTMLInputElement && ticks(field)) {
      field.checked = field.defaultChecked;
      field.click();
      continue;
    }
    // React hears of a value only when it differs from the last one set through the field itself.
    field.value = field.defaultValue;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, typed);
    field.dispatchEvent(new Event("input", { bubbles: true }));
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
  React.useEffect(() => {
    if (!early) return;
    const soon = setTimeout(() => {
      try {
        if (own.current?.form) takeOver(own.current.form);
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
