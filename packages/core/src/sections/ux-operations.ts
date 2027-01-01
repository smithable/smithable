import "../content.js";
import "../diagnostics.js";
import "../look.js";
import "../operation.js";
import type { AnyOperation } from "../operation.js";
import "../patterns.js";
import "../record-emphasis.js";
import "../theme.js";
import "../theme-look-edit.js";
import "../ux.js";
import "../ux-capabilities.js";
import "./name-parts.js";

export type { ApplyThemeArgs } from "./ux-operations/theme.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import {
  setAiBadge,
  setAssistantDictation,
  setAssistantVoice,
  setPictureStyle,
  setTone,
} from "./ux-operations/app.js";
import {
  setCalendarCapacity,
  setCalendarColor,
  setCalendarFilters,
  setCalendarView,
} from "./ux-operations/calendar.js";
import { addDrawing } from "./ux-operations/drawing.js";
import { setFilterPick, setFiltersLook, setFiltersShown } from "./ux-operations/filters.js";
import {
  setControl,
  setFieldOrder,
  setFormColumns,
  setFormSections,
  setResults,
} from "./ux-operations/form.js";
import {
  removeLookOverride,
  setAppLook,
  setBuiltWith,
  setFrame,
  setLandingWidth,
  setSectionLook,
  setSiteHeader,
} from "./ux-operations/landing.js";
import {
  setBelow,
  setCardText,
  setColumns,
  setPhoneCards,
  setRowActions,
  setSort,
  setTableMark,
  setTotals,
  setView,
} from "./ux-operations/list.js";
import {
  setChrome,
  setIcon,
  setMenuActive,
  setMenuLayout,
  setMenuPlacement,
  setMenuTone,
} from "./ux-operations/menu.js";
import {
  setListRead,
  setRecordEmphasis,
  setRecordFirst,
  setRecordLines,
  setRecordList,
  setRecordPictures,
  setRecordRead,
  setRecordSummary,
} from "./ux-operations/record.js";
import { addTheme, applyTheme, resetThemeOverride, setTheme } from "./ux-operations/theme.js";

export const uxOperations: AnyOperation[] = [
  addTheme,
  addDrawing,
  applyTheme,
  setTheme,
  resetThemeOverride,
  removeLookOverride,
  setAppLook,
  setSectionLook,
  setFrame,
  setSiteHeader,
  setBuiltWith,
  setColumns,
  setPhoneCards,
  setTotals,
  setRecordList,
  setLandingWidth,
  setRecordSummary,
  setRecordEmphasis,
  setRecordFirst,
  setRecordPictures,
  setRecordRead,
  setListRead,
  setRecordLines,
  setFieldOrder,
  setTone,
  setIcon,
  setBelow,
  setControl,
  setFormSections,
  setFormColumns,
  setResults,
  setView,
  setAiBadge,
  setPictureStyle,
  setAssistantVoice,
  setAssistantDictation,
  setSort,
  setFiltersShown,
  setFilterPick,
  setFiltersLook,
  setMenuLayout,
  setMenuPlacement,
  setMenuTone,
  setChrome,
  setMenuActive,
  setCalendarColor,
  setCalendarCapacity,
  setCalendarView,
  setCalendarFilters,
  setTableMark,
  setRowActions,
  setCardText,
];
