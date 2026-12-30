import * as React from "react";
import { cn } from "#/lib/utils";

// 16 px text on phones, so browsers do not zoom into a field being edited.
export const fieldClassName =
  "w-full min-w-0 rounded-md border border-input bg-card px-3 text-base text-foreground focus-visible:outline-hidden transition-[color,box-shadow] placeholder:text-muted-foreground hover:border-foreground/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:bg-muted disabled:text-muted-foreground aria-invalid:border-destructive aria-invalid:border-2 md:text-sm";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(fieldClassName, "h-control", className)} {...props} />;
}

const never = () => () => {};

/**
 * React writes a text area's own text back as it takes over a page. What was typed before that is
 * read first and put back, with the caret or selection, for the form's submit button to hand over
 * (button.tsx).
 */
export function Textarea({ className, ref, ...props }: React.ComponentProps<"textarea">) {
  const own = React.useRef<HTMLTextAreaElement>(null);
  React.useImperativeHandle(ref, () => own.current as HTMLTextAreaElement);
  const here = React.useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const [typed] = React.useState(() => {
    if (here || typeof document === "undefined" || !props.id) return undefined;
    const field = document.getElementById(props.id);
    return field instanceof HTMLTextAreaElement
      ? { value: field.value, place: [field.selectionStart, field.selectionEnd] as const }
      : undefined;
  });
  React.useLayoutEffect(() => {
    if (!own.current || typed === undefined || own.current.value === typed.value) return;
    own.current.value = typed.value;
    // Only while the person is still in the field: in some browsers this takes the focus back.
    if (own.current === document.activeElement) own.current.setSelectionRange(...typed.place);
  }, [typed]);
  return (
    <textarea ref={own} className={cn(fieldClassName, "min-h-24 py-2", className)} {...props} />
  );
}

export function NativeSelect({ className, ...props }: React.ComponentProps<"select">) {
  return <select className={cn(fieldClassName, "h-control pr-8", className)} {...props} />;
}

export function Checkbox({ className, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type="checkbox"
      className={cn(
        "size-5 rounded-sm accent-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
        className,
      )}
      {...props}
    />
  );
}

/** A block, so that a form's space under it counts, and no wider than its words: a press beside them is none on the field. */
export function Label({
  className,
  htmlFor,
  children,
  ...props
}: React.ComponentProps<"label"> & { htmlFor: string }) {
  return (
    <label
      htmlFor={htmlFor}
      className={cn("block w-fit text-sm font-semibold leading-5", className)}
      {...props}
    >
      {children}
    </label>
  );
}
