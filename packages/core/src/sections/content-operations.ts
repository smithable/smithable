import type { AnyOperation } from "../operation.js";
import { setInitials, setLogo } from "./content-brand-operations.js";
import { addLanguage, removeLanguage, setLanguage } from "./content-language-operations.js";
import {
  keepPicture,
  removeMedia,
  setSectionFilm,
  setSectionPicture,
} from "./content-media-operations.js";
import { reviewPrivacyPage } from "./content-review-operations.js";
import {
  nameRecords,
  setAssistantTexts,
  setBusiness,
  setItems,
  setText,
  setTexts,
} from "./content-text-operations.js";

export const contentOperations: AnyOperation[] = [
  reviewPrivacyPage,
  setText,
  setTexts,
  setItems,
  setSectionPicture,
  removeMedia,
  setSectionFilm,
  keepPicture,
  nameRecords,
  setLanguage,
  addLanguage,
  removeLanguage,
  setLogo,
  setInitials,
  setAssistantTexts,
  setBusiness,
];
