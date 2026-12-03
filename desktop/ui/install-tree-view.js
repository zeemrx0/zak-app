"use strict";

// DOM for one host card's item tree (Source > Kind > Item for a one-kit source, else Source > Kit > Kind > Item), link row and follower summary. All text goes through zak.el, so it is
// set with textContent. Rows are rebuilt on every paint; `data-focus` keys let the page restore keyboard focus.
(function () {
  const { el, icon } = zak;
  const T = zak.installTree;

  const focusKey = (hostId, key) => `${hostId}|${key}`;

  function checkbox({ hostId, key, label, state, disabled, title, onChange }) {
    const box = el("input", {
      type: "checkbox",
      class: "tree-check",
      checked: state === "on",
      disabled,
      "aria-label": label,
      title: title || "",
      "data-focus": focusKey(hostId, key),
    });
    box.indeterminate = state === "mixed";
    box.addEventListener("change", () => onChange(box.checked));
    return box;
  }

  function disclosure(hostId, key, name, open, onExpand) {
    const button = el(
      "button",
      {
        class: "disclosure",
        type: "button",
        "aria-expanded": String(open),
        "aria-label": `${open ? "Collapse" : "Expand"} ${name}`,
        "data-focus": focusKey(hostId, "open:" + key),
        on: { click: () => onExpand(key) },
      },
      icon("chevron")
    );
    return button;
  }

  // The switch that makes this host copy another host's selection. `reason` explains a disabled switch.
  function linkRow({ hostId, otherLabel, on, disabled, reason, onChange }) {
    const box = el("input", {
      type: "checkbox",
      role: "switch",
      class: "switch",
      checked: on,
      disabled,
      id: `link-${hostId}`,
      "data-focus": focusKey(hostId, "link"),
      title: reason || "",
    });
    box.addEventListener("change", () => onChange(box.checked));
    return el(
      "div",
      { class: "link-row" },
      el("div", { class: "link-copy" }, el("label", { for: `link-${hostId}`, class: "link-label", text: `Follow ${otherLabel}` }), el("span", { class: "muted", text: `Installs the same items as ${otherLabel} in every source.` })),
      reason ? el("span", { class: "muted link-reason", text: reason }) : null,
      box
    );
  }

  // The read-only line that replaces the tree while a host follows another.
  const summary = (text) => el("p", { class: "follow-summary", text });

  // ctx: { hostId, hostLabel, tree (from buildSourceTree), showSources, checked (Set of `<source>:<id>` keys),
  //        locked (Map key -> labels), changed (key => bool), expanded (Set), disabled, reason, onItem(key, on),
  //        onNode(ids), onExpand(key) }. Source rows only show when more than one source is registered.
  function tree(ctx) {
    const { hostId, hostLabel, checked, locked, expanded } = ctx;
    const root = el("div", { class: "tree", role: "group", "aria-label": `Items on ${hostLabel}` });
    const countOf = (ids) => ids.filter((id) => checked.has(id)).length;
    // `trail` has one flag per level below the source row: whether that level's row has later siblings. Its length is the row's depth; the last flag is the row's own.
    const guides = (trail) =>
      trail.map((later, i) => el("span", { class: "tree-guide" + (i === trail.length - 1 ? (later ? " tee" : " end") : later ? " pass" : ""), "aria-hidden": "true" }));
    const nodeRow = (node, trail, name, label, note, sourceState) => {
      const state = T.nodeState(node.ids, checked);
      const open = expanded.has(node.key);
      return el(
        "div",
        { class: "tree-row node" },
        ...guides(trail),
        disclosure(hostId, node.key, name, open, ctx.onExpand),
        el(
          "label",
          { class: "tree-label" },
          checkbox({
            hostId,
            key: node.key,
            label,
            state,
            disabled: ctx.disabled,
            title: ctx.reason || "",
            onChange: () => ctx.onNode(node.ids),
          }),
          el("span", { class: "tree-name", text: name }),
          note ? el("span", { class: "muted tree-note", text: note, title: note }) : null
        ),
        sourceState && ["failed", "changes", "lockonly"].includes(sourceState.kind) ? el("span", { class: "dot " + (sourceState.kind === "failed" ? "red" : "amber"), title: sourceState.detail || "Pending changes" }) : null,
        el("span", { class: "muted num tree-count", text: `${countOf(node.ids)} of ${node.ids.length}` })
      );
    };
    // A source row that stands for its only kit has the kinds right under it, without a repeated kit row.
    const addKits = (source, flat) => {
      const base = ctx.showSources && !flat ? 1 : 0;
      source.kits.forEach((kit, ki) => {
        const kitTrail = base ? [ki < source.kits.length - 1] : [];
        if (!flat) {
          root.append(nodeRow(kit, kitTrail, kit.name, `${kit.name} from ${source.source} on ${hostLabel}`, kit.description, !ctx.showSources ? ctx.sourceStates[source.source] : null));
          if (!expanded.has(kit.key)) return;
        }
        kit.kinds.forEach((kind, ni) => {
          const kindTrail = [...kitTrail, ni < kit.kinds.length - 1];
          root.append(nodeRow(kind, kindTrail, kind.name, `${kind.name} in ${kit.name} from ${source.source} on ${hostLabel}`));
          if (!expanded.has(kind.key)) return;
          kind.items.forEach((item, ii) => {
            const requirers = locked.get(item.id);
            const isLocked = !!requirers && requirers.length > 0;
            const list = isLocked ? requirers.join(", ") : "";
            root.append(
              el(
                "div",
                { class: "tree-row item" + (isLocked ? " locked" : "") },
                ...guides([...kindTrail, ii < kind.items.length - 1]),
                el("span", { class: "tree-slot" }, el("span", { class: "mark", hidden: !ctx.changed(item.id), title: "Not applied yet" })),
                el(
                  "label",
                  { class: "tree-label", title: isLocked ? `Required by ${list}` : "" },
                  checkbox({
                    hostId,
                    key: item.id,
                    label: `${item.label} on ${hostLabel}`,
                    state: checked.has(item.id) ? "on" : "off",
                    disabled: ctx.disabled || isLocked,
                    title: isLocked ? `Required by ${list}` : ctx.reason || "",
                    onChange: (on) => ctx.onItem(item.id, on),
                  }),
                  el("span", { class: "tree-name", text: item.label })
                ),
                isLocked ? el("span", { class: "muted tree-required", text: `required by ${list}`, title: `Required by ${list}` }) : null
              )
            );
          });
        });
      });
    };
    for (const source of ctx.tree) {
      const flat = ctx.showSources && source.kits.length === 1;
      if (ctx.showSources) {
        const only = flat ? source.kits[0] : null;
        const name = only ? only.name : source.source;
        const version = source.version ? `v${source.version}` : "";
        const note = only ? [version, only.description].filter(Boolean).join(" · ") : version;
        root.append(nodeRow(source, [], name, `${name} on ${hostLabel}`, note, ctx.sourceStates[source.source]));
        if (!expanded.has(source.key)) continue;
      }
      addKits(source, flat);
    }
    return root;
  }

  // Puts keyboard focus back on the control with this `data-focus` key, after a rebuild.
  function restoreFocus(container, key) {
    if (!key) return;
    const again = [...container.querySelectorAll("[data-focus]")].find((node) => node.getAttribute("data-focus") === key);
    if (again) again.focus();
  }

  zak.installTreeView = { linkRow, summary, tree, restoreFocus };
})();
