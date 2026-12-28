import { useEffect, useRef, useState } from "react";
import { askedId, readAsked } from "./asked";

/**
 * The words waiting for Smith's box: the description a starter came instead of, then what an
 * ?ask=<id> link offers (asked.ts). The link's answer is read once and may be slow: one that comes
 * after the person typed, or after another project or another ask id was opened, is dropped. The
 * description waits only until it is sent (`described` is gone then), and so does a line that
 * quotes it.
 */
export function useAsked(described: string | undefined, read = readAsked) {
  const [restored, setRestored] = useState<string>();
  const [offered, setOffered] = useState<string>();
  const [kept, setKept] = useState<{ text: string; restored: boolean }>();
  useEffect(() => setRestored(described), [described]);
  // Raised by whatever makes an answer still on its way too late.
  const turn = useRef(0);
  const [handlers] = useState(() => ({
    /** A link's ?ask=<id>; an earlier id's answer is no longer wanted. */
    open: (search: string) => {
      const id = askedId(search);
      const opened = ++turn.current;
      if (id)
        void read(id).then((text) => {
          if (turn.current === opened) setOffered(text);
        });
    },
    /** The person typed or dictated into Smith's box, or another project was opened. */
    pass: () => {
      turn.current++;
    },
  }));
  const asked = restored ?? offered;
  return {
    ...handlers,
    /** For the box, until it takes them. */
    asked,
    /** Shown instead, the box holding other words. */
    line: kept && (!kept.restored || kept.text === described) ? kept.text : undefined,
    closeLine: () => setKept(undefined),
    /** The box took `asked`, or (`put` false) has words of the person's own. */
    taken: (put: boolean) => {
      if (!put && asked !== undefined) setKept({ text: asked, restored: restored !== undefined });
      if (restored !== undefined) setRestored(undefined);
      else setOffered(undefined);
    },
  };
}
