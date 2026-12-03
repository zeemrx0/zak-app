"use strict";

// Kit Sources page: the kit folders zak installs from. Lists them, adds one or more folders and removes a source. All kit
// logic stays in `zak kit source`; this page shows its JSON and its error messages.
(function () {
  const { el, invoke, errText, plural } = zak;

  function render(container) {
    container.replaceChildren();
    const st = { sources: null, loading: true, error: null, message: null, busy: false };
    const body = el("div", { class: "page-body" });
    const addBtn = el("button", { class: "btn primary", type: "button", text: "Add Source…", on: { click: add } });
    container.append(
      el(
        "div",
        { class: "toolbar", "data-tauri-drag-region": true },
        el("div", { class: "titles", "data-tauri-drag-region": true }, el("h1", { text: "Kit Sources" }), el("p", { class: "sub", text: "Kit folders zak installs from, such as kits/general in a clone of z-agent-kit." })),
        el("div", { class: "actions" }, addBtn)
      ),
      body
    );
    const live = () => container.isConnected;

    async function load() {
      st.loading = true;
      st.error = null;
      paint();
      try {
        const list = await invoke("kit_sources");
        st.sources = Array.isArray(list && list.sources) ? list.sources : [];
      } catch (e) {
        st.error = errText(e).replace(/^Error: /, "");
      }
      st.loading = false;
      if (live()) paint();
    }

    // The installs pages cache the kit items per location. Drop them so the next open reads the new list.
    const changed = () => zak.refreshInstalls();

    // Adds every chosen folder on its own. Each row shows its outcome; added folders stay added when others fail.
    async function add() {
      let paths;
      try {
        paths = await zak.pickFolders();
      } catch (e) {
        st.message = { kind: "error", text: errText(e) };
        return paint();
      }
      if (!paths.length) return;
      const rows = paths.map((path) => ({ path, state: el("span", { class: "pick-state muted", text: "Not added yet" }) }));
      const list = el("ul", { class: "pick-list" }, ...rows.map((r) => el("li", { class: "pick-row" }, el("span", { class: "mono", text: r.path }), r.state)));
      const intro = el(
        "p",
        {},
        "Each folder must be a kit folder: it holds z-kit.json, such as kits/general in a z-agent-kit checkout. A repository root is not a kit folder. Each folder is added on its own, and any that zak rejects show its message."
      );
      let added = 0;
      const ctl = zak.sheet({
        title: paths.length === 1 ? "Add this kit folder?" : `Add ${plural(paths.length, "kit folder")}?`,
        subtitle: paths.length === 1 ? paths[0] : "",
        subtitleMono: paths.length === 1,
        content: el("div", {}, intro, list),
        confirm: { label: paths.length === 1 ? "Add Source" : "Add Sources" },
        onConfirm: async (sheet) => {
          let failed = 0;
          for (const row of rows) {
            row.state.className = "pick-state muted";
            row.state.textContent = "Adding…";
            try {
              await invoke("kit_source_add", { path: row.path });
              added++;
              row.state.className = "pick-state ok";
              row.state.textContent = "Added";
            } catch (e) {
              failed++;
              row.state.className = "pick-state bad";
              row.state.textContent = errText(e).replace(/^Error: /, "");
            }
          }
          if (!failed) return;
          sheet.setStatus(`${plural(failed, "folder")} of ${paths.length} not added.`, "error");
          sheet.setCancelLabel("Close");
          sheet.setConfirm({ label: "Done", run: () => {} });
          return { stay: true };
        },
      });
      ctl.done.then(async (ok) => {
        if (!(ok || added) || !live()) return;
        const failed = paths.length - added;
        st.message = failed
          ? { kind: "error", text: `${plural(added, "kit source")} added; ${plural(failed, "folder")} not added.` }
          : { kind: "ok", text: added === 1 ? "Kit source added." : `${plural(added, "kit source")} added.` };
        await load();
        changed();
      });
    }

    async function relocate(source) {
      let paths;
      try { paths = await zak.pickFolders(); } catch (e) {
        st.message = { kind: "error", text: errText(e) }; return paint();
      }
      if (!paths.length) return;
      const path = paths[0];
      const ctl = zak.sheet({
        title: `Use this folder for “${source.name}”?`, subtitle: path, subtitleMono: true,
        content: el("p", {}, `The folder must be a kit folder whose z-kit.json declares id ${source.name}. Installed kits stay.`),
        confirm: { label: "Change Folder" },
        onConfirm: async () => { await invoke("kit_source_relocate", { name: source.name, path }); },
      });
      ctl.done.then(async (ok) => {
        if (!ok || !live()) return;
        st.message = { kind: "ok", text: `Kit source ${source.name} now uses ${path}.` };
        await load(); changed();
      });
    }

    function remove(source) {
      const ctl = zak.sheet({
        title: `Remove “${source.name}”?`,
        subtitle: source.path,
        subtitleMono: true,
        content: el("p", {}, "Installed kits stay. zak refuses while kits from this source are installed."),
        confirm: { label: "Remove Source", danger: true },
        onConfirm: async () => {
          await invoke("kit_source_remove", { name: source.name });
        },
      });
      ctl.done.then(async (ok) => {
        if (!ok || !live()) return;
        st.message = { kind: "ok", text: `Kit source ${source.name} removed.` };
        await load();
        changed();
      });
    }

    function row(source) {
      const kits = source.kits.map((k) => k.name);
      const status = source.error
        ? el("td", { class: "bad", text: source.error, title: source.error })
        : el("td", { class: "muted", text: "Ready" });
      return el(
        "tr",
        {},
        el("th", { scope: "row", text: source.name }),
        el("td", { class: "mono", text: source.path, title: source.path }),
        el("td", { class: "num", text: source.version || "—" }),
        el("td", { text: kits.length ? kits.join(", ") : "—", title: kits.join(", ") }),
        status,
        el("td", { style: "white-space: nowrap" }, el("button", { class: source.error ? "btn primary" : "btn", type: "button", text: "Change Folder…", "aria-label": `Change folder for ${source.name}`, on: { click: () => relocate(source) } }), " ", el("button", { class: "btn", type: "button", text: "Remove…", "aria-label": `Remove ${source.name}`, on: { click: () => remove(source) } }))
      );
    }

    function paint() {
      body.replaceChildren();
      addBtn.disabled = st.loading || !!st.error;
      if (st.loading) return body.append(el("p", { class: "loading", text: "Reading kit sources…" }));
      if (st.error) {
        return body.append(
          el("div", { class: "empty" }, el("h2", { text: "Could not read the kit sources" }), el("p", { text: st.error }), el("button", { class: "btn", type: "button", text: "Try Again", on: { click: load } }))
        );
      }
      if (st.message) body.append(zak.banner(st.message.kind, st.message.text));
      if (!st.sources.length) {
        return body.append(
          el("div", { class: "empty" }, el("h2", { text: "No kit sources yet" }), el("p", { text: "Add one or more kit folders, for example kits/general and kits/unity in a clone of z-agent-kit." }), el("button", { class: "btn primary", type: "button", text: "Add Source…", on: { click: add } }))
        );
      }
      const head = el("tr", {}, ...["Name", "Folder", "Version", "Kit", "Status", ""].map((t) => el("th", { scope: "col", text: t })));
      body.append(
        el("div", { class: "group" }, el("table", { class: "table sources-table" }, el("thead", {}, head), el("tbody", {}, ...st.sources.map(row)))),
        el("p", { class: "help", text: `${plural(st.sources.length, "source")}. A source that zak cannot read stays listed with its error until you use Change Folder or remove it.` })
      );
    }

    load();
  }

  zak.pages.sources = { render };
})();
