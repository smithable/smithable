// The preview editor (ARCHITECTURE §10.3): a Vite plugin that `smithable studio` adds to the
// app's own Vite config for the preview only. It injects a small runtime into the page that,
// in select mode, outlines the part of the spec under the pointer, reports a click to Studio,
// and lets table columns be dragged (or moved with Alt and the arrows). A record's value is
// selected as its field, never changed in place as text. The app's own builds never include it.

import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fontImportRuntime } from "@smithable/adapter-tanstack";
import { lookCommandRuntime } from "@smithable/core";
import { LOOK_FRAME_BODY } from "./look-frame-runtime.js";
import { lookGeneration } from "./look-generation.js";
import { type LookPreviewConfig, lookPreviewHandler } from "./look-preview.js";
import { RECORD_PROBE } from "./preview-discovery.js";
import { writeTreeFile } from "./tree-files.js";

/**
 * Studio's preview shows no AI badge (picture-kinds.md §3): a rule in the app's own stylesheet,
 * so it holds before the first paint, until the maker switches "Show AI badges here" on. The
 * app's own builds, and an app run in development outside Studio, never have it.
 */
export const BADGES_HIDDEN =
  'html:not([data-sm-badges]) [data-part="ai-mark"] { display: none !important; }';

/** The runtime, run in the preview page inside Studio's iframe. */
export const RUNTIME = `
if (typeof window !== "undefined" && window.parent !== window) {
  let design = new URLSearchParams(location.search).has("__sm_look");
  const designOnly = () => design ||= new URLSearchParams(location.search).has("__sm_look");
  let selecting = false;
  let studioShift = false;
  let temporary = false;
  // In Studio's Code mode a text is not changed in place: Studio opens its line instead.
  let code = false;
  let hovered = null;
  let dragged = null;
  let selected = null;
  let selectedSectionSelector = null;
  let watchSize = null;
  let watchSelection;
  const style = document.createElement("style");
  style.textContent =
    "[data-sm-hover]{outline:2px dashed #3b5bdb!important;outline-offset:2px;cursor:pointer!important}" +
    "[data-sm-selected]{outline:2px solid #3b5bdb!important;outline-offset:2px}" +
    "[data-sm-part=column][draggable=true]{cursor:grab!important}" +
    // A landing section runs to the window's edges: its box is drawn inside them, so all four sides show.
    "[data-kit=section][data-sm-hover],[data-kit=section][data-sm-selected]{outline-offset:-2px!important}" +
    // So does the app's menu, a bar across the top or a side menu at the window's edge (T1695).
    '[data-sm-concept^="navigation:"][data-sm-hover],[data-sm-concept^="navigation:"][data-sm-selected]{outline-offset:-2px!important}' +
    "html[data-sm-selecting] [data-sm-concept]{cursor:pointer!important}" +
    "html[data-sm-selecting] [data-sm-text]:hover{outline:2px dashed #e8590c!important;outline-offset:2px;cursor:text!important}" +
    // Being edited: an outline only, so the text keeps its own colors (a hero's white title on a pale box could not be read).
    "[data-sm-text][contenteditable=true]{outline:2px solid #e8590c!important;outline-offset:2px}" +
    // What the last change touched, outlined briefly and fading (motion.md 9a); still, without motion.
    "@keyframes sm-flash{from{outline-color:#e8590c}to{outline-color:transparent}}" +
    "[data-sm-flash]{outline:3px solid #e8590c!important;outline-offset:3px;animation:sm-flash 1.6s ease-out forwards}" +
    "@media (prefers-reduced-motion:reduce){[data-sm-flash]{animation:none}}";
  document.head.append(style);
  // Studio's origin, learned from its first message; until then only "ready" and "errored"
  // (which carry nothing of the app) go out, to any origin.
  let studio = null;
  let followContext = 0;
  const documentId = Date.now().toString(36) + Math.random().toString(36).slice(2);
  let navigationId = -1;
  let reportedPath = null;
  // Studio, and only Studio: a page on this machine, the preview's own site (behind the
  // service's proxy both are one origin), or the Studio origin the host names (STUDIO_ORIGIN, the
  // hosted service's s-<id> beside its p-<id> preview); never another site that frames it.
  const trusted = (origin) => /^https?:\\/\\/(localhost|127\\.0\\.0\\.1|\\[::1\\])(:\\d+)?$/.test(origin) || origin === location.origin || (globalThis.__smithableStudioOrigins || []).includes(origin);
  const post = (message) => {
    const target = studio ?? (message.type === "ready" || message.type === "errored" ? "*" : null);
    if (target) window.parent.postMessage({ source: "smithable-preview", ...message }, target);
  };
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:follow-context") return;
    if (!trusted(event.origin) || !Number.isSafeInteger(event.data.context) || event.data.context < followContext) return;
    studio = event.origin;
    followContext = event.data.context;
    // A sign-out seen before Studio first wrote (on the sign-in page it loaded) is told now.
    try {
      if (sessionStorage.getItem("smithable:signed-out-owed")) {
        sessionStorage.setItem("smithable:signed-out-owed", "");
        post({ type: "signed-out" });
      }
    } catch {}
  });
  // "Show AI badges here" (picture-kinds.md §3): the stylesheet hides the badge (BADGES_HIDDEN);
  // shown, the page keeps the published rule, so the maker sees what will be published.
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.type !== "smithable:show-badges" || !trusted(event.origin)) return;
    document.documentElement.toggleAttribute("data-sm-badges", event.data.on === true);
  });
  const markedAt = (element) => (element instanceof Element ? element.closest("[data-sm-concept]") : null);
  // A landing section (the kit's data-kit="section"), named by its texts' place in the content
  // file, "pages.<page>.<section>.<key>": what is picked where no closer part is marked.
  const footerSelector = "[data-kit=landing] > footer[data-part=footer]";
  const sectionAt = (element) => {
    if (!(element instanceof Element)) return null;
    const footer = element.closest(footerSelector);
    if (footer) {
      const navigation = footer.parentElement.querySelector(":scope > [data-sm-concept^='navigation:landing.']");
      const page = navigation?.dataset.smConcept.split(".")[1];
      if (!page) return null;
      return { element: footer, concept: "section:" + page + ".@footer" };
    }
    const section = element.closest("[data-kit=section][data-section]");
    const name = section?.dataset.section;
    const text = name && [...section.querySelectorAll("[data-sm-text^='pages.']")]
      .map((marked) => marked.dataset.smText.split("."))
      .find((path) => path[2] === name);
    return text ? { element: section, concept: "section:" + text[1] + "." + name } : null;
  };
  const clear = (attribute) => document.querySelectorAll("[" + attribute + "]").forEach((e) => e.removeAttribute(attribute));
  const fieldOf = (element) => element.dataset.smConcept.split(".")[1];
  const editing = (element) => element instanceof Element && Boolean(element.closest(
    'input, textarea, select, [contenteditable=true], [role=textbox]'
  ));
  const armed = () => selecting || temporary || studioShift;
  const controlAt = (target) => target instanceof Element && target.closest(
    "a, button, label, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch]"
  );
  const textAt = (element) => element instanceof Element
    ? element.closest("[data-sm-text]") ?? element.closest("a,button")?.querySelector("[data-sm-text]")
    : null;
  const heroButton = (text) =>
    text && /^pages[.][^.]+[.][^.]+[.](button|secondButton)$/.test(text.dataset.smText ?? "")
      ? text.closest("[data-hero] a, [data-hero] button")
      : null;
  const menuItemAt = (element) => {
    const link = element instanceof Element ? element.closest("a") : null;
    const mark = "[data-sm-part=menu-item]";
    return link?.matches(mark) ? link : link?.querySelector(mark);
  };
  const canPick = (event) => {
    if (selecting) return true;
    const target = event.target;
    if (!event.shiftKey || !(target instanceof Element) || editing(target)) return false;
    // Preview actions and menu items include the padding around their text.
    if (heroButton(textAt(target)) || menuItemAt(target)) return true;
    const mark = target.closest("[data-sm-concept], [data-sm-text]") ?? sectionAt(target)?.element;
    if (!mark) return false;
    const control = controlAt(target);
    return !control || control.contains(mark);
  };
  // Quiet: the same selection marked again (its page loaded anew), so Studio hears only where it is.
  const selectPart = (marked, concept, part = null, quiet = false) => {
    clear("data-sm-selected");
    selected = marked;
    selectedSectionSelector = concept.startsWith("section:")
      ? marked.matches(footerSelector)
        ? footerSelector
        : '[data-kit=section][data-section="' + CSS.escape(marked.dataset.section) + '"]'
      : null;
    marked.setAttribute("data-sm-selected", "");
    // A section drawn again (its look changed) stays selected.
    watchSelection ??= new MutationObserver(() => {
      if (!selected || selected.isConnected) return;
      const again = selectedSectionSelector && document.querySelector(selectedSectionSelector);
      if (!again) return loseSelection();
      selected = again;
      again.setAttribute("data-sm-selected", "");
      watchSize?.disconnect();
      watchSize?.observe(again);
      followSelection();
    });
    watchSize ??= new ResizeObserver(() => followSelection());
    watchSize.disconnect();
    watchSize.observe(marked);
    watchSelection.observe(document.body, { childList: true, subtree: true });
    const { left, right, top, bottom } = marked.getBoundingClientRect();
    const columns = part === "column"
      ? [...(marked.closest("tr")?.querySelectorAll("[data-sm-part=column]") ?? [])].map(fieldOf)
      : null;
    if (quiet) return post({ type: "selection-moved", anchor: { left, right, top, bottom } });
    const heading = concept.startsWith("section:") ? marked.querySelector("h1, h2") : null;
    post({
      // The page's address too: the app's menu belongs to no page, and Studio finds it from there (T1695).
      type: "select", concept, part, page: marked.dataset.smPage ?? null, path: location.pathname, columns,
      label: marked.matches(footerSelector) ? "Footer" : ((heading ?? marked).getAttribute("aria-label") || (heading ?? marked).textContent || "").trim().slice(0, 120),
      anchor: { left, right, top, bottom },
    });
  };
  // Where the selection is now, after the page scrolled or changed size: Studio keeps its form beside it.
  let moving = 0;
  const followSelection = () => {
    if (!selected || moving) return;
    moving = requestAnimationFrame(() => {
      moving = 0;
      if (!selected?.isConnected) return;
      const { left, right, top, bottom } = selected.getBoundingClientRect();
      post({ type: "selection-moved", anchor: { left, right, top, bottom } });
    });
  };
  window.addEventListener("scroll", followSelection, true);
  window.addEventListener("resize", followSelection);
  // Studio shows its Select button on while Shift is held in the page (T1238), and off again.
  let shiftTold = false;
  const paintSelect = () => {
    const active = Boolean(armed());
    if (temporary !== shiftTold) {
      shiftTold = temporary;
      post({ type: "shift", on: temporary });
    }
    document.documentElement.toggleAttribute("data-sm-selecting", active);
    clear("data-sm-hover");
    hovered = null;
    if (!active) dragged = null;
    // Remove the attribute when disarming, even if the page has not hydrated yet.
    document.querySelectorAll("[data-sm-part=column]").forEach((column) =>
      active ? (column.draggable = true) : column.removeAttribute("draggable")
    );
  };
  const clearSelection = () => {
    selected = null;
    selectedSectionSelector = null;
    watchSelection?.disconnect();
    watchSize?.disconnect();
    clear("data-sm-selected");
    clear("data-sm-hover");
  };
  // Escape says so: with nothing selected in Studio, only it ends Select there.
  const loseSelection = (escape) => {
    clearSelection();
    post({ type: "selection-cleared", ...(escape ? { escape: true } : {}) });
  };
  // A section picked before its page loaded again (its look changed) is marked again once it shows,
  // or given up after ten seconds when it never does.
  const reselect = (origin, concept) => {
    const name = typeof concept === "string" ? /^section:[^.]+[.](.+)$/.exec(concept)?.[1] : null;
    if (!name) return;
    studio = origin;
    const find = () => document.querySelector('[data-kit=section][data-section="' + CSS.escape(name) + '"]');
    if (find()) return selectPart(find(), concept, null, true);
    const waiting = new MutationObserver(() => {
      if (!find()) return;
      waiting.disconnect();
      selectPart(find(), concept, null, true);
    });
    waiting.observe(document.body, { childList: true, subtree: true });
    setTimeout(() => {
      waiting.disconnect();
      if (!selected) post({ type: "selection-cleared" });
    }, 10000);
  };
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || !trusted(event.origin)) return;
    if (event.data?.type === "smithable:clear-selection") clearSelection();
    if (event.data?.type === "smithable:reselect") return reselect(event.origin, event.data.concept);
    if (event.data?.type !== "smithable:reveal-selection" || event.origin !== studio || !selected) return;
    const bottom = event.data.bottom;
    if (!Number.isFinite(bottom) || bottom <= 0) return;
    const overlap = selected.getBoundingClientRect().bottom - Math.min(window.innerHeight, bottom);
    if (overlap > 0) window.scrollBy({ top: overlap, behavior: "instant" });
  });

  // What a change touched: its field, table or form, or text, flashed once. What the page does
  // not show yet (a renamed field, until the update reaches the page) flashes when it appears.
  const flashing = new WeakMap();
  const flash = (element) => {
    clearTimeout(flashing.get(element));
    element.setAttribute("data-sm-flash", "");
    flashing.set(element, setTimeout(() => element.removeAttribute("data-sm-flash"), 1600));
  };
  let watching = null;
  let pending = null;
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:highlight") return;
    if (!trusted(event.origin)) return;
    studio = event.origin;
    // Studio hears when the page has flashed (with the key it sent), so a change is flashed
    // once however often the page reloads for it, and never lost to a reload without it.
    const key = event.data.key ?? null;
    // Not before React has hydrated the page: an attribute on the server's HTML before then is a
    // mismatch React warns of and never patches (T1657). A page that never hydrates (a crash)
    // is flashed after ten seconds anyway, so Studio hears. Hydration may replace the element:
    // what is flashed is what matches once hydrated, and a newer request ends an older wait.
    const late = Date.now() + 10000;
    const done = () => {
      pending = null;
      const now = document.querySelectorAll(selector);
      if ((document.body.dataset.hydrated !== "true" || !now.length) && Date.now() < late)
        return void (pending = setTimeout(done, 100));
      now.forEach(flash);
      // What the change touched is brought into view: a new field below the fold was flashed
      // where nobody saw it while the guide said "here it is" (T1668). Nothing moves when it shows,
      // and only the page scrolls: scrollIntoView would move Studio around the preview too.
      const shown = now[0]?.getBoundingClientRect?.();
      const by = !shown
        ? 0
        : shown.top < 0
          ? shown.top
          : Math.max(0, Math.min(shown.bottom - window.innerHeight, shown.top));
      if (by) window.scrollBy({ top: by, behavior: "instant" });
      post({ type: "flashed", key });
    };
    const selector = (event.data.concepts ?? [])
      .map((concept) =>
        concept.startsWith("text:")
          ? '[data-sm-text="' + CSS.escape(concept.slice(5)) + '"]'
          : '[data-sm-concept="' + CSS.escape(concept) + '"]',
      )
      .join(",");
    if (!selector) return;
    watching?.disconnect();
    clearTimeout(pending);
    if (document.querySelectorAll(selector).length) return done();
    const observer = new MutationObserver(() => {
      if (designOnly()) return observer.disconnect();
      const now = document.querySelectorAll(selector);
      if (!now.length) return;
      observer.disconnect();
      done();
    });
    watching = observer;
    // A renamed field may keep its element and change only its marker.
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-sm-concept", "data-sm-text"],
    });
    // A page that never shows it (the field is on another page) stops watching after a minute;
    // a regeneration under load can take longer than a few seconds to reach the page.
    setTimeout(() => observer.disconnect(), 60000);
  });

  // A theme tried on without a regeneration (docs/design/theme-lab.md §3): the theme lab or
  // Studio sends the CSS themeCss writes, and it replaces the app's own until the page reloads
  // or an empty one takes it off (the first-look picker's Cancel).
  // Only from the page this preview is in, and only from this machine. The fonts' bare imports
  // become the paths Vite serves them at (every app has all seven).
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:theme-css") return;
    if (!trusted(event.origin)) return;
    if (typeof event.data.css !== "string") return;
    // An empty one takes a tried theme off again: the app's own theme.css shows.
    if (!event.data.css) {
      document.getElementById("sm-theme")?.remove();
      return;
    }
    let sheet = document.getElementById("sm-theme");
    if (!sheet) {
      sheet = document.createElement("style");
      sheet.id = "sm-theme";
    }
    // The lab's Light and Dark choose the frame's mode: the app's own picker is not offered.
    sheet.textContent = (${fontImportRuntime("local")})(event.data.css)
      + '\\n[data-part="appearance"] { display: none !important; }';
    // Last in the head, so its variables win over the app's theme.css.
    document.head.append(sheet);
    // A frame shown in one mode (the theme lab's light and dark frames): every rule for the dark
    // color scheme then always applies, or never, whatever the visitor's own setting.
    // A rule that pairs the scheme with another condition (a width) loses that condition: the
    // kit has none.
    if (event.data.mode === "light" || event.data.mode === "dark") {
      scheme = event.data.mode;
      applyScheme();
    }
  });
  let scheme = "";
  const applyScheme = () => {
    const walk = (rules) => {
      for (const rule of rules) {
        if (rule.media) {
          if (rule.smScheme === undefined && rule.media.mediaText.includes("prefers-color-scheme: dark"))
            rule.smScheme = rule.media.mediaText;
          if (rule.smScheme !== undefined)
            rule.media.mediaText = scheme === "dark" ? "all" : "not all";
        }
        if (rule.cssRules) walk(rule.cssRules);
      }
    };
    for (const sheet of document.styleSheets) {
      try {
        walk(sheet.cssRules);
      } catch {}
    }
    // An app of this version shows dark by its <html data-appearance> (src/kit/appearance.ts).
    document.documentElement.dataset.appearance = scheme;
    document.documentElement.style.colorScheme = scheme;
  };
  // Bounded discovery runs inside the currently authorized rendered list. The parent must
  // own this actual iframe; hosted authorization is supplied separately by the host adapter.
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:discover-record") return;
    if (!trusted(event.origin)) return;
    const { request, base } = event.data;
    if (typeof request !== "string" || request.length > 100 || typeof base !== "string" || base.length > 1000) return;
    const until = Date.now() + 15000;
    const read = () => {
      if (document.body.dataset.hydrated !== "true" && Date.now() < until) return setTimeout(read, 100);
      const path = location.pathname === base ? (${RECORD_PROBE})(base) : undefined;
      window.parent.postMessage({source:"smithable-preview",type:"record-discovered",request,path,
        status:location.pathname === "/sign-in" ? "sign-in" : path ? "found" : "empty"},event.origin);
    };
    read();
  });
  // The theme lab signs itself in through the app's development sign-in (a button for each
  // role, there only in development): asked from the page this preview is in on this machine,
  // the sign-in page clicks the role's button once it is ready.
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:dev-sign-in") return;
    if (!trusted(event.origin)) return;
    const started = Date.now();
    const tryClick = () => {
      if (designOnly()) return;
      const buttons = [...document.querySelectorAll("[data-dev-role]")];
      const button =
        buttons.find((b) => b.dataset.devRole === event.data.role);
      if (location.pathname !== "/sign-in" && document.body.dataset.hydrated === "true") {
        window.parent.postMessage({source:"smithable-preview",type:"signed-in",path:location.pathname},event.origin);
      } else if (document.body.dataset.hydrated === "true" && button) {
        button.click();
        setTimeout(tryClick, 200);
      }
      else if (Date.now() - started < 20000) setTimeout(tryClick, 200);
    };
    tryClick();
  });
  // The theme lab shows a theme's motion: the page scrolls slowly to its end and back, so what
  // moves as it comes into view moves (same parent-and-machine rule).
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:motion-tour") return;
    if (!trusted(event.origin)) return;
    const end = document.documentElement.scrollHeight - window.innerHeight;
    const started = Date.now();
    const step = () => {
      const done = Math.min((Date.now() - started) / 5000, 1);
      window.scrollTo(0, end * done);
      if (done < 1) setTimeout(step, 16);
      else setTimeout(() => window.scrollTo(0, 0), 1500);
    };
    step();
  });
  // Sheets the page adds later (a route's own styles) follow the same mode.
  new MutationObserver(() => !designOnly() && scheme && applyScheme()).observe(document.head, { childList: true });

  window.addEventListener("message", (event) => {
    // Only the page this preview is in: Studio.
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:select-mode") return;
    if (!trusted(event.origin)) return;
    studio = event.origin;
    if (Number.isSafeInteger(event.data.followContext) && event.data.followContext >= followContext) followContext = event.data.followContext;
    report();
    selecting = Boolean(event.data.on);
    studioShift = Boolean(event.data.shift);
    code = Boolean(event.data.code);
    // Visible to people (a cursor) and to tests: the page is in select mode.
    paintSelect();
  });
  document.addEventListener("mouseover", (event) => {
    if (designOnly()) return;
    hovered?.removeAttribute("data-sm-hover");
    hovered = null;
    if (!canPick(event)) return;
    hovered = heroButton(textAt(event.target))
      ?? menuItemAt(event.target)?.closest("a")
      ?? markedAt(event.target)
      ?? sectionAt(event.target)?.element
      ?? null;
    hovered?.setAttribute("data-sm-hover", "");
    if (hovered?.dataset.smPart === "column") hovered.draggable = true;
  }, true);
  // A text marked with its place in smithable.content.yml is changed in place: Enter or
  // leaving it saves, Escape cancels.
  document.addEventListener("click", (event) => {
    if (designOnly() || !canPick(event)) return;
    const text = textAt(event.target);
    if (!text || text.isContentEditable) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (code) {
      selectPart(text, "text:" + text.dataset.smText);
      return;
    }
    const button = heroButton(text);
    if (button) {
      selectPart(button, "text:" + text.dataset.smText);
      return;
    }
    const before = text.textContent;
    text.contentEditable = "true";
    text.focus();
    document.getSelection().selectAllChildren(text);
    // The listeners go first: turning editing off blurs the text, and a blur still listened to
    // would save it a second time (one change, two commits).
    const done = (save) => {
      text.removeEventListener("keydown", keys);
      text.removeEventListener("blur", blur);
      text.contentEditable = "false";
      const after = text.textContent.trim();
      if (save && after && after !== before.trim()) post({ type: "text", path: text.dataset.smText, text: after });
      else text.textContent = before;
    };
    const keys = (e) => {
      if (e.key === "Enter") { e.preventDefault(); done(true); }
      if (e.key === "Escape") done(false);
    };
    const blur = () => done(true);
    text.addEventListener("keydown", keys);
    text.addEventListener("blur", blur);
  }, true);
  document.addEventListener("click", (event) => {
    if (designOnly() || !canPick(event)) return;
    const marked = menuItemAt(event.target) ?? markedAt(event.target);
    event.preventDefault();
    event.stopPropagation();
    if (!marked) {
      const section = sectionAt(event.target);
      // A click on the section's picture opens its form at the picture.
      const picture = event.target instanceof Element && event.target.closest("img, picture");
      if (section) selectPart(section.element, section.concept, picture ? "picture" : null);
      return;
    }
    // A selected column takes the keys, so Alt and the arrows move it.
    if (marked.dataset.smPart === "column") {
      marked.tabIndex = -1;
      marked.focus({ preventScroll: true });
    }
    // A column comes with its table's columns, so Studio can hide it or change their order.
    selectPart(marked, marked.dataset.smConcept, marked.dataset.smPart ?? null);
  }, true);
  // Dropping a column header on another moves it there.
  document.addEventListener("dragstart", (event) => {
    if (designOnly()) return;
    const marked = markedAt(event.target);
    if (canPick(event) && marked?.dataset.smPart === "column") dragged = marked;
  });
  document.addEventListener("dragover", (event) => {
    if (designOnly()) return;
    if (dragged && markedAt(event.target)?.dataset.smPart === "column") event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    if (designOnly()) return;
    const target = markedAt(event.target);
    if (!dragged || target?.dataset.smPart !== "column" || target === dragged) return;
    event.preventDefault();
    const headers = [...target.closest("tr").querySelectorAll("[data-sm-part=column]")];
    const order = headers.filter((h) => h !== dragged);
    order.splice(order.indexOf(target) + (headers.indexOf(dragged) < headers.indexOf(target) ? 1 : 0), 0, dragged);
    post({ type: "columns", page: target.dataset.smPage, columns: order.map(fieldOf) });
    dragged = null;
  });
  // Ctrl+Z (Cmd+Z) outside a text field undoes the last change, as it does in Studio. Heard as
  // the key goes down to the page, so a page that stops a key on its way back up never hides it.
  document.addEventListener("keydown", (event) => {
    const t = event.target;
    const typing = editing(t);
    if (!designOnly() && !typing && event.key === "Shift" && !temporary) {
      temporary = true;
      paintSelect();
    }
    if (!designOnly() && !typing && event.key === "Escape" && (armed() || selected)) {
      event.preventDefault();
      temporary = false;
      loseSelection(true);
      paintSelect();
    }
    if (!designOnly() && (event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "z" && !typing) {
      event.preventDefault();
      post({ type: "undo" });
    }
    // A selected column moves with Alt+Left and Alt+Right: the drag's keyboard way (A 231).
    const chosen = !designOnly() && (selecting || event.shiftKey) && selected?.dataset.smPart === "column" ? selected : null;
    if (chosen && event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight") && !typing) {
      const headers = [...(chosen.closest("tr")?.querySelectorAll("[data-sm-part=column]") ?? [])];
      const at = headers.indexOf(chosen);
      const to = at + (event.key === "ArrowLeft" ? -1 : 1);
      event.preventDefault();
      if (to >= 0 && to < headers.length) {
        headers.splice(at, 1);
        headers.splice(to, 0, chosen);
        post({ type: "columns", page: chosen.dataset.smPage, columns: headers.map(fieldOf) });
      }
      return;
    }
    if (!designOnly() && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === "Enter" && hovered instanceof HTMLElement && (selecting || (event.shiftKey && !controlAt(t)))) {
        event.preventDefault();
        if (selecting) hovered.click();
        else hovered.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, shiftKey: true }));
        return;
      }
      const move = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 })[event.key];
      if (selecting && move) {
        const parts = [...document.querySelectorAll("[data-sm-concept], [data-sm-text]")]
          .filter((element) => element.getClientRects().length && !editing(element));
        if (parts.length) {
          const at = parts.indexOf(hovered ?? selected ?? t);
          clear("data-sm-hover");
          hovered = parts[((at < 0 && move < 0 ? 0 : at) + move + parts.length) % parts.length];
          hovered.setAttribute("data-sm-hover", "");
          hovered.scrollIntoView({ block: "nearest", inline: "nearest" });
          event.preventDefault();
        }
      }
    }
    // Ctrl+R (Cmd+R) in the preview reloads the preview alone, not Studio around it.
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === "r") {
      event.preventDefault();
      location.reload();
    }
  }, true);
  const releaseShift = () => {
    if (!temporary && !studioShift) return;
    temporary = false;
    studioShift = false;
    paintSelect();
  };
  document.addEventListener("keyup", (event) => { if (event.key === "Shift") releaseShift(); }, true);
  window.addEventListener("blur", releaseShift);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseShift(); });
  // A sideways swipe over the page where nothing under the finger scrolls sideways itself: on a
  // phone, Studio's row goes on to the next window (A 174). Vertical panning stays the page's.
  let touch = null;
  const sideways = (element) => {
    for (let e = element; e && e !== document.documentElement; e = e.parentElement) {
      if (e instanceof HTMLInputElement && e.type === "range") return true;
      if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true;
    }
    return false;
  };
  document.addEventListener("touchstart", (event) => {
    const t = event.touches[0];
    // A second finger (a pinch) is no swipe: what the first began is dropped.
    touch = t && event.touches.length === 1 && !sideways(event.target) ? { x: t.clientX, y: t.clientY, at: Date.now() } : null;
  }, { passive: true });
  document.addEventListener("touchend", (event) => {
    const t = event.changedTouches[0];
    if (!touch || !t) return;
    const dx = t.clientX - touch.x;
    const dy = t.clientY - touch.y;
    const ms = Math.max(1, Date.now() - touch.at);
    touch = null;
    if (Math.abs(dx) > Math.abs(dy) * 1.5 && (Math.abs(dx) > innerWidth / 3 || (Math.abs(dx) > 40 && Math.abs(dx) / ms > 0.5)))
      post({ type: "swipe", direction: dx < 0 ? 1 : -1 });
  }, { passive: true });
  // The place on a page survives Studio loading it again after a change (studio-v2 §2): its
  // scroll, kept with its address, is put back once the page is hydrated and long enough.
  const PLACE = "smithable:place";
  const here = () => location.pathname + location.search;
  let saving;
  window.addEventListener(
    "scroll",
    () => {
      clearTimeout(saving);
      saving = setTimeout(() => {
        try {
          sessionStorage.setItem(PLACE, JSON.stringify({ path: here(), y: window.scrollY }));
        } catch {}
      }, 150);
    },
    { passive: true },
  );
  try {
    const kept = JSON.parse(sessionStorage.getItem(PLACE) ?? "null");
    if (kept?.y > 0 && kept.path === here()) {
      const until = Date.now() + 5000;
      const restore = () => {
        const fits = document.documentElement.scrollHeight - window.innerHeight >= kept.y;
        if ((document.body.dataset.hydrated === "true" && fits) || Date.now() > until)
          window.scrollTo(0, kept.y);
        else setTimeout(restore, 100);
      };
      restore();
    }
  } catch {}
  // The page the preview is on, for Studio's address bar: after every navigation, including
  // the app's own (the router uses the History API) and Back.
  const report = () => {
    designOnly();
    const path = location.pathname + location.search;
    if (reportedPath !== path) {
      navigationId++;
      if (reportedPath !== null && selected) loseSelection();
    }
    reportedPath = path;
    post({ type: "navigated", path, documentId, navigationId, followContext });
  };
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name];
    history[name] = function (...args) {
      const result = original.apply(this, args);
      report();
      return result;
    };
  }
  window.addEventListener("popstate", report);
  // The owner sees the preview signed in as an administrator: whenever it shows the sign-in page,
  // once its buttons work, the development "Sign in as admin" is pressed, also after a session
  // was lost (the server started again, a checkpoint's database put back). Only after the owner
  // pressed Sign out in it does the sign-in page stay, to try another role, for the browser session.
  // The click only starts a sign-out: it counts once it worked, within fifteen seconds (T1911):
  // the page no longer offers Sign out and the app's own session answer is nobody, or the very
  // next page loaded is the sign-in page. A sign-out that failed leaves the preview signed in,
  // and Studio still says as whom.
  const SIGNED_OUT = "smithable:signed-out";
  const SIGNING_OUT = "smithable:signing-out";
  const signedOut = () => {
    try {
      sessionStorage.setItem(SIGNING_OUT, "");
      sessionStorage.setItem(SIGNED_OUT, "1");
      // Kept across a page load until Studio, once it writes, has been told.
      if (!studio) sessionStorage.setItem("smithable:signed-out-owed", "1");
    } catch {}
    // Studio says whom the preview is signed in as: after this, nobody (T1705).
    if (studio) post({ type: "signed-out" });
  };
  const signingOut = () => {
    try {
      return Date.now() - Number(sessionStorage.getItem(SIGNING_OUT) || 0) < 15000;
    } catch {
      return false;
    }
  };
  // Only the first page loaded after the click may count it; any other page uses the mark up.
  if (location.pathname === "/sign-in" && signingOut()) signedOut();
  else
    try {
      sessionStorage.setItem(SIGNING_OUT, "");
    } catch {}
  document.addEventListener(
    "click",
    (event) => {
      if (!event.target?.closest?.('[data-part="sign-out"]')) return;
      try {
        sessionStorage.setItem(SIGNING_OUT, String(Date.now()));
      } catch {}
      let done = false;
      let asking = false;
      const watch = setInterval(() => {
        if (done || asking) return;
        if (!signingOut()) {
          done = true;
          return clearInterval(watch);
        }
        if (document.querySelectorAll('[data-part="sign-out"]').length) return;
        // Sign out gone is not proof (a menu may have closed): the app's session must be gone.
        asking = true;
        window
          .fetch("/api/auth/get-session", { cache: "no-store", credentials: "same-origin" })
          .then((answer) => (answer.ok ? answer.json() : { failed: true }))
          .then((session) => {
            if (session !== null || done) return;
            done = true;
            clearInterval(watch);
            signedOut();
          })
          .catch(() => {})
          .finally(() => {
            asking = false;
          });
      }, 200);
    },
    true,
  );
  const signIn = setInterval(() => {
    if (designOnly()) return clearInterval(signIn);
    if (location.pathname !== "/sign-in") return clearInterval(signIn);
    if (document.body.dataset.hydrated !== "true") return;
    clearInterval(signIn);
    // Studio's Follow asks for a sample user (?as=): the page signs in as them, never as admin (T1752).
    if (new URLSearchParams(location.search).has("as")) return;
    try {
      if (sessionStorage.getItem(SIGNED_OUT)) return;
    } catch {
      return;
    }
    [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Sign in as admin")?.click();
  }, 100);
  // A page whose stylesheet did not come (the theme's variables are missing once it has loaded)
  // says so: the dev server can keep failing it until it starts again (Studio review finding 3).
  const styled = () => {
    setTimeout(() => {
      if (!getComputedStyle(document.documentElement).getPropertyValue("--font-body").trim())
        post({ type: "unstyled" });
    }, 1500);
  };
  if (document.readyState === "complete") styled();
  else window.addEventListener("load", styled, { once: true });
  // A page that crashed while the app was taking in a change (the root's error page: a loader
  // or a server function met the dev server mid-rebuild) is loaded again once the server
  // answers, up to six times for an address, each wait twice the last (1.5 s up to 12 s, so a
  // rebuild that takes half a minute is outlasted), and does not say it is ready, so Studio
  // keeps the last good page on screen meanwhile; the seventh time the error is shown as it is.
  const CRASHES = "smithable:crashes";
  const crashes = () => {
    try {
      return JSON.parse(sessionStorage.getItem(CRASHES) || "{}");
    } catch {
      return {};
    }
  };
  const crashed = document.querySelectorAll("[data-kit=error]").length > 0;
  const kept = crashes();
  const counted = Object.hasOwn(kept, location.pathname) && Number.isInteger(kept[location.pathname]) ? kept[location.pathname] : 0;
  const tries = crashed ? counted + 1 : 0;
  // A good load, and the seventh crash (shown), forget the address, so a later crash is tried again.
  // Where nothing can be stored, nothing is tried again either, so no reload goes on forever.
  const remember = (count) => {
    try {
      const rest = Object.fromEntries(Object.entries(kept).filter(([path]) => path !== location.pathname));
      sessionStorage.setItem(CRASHES, JSON.stringify(count ? { ...rest, [location.pathname]: count } : rest));
      return true;
    } catch {
      return false;
    }
  };
  if (crashed) post({ type: "errored", tries });
  const TRIES = 6;
  if (crashed && tries <= TRIES && remember(tries)) {
    // Loaded again once the server renders this page cleanly: its own address, with the
    // page's cookies, answered without the error page's mark (a not-found page counts as clean).
    let asking = false;
    const retry = setInterval(() => {
      if (asking) return;
      asking = true;
      const clean = window.fetch
        ? window.fetch(location.href, { cache: "no-store" }).then(
            (r) => (r.status < 500 ? r.text().then((t) => !/data-kit="error"/.test(t)) : false),
            () => false,
          )
        : Promise.resolve(true);
      clean.then((ok) => {
        asking = false;
        if (!ok) return;
        clearInterval(retry);
        location.reload();
      });
    }, Math.min(1500 * 2 ** (tries - 1), 12000));
  } else {
    if (counted) remember(0);
    post({ type: "ready" });
    // The dev server's own error overlay (a page updated while the app was still writing a file
    // it imports) that stays two seconds is treated the same way: the page is loaded again, up
    // to three times in a row (ten quiet seconds end a row), then it is left as it is.
    const OVERLAYS = "smithable:overlays";
    const overlays = () => {
      try {
        const n = Number(sessionStorage.getItem(OVERLAYS));
        return Number.isInteger(n) ? n : 0;
      } catch {
        return 0;
      }
    };
    const keep = (n) => {
      try {
        sessionStorage.setItem(OVERLAYS, String(n));
        return true;
      } catch {
        return false;
      }
    };
    const overlaid = () => document.querySelectorAll("vite-error-overlay").length > 0;
    let waiting = false;
    let quiet = setTimeout(() => keep(0), 10000);
    new MutationObserver(() => {
      if (waiting || !overlaid()) return;
      waiting = true;
      clearTimeout(quiet);
      setTimeout(() => {
        waiting = false;
        if (!overlaid()) {
          quiet = setTimeout(() => keep(0), 10000);
          return;
        }
        const row = overlays() + 1;
        post({ type: "errored", tries: row });
        if (row > 3) {
          keep(0);
          return;
        }
        if (keep(row)) location.reload();
      }, 2000);
    }).observe(document.body, { childList: true });
  }
}
`;

const ID = "virtual:smithable-editor";

/** The Vite plugin: serves the runtime and imports it from the app's router module. */
/** The parts of Vite's dev server the plugin uses. */
interface DevServer {
  watcher: { on(event: string, listener: (file: string) => void): void };
  /** Node's HTTP server under the dev server; none in middleware mode. */
  httpServer?: UpgradeServer | null;
  /** Vite's environments (client, ssr), each with the channel to its hot-reload clients. */
  environments?: Record<
    string,
    {
      hot: { send: (...args: unknown[]) => void };
      /** Whom the environment serves: the browser ("client") or the server. */
      config?: { consumer?: "client" | "server" };
      /** The module runner in this process (a runnable environment, as TanStack Start's ssr). */
      runner?: { evaluatedModules: { clear(): void } };
      moduleGraph?: {
        getModulesByFile(file: string): Set<unknown> | undefined;
        invalidateModule(module: unknown): void;
        invalidateAll(): void;
      };
    }
  >;
  middlewares: {
    use(
      path: string,
      handler: (req: unknown, res: { end(body: string): void }) => void | Promise<void>,
    ): void;
    use(handler: Middleware): void;
  };
}

/** A connect middleware, as Vite's dev server takes them: every request, before Vite's own. */
/** What the guard reads and strips of a request: its headers, parsed and raw. */
export interface GuardedRequest {
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders?: string[];
  /** Node's per-name lists of the same headers (headersDistinct), kept apart from `headers`. */
  headersDistinct?: Record<string, string[] | undefined>;
}

export type Middleware = (
  req: GuardedRequest,
  res: {
    statusCode: number;
    setHeader(name: string, value: string): void;
    end(body: string): void;
  },
  next: () => void,
) => void;

/**
 * A preview on this machine may be framed only by a page on this machine (Studio, the theme
 * lab), never by a site the person happens to visit; a hosted preview has its own guard.
 */
export const framedLocally: Middleware = (req, res, next) => {
  const host = req.headers.host;
  if (typeof host === "string" && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host))
    // CSP's sources have no form for an IPv6 literal ([::1]): a browser drops such a source and
    // logs an error each load, so only the names it takes are listed.
    res.setHeader(
      "Content-Security-Policy",
      "frame-ancestors 'self' http://localhost:* http://127.0.0.1:* https://localhost:* https://127.0.0.1:*",
    );
  next();
};

/**
 * A picture opened on its own runs nothing (as the app's own server, server.mjs): an SVG with a
 * script in it is only a picture, and none is read as anything but its type.
 */
export const picturesSandboxed: Middleware = (req, res, next) => {
  const path = (req.url ?? "").split("?")[0] ?? "";
  if (/^\/(images|media|uploads)\//.test(path) || path.endsWith(".svg")) {
    res.setHeader(
      "Content-Security-Policy",
      "sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
    );
    res.setHeader("X-Content-Type-Options", "nosniff");
  }
  next();
};

/**
 * The preview's own credential behind a proxy (T1001): derived from Studio's token, so the
 * service's proxy can make it too, and useless on Studio, which takes only its own token. The
 * preview runs the app's code, which can read whatever reaches its process, requests included:
 * Studio's token never does, by setting or by header.
 */
export const previewTokenOf = (studioToken: string) =>
  createHmac("sha256", studioToken).update("smithable-preview").digest("hex");

/** The header the preview's credential comes in: never Studio's own (x-smithable-studio-token). */
export const PREVIEW_TOKEN_HEADER = "x-smithable-preview-token";

/** The setting the preview's process gets: the credential's SHA-256 as hex, never the credential. */
export const PREVIEW_TOKEN_DIGEST = "SMITHABLE_PREVIEW_TOKEN_SHA256";

/** The credential's SHA-256, as the preview compares it. */
export const tokenDigest = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Whether a request carries the preview's credential. The preview knows only its digest (the
 * daemon gives it `SMITHABLE_PREVIEW_TOKEN_SHA256`); both sides are compared as digests, so the
 * compare takes the same time whatever is given.
 */
function carriesToken(
  headers: Record<string, string | string[] | undefined>,
  digestHex: string | undefined,
): boolean {
  if (!digestHex) return false;
  const given = headers[PREVIEW_TOKEN_HEADER];
  if (typeof given !== "string") return false;
  const wanted = Buffer.from(digestHex, "hex");
  const got = Buffer.from(tokenDigest(given), "hex");
  return wanted.length === got.length && timingSafeEqual(wanted, got);
}

/**
 * Behind a proxy (`smithable studio --host` with SMITHABLE_STUDIO_TOKEN) the preview's dev server
 * listens on the host's interface like Studio does, so it takes its credential on every request:
 * the proxy adds it, and nothing else on the network reaches the app's pages or its data. Without
 * the digest to compare with, nothing is served at all (closed, never open by mistake).
 */
const TOKEN_HEADERS = [PREVIEW_TOKEN_HEADER, "x-smithable-studio-token"];

/**
 * The credential out of the request once it is checked, parsed and raw, so the app's pages do not
 * see it (Studio's own token too, should an older proxy still send it).
 */
export function stripToken(req: GuardedRequest): void {
  for (const name of TOKEN_HEADERS) {
    delete req.headers[name];
    // Node keeps a second, per-name view of the headers; it is read lazily and then kept.
    if (req.headersDistinct) delete req.headersDistinct[name];
  }
  if (!req.rawHeaders) return;
  for (let i = req.rawHeaders.length - 2; i >= 0; i -= 2)
    if (TOKEN_HEADERS.includes(req.rawHeaders[i]?.toLowerCase() ?? "")) req.rawHeaders.splice(i, 2);
}

export function tokenGuard(digestHex: string | undefined): Middleware {
  return (req, res, next) => {
    if (carriesToken(req.headers, digestHex)) {
      stripToken(req);
      return next();
    }
    res.statusCode = digestHex ? 401 : 503;
    res.setHeader("content-type", "text/plain");
    res.end(digestHex ? "The preview needs Studio's token." : "The preview has no token to check.");
  };
}

/** What the guard needs of the dev server's HTTP server: its upgrade listeners, to wrap. */
export interface UpgradeServer {
  listeners(event: string): ((...args: unknown[]) => void)[];
  removeAllListeners(event: string): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  once(event: string, listener: () => void): void;
}

/**
 * WebSocket upgrades (hot reload, and what a client may ask the dev server over it) do not pass
 * the middlewares: once the server listens, its upgrade listeners are wrapped so an upgrade
 * without the token is refused before any of them sees it. The proxy sends the token on
 * upgrades as on requests. What this cannot cover: a listener a plugin adds to the HTTP server
 * itself after it listens, or on its request event ahead of the middlewares, sees the request
 * first; the generated apps and Vite add none, and the preview's process never holds the token
 * itself, only its digest.
 */
export function guardUpgrades(server: UpgradeServer, digestHex: string | undefined): void {
  server.once("listening", () => {
    const inner = server.listeners("upgrade");
    server.removeAllListeners("upgrade");
    server.on("upgrade", (...args: unknown[]) => {
      const [req, socket] = args as [
        GuardedRequest,
        { write(text: string): void; destroy(): void },
      ];
      if (carriesToken(req.headers, digestHex)) {
        stripToken(req);
        for (const listener of inner) listener(...args);
        return;
      }
      socket.write(
        `HTTP/1.1 ${digestHex ? "401 Unauthorized" : "503 Service Unavailable"}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
      );
      socket.destroy();
    });
  });
}

/**
 * A generated module without components, read by the pages for its words: `pages.ts`, `app.ts`,
 * `roles.ts`, `site.ts`, a model's module (`customer.ts`); not a server module (`.server.ts`),
 * a schema or the actions' files.
 */
export const WORDS_MODULE = /\/src\/generated\/[a-z0-9-]+\.ts$/;

export function smithableEditor(
  options: { holdUpdates?: boolean; token?: boolean; look?: LookPreviewConfig } = {},
) {
  const boot = randomUUID();
  const look = options.look;
  const dir = process.cwd();
  // In Studio: each source file the server loaded, with its stamp taken before the read, kept
  // from the first load until the file is dropped (a later variant's load never hides an older
  // one). A write the watcher reports drops the file (Vite takes it in); one still here with
  // another stamp at settled is a write the watcher missed or has not reached yet (T2369).
  // Paths with forward slashes, as Vite's module ids are.
  const compiled = new Map<string, string>();
  const slashes = (path: string) => path.replaceAll("\\", "/");
  const source = `${slashes(join(dir, "src"))}/`;
  return {
    name: "smithable-editor",
    apply: "serve",
    /**
     * In Studio the dev server's own hot updates for the app's generated files are held back
     * (`holdUpdates`): the generator writes the changed files one by one, and each route file
     * among them made the dev server reload the page at once, one to four reloads in the second
     * before the change was whole, the last with a stale client module meeting the new server
     * HTML. Studio reloads the preview itself, once, when the daemon says the app has taken the
     * change in, and only when the change touches the page shown. Code the app's maker writes
     * (`src/custom/`) keeps hot reload; so does everything in the theme lab. So do the app's
     * words modules (words-once.md §3): a text change rewrites `src/generated/pages.ts`, a
     * model's module or `app.ts`, modules without components, and their hot update reaches the
     * components that read them, which show the new text in place; Studio then reloads nothing.
     */
    hotUpdate(this: unknown, update: { file: string }) {
      // Only the browser's updates are held: the server's module runner takes every change, or
      // the page Studio reloads is rendered from the module before it (an old logo, an old menu).
      const environment = (
        this as { environment?: Parameters<typeof browser>[1] & { name: string } } | undefined
      )?.environment;
      if (environment && !browser(environment.name, environment)) return undefined;
      return options.holdUpdates &&
        !/\/src\/custom\//.test(update.file) &&
        !WORDS_MODULE.test(update.file)
        ? []
        : undefined;
    },
    /**
     * /__smithable/settled answers once the dev server has taken in the latest file changes:
     * its watcher saw them and has been quiet for 300 ms (at most 3 s). Studio waits for it
     * before reloading the preview; reloading while changed files are still being picked up
     * can leave the request hanging. In Studio, when the route tree is not the file it was at
     * the last settled, the server then starts again from the files (`reloadServer`), so what
     * it renders never rests on the watcher having seen each write of it (T1792). The file's
     * own stat decides, not the watcher (a missed or late event is the fault) and not its
     * content (after A, B, A the content is A again while the server may have compiled B);
     * a change that leaves the tree alone (a label) pays nothing. A write of the tree that
     * lands after settled answered (the two route generators racing, past the 3 s cap) is
     * caught by the watcher: outside a settled, a changed stamp starts the server again too.
     */
    configureServer(server: DevServer) {
      // First, before Vite's own middlewares: nothing is served without the token.
      if (options.token) {
        const digest = process.env[PREVIEW_TOKEN_DIGEST] || undefined;
        server.middlewares.use(tokenGuard(digest));
        if (server.httpServer) guardUpgrades(server.httpServer, digest);
      }
      server.middlewares.use(framedLocally);
      if (look) {
        server.middlewares.use((_, res, next) => {
          res.setHeader(
            "Content-Security-Policy",
            "frame-ancestors 'self' " + look.parentOrigins.join(" "),
          );
          next();
        });
        server.middlewares.use(
          "/__smithable/look",
          lookPreviewHandler(look, dir, boot, process.env.SMITHABLE_LOOK_KEY ?? ""),
        );
      }
      // Last of the headers, so a picture's policy is the one sent.
      server.middlewares.use(picturesSandboxed);
      if (options.holdUpdates) holdFullReloads(server);
      let changed = 0;
      let tree: string | undefined;
      let settling = 0;
      const routes = join(dir, "src/routeTree.gen.ts");
      const fresh = () => {
        const now = fileStamp(routes);
        if (now !== tree) {
          reloadServer(server);
          tree = now;
        }
      };
      for (const event of ["add", "change", "unlink"])
        server.watcher.on(event, (file) => {
          changed = Date.now();
          compiled.delete(slashes(resolve(dir, file)));
          if (
            options.holdUpdates &&
            settling === 0 &&
            tree !== undefined &&
            resolve(dir, file) === routes
          )
            fresh();
          // A content/auth/source change may regenerate identical CSS bytes. Invalidate the
          // compiled generation marker anyway, so a new document cannot inherit an old label.
          if (look)
            for (const environment of Object.values(server.environments ?? {})) {
              const graph = environment.moduleGraph;
              for (const module of graph?.getModulesByFile(join(dir, "src/styles.css")) ?? [])
                graph?.invalidateModule(module);
            }
        });
      server.middlewares.use("/__smithable/settled", async (_req, res) => {
        const start = Date.now();
        const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
        settling++;
        try {
          // The change may still be on its way to the watcher.
          while (changed < start - 1000 && Date.now() - start < 1000) await pause(25);
          while (Date.now() - changed < 300 && Date.now() - start < 3000) await pause(25);
          if (options.holdUpdates) {
            fresh();
            unseen(server, compiled);
          }
        } finally {
          settling--;
        }
        res.end("settled");
      });
    },
    resolveId: (id: string) => (id === ID ? `\0${ID}` : undefined),
    load: (id: string) => {
      const file = slashes(id.split("?")[0] ?? "");
      if (options.holdUpdates && file.startsWith(source) && !compiled.has(file))
        compiled.set(file, fileStamp(file));
      return id === `\0${ID}`
        ? RUNTIME +
            (look
              ? `\nglobalThis.__smithableStudioOrigins=${JSON.stringify(look.parentOrigins)};\n`
              : "") +
            (look
              ? `
if (typeof window !== "undefined") {
  let lookStarted = false;
  const startLook = () => {
    if (lookStarted || !new URLSearchParams(location.search).has("__sm_look")) return;
    lookStarted = true;
  const lookConfig=${JSON.stringify({ ...look, boot })};
  ${lookCommandRuntime()}
  const applyFonts=${fontImportRuntime("local")};
  const probeRecord=${RECORD_PROBE};
  ${LOOK_FRAME_BODY}
  };
  // A sign-in return can enter look mode through the router without loading this module again.
  for (const method of ["pushState", "replaceState"]) {
    const original = history[method];
    history[method] = function(...args) {
      const result = original.apply(this, args);
      startLook();
      return result;
    };
  }
  window.addEventListener("popstate", startLook);
  startLook();
}`
              : "")
        : undefined;
    },
    transform: (code: string, id: string) => {
      if (id.split("?")[0]?.endsWith("/src/styles.css") && !id.includes("?url"))
        return `${code}\n${BADGES_HIDDEN}\n${look ? `:root { --sm-look-generation: "${lookGeneration(dir, boot)}"; }\n` : ""}`;
      return id.endsWith("/src/router.tsx") ? `${code}\nimport "${ID}";\n` : undefined;
    },
  };
}

/**
 * Full reloads the dev server's plugins send on their own (TanStack Start reloads every client
 * when it has generated the route tree again, on any change under src/routes) are dropped, as
 * the hot updates are (`hotUpdate` above): Studio makes the one reload. A reload for the app's
 * maker's own code (`triggeredBy` under src/custom) passes. Held in the browser only: on the
 * server, a full reload is how Vite's module runner drops the modules it has run.
 */
export function holdFullReloads(server: Pick<DevServer, "environments">) {
  for (const [name, environment] of Object.entries(server.environments ?? {})) {
    if (!browser(name, environment)) continue;
    const send = environment.hot.send.bind(environment.hot);
    environment.hot.send = (...args: unknown[]) => {
      const payload = args[0] as { type?: string; triggeredBy?: string } | undefined;
      if (
        payload?.type === "full-reload" &&
        !(payload.triggeredBy && /\/src\/custom\//.test(payload.triggeredBy))
      )
        return;
      send(...args);
    };
  }
}

/**
 * Once a change has settled, the server side (every environment but the browser's) forgets
 * every module it has compiled and run, and loads them again from the files, as Vite does
 * itself when tsconfig.json changes. Without it, a burst of changes (undos one after another,
 * under load) could leave a module compiled from a file the moment before its last write: the
 * route tree without a page that is there, and that page answered 404 until the next change
 * (T1792). A runner in this process forgets its modules here and now, before settled answers;
 * a full reload through the hot channel waits in the runner's queue behind updates, with no
 * word back when it is done, so it is only for a runner outside the process. The browser's
 * reload stays Studio's, after this.
 */
export function reloadServer(server: Pick<DevServer, "environments">) {
  for (const [name, environment] of Object.entries(server.environments ?? {})) {
    if (browser(name, environment)) continue;
    environment.moduleGraph?.invalidateAll();
    if (environment.runner) environment.runner.evaluatedModules.clear();
    else environment.hot.send({ type: "full-reload", path: "*" });
  }
}

/**
 * Writes the dev server's watcher has not reported (T2369): a compiled file whose stamp moved.
 * Its modules are dropped in the browser's environments, and the server side starts again from
 * the files, so the reload that follows renders what is on disk.
 */
export function unseen(server: Pick<DevServer, "environments">, compiled: Map<string, string>) {
  const moved = [...compiled].filter(([file, stamp]) => fileStamp(file) !== stamp);
  if (!moved.length) return;
  for (const [file] of moved) {
    compiled.delete(file);
    for (const [name, environment] of Object.entries(server.environments ?? {}))
      if (browser(name, environment))
        for (const module of environment.moduleGraph?.getModulesByFile(file) ?? [])
          environment.moduleGraph?.invalidateModule(module);
  }
  reloadServer(server);
}

/** A file's identity and last write (inode, size, modified time), or "none". */
function fileStamp(path: string): string {
  try {
    const { ino, size, mtimeMs } = statSync(path);
    return `${ino}:${size}:${mtimeMs}`;
  } catch {
    return "none";
  }
}

/** Whether an environment serves the browser: Vite's own `consumer`, else the name "client". */
function browser(
  name: string,
  environment: { config?: { consumer?: "client" | "server" } },
): boolean {
  return (environment.config?.consumer ?? (name === "client" ? "client" : "server")) === "client";
}

/**
 * Writes the preview's config only when it is not there as it should be, and says whether it did:
 * a dev server that is running starts itself again when its settings file is touched.
 */
export function writePreviewConfig(path: string, text: string): boolean {
  if (existsSync(path) && readFileSync(path, "utf8") === text) return false;
  writeTreeFile(path, text);
  return true;
}

/** The wrapper config: the app's own Vite config plus the editor, for the preview only. */
export function previewConfig(
  publicUrl?: string,
  allow?: string[],
  options: { holdUpdates?: boolean; token?: boolean; look?: LookPreviewConfig } = {},
): string {
  const given = (["holdUpdates", "token"] as const).filter((key) => options[key]);
  const fields = given.map((key) => `${key}: true`);
  if (options.look) fields.push(`look: ${JSON.stringify(options.look)}`);
  const pluginOptions = fields.length ? `{ ${fields.join(", ")} }` : "";
  const plugin = new URL("./preview-editor.js", import.meta.url).pathname;
  const server: Record<string, unknown> = {};
  // Behind a proxy on its own public address, the dev server accepts that host and its
  // hot reload goes through the proxy.
  if (publicUrl) {
    const url = new URL(publicUrl);
    const https = url.protocol === "https:";
    server.allowedHosts = [url.hostname];
    server.hmr = {
      host: url.hostname,
      protocol: https ? "wss" : "ws",
      clientPort: Number(url.port || (https ? 443 : 80)),
    };
  }
  // Packages from outside the project (a prepared virtual store) may be served too.
  if (allow) server.fs = { allow };
  const extra = Object.keys(server).length ? `, server: ${JSON.stringify(server)}` : "";
  return `// Written by smithable studio for the preview; the app's own config is ../../vite.config.ts.
import { mergeConfig } from "vite";
import app from "../../vite.config.ts";
import { smithableEditor } from ${JSON.stringify(plugin)};

export default mergeConfig(app, { plugins: [smithableEditor(${pluginOptions})]${extra} });
`;
}
