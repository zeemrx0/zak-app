"use strict";

// Kit Sources page: the kit folders zak installs from. Lists them, adds one or more folders and removes a source. All kit
// logic stays in `zak kit source`; this page shows its JSON and its error messages.
(function () {
  const { el, invoke, errText, plural } = zak;

  function render(container) {
    container.replaceChildren();
    const st = { sources: null, loading: true, error: null, message: null, busy: false };
    const body = el("div", { class: "page-body sources-page" });
    const addBtn = el("button", { class: "btn primary", type: "button", text: "Add Source…", on: { click: add } });
    container.append(
      el(
        "div",
        { class: "toolbar", "data-tauri-drag-region": true },
        el("div", { class: "titles", "data-tauri-drag-region": true }, el("h1", { text: "Kit Sources" }), el("p", { class: "sub", text: "Local folders shared by global and project installs." })),
        el("div", { class: "actions" }, addBtn)
      ),
      body
    );
    const live = () => container.isConnected;
    let tableObserver = null;
    let folderCells = [];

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

    // Refresh locks now. Each location rereads the source list when opened.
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
        "Choose folders containing skills, rules or agents, such as kits/general. Each folder is registered separately. Adding a source leaves existing installs unchanged."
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
      let path;
      try { path = await zak.pickFolder(); } catch (e) {
        st.message = { kind: "error", text: errText(e) }; return paint();
      }
      if (!path) return;
      const ctl = zak.sheet({
        title: `Use this folder for “${source.name}”?`, subtitle: path, subtitleMono: true,
        content: el("p", {}, `The folder must be a kit folder named ${source.name}. Installed kits stay.`),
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
        content: el("p", {}, "Removing this source leaves its folder on disk. Uninstall its kits from every host first."),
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

    function commonParent(sources) {
      if (sources.length < 2) return "";
      const paths = sources.map((source) => source.path.split("/").slice(0, -1));
      const shared = [];
      for (let index = 0; index < paths[0].length && paths.every((path) => path[index] === paths[0][index]); index++) shared.push(paths[0][index]);
      return shared.filter(Boolean).length >= 2 ? shared.join("/") || "/" : "";
    }

    function row(source, parent) {
      const kits = source.kits.map((k) => k.name).join(", ") || "—";
      const menu = el("button", { class: "icon-btn", type: "button", "aria-label": `Actions for ${source.name}` }, zak.icon("ellipsis"));
      zak.attachMenu(menu, () => [
        { label: "Change Folder…", onSelect: () => relocate(source) },
        { separator: true },
        { label: "Remove…", danger: true, onSelect: () => remove(source) },
      ]);
      const folder = parent && source.path.startsWith(parent + "/") ? source.path.slice(parent.length + 1) : source.path;
      const pathText = el("span", { class: "source-path-tail", text: folder });
      folderCells.push({ pathText, folder });
      const main = el("tr", {},
        el("th", { scope: "row", title: kits }, el("span", { class: "source-title" }, zak.icon("cube"), el("span", { text: kits }))),
        el("td", { class: "mono muted", text: source.name, title: source.name }),
        el("td", { class: "num", text: source.version || "Local" }),
        el("td", { class: "mono source-path", title: source.path }, pathText),
        el("td", { class: "source-actions" }, el("div", { class: "menu-wrap" }, menu))
      );
      if (!source.error) return [main];
      const change = el("button", { class: "btn", type: "button", text: "Change Folder…",
        "aria-label": `Change folder for ${source.name}`, on: { click: () => relocate(source) } });
      return [main, el("tr", { class: "source-error-row" }, el("td", { colspan: "5" }, zak.banner("error", source.error, [change])))];
    }

    function paint() {
      if (tableObserver) tableObserver.disconnect();
      tableObserver = null;
      folderCells = [];
      body.replaceChildren();
      addBtn.disabled = st.loading || !!st.error;
      addBtn.hidden = !st.loading && !st.error && !st.sources?.length;
      if (st.loading) return body.append(el("p", { class: "loading", text: "Reading kit sources…" }));
      if (st.error) {
        return body.append(
          el("div", { class: "empty" }, el("h2", { text: "Could not read the kit sources" }), el("p", { text: st.error }), el("button", { class: "btn", type: "button", text: "Try Again", on: { click: load } }))
        );
      }
      if (st.message) body.append(zak.banner(st.message.kind, st.message.text));
      if (!st.sources.length) {
        return body.append(
          el("div", { class: "empty" }, el("h2", { text: "No kit sources yet" }), el("p", { text: "Add one or more kit folders, for example kits/general and kits/game-dev in a clone of z-agent-kit." }), el("button", { class: "btn primary", type: "button", text: "Add Source…", on: { click: add } }))
        );
      }
      const parent = commonParent(st.sources);
      const head = el("tr", {}, ...["Kit", "Source", "Version", "Folder", ""].map((t) => el("th", { scope: "col", text: t })));
      const table = el("table", { class: "table sources-table" }, el("thead", {}, head), el("tbody", {}, ...st.sources.flatMap((source) => row(source, parent))));
      const errors = st.sources.filter(source => source.error).length;
      body.append(
        el("div", { class: "sources-heading" }, el("h2", { class: "section-title", text: plural(st.sources.length, "registered folder") }),
          errors ? el("span", { class: "bad small", text: `${errors} need attention` }) : null),
        el("div", { class: "group" }, table),
        parent ? el("p", { class: "help" }, "All folders are in ", el("span", { class: "mono source-parent" }, ...parent.split("/").flatMap((part, index) => index ? ["/", el("wbr"), part] : [part]))) : null,
        el("p", { class: "help", text: "Use the row menu to move a source or remove it from the registry. Existing installs keep their files." })
      );
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d");
      const fitFolders = () => {
        if (!table.isConnected) return;
        for (const { pathText, folder } of folderCells) {
          const style = getComputedStyle(pathText);
          context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
          const cell = pathText.parentElement;
          const cellStyle = getComputedStyle(cell);
          const siblingWidth = Array.from(cell.children).filter((child) => child !== pathText).reduce((total, child) => total + child.getBoundingClientRect().width, 0);
          const width = cell.clientWidth - parseFloat(cellStyle.paddingLeft) - parseFloat(cellStyle.paddingRight) - siblingWidth;
          if (context.measureText(folder).width <= width) { pathText.textContent = folder; continue; }
          const parts = folder.split("/").filter(Boolean);
          let visible = parts.pop() || folder;
          while (parts.length && context.measureText(`…/${parts[parts.length - 1]}/${visible}`).width <= width) {
            visible = `${parts.pop()}/${visible}`;
          }
          pathText.textContent = `…/${visible}`;
        }
      };
      tableObserver = new ResizeObserver(fitFolders);
      tableObserver.observe(table);
      document.fonts.ready.then(fitFolders);
    }

    load();
  }

  zak.pages.sources = { render };
})();
