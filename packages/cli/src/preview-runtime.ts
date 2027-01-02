import { fontImportRuntime, kitSources } from "@smithable/adapter-tanstack";
import { RECORD_PROBE } from "./preview-discovery.js";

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
    "@keyframes sm-flash-a{from{outline-color:#e8590c}to{outline-color:transparent}}" +
    "@keyframes sm-flash-b{from{outline-color:#e8590c}to{outline-color:transparent}}";
  const baseStyle = style.textContent;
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
  // A sign-out seen before Studio first wrote (on the sign-in page it loaded, or a page loaded
  // in the middle of it) is told as soon as Studio does: its select mode comes after every load.
  const tellOwed = () => {
    try {
      if (sessionStorage.getItem("smithable:signed-out-owed")) {
        sessionStorage.setItem("smithable:signed-out-owed", "");
        post({ type: "signed-out" });
      }
    } catch {}
  };
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:follow-context") return;
    if (!trusted(event.origin) || !Number.isSafeInteger(event.data.context) || event.data.context < followContext) return;
    studio = event.origin;
    followContext = event.data.context;
    tellOwed();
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
  // A page loaded again is at its top until its scroll is put back (below).
  let restoring = false;
  // Where the selection is, for Studio's form beside it. Not said before the scroll is back: the form
  // went across the screen and back, from under a click on its Cancel (T4715).
  const tellPlace = () => {
    if (restoring) return;
    const { left, right, top, bottom } = selected.getBoundingClientRect();
    post({ type: "selection-moved", anchor: { left, right, top, bottom } });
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
    if (quiet) return tellPlace();
    // What the page says of a drawn section whose records its drawing has no room for.
    const undrawn = [...document.querySelectorAll("[data-sm-undrawn]")].find(
      (mark) => marked.dataset.section && mark.dataset.smSection === marked.dataset.section)?.dataset.smUndrawn ?? null;
    const heading = concept.startsWith("section:") ? marked.querySelector("h1, h2") : null;
    post({
      // The page's address too: the app's menu belongs to no page, and Studio finds it from there (T1695).
      type: "select", concept, part, page: marked.dataset.smPage ?? null, path: location.pathname, columns, undrawn,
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
      if (selected?.isConnected) tellPlace();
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
  // A section of the page brought into view for Look's list (T4296), without selecting it: it is
  // waited for a little, since the page may still be loading.
  let scrolling = 0;
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:scroll-to-section") return;
    if (!trusted(event.origin) || typeof event.data.section !== "string") return;
    if (typeof event.data.route !== "string") return;
    const name = event.data.section;
    const route = event.data.route;
    const until = Date.now() + 10000;
    // Only the latest request, and only on the page it was asked for: another navigation ends it.
    const mine = ++scrolling;
    const look = () => {
      if (mine !== scrolling || location.pathname !== route) return;
      const element = document.querySelector('[data-kit=section][data-section="' + CSS.escape(name) + '"]');
      if (!element) return Date.now() < until && setTimeout(look, 150);
      window.scrollBy({ top: element.getBoundingClientRect().top - 72, behavior: "instant" });
    };
    look();
  });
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
  // React may hydrate nested boundaries after the body's hydration marker. Style the matching
  // elements without changing their server-rendered attributes, even in the ten-second fallback.
  const flashing = new Map();
  let flashVersion = 0;
  const paintFlashes = () => {
    style.textContent = baseStyle + [...flashing].map(([selector, entry]) =>
      selector + "{outline:3px solid #e8590c!important;outline-offset:3px;animation:sm-flash-" + entry.name + " 1.6s ease-out forwards}" +
      "@media (prefers-reduced-motion:reduce){" + selector + "{animation:none}}"
    ).join("");
  };
  const flash = (selector) => {
    clearTimeout(flashing.get(selector)?.timer);
    const name = ++flashVersion % 2 ? "a" : "b";
    const timer = setTimeout(() => { flashing.delete(selector); paintFlashes(); }, 1600);
    flashing.set(selector, { name, timer });
    paintFlashes();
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
      if (now.length) flash(selector);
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
  // A style rule Smith proposes (T3060): shown in its own sheet, never written; an empty one takes
  // it off again, leaving no trace. What its selector matches on this page goes back to Studio,
  // for the bar's warnings (a selector that reaches more than was meant, or nothing).
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent || event.data?.type !== "smithable:style-css") return;
    if (!trusted(event.origin)) return;
    if (typeof event.data.css !== "string") return;
    let sheet = document.getElementById("sm-style-rule");
    if (!event.data.css) {
      sheet?.remove();
      return;
    }
    if (!sheet) {
      sheet = document.createElement("style");
      sheet.id = "sm-style-rule";
    }
    sheet.textContent = event.data.css;
    document.head.append(sheet);
    let count = null;
    try {
      count = typeof event.data.selector === "string" ? document.querySelectorAll(event.data.selector).length : null;
    } catch {}
    // An answer to the one who asked, whose origin is checked above.
    window.parent.postMessage({ source: "smithable-preview", type: "style-matched", hash: typeof event.data.hash === "string" ? event.data.hash : null, count, page: document.body.dataset.page ?? null, path: location.pathname }, event.origin);
  });
  // The kit renders these props on the mounted section. The proposal and theme sheets
  // remain independent of section backgrounds.
  const backgrounds = new Map();
  window.sectionBackgrounds = backgrounds;
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:section-background") return;
    if (!trusted(event.origin)) return;
    const { place, band, field } = event.data;
    if (typeof place !== "string" || !/^pages[.][a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+$/.test(place)) return;
    if (band !== undefined && !["none", "muted", "primary", "inverse"].includes(band)) return;
    if (field !== undefined && !["none", "shapes-horizon", "shapes-slopes", "shapes-fan"].includes(field)) return;
    if (band !== undefined && field !== undefined) return;
    // The generator only ships the shapes sheet when the app already uses a shape.
    if (field && field !== "none" && !document.getElementById("sm-hero-shapes")) {
      const sheet = document.createElement("style");
      sheet.id = "sm-hero-shapes";
      sheet.textContent = ${JSON.stringify(kitSources["src/kit/looks/hero-shapes.css"])};
      document.head.append(sheet);
    }
    const previous = backgrounds.get(place);
    if (previous?.band !== band || previous?.field !== field) {
      if (band === undefined && field === undefined) backgrounds.delete(place);
      else backgrounds.set(place, band === undefined ? { field } : { band });
      window.dispatchEvent(new Event("section-background"));
    }
    if (document.querySelector('[data-sm-background="' + place + '"]'))
      window.parent.postMessage(
        { source: "smithable-preview", type: "background-seen", place, documentId }, event.origin);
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

  let pageReady = false;
  let selectionHydration;
  window.addEventListener("message", (event) => {
    // Only the page this preview is in: Studio.
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:select-mode") return;
    if (!trusted(event.origin)) return;
    studio = event.origin;
    if (Number.isSafeInteger(event.data.followContext) && event.data.followContext >= followContext) followContext = event.data.followContext;
    tellOwed();
    report();
    selecting = Boolean(event.data.on);
    studioShift = Boolean(event.data.shift);
    code = Boolean(event.data.code);
    // Visible to people (a cursor) and to tests: the page is in select mode.
    paintSelect();
    selectionHydration?.disconnect();
    const request = event.data.request;
    if (!pageReady || !Number.isSafeInteger(request)) return;
    const applied = () => post({ type: "select-mode-applied", request });
    if (document.body.dataset.hydrated === "true") return applied();
    // The preview editor can be up before the app's event handlers are attached.
    selectionHydration = new MutationObserver(() => {
      if (document.body.dataset.hydrated !== "true") return;
      selectionHydration.disconnect();
      applied();
    });
    selectionHydration.observe(document.body, { attributes: true, attributeFilter: ["data-hydrated"] });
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
  // What was pressed is what is picked. The page can move under a pointer that stays: its scroll is
  // put back after a load, or a bar of Studio's above the preview goes away. The browser then gives
  // the click to the nearest part around both places, and the whole section was picked instead of
  // its button (T6115). Only then: on a page that stayed, or when the pointer itself moved (by its
  // place on the screen), what is picked is the browser's word, as anywhere.
  let press = null;
  const underPointer = (element, event) => {
    const { left, top } = element.getBoundingClientRect();
    return { left: left - event.clientX, top: top - event.clientY };
  };
  document.addEventListener("pointerdown", (event) => {
    const on = event.target;
    press = event.isPrimary && event.button === 0 && on instanceof Element
      ? { on, x: event.screenX, y: event.screenY, at: underPointer(on, event) }
      : null;
  }, true);
  const strayed = (event) => Math.hypot(event.screenX - press.x, event.screenY - press.y) > 4;
  // Moved off and back again is moved too.
  document.addEventListener("pointermove", (event) => {
    if (press && strayed(event)) press = null;
  }, true);
  const pickedBy = (event) => {
    if (!press || !event.isTrusted || !event.detail) return event.target;
    const { on, at } = press;
    if (!on.isConnected || !(event.target instanceof Node) || !event.target.contains(on)) return event.target;
    if (strayed(event)) return event.target;
    const now = underPointer(on, event);
    return Math.hypot(now.left - at.left, now.top - at.top) > 8 ? on : event.target;
  };
  // A text marked with its place in smithable.content.yml is changed in place: Enter or
  // leaving it saves, Escape cancels.
  document.addEventListener("click", (event) => {
    const target = pickedBy(event);
    if (designOnly() || !canPick({ target, shiftKey: event.shiftKey })) return;
    const text = textAt(target);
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
    const target = pickedBy(event);
    if (designOnly() || !canPick({ target, shiftKey: event.shiftKey })) return;
    const marked = menuItemAt(target) ?? markedAt(target);
    event.preventDefault();
    event.stopPropagation();
    if (!marked) {
      const section = sectionAt(target);
      // A click on the section's picture opens its form at the picture.
      const picture = target instanceof Element && target.closest("img, picture");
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
  // That the person clicks or types here, and no more than that: Smith offers an idea unasked only
  // after a while of it, and never in the middle.
  let toldUse = 0;
  const used = (event) => {
    if (designOnly() || !event.isTrusted || Date.now() - toldUse < 1000) return;
    toldUse = Date.now();
    post({ type: "used" });
  };
  document.addEventListener("pointerdown", used, true);
  document.addEventListener("keydown", used, true);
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
      restoring = true;
      const restore = () => {
        const fits = document.documentElement.scrollHeight - window.innerHeight >= kept.y;
        if ((document.body.dataset.hydrated === "true" && fits) || Date.now() > until) {
          // At once, also where the app's own CSS scrolls smoothly: the place told next is the last.
          window.scrollTo({ top: kept.y, behavior: "instant" });
          restoring = false;
          followSelection();
        } else setTimeout(restore, 100);
      };
      restore();
    }
  } catch {}
  // The page the preview is on, for Studio's address bar: after every navigation, including
  // the app's own (the router uses the History API) and Back.
  let pageNow = location.pathname;
  // How often the page has gone to another page: an answer asked for before that is old.
  let pageMoves = 0;
  // Loaded on the sign-in page and not left since: the first sign-in below is for that alone.
  let loadedThere = pageNow === "/sign-in";
  const report = () => {
    designOnly();
    const path = location.pathname + location.search;
    if (reportedPath !== path) {
      navigationId++;
      scrolling++;
      if (reportedPath !== null && selected) loseSelection();
    }
    reportedPath = path;
    post({ type: "navigated", path, documentId, navigationId, followContext });
    const from = pageNow;
    pageNow = location.pathname;
    if (pageNow !== from) pageMoves++;
    if (pageNow !== "/sign-in") loadedThere = false;
    if (from !== "/sign-in" && pageNow === "/sign-in") signInAgain();
  };
  // Studio holds the preview on one page while a look for that page is only tried on (T4296): a
  // link, the app's own navigation and Back each stay where they are and say so.
  let heldRoute = null;
  const leaves = (url) => {
    if (heldRoute === null || url === undefined || url === null) return false;
    try {
      const to = new URL(String(url), location.href);
      return to.origin === location.origin && to.pathname !== heldRoute;
    } catch {
      return false;
    }
  };
  const refused = (url) => {
    const to = new URL(String(url), location.href);
    post({ type: "navigation-held", path: to.pathname + to.search });
  };
  window.addEventListener("message", (event) => {
    if (designOnly() || event.source !== window.parent || event.data?.type !== "smithable:hold-page") return;
    if (!trusted(event.origin)) return;
    heldRoute = typeof event.data.route === "string" ? event.data.route : null;
  });
  document.addEventListener("click", (event) => {
    const link = event.target?.closest?.("a[href]");
    if (!link || !leaves(link.href)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    refused(link.href);
  }, true);
  if (window.navigation) window.navigation.addEventListener("navigate", (event) => {
    if (!event.cancelable || !leaves(event.destination.url)) return;
    event.preventDefault();
    refused(event.destination.url);
  });
  for (const name of ["pushState", "replaceState"]) {
    const original = history[name];
    history[name] = function (...args) {
      if (leaves(args[2])) return refused(args[2]);
      const result = original.apply(this, args);
      report();
      return result;
    };
  }
  window.addEventListener("popstate", () => {
    // Back or Forward that could not be cancelled: put the held page back.
    if (leaves(location.href)) {
      const gone = location.href;
      history.pushState(null, "", heldRoute);
      refused(gone);
    }
    report();
  });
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
  // Studio opened the sign-in page for the owner (?__sm_owner=, the followed sample user was removed,
  // T3786): a Sign out from before they followed anyone no longer keeps it there.
  if (location.pathname === "/sign-in" && new URLSearchParams(location.search).has("__sm_owner"))
    try {
      sessionStorage.setItem(SIGNING_OUT, "");
      sessionStorage.setItem(SIGNED_OUT, "");
    } catch {}
  // Only the first page loaded after the click may count it; any other page uses the mark up.
  // Loaded in the middle of the sign-out (the app's files changed, the page was loaded again),
  // that page asks too: the click's own page, gone, can no longer tell Studio (T4613).
  if (location.pathname === "/sign-in" && signingOut()) signedOut();
  else {
    const midway = signingOut();
    try {
      sessionStorage.setItem(SIGNING_OUT, "");
    } catch {}
    // An answer that comes after the page went anywhere (a sign-in goes by the sign-in page,
    // also there and back) is old.
    const asked = pageMoves;
    if (midway && window.fetch)
      window
        .fetch("/api/auth/get-session", { cache: "no-store", credentials: "same-origin" })
        .then((answer) => (answer.ok ? answer.json() : { failed: true }))
        .then((session) => session === null && pageMoves === asked && signedOut())
        .catch(() => {});
  }
  document.addEventListener(
    "click",
    (event) => {
      if (!event.target?.closest?.('[data-part="sign-out"]')) return;
      leaving = true;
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
  // The app's own way there loads no page (a request refused because the session was lost): it is
  // signed in again too (T3621), where a page sent it there (?redirect=; opened by hand the page
  // stays). Never once Sign out was pressed in this page, worked or not, nor where this page was
  // opened for a sample user; and three times a minute at most, so a session that does not hold ends there.
  let leaving = false;
  const sampleUser = new URLSearchParams(location.search).has("as");
  const AGAIN = "smithable:signed-in-again";
  const SIGN_IN_WAIT = 20000;
  const SIGN_IN_RELOADED = "smithable:sign-in-hydration-reloaded";
  const reserveSignInAttempt = () => {
    try {
      if (sessionStorage.getItem(SIGNED_OUT)) return false;
      const now = Date.now();
      const lately = JSON.parse(sessionStorage.getItem(AGAIN) || "[]").filter((at) => now - at < 60000);
      if (lately.length >= 3) return false;
      sessionStorage.setItem(AGAIN, JSON.stringify([...lately, now]));
      return true;
    } catch {
      return false;
    }
  };
  let again;
  function signInAgain() {
    clearInterval(again);
    const since = Date.now();
    again = setInterval(() => {
      const search = new URLSearchParams(location.search);
      if (designOnly() || location.pathname !== "/sign-in" || leaving || sampleUser || search.has("as") || !search.has("redirect"))
        return clearInterval(again);
      // Not there yet, or still busy with the sign-in before this one. A page whose sign-in worked
      // keeps its buttons off as it leaves: sent back before it had left, it is loaded again.
      const button = document.querySelector('[data-dev-role="admin"]');
      const waited = Date.now() - since;
      if (waited < (button ? 3000 : SIGN_IN_WAIT) && (!button || button.disabled)) return;
      clearInterval(again);
      if (!button || !reserveSignInAttempt()) return;
      if (button.disabled) location.reload();
      else button.click();
    }, 100);
  }
  // A press can come to nothing (its request fails, the page is changed under it), so what came of it is
  // looked at: while the page is still here with its button on, it is pressed again, after 3 seconds and
  // 12 more, three times in all (T5056).
  let pressed = 0;
  let pressedAt = 0;
  const signInStarted = Date.now();
  const signIn = setInterval(() => {
    if (designOnly()) return clearInterval(signIn);
    // Any later arrival is signInAgain's, with its limits, also one before this first looked.
    if (!loadedThere || location.pathname !== "/sign-in" || leaving || sampleUser) return clearInterval(signIn);
    if (pressed && Date.now() - pressedAt < 3000 * pressed ** 2) return;
    // Studio's Follow asks for a sample user (?as=, sampleUser above too): the page signs in as them,
    // never as admin (T1752).
    if (new URLSearchParams(location.search).has("as")) return clearInterval(signIn);
    const button = document.querySelector('[data-dev-role="admin"]');
    const hydrated = document.body.dataset.hydrated === "true";
    try {
      if (sessionStorage.getItem(SIGNED_OUT)) return clearInterval(signIn);
      if (hydrated && sessionStorage.getItem(SIGN_IN_RELOADED))
        sessionStorage.setItem(SIGN_IN_RELOADED, "");
      // The control may be drawn after hydration. Only a document that never hydrates is
      // reloaded, once across page loads and within the same budget as sign-in attempts.
      if (!hydrated || !button) {
        if (Date.now() - signInStarted < SIGN_IN_WAIT) return;
        clearInterval(signIn);
        if (!hydrated && !sessionStorage.getItem(SIGN_IN_RELOADED) && reserveSignInAttempt()) {
          sessionStorage.setItem(SIGN_IN_RELOADED, "1");
          location.reload();
        }
        return;
      }
    } catch {
      return clearInterval(signIn);
    }
    // Off while a sign-in is under way, this one or another the person chose.
    if (button.disabled) return;
    if (!reserveSignInAttempt()) return clearInterval(signIn);
    pressedAt = Date.now();
    if (++pressed === 3) clearInterval(signIn);
    button.click();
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
    pageReady = true;
    post({ type: "ready", documentId });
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
