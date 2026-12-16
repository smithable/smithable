// The personal map's kinds and shapes, its sample values, and its limits.

import type { SiteImageContext } from "./image-context.js";
import type { SiteFacts } from "./site-facts.js";

export type SiteContentMode = "sample" | "full";
export type SitePersonalKind = "name" | "email" | "phone" | "address" | "identity";
export interface SitePersonalMap {
  version: 1;
  key: string;
  classification?: { business: boolean; person: boolean };
  nextPhoneOrdinal?: number;
  /** Words of its labels that are nobody's name, nor any person's here (site-personal-ordinary.ts). */
  ordinary?: string[];
  entries: {
    id: string;
    kind: SitePersonalKind;
    ordinal: number;
    original: string;
    replacement: string;
  }[];
  handles: { id: string; original: string; handle: string }[];
}
export interface SiteModelProjection {
  version: 1;
  contentMode: SiteContentMode;
  facts: SiteFacts;
  images: SiteImageContext[];
  description: string;
  personal: { version: 1; counts: Record<SitePersonalKind, number> };
}
export const KINDS: SitePersonalKind[] = ["name", "email", "phone", "address", "identity"];
// Version 2 expands the starter-name collision pool; safe version 1 choices stay pinned.
export const SITE_PERSONAL_SAMPLES = {
  version: 2,
  names: [
    "Elin Sjöberg",
    "Omar Haddad",
    "Emma Lindqvist",
    "Oskar Berg",
    "Aino Virtanen",
    "Nils Ek",
    "Maja Lindqvist",
    "Tomas Berg",
  ],
} as const;
export const MAX_TEXT = 8 * 1024 * 1024;
export const MAX_ENTRIES = 2000;
