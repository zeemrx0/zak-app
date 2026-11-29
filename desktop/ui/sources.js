"use strict";

// Kit Sources page: the folders zak reads kits from. Lists them, adds a folder and removes a source. All kit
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
        el("div", { class: "titles", "data-tauri-drag-region": true }, el("h1", { text: "Kit Sources" }), el("p", { class: "sub", text: "Folders that hold kits, such as a clone of z-agent-kit." })),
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

    async function add() {
      let path;
      try {
        path = await zak.pickFolder();
      } catch (e) {
        st.message = { kind: "error", text: errText(e) };
        return paint();
      }
      if (!path) return;
      const ctl = zak.sheet({
        title: "Add this kit source?",
        subtitle: path,
        subtitleMono: true,
        content: el("p", {}, "zak reads kits from this folder. The folder must be a kit source such as a z-agent-kit checkout. If zak rejects it, the sheet shows its message."),
        confirm: { label: "Add Source" },
        onConfirm: async () => {
          await invoke("kit_source_add", { path });
        },
      });
      ctl.done.then(async (ok) => {
        if (!ok || !live()) return;
        st.message = { kind: "ok", text: "Kit source added." };
        await load();
        changed();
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
        el("td", {}, el("button", { class: "btn", type: "button", text: "Remove…", "aria-label": `Remove ${source.name}`, on: { click: () => remove(source) } }))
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
          el("div", { class: "empty" }, el("h2", { text: "No kit sources yet" }), el("p", { text: "Add the folder where you cloned a kit source, for example z-agent-kit." }), el("button", { class: "btn primary", type: "button", text: "Add Source…", on: { click: add } }))
        );
      }
      const head = el("tr", {}, ...["Name", "Folder", "Version", "Kits", "Status", ""].map((t) => el("th", { scope: "col", text: t })));
      body.append(
        el("div", { class: "group" }, el("table", { class: "table sources-table" }, el("thead", {}, head), el("tbody", {}, ...st.sources.map(row)))),
        el("p", { class: "help", text: `${plural(st.sources.length, "source")}. A source that zak cannot read stays listed with its error until you remove it.` })
      );
    }

    load();
  }

  zak.pages.sources = { render };
})();
