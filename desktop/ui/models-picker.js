"use strict";

function modelLabel(id, automatic) {
  const choice = automatic?.[id];
  if (!choice) return id;
  const family = id === "openai-codex/auto" ? "GPT" : id.split("/")[1].replace(/^auto-/, "").replace(/^./, c => c.toUpperCase());
  const target = choice.model ? `${choice.model.split("/")[1]} (${choice.source === "pin" ? "pinned" : "latest"})` : "Model unavailable";
  return `Auto ${family} · ${target}`;
}

function sortModelIds(ids) {
  const priority = new Map([["anthropic", 0], ["openai-codex", 1]]);
  return [...new Set(ids)].sort((a, b) => {
    const aProvider = a.split("/")[0];
    const bProvider = b.split("/")[0];
    return (priority.get(aProvider) ?? 2) - (priority.get(bProvider) ?? 2)
      || aProvider.localeCompare(bProvider) || a.localeCompare(b);
  });
}

function inheritChoices(names, groups, self, selected) {
  const byId = new Map(groups.items.map(g => [g.id, { name: g.name, values: [] }]));
  const membership = new Map(Object.entries(groups.membership).map(([name, id]) => [name.toLowerCase(), id]));
  // Keep an old reference available for inspection or clearing even if its agent disappeared.
  const agents = new Map(names.map(name => [name.toLowerCase(), name]));
  if (selected) agents.set(selected.toLowerCase(), selected);
  agents.delete(self.toLowerCase());
  const ungrouped = { name: "Ungrouped", values: [] };
  for (const [key, value] of agents) {
    (byId.get(membership.get(key)) || ungrouped).values.push(value);
  }
  return [{ value: "", label: "None", group: "" }, ...[...byId.values(), ungrouped].flatMap(group =>
    group.values.map(value => ({ value, label: value, group: group.name })))];
}

function filterPickerChoices(choices, query, searchGroups) {
  const term = query.trim().toLowerCase();
  if (!term) return choices;
  return choices.filter(({ value, label, group }) => value
    ? label.toLowerCase().includes(term) || (searchGroups && group.toLowerCase().includes(term))
    : label.toLowerCase() === term);
}

function createModelPicker(zak, CUSTOM, modelLabel = value => value) {
  const { el, icon } = zak;
  // Only one model or inheritance field can have an open popup.
  let closePicker = null;
  let pickerSerial = 0;
  function modelPicker(ids, selected, label, key, onPick, custom) {
    const choices = () => sortModelIds(ids).map(value => {
      const provider = value.split("/")[0];
      const group = provider === "anthropic" ? "Claude" : provider === "openai-codex" ? "Codex" : provider;
      return { value, label: modelLabel(value), group };
    });
    return pickerButton({ choices, selected, label, key, onPick, custom });
  }
  function inheritPicker(names, groups, self, selected, onPick) {
    const choices = () => inheritChoices(names, groups, self, selected);
    return pickerButton({ choices, selected, label: "Inherit", key: "inherit", onPick, inherit: true });
  }
  function pickerButton({ choices, selected, label, key, onPick, custom, inherit }) {
    const display = selected ? (inherit ? selected : modelLabel(selected)) : (inherit ? "None" : "Add model…");
    const button = el("button", { type: "button", class: "field model-trigger" + (inherit ? " inherit-trigger" : selected ? " mono" : ""),
      "aria-label": inherit ? `${label}: ${display}` : label, "aria-haspopup": "listbox", "aria-expanded": "false",
      "data-key": key, title: selected || null }, el("span", { text: display }), icon("chevron"));
    button.addEventListener("keydown", e => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      button.click();
    });
    button.addEventListener("click", () => {
      if (closePicker) {
        const wasOpen = button.getAttribute("aria-expanded") === "true";
        closePicker();
        if (wasOpen) return;
      }
      const serial = ++pickerSerial;
      const listId = `model-list-${serial}`;
      const hint = inherit ? "Search agents or groups" : "Search models";
      const search = el("input", { class: "field search model-search", type: "search", role: "combobox", placeholder: hint,
        "aria-label": hint, "aria-autocomplete": "list", "aria-expanded": "true", "aria-controls": listId, autocomplete: "off", spellcheck: "false" });
      const list = el("div", { class: "model-list", role: "listbox", id: listId, "aria-label": label });
      const empty = el("div", { class: "model-empty", role: "status" });
      const popup = el("div", { class: "model-popup" }, el("span", { class: "search-wrap" }, icon("search"), search), list, empty);
      (button.closest("dialog") || document.body).append(popup);
      button.setAttribute("aria-expanded", "true");
      button.setAttribute("aria-controls", listId);
      let options = [];
      let highlight = -1;
      const all = choices();
      function updateHighlight(index, scroll) {
        highlight = index;
        options.forEach((o, i) => o.classList.toggle("highlight", i === index));
        if (index >= 0) {
          search.setAttribute("aria-activedescendant", options[index].id);
          if (scroll) options[index].scrollIntoView({ block: "nearest" });
        } else search.removeAttribute("aria-activedescendant");
      }
      function choose(value) {
        close(true);
        if (inherit && value === selected) return;
        onPick(value);
      }
      function draw() {
        list.replaceChildren();
        options = [];
        const matches = filterPickerChoices(all, search.value, inherit);
        let section = list, heading = "";
        for (const item of matches) {
          if (item.group !== heading) {
            heading = item.group;
            section = el("div", { role: "group", "aria-label": heading },
              el("div", { class: "model-group", "aria-hidden": "true", text: heading, title: heading }));
            list.append(section);
          }
          const current = item.value === selected;
          const option = el("div", { class: "model-option", id: `model-option-${serial}-${options.length}`, role: "option",
            "aria-selected": String(current), on: { click: () => choose(item.value) } },
            el("span", { class: "model-tick", "aria-hidden": "true" }, current ? icon("check") : null), el("span", { text: item.label }));
          options.push(option);
          section.append(option);
        }
        empty.textContent = matches.length ? "" : inherit ? "No agents match." : "No models match.";
        if (custom) {
          const option = el("div", { class: "model-option model-custom", id: `model-option-${serial}-${options.length}`, role: "option", "aria-selected": "false", text: "Custom model…", on: { click: () => choose(CUSTOM) } });
          options.push(option);
          list.append(option);
        }
        const current = matches.findIndex(item => item.value === selected);
        updateHighlight(current >= 0 ? current : (options.length ? 0 : -1), true);
      }
      const outside = (e) => { if (!popup.contains(e.target) && !button.contains(e.target)) closePicker(); };
      const close = (focus) => {
        if (closePicker !== close) return;
        closePicker = null;
        observer.disconnect();
        document.removeEventListener("pointerdown", outside, true);
        window.removeEventListener("resize", closeOnMove);
        document.removeEventListener("scroll", closeOnMove, true);
        popup.remove();
        button.setAttribute("aria-expanded", "false");
        button.removeAttribute("aria-controls");
        if (focus) button.focus();
      };
      const closeOnMove = (e) => { if (!popup.contains(e.target)) close(); };
      const observer = new MutationObserver(() => { if (!button.isConnected) close(); });
      closePicker = close;
      observer.observe(document.body, { childList: true, subtree: true });
      document.addEventListener("pointerdown", outside, true);
      window.addEventListener("resize", closeOnMove);
      document.addEventListener("scroll", closeOnMove, true);
      popup.addEventListener("focusout", e => {
        if (e.relatedTarget && e.relatedTarget !== button && !popup.contains(e.relatedTarget)) close();
      });
      list.addEventListener("mousedown", e => e.preventDefault());
      search.addEventListener("input", draw);
      search.addEventListener("keydown", (e) => {
        if (e.isComposing) return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          search.select();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          if (options.length) updateHighlight((highlight + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length, true);
        } else if (e.key === "Enter") {
          e.preventDefault();
          if (highlight >= 0) options[highlight].click();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        } else if (e.key === "Tab") close(true);
      });
      const rect = button.getBoundingClientRect();
      popup.style.width = Math.min(Math.max(rect.width, 260), window.innerWidth - 16) + "px";
      popup.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - popup.offsetWidth - 8)) + "px";
      const above = rect.top - 12, below = window.innerHeight - rect.bottom - 12;
      const openUp = above > below && below < 368;
      popup.style.maxHeight = (openUp ? above : below) + "px";
      if (openUp) popup.style.bottom = window.innerHeight - rect.top + 4 + "px";
      else popup.style.top = rect.bottom + 4 + "px";
      draw();
      search.focus();
    });
    return button;
  }

  return { modelPicker, inheritPicker, close() { if (closePicker) closePicker(); } };
}

if (typeof module !== "undefined") module.exports = { modelLabel, sortModelIds, inheritChoices, filterPickerChoices };
