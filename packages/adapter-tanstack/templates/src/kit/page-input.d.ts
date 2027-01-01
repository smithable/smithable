/** A day of the calendar as written in an address (`?day=2026-05-01`), else nothing. */
export declare function askedDay(value: unknown): string | undefined;
/** A number, else nothing. */
export declare function askedNumber(value: unknown): number | undefined;
/** A whole number, else nothing. */
export declare function askedWhole(value: unknown): number | undefined;
/** Yes or no, else nothing. */
export declare function askedYesNo(value: unknown): boolean | undefined;
/** A text of at most `max` characters; an empty one is none. */
export declare function askedText(value: unknown, max: number): string | undefined;
//# sourceMappingURL=page-input.d.ts.map