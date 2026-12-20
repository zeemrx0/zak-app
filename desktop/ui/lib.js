"use strict";

// Shared helpers. All dynamic text (paths, agent names, CLI output) goes through textContent or text nodes.
window.zak = {
  state: { installs: null, installsError: null, tools: null, current: null },
  pages: {},
};

(function () {
  const SVGNS = "http://www.w3.org/2000/svg";
  const ICONS = {
    laptop: "M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5V10H3zM1.5 12.5h13",
    folder: "M2 4.5A1.5 1.5 0 0 1 3.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5z",
    plus: "M8 3.5v9M3.5 8h9",
    minus: "M3.5 8h9",
    sliders: "M3 5h10M7 3.5v3M3 11h10M10 9.5v3",
    cube: "M8 2l5 2.5v7L8 14l-5-2.5v-7zM3 4.5l5 2.5 5-2.5M8 7v7",
    doc: "M4 2h5l3 3v9H4zM9 2v3h3M6.5 8.5h3M6.5 11h3",
    ellipsis: "M3 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4M8 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4M13 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4",
    chevron: "M4 6.5l4 4 4-4",
    check: "M3.5 8.5l3 3 6-7",
    x: "M4 4l8 8M12 4l-8 8",
    up: "M8 13V3M4 7l4-4 4 4",
    down: "M8 3v10M4 9l4 4 4-4",
    grip: "M6 3.5v.01M10 3.5v.01M6 8v.01M10 8v.01M6 12.5v.01M10 12.5v.01",
    duplicate: "M5 5h8v9H5zM3 11H2V2h8v1",
    gear: "M8 2l1 .3.5 1.2 1.2.5 1.2-.5 1.2 1.2-.5 1.2.5 1.2 1.2.5v1.4l-1.2.5-.5 1.2.5 1.2-1.2 1.2-1.2-.5-1.2.5L9 14H7l-.5-1.2-1.2-.5-1.2.5-1.2-1.2.5-1.2-.5-1.2L2 9V7l1.2-.5.5-1.2-.5-1.2 1.2-1.2 1.2.5 1.2-.5L7 2zM8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",
    revert: "M3 5V2M3 5h3M3 5a5 5 0 1 1-.3 5",
    refresh: "M13 7a5 5 0 1 0-.8 4M13 3v4H9",
    chain: "M6.2 10l-1 1a2.8 2.8 0 0 1-4-4l2.5-2.5a2.8 2.8 0 0 1 4 0M9.8 6l1-1a2.8 2.8 0 0 1 4 4l-2.5 2.5a2.8 2.8 0 0 1-4 0M5.5 8h5",
    terminal: "M2.5 4l4 4-4 4M8 12h5.5",
    expand: "M4 5l4-3 4 3M4 11l4 3 4-3",
    collapse: "M4 2l4 3 4-3M4 14l4-3 4 3",
    search: "M7 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zM10.8 10.8L14 14",
  };

  zak.icon = function (name) {
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("class", "icon");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS(SVGNS, "path");
    path.setAttribute("d", ICONS[name] || "");
    if (name === "ellipsis") { path.setAttribute("fill", "currentColor"); path.setAttribute("stroke", "none"); }
    svg.append(path);
    return svg;
  };

  // el(tag, props, ...children). props: class, text, on:{event:fn}, or any attribute. Falsy props are skipped.
  zak.el = function (tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "on") for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
        else if (k === "disabled" || k === "checked" || k === "hidden" || k === "readOnly") node[k] = v;
        else node.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children) if (c != null && c !== false) node.append(c);
    return node;
  };
  const el = zak.el;

  // A thin vertical drag handle that resizes a pane through a CSS variable on <html>.
  // opts: { varName, min, max, def, key, grow: 1 when dragging right widens the pane, -1 when it narrows it, label }.
  // The width is clamped, restored from localStorage and saved when a drag or key press ends.
  zak.resizer = function (opts) {
    const { varName, min, max, def, key, grow, label } = opts;
    const root = document.documentElement;
    const clamp = (w) => Math.min(max, Math.max(min, Math.round(w)));
    const current = () => parseFloat(root.style.getPropertyValue(varName)) || def;
    const handle = el("div", { class: "resizer " + (grow > 0 ? "edge-right" : "edge-left"), role: "separator", "aria-orientation": "vertical", "aria-label": label, tabindex: "0", "aria-valuemin": min, "aria-valuemax": max });
    const apply = (w) => {
      let v = clamp(w);
      if (document.querySelector(".models-body")) {
        if (varName === "--sidebar-w" || varName === "--inspector-w") {
          const sidebar = varName === "--sidebar-w" ? v : (parseFloat(root.style.getPropertyValue("--sidebar-w")) || 220);
          const inspector = varName === "--inspector-w" ? v : (parseFloat(root.style.getPropertyValue("--inspector-w")) || 300);
          const widths = modelToolbar.paneWidths(window.innerWidth, sidebar, inspector, varName === "--sidebar-w" ? "sidebar" : "inspector");
          v = varName === "--sidebar-w" ? widths.sidebar : widths.inspector;
        }
      }
      root.style.setProperty(varName, v + "px");
      handle.setAttribute("aria-valuenow", String(v));
      return v;
    };
    const save = () => {
      try {
        localStorage.setItem(key, String(current()));
      } catch (e) {
        /* storage can be blocked; the width then lasts for this session only */
      }
    };
    let stored = NaN;
    try {
      stored = parseFloat(localStorage.getItem(key));
    } catch (e) {
      /* ignore */
    }
    apply(Number.isFinite(stored) ? stored : def);
    let start = null;
    handle.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      start = { x: e.clientX, w: current() };
      handle.setPointerCapture(e.pointerId);
      handle.classList.add("dragging");
      document.body.classList.add("resizing");
      e.preventDefault();
    });
    handle.addEventListener("pointermove", (e) => {
      if (start) apply(start.w + (e.clientX - start.x) * grow);
    });
    const end = () => {
      if (!start) return;
      start = null;
      handle.classList.remove("dragging");
      document.body.classList.remove("resizing");
      save();
    };
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    handle.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      apply(current() + (e.key === "ArrowRight" ? 1 : -1) * grow * (e.shiftKey ? 48 : 16));
      save();
    });
    return handle;
  };

  zak.invoke = function (cmd, args) {
    const t = window.__TAURI__;
    if (!t || !t.core) return Promise.reject("The Tauri runtime is not available.");
    return t.core.invoke(cmd, args);
  };

  zak.errText = (e) => (typeof e === "string" ? e : (e && e.message) || JSON.stringify(e));
  zak.firstLine = (s) => String(s || "").split("\n").map((l) => l.trim()).find(Boolean) || "";
  zak.plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
  zak.baseName = (p) => String(p || "").replace(/\/+$/, "").split("/").pop() || String(p || "");

  zak.pickFolder = async function () {
    const d = window.__TAURI__ && window.__TAURI__.dialog;
    if (!d) throw new Error("The folder picker is not available.");
    const r = await d.open({ directory: true, multiple: false });
    if (Array.isArray(r)) return r[0] || null;
    return typeof r === "string" ? r : null;
  };

  // Several folders at once. Resolves to an array of paths, empty when the picker was cancelled.
  zak.pickFolders = async function () {
    const d = window.__TAURI__ && window.__TAURI__.dialog;
    if (!d) throw new Error("The folder picker is not available.");
    const r = await d.open({ directory: true, multiple: true });
    const list = Array.isArray(r) ? r : typeof r === "string" ? [r] : [];
    return [...new Set(list.filter((p) => typeof p === "string" && p))];
  };

  zak.banner = function (kind, message, actions) {
    const body = el("div", { class: "banner-body" });
    if (Array.isArray(message)) {
      body.append(el("ul", { class: "banner-list" }, ...message.map((m) => el("li", { text: m }))));
    } else {
      body.append(el("span", { text: message }));
    }
    return el("div", { class: "banner " + kind, role: kind === "error" ? "alert" : "status" }, body, ...(actions || []));
  };

  // ---- popup menu (More menu) ----
  let openMenu = null;
  function closeMenu(focusButton) {
    if (!openMenu) return;
    const { menu, button } = openMenu;
    openMenu = null;
    menu.remove();
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutside, true);
    if (focusButton) (button._menuFocusReturn || button).focus();
    button._menuFocusReturn = null;
  }
  function onOutside(e) {
    if (openMenu && !openMenu.menu.contains(e.target) && !openMenu.button.contains(e.target)) closeMenu(false);
  }
  zak.closeMenu = () => closeMenu(false);
  window.addEventListener("resize", zak.closeMenu);
  document.addEventListener("scroll", e => {
    if (openMenu && !openMenu.menu.contains(e.target)) closeMenu(false);
  }, true);
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && openMenu) { e.preventDefault(); closeMenu(true); }
    if (!["ArrowLeft", "ArrowRight"].includes(e.key) || !e.target.matches('.seg [role="radio"]')) return;
    const choices = [...e.target.parentElement.querySelectorAll('[role="radio"]:not(:disabled)')];
    const index = choices.indexOf(e.target);
    if (index < 0) return;
    e.preventDefault();
    const next = choices[(index + (e.key === "ArrowRight" ? 1 : -1) + choices.length) % choices.length];
    next.click();
    next.focus();
  });

  // Anchor in viewport coordinates so a scrolling table or inspector cannot clip the menu.
  zak.attachMenu = function (button, getItems) {
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => {
      if (openMenu && openMenu.button === button) return closeMenu(true);
      closeMenu(false);
      const menu = el("div", { class: "menu", role: "menu" });
      for (const it of getItems()) {
        if (it.separator) {
          menu.append(el("div", { class: "menu-sep", role: "separator" }));
          continue;
        }
        const radio = it.checked !== undefined;
        const item = el("button", {
          type: "button",
          role: radio ? "menuitemradio" : "menuitem",
          "aria-checked": radio ? String(!!it.checked) : null,
          class: "menu-item" + (it.danger ? " danger" : ""),
          disabled: !!it.disabled,
          on: {
            click: () => {
              closeMenu(true);
              it.onSelect();
            },
          },
        });
        item.append(el("span", { class: "menu-check" }, it.checked ? zak.icon("check") : null), el("span", { text: it.label }));
        menu.append(item);
      }
      menu.addEventListener("keydown", (e) => {
        const items = [...menu.querySelectorAll(".menu-item:not(:disabled)")];
        const i = items.indexOf(document.activeElement);
        if (items.length && e.key === "ArrowDown") items[(i + 1) % items.length].focus();
        else if (items.length && e.key === "ArrowUp") items[(i - 1 + items.length) % items.length].focus();
        else if (e.key === "Escape") { e.stopPropagation(); closeMenu(true); }
        else if (e.key === "Tab") { closeMenu(true); return; }
        else return;
        e.preventDefault();
      });
      (button.closest("dialog") || document.body).append(menu);
      menu.classList.add("floating-menu");
      const anchor = (button._menuFocusReturn || button).getBoundingClientRect();
      const rect = menu.getBoundingClientRect();
      const below = anchor.bottom + 4;
      const above = anchor.top - rect.height - 4;
      const point = button._menuPoint || {
        x: anchor.right - rect.width,
        y: below + rect.height <= window.innerHeight || above < 0 ? below : above,
      };
      const position = modelToolbar.clampMenu(point.x, point.y, rect.width, rect.height, window.innerWidth, window.innerHeight);
      Object.assign(menu.style, { left: position.x + "px", top: position.y + "px" });
      button._menuPoint = null;
      button.setAttribute("aria-expanded", "true");
      openMenu = { menu, button };
      document.addEventListener("pointerdown", onOutside, true);
      const first = menu.querySelector(".menu-item:not(:disabled)");
      if (first) first.focus();
    });
  };

  // ---- sheet (every confirmation and the plan view) ----
  // opts: { title, subtitle, subtitleMono, content, confirm: {label, disabled, danger, run}, cancelLabel, onConfirm(ctl) }
  // The confirm button runs cfg.run when set, else opts.onConfirm. A handler that returns { stay: true } keeps
  // the sheet open (for example to plan again). Any other return closes it; a throw shows the error in the sheet.
  // Returns a controller; ctl.done resolves true when the confirm action completed, false otherwise.
  zak.sheet = function (opts) {
    const dlg = document.getElementById("sheet");
    if (dlg.open) dlg.close();
    dlg.replaceChildren();

    const state = { busy: false, committed: false, cfg: opts.confirm || { label: "Confirm" } };
    const title = el("h2", { id: "sheet-title", text: opts.title });
    const sub = el("p", { class: "sheet-sub" + (opts.subtitleMono ? " mono" : "") });
    const body = el("div", { class: "sheet-body" });
    const status = el("p", { class: "sheet-status", role: "status", "aria-live": "polite" });
    const bar = el("div", { class: "progress", hidden: true }, el("span", { class: "progress-run" }));
    const cancel = el("button", { class: "btn", type: "button", text: opts.cancelLabel || "Cancel" });
    const confirm = el("button", { class: "btn primary", type: "button" });

    function syncConfirm() {
      confirm.textContent = state.cfg.label;
      confirm.disabled = state.busy || !!state.cfg.disabled;
      confirm.classList.toggle("danger", !!state.cfg.danger);
    }
    function setSubtitle(text) {
      sub.textContent = text || "";
      sub.hidden = !text;
    }
    function setBusy(busy) {
      state.busy = busy;
      cancel.disabled = busy;
      bar.hidden = !busy;
      syncConfirm();
    }
    function setStatus(text, kind) {
      status.textContent = text || "";
      status.className = "sheet-status" + (kind ? " " + kind : "");
      status.hidden = !text;
    }
    function setContent(node) {
      body.replaceChildren(node);
    }
    function close(ok) {
      state.committed = !!ok;
      if (dlg.open) dlg.close();
    }

    setSubtitle(opts.subtitle);
    setStatus("");
    if (opts.content) setContent(opts.content);
    syncConfirm();

    const ctl = {
      setContent,
      setSubtitle,
      setStatus,
      setCancelLabel: (t) => (cancel.textContent = t),
      setTitle: (t) => (title.textContent = t),
      setConfirm(cfg) {
        state.cfg = cfg;
        syncConfirm();
      },
      close,
    };

    cancel.addEventListener("click", () => close(false));
    confirm.addEventListener("click", async () => {
      const run = state.cfg.run || opts.onConfirm;
      if (!run) return close(true);
      setBusy(true);
      setStatus("");
      try {
        const r = await run(ctl);
        if (r && r.stay) return setBusy(false);
        close(true);
      } catch (e) {
        setBusy(false);
        setStatus(zak.errText(e), "error");
      }
    });
    dlg.oncancel = (e) => {
      if (state.busy) e.preventDefault();
    };

    dlg.append(
      el("div", { class: "sheet-head" }, title, sub),
      body,
      el("div", { class: "sheet-foot" }, bar, status, el("div", { class: "sheet-buttons" }, cancel, confirm))
    );
    ctl.done = new Promise((resolve) => {
      dlg.addEventListener("close", () => resolve(state.committed), { once: true });
    });
    dlg.showModal();
    return ctl;
  };
})();
