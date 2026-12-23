// loading-kit-version: 2
// Source: workspace-governance/docs/ux/kit.

// Loading feedback for every *.jackpark.me app (guidelines D28). One listener on
// the window watches clicks and submits; it never cancels or changes them.
//
//   initLoadingFeedback()                  an app whose links load a new document
//   initLoadingFeedback({ router: true })  an app that renders links itself; it
//                                          calls settleLoading() when the new
//                                          address is on screen (React: loading.tsx)
//
// Styled by jhp-loading.css.

export const LOADING_TIMES = {
  show: 150, // the line and the mark
  announce: 1_000, // screen readers, once
  slow: 5_000, // the long-wait sentence
  limit: 30_000, // stop claiming that work is going on
  minimum: 300, // once shown, the line stays this long
};

const COPY = {
  en: {
    loading: "Loading",
    loadingName: "Loading {name}",
    slow: "This is taking longer than usual. It will appear here when it is ready.",
  },
  ko: {
    loading: "불러오는 중",
    loadingName: "{name} 불러오는 중",
    slow: "평소보다 오래 걸리고 있습니다. 준비되면 여기에 표시됩니다.",
  },
};

// Opt out with data-jhp-loading="off" on the item or anything around it.
const OPT_OUT = '[data-jhp-loading="off"]';
const ROUTE_SKELETON = "[data-jhp-route-loading]";

let active = null;

const sameWindow = (target) => !target || target.toLowerCase() === "_self";

/** Whether `url` is another page of this app, not an anchor on this one. */
function leavesPage(url) {
  let to;
  try {
    to = new URL(url, document.baseURI);
  } catch {
    return false;
  }
  return to.origin === location.origin
    && to.pathname + to.search !== location.pathname + location.search;
}

/** The link this click follows in this window, or null. */
export function pendingLink(event, { router = false } = {}) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  // A router cancels the click it handles; elsewhere a cancelled click goes nowhere.
  if (event.defaultPrevented && !router) return null;
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement)) return null;
  if (!sameWindow(link.target) || link.hasAttribute("download")) return null;
  if (link.getAttribute("aria-disabled") === "true" || link.closest(OPT_OUT)) return null;
  return leavesPage(link.href) ? link : null;
}

/** Whether this submit loads a page in this window. A form the page handled itself has its own label. */
export function pendingSubmit(event) {
  const form = event.target;
  if (event.defaultPrevented || !(form instanceof HTMLFormElement) || form.closest(OPT_OUT)) return false;
  const button = event.submitter ?? null;
  // Attributes, since a field named "action" or "method" hides the form's property.
  const read = (name) => button?.getAttribute(`form${name}`) ?? form.getAttribute(name);
  if (!sameWindow(read("target")) || read("method")?.toLowerCase() === "dialog") return false;
  try {
    return new URL(read("action") || location.href, document.baseURI).origin === location.origin;
  } catch {
    return false;
  }
}

/** A navigation link's own words, without decoration; "" for a link outside a navigation. */
function navigationName(link) {
  if (!link.closest('nav, [role="navigation"]')) return "";
  const label = link.getAttribute("aria-label");
  if (label) return label.trim();
  const copy = link.cloneNode(true);
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
  return copy.textContent.replace(/\s+/g, " ").trim();
}

function createElements() {
  const root = document.createElement("div");
  root.className = "jhp-loading";
  const line = document.createElement("div");
  line.className = "jhp-loading__line";
  line.hidden = true;
  const slow = document.createElement("p");
  slow.className = "jhp-loading__slow";
  slow.hidden = true;
  // Present and empty from the start, so a later change is announced.
  const status = document.createElement("div");
  status.className = "jhp-loading__status";
  status.setAttribute("role", "status");
  root.append(line, slow, status);
  document.body.append(root);
  return { root, line, slow, status };
}

function create({ router = false, copy = {} } = {}) {
  const { root, line, slow, status } = createElements();
  let pending = null; // { item, name, timers }
  let shownAt = 0;
  let hideTimer = 0;
  let observer = null;

  const text = () => {
    const lang = document.documentElement.lang.toLowerCase().startsWith("ko") ? "ko" : "en";
    return { ...COPY[lang], ...copy[lang] };
  };
  const place = () => {
    const bar = document.querySelector(".jhp-nav");
    const bottom = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
    root.style.setProperty("--jhp-loading-top", `${bottom}px`);
  };
  // Not once a route skeleton has taken over: the page and its menu have changed.
  const mark = () => {
    if (!observer) pending?.item?.setAttribute("data-jhp-pending", "");
  };

  // Forgets the navigation; the line is the caller's to hide.
  function clear() {
    if (!pending) return;
    pending.timers.forEach(clearTimeout);
    pending.item?.removeAttribute("data-jhp-pending");
    pending = null;
    observer?.disconnect();
    observer = null;
    slow.hidden = true;
    status.textContent = "";
  }

  function hideLine() {
    clearTimeout(hideTimer);
    line.hidden = true;
  }

  function start({ item = null, name = "" } = {}) {
    // A second press of the same item is the same navigation: its clock runs on.
    if (pending && item && pending.item === item) return;
    clear();
    clearTimeout(hideTimer);
    pending = { item, name, timers: [] };
    const at = (ms, run) => pending.timers.push(setTimeout(run, ms));
    if (!line.hidden) mark();
    at(LOADING_TIMES.show, () => {
      place();
      if (line.hidden) {
        line.hidden = false;
        shownAt = Date.now();
      }
      mark();
    });
    at(LOADING_TIMES.announce, () => {
      const words = text();
      // A function, so a "$" in the name is not a replacement pattern.
      status.textContent = name ? words.loadingName.replace("{name}", () => name) : words.loading;
    });
    at(LOADING_TIMES.slow, () => {
      place();
      slow.textContent = text().slow;
      slow.hidden = false;
    });
    at(LOADING_TIMES.limit, () => {
      clear();
      hideLine();
    });
  }

  function finish() {
    if (!pending) return;
    clear();
    const left = line.hidden ? 0 : shownAt + LOADING_TIMES.minimum - Date.now();
    if (left > 0) hideTimer = setTimeout(hideLine, left);
    else hideLine();
  }

  function settle() {
    if (!pending) return;
    if (!document.querySelector(ROUTE_SKELETON)) {
      finish();
      return;
    }
    pending.item?.removeAttribute("data-jhp-pending");
    if (observer) return;
    observer = new MutationObserver(() => {
      if (!document.querySelector(ROUTE_SKELETON)) finish();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // On the window, after every handler of the page has had its turn.
  const onClick = (event) => {
    const link = pendingLink(event, { router });
    if (link) start({ item: link, name: navigationName(link) });
  };
  const onSubmit = (event) => {
    if (pendingSubmit(event)) start({ item: event.submitter ?? null });
  };
  // Back to a page the browser kept: its old feedback is over.
  const onPageShow = (event) => {
    if (!event.persisted) return;
    clear();
    hideLine();
  };
  window.addEventListener("click", onClick);
  window.addEventListener("submit", onSubmit);
  window.addEventListener("pageshow", onPageShow);

  return {
    start,
    finish,
    settle,
    destroy() {
      clear();
      hideLine();
      window.removeEventListener("click", onClick);
      window.removeEventListener("submit", onSubmit);
      window.removeEventListener("pageshow", onPageShow);
      root.remove();
    },
  };
}

/** Starts the feedback for this document and returns a function that removes it. */
export function initLoadingFeedback(options) {
  active?.destroy();
  const mine = create(options);
  active = mine;
  return () => {
    mine.destroy();
    if (active === mine) active = null;
  };
}

/** A navigation started by code. `item` marks a control; `name` is the destination, for screen readers. */
export function startLoading(options) {
  active?.start(options);
}

/** The new address is on screen: finish now, or when its route skeleton has gone. */
export function settleLoading() {
  active?.settle();
}

/** The navigation is over whatever is on screen, for one that was given up. */
export function finishLoading() {
  active?.finish();
}
