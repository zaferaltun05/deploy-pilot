// The whole page. Text from servers, profiles and logs is only ever inserted as text, never as HTML.
const $ = (id) => document.getElementById(id);
const texts = {};
let state, selected = "", tab = "release", run = null, stream = null, logStream = null, services = null, fileText, toastTimer;

// ---- small helpers ---------------------------------------------------------------------------
function t(key, args = {}) {
  let s = texts[state?.settings.language ?? "en"]?.[key] ?? texts.en?.[key] ?? key;
  for (const [k, v] of Object.entries(args)) s = s.replaceAll(`{${k}}`, k === "field" ? t(`field.${v}`) : v);
  return s;
}
function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, "");
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  e.append(...children.flat().filter((c) => c != null && c !== false));
  return e;
}
const button = (key, onclick, cls = "", more = {}) => h("button", { type: "button", class: cls, onclick, ...more }, t(key));
class Failure extends Error { constructor(e) { super(t(e.key, e.args)); this.key = e.key; } }
async function call(name, body) {
  let r;
  try { r = await fetch(`/api/${name}`, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); } catch { throw new Failure({ key: "error.offline" }); }
  const d = await r.json();
  if (d.error) throw new Failure(d.error);
  return body === undefined ? d : d.result;
}
const guard = (f) => async (...a) => { try { await f(...a); } catch (e) { toast(e.message); } };
function toast(text) { $("toast").textContent = text; clearTimeout(toastTimer); toastTimer = setTimeout(() => ($("toast").textContent = ""), 7000); }
const profile = () => state.profiles.find((p) => p.id === selected);
const time = (iso, full) => new Date(iso)[full ? "toLocaleString" : "toLocaleTimeString"](state.settings.language);
const say = (e) => (e.key ? t(e.key, e.key === "log.health" && /^error\./.test(e.args.text) ? { ...e.args, text: t(e.args.text) } : e.args) : e.text);

function field(name, value, attrs = {}) {
  const id = `f-${name}`, { options, hint, wide, label, ...rest } = attrs;
  const input = options ? h("select", { id, name }, options.map((o) => h("option", { value: o, selected: o === value }, t(`option.${o}`)))) : h("input", { id, name, value, autocomplete: "off", spellcheck: "false", "aria-describedby": hint && `${id}-hint`, ...rest });
  return h("div", { class: `field${wide ? " wide" : ""}` }, h("label", { for: id }, t(label ?? `field.${name}`)), input, hint && h("span", { id: `${id}-hint`, class: "muted small" }, t(hint)));
}
/** Resolves with the form values when it is confirmed. `work` may refuse with an error that stays visible in the dialog. */
function dialog(title, content, action, { cls = "primary", work } = {}) {
  return new Promise((resolve) => {
    const d = $("dialog"), error = h("p", { class: "error-text", role: "alert" });
    const ok = h("button", { type: "submit", class: cls }, t(action));
    let result = null;
    const form = h("form", { onsubmit: async (ev) => {
      ev.preventDefault(); ok.disabled = true; error.textContent = "";
      const values = Object.fromEntries([...form.elements].filter((x) => x.name).map((x) => [x.name, x.type === "checkbox" ? x.checked : x.type === "number" ? Number(x.value) : x.value]));
      try { await work?.(values); result = values; d.close(); } catch (e) { error.textContent = e.message; ok.disabled = false; }
    } }, h("h2", { id: "dialog-title" }, title), content, error, h("div", { class: "row" }, ok, button("action.cancel", () => d.close())));
    d.setAttribute("aria-labelledby", "dialog-title");
    d.replaceChildren(form);
    d.addEventListener("close", () => { d.replaceChildren(); resolve(result); }, { once: true });
    d.showModal();
  });
}

// ---- profiles --------------------------------------------------------------------------------
const NEW = { name: "", environment: "production", host: "", port: 22, user: "", keyPath: "", dir: "", composeFile: "compose.yaml", healthUrl: "", healthPort: 0, healthFrom: "here", healthTries: 20 };
async function editProfile(p, isNew) {
  const id = isNew ? crypto.randomUUID() : p.id;
  const done = await dialog(t(isNew ? "profile.new" : "profile.edit"), h("div", { class: "grid" },
    field("name", p.name, { required: true, maxlength: 80 }), field("environment", p.environment, { options: ["production", "staging", "test"] }),
    field("host", p.host, { required: true }), field("port", p.port, { type: "number", min: 1, max: 65535, required: true }),
    field("user", p.user, { required: true }), field("keyPath", p.keyPath, { hint: "hint.key" }),
    field("dir", p.dir, { required: true, placeholder: "/srv/shop" }), field("composeFile", p.composeFile, { required: true }),
    field("healthUrl", p.healthUrl, { wide: true, hint: "hint.health", placeholder: "https://shop.example.com/health" }),
    field("healthPort", p.healthPort, { type: "number", min: 0, max: 65535, required: true, hint: "hint.port" }), field("healthFrom", p.healthFrom, { options: ["here", "server"] }),
    field("healthTries", p.healthTries, { type: "number", min: 1, max: 100, required: true, hint: "hint.tries" })), "action.save",
  { work: (values) => call("profiles.save", { profile: { ...values, id } }) });
  if (done) { await reload(); choose(id); }
}
const removeProfile = guard(async () => {
  const p = profile();
  if (await dialog(t("profile.delete", { name: p.name }), h("p", {}, t("profile.deleteText")), "action.delete", { cls: "danger", work: () => call("profiles.delete", { profileId: p.id }) })) { await reload(); choose(state.profiles[0]?.id ?? ""); }
});
const importProfiles = guard(async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = "";
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Failure({ key: "error.import" }); }
  const n = await call("profiles.import", { file: data });
  await reload();
  choose(selected || state.profiles[0]?.id || "");
  toast(t("profile.imported", { n }));
});

// ---- runs ------------------------------------------------------------------------------------
const STEPS = ["connect", "docker", "folder", "file", "lock", "pull", "up", "health", "back"];
const FLIGHT = ["pull", "up", "lock"];
const running = () => run?.status === "running";

function follow(info) {
  stream?.close();
  run = { ...info, log: [] };
  const mine = run;
  stream = new EventSource(`/api/runs/${info.id}/stream`);
  stream.onmessage = guard(async ({ data }) => {
    const e = JSON.parse(data);
    if (!e.status) { mine.log.push(e); if (run === mine && tab === "release") { drawChecklist(); appendLog($("log"), e); } return; }
    stream.close();
    if (run === mine) $("toast").textContent = "";
    mine.status = e.status;
    await reload();
    if (run === mine) { Object.assign(mine, state.runs.find((r) => r.id === mine.id)); draw(); }
  });
  stream.onerror = () => { if (stream.readyState === EventSource.CLOSED) toast(t("error.offline")); };
}
const start = guard(async (kind, more = {}) => {
  const info = await call("runs.start", { profileId: selected, kind, ...more });
  state.runs.unshift(info);
  tab = "release";
  follow(info);
  draw();
});
async function deploy() {
  const tag = $("f-tag").value.trim(), p = profile();
  if (!tag) { $("f-tag").focus(); return toast(t("error.tag")); }
  if (await dialog(t("deploy.title", { tag }), h("p", {}, t("deploy.text", { name: p.name, environment: t(`option.${p.environment}`), host: p.host })), "action.deploy")) start("deploy", { tag });
}
async function goBack() {
  const p = profile();
  if (await dialog(t("rollback.title"), h("p", {}, t("rollback.text", { name: p.name, host: p.host })), "action.rollback")) start("rollback");
}
const showKey = guard(async () => {
  const id = selected, list = await call("host.scan", { profileId: id });
  if (await dialog(t("key.title", { host: profile().host }), [h("p", {}, t("key.text")), h("ul", { class: "mono" }, list.map((x) => h("li", {}, x))), h("p", { class: "muted small" }, t("key.how"))], "key.trust", { work: () => call("host.trust", { profileId: id }) })) start("check");
});
const openRun = guard(async (id) => {
  const r = await call(`runs/${id}`);
  if (state.profiles.some((p) => p.id === r.profileId)) selected = r.profileId;
  if (r.status === "running") follow(r); else { stream?.close(); run = r; }
  tab = "release";
  draw();
});

function stepState(step) {
  const all = run?.log.filter((e) => e.step === step && e.level !== "out" && e.key !== "check.image") ?? [];
  if (!all.length) return { mark: "wait", text: "" };
  const last = all.at(-1);
  const rank = { info: 0, ok: 1, warn: 2, error: 3 };
  // Checks add up: the worst one counts. Later steps move on: the last one counts.
  const checks = all.filter((e) => e.key.startsWith("check."));
  const flight = FLIGHT.includes(step) || !last.key.startsWith("check.");
  const level = flight ? last.level : checks.reduce((a, e) => (rank[e.level] > rank[a] ? e.level : a), "info");
  return { mark: level === "info" ? (running() ? "run" : "wait") : level, text: flight ? say(last) : checks.map(say).join(" ") };
}
const MARK = { wait: "", run: "run", ok: "ok", warn: "warn", error: "bad" };
function drawChecklist() {
  $("card")?.replaceChildren(...STEPS.map((step, i) => {
    const s = stepState(step);
    return h("li", {}, h("span", { class: "no", "aria-hidden": "true" }, String(i + 1).padStart(2, "0")), h("span", { class: "what" }, t(`step.${step}`)), h("span", { class: "say" }, s.text), h("span", { class: `state ${MARK[s.mark]}` }, t(`mark.${s.mark}`)));
  }));
}
function appendLog(box, e) {
  if (!box) return;
  const stick = box.scrollTop + box.clientHeight > box.scrollHeight - 30;
  box.append(h("div", { class: e.level }, h("time", {}, time(e.t)), say(e)));
  while (box.childElementCount > 5000) box.firstChild.remove();
  if (stick) box.scrollTop = box.scrollHeight;
}
const statusClass = (s) => ({ success: "ok", ready: "ok", running: "run", rolled_back: "warn", cancelled: "warn", interrupted: "warn" })[s] ?? "bad";

function releaseTab() {
  const busy = running(), mine = run?.profileId === selected ? run : null;
  if (!mine) run = null;
  const problem = mine?.log.findLast((e) => e.level === "error")?.key;
  const box = h("pre", { id: "log", class: "log", tabindex: "0", role: "log", "aria-label": t("log.title") });
  const last = state.runs.find((r) => r.profileId === selected && r.status === "success" && r.tag);
  queueMicrotask(() => { drawChecklist(); mine?.log.forEach((e) => appendLog(box, e)); });
  return [
    h("div", { class: "launch" },
      field("tag", mine?.kind === "deploy" ? mine.tag : "", { label: "release.tag", class: "mono", placeholder: last?.tag ?? "1.4.0", disabled: busy, onkeydown: (e) => { if (e.key === "Enter") deploy(); } }),
      button("action.deploy", deploy, "primary", { disabled: busy }),
      button("action.check", () => { const tag = $("f-tag").value.trim(); start("check", tag ? { tag } : {}); }, "", { disabled: busy }),
      button("action.rollback", goBack, "", { disabled: busy }),
      busy && button("action.stop", guard(async () => { await call("runs.cancel", { id: run.id }); toast(t("run.stopping")); }), "danger")),
    mine && mine.status !== "running" && h("div", { class: `result ${statusClass(mine.status)}`, role: "status" },
      h("strong", {}, t(`status.${mine.status}`)), h("p", {}, t(`result.${mine.status}`)),
      (problem === "error.hostUnknown" || problem === "error.hostChanged") && button("key.show", showKey)),
    h("ol", { id: "card", class: "card", "aria-label": t("release.checklist") }),
    h("h3", {}, t("log.title")),
    mine ? box : h("p", { class: "muted" }, t("log.empty")),
  ];
}

// ---- services --------------------------------------------------------------------------------
const loadServices = guard(async () => {
  const id = selected;
  services = null; draw();
  let r;
  try { r = await call("services", { profileId: id }); } catch (e) { r = { error: e.message }; }
  if (selected === id) { services = r; if (tab === "services") draw(); }
});
const control = async (name, action) => {
  if (action !== "start" && !(await dialog(t(`control.${action}`, { name }), h("p", {}, t("control.text")), `action.${action}`, { cls: "danger" }))) return;
  start("control", { service: name, action });
};
const showLogs = guard(async (service) => {
  closeLogs();
  const box = $("service-log");
  box.replaceChildren(); box.hidden = false;
  $("log-head").replaceChildren(h("h3", {}, t("services.logs", { name: service || t("services.all") })), button("action.stop", closeLogs));
  const info = await call("runs.start", { profileId: selected, kind: "logs", service });
  const s = (logStream = new EventSource(`/api/runs/${info.id}/stream`));
  s.onmessage = ({ data }) => { const e = JSON.parse(data); if (e.status) { if (logStream === s) closeLogs(); else s.close(); } else appendLog(box, e); };
});
function closeLogs() { logStream?.close(); logStream = null; $("log-head")?.replaceChildren(...($("service-log").hidden ? [] : [h("h3", {}, t("services.logsEnded"))])); }

function servicesTab() {
  if (!services) return [h("p", { class: "muted", role: "status" }, t("services.loading"))];
  if (services.error) return [h("div", { class: "result bad", role: "alert" }, h("strong", {}, t("services.failed")), h("p", {}, services.error)), h("div", { class: "row" }, button("action.refresh", loadServices))];
  return [
    h("div", { class: "row" }, button("action.refresh", loadServices), services.services.length > 0 && button("services.logAll", () => showLogs(""))),
    services.probes.length > 0 && h("ul", { class: "card" }, services.probes.map((p) => h("li", {}, h("span", { class: "no", "aria-hidden": "true" }, p.kind === "http" ? "H" : "P"), h("span", { class: "what" }, t(`probe.${p.kind}`)), h("span", { class: "say mono" }, `${p.target} · ${p.detail} · ${p.ms} ms`), h("span", { class: `state ${p.ok ? "ok" : "bad"}` }, t(p.ok ? "mark.ok" : "mark.error"))))),
    services.services.length === 0 ? h("p", { class: "muted" }, t("services.none")) : h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": t("tab.services") }, h("table", {},
      h("thead", {}, h("tr", {}, ["name", "image", "state", "ports", "actions"].map((k) => h("th", { scope: "col" }, t(`col.${k}`))))),
      h("tbody", {}, services.services.map((s) => {
        const up = s.state === "running", ok = up && s.health !== "unhealthy";
        return h("tr", {}, h("td", {}, h("strong", {}, s.name)), h("td", { class: "mono" }, s.image), h("td", { class: ok ? "ok" : "bad" }, s.health ? `${s.state} (${s.health})` : s.state, h("div", { class: "muted small" }, s.status)), h("td", { class: "mono" }, s.ports || "–"),
          h("td", { class: "nowrap" }, button("action.logs", () => showLogs(s.name), "", { "aria-label": `${t("action.logs")}: ${s.name}` }), " ", button(up ? "action.restart" : "action.start", () => control(s.name, up ? "restart" : "start"), "", { "aria-label": `${t(up ? "action.restart" : "action.start")}: ${s.name}` }), " ", up && button("action.stopService", () => control(s.name, "stop"), "", { "aria-label": `${t("action.stopService")}: ${s.name}` })));
      })))),
    h("div", { id: "log-head", class: "row between" }),
    h("pre", { id: "service-log", class: "log", hidden: true, tabindex: "0", role: "log", "aria-label": t("action.logs") }),
  ];
}

// ---- compose file ----------------------------------------------------------------------------
const loadFile = guard(async () => {
  const id = selected;
  fileText = undefined; draw();
  let r;
  try { r = { text: await call("file.read", { profileId: id }) }; } catch (e) { r = { error: e.message }; }
  if (selected === id) { fileText = r; if (tab === "file") draw(); }
});
const makeFile = guard(async () => {
  const first = await dialog(t("file.make"), h("div", { class: "grid" }, field("service", "web", { required: true }), field("image", "", { required: true, placeholder: "ghcr.io/me/shop", hint: "hint.image" }), field("outside", 8080, { type: "number", min: 1, max: 65535, required: true }), field("inside", 80, { type: "number", min: 1, max: 65535, required: true }),
    h("div", { class: "row wide" }, h("input", { type: "checkbox", id: "f-open", name: "open" }), h("label", { for: "f-open" }, t("field.open")))), "file.preview", { work: (v) => call("file.generate", v) });
  if (!first) return;
  const text = await call("file.generate", first);
  if (await dialog(t("file.write", { file: profile().composeFile }), [h("p", {}, t("file.writeText", { host: profile().host, dir: profile().dir })), h("pre", { class: "log", tabindex: "0" }, text)], "file.create", { work: () => call("file.write", { ...first, profileId: selected }) })) loadFile();
});
function fileTab() {
  if (!fileText) return [h("p", { class: "muted", role: "status" }, t("file.loading"))];
  if (fileText.error) return [h("div", { class: "result bad", role: "alert" }, h("strong", {}, t("file.failed")), h("p", {}, fileText.error)), h("div", { class: "row" }, button("action.refresh", loadFile), button("file.make", makeFile))];
  if (fileText.text === null) return [h("div", { class: "empty" }, h("h3", {}, t("file.none", { file: profile().composeFile })), h("p", { class: "muted" }, t("file.noneText")), button("file.make", makeFile, "primary"))];
  return [h("p", { class: "muted" }, t("file.about")), h("pre", { class: "log", tabindex: "0", "aria-label": profile().composeFile }, fileText.text), h("div", { class: "row" }, button("action.refresh", loadFile))];
}

function historyTab() {
  const list = state.runs.filter((r) => r.profileId === selected);
  if (!list.length) return [h("p", { class: "muted" }, t("history.empty"))];
  return [h("div", { class: "scroll", tabindex: "0", role: "region", "aria-label": t("tab.history") }, h("table", {},
    h("thead", {}, h("tr", {}, ["time", "kind", "tag", "result", "log"].map((k) => h("th", { scope: "col" }, t(`col.${k}`))))),
    h("tbody", {}, list.map((r) => h("tr", {}, h("td", { class: "nowrap" }, time(r.started, true)), h("td", {}, t(`kind.${r.kind}`)), h("td", { class: "mono" }, r.tag ? (r.from && r.from !== r.tag ? `${r.from} → ${r.tag}` : r.tag) : "–"), h("td", { class: `state ${statusClass(r.status)}` }, t(`status.${r.status}`)), h("td", {}, button("action.open", () => openRun(r.id), "", { "aria-label": `${t("action.open")}: ${time(r.started, true)}` })))))))];
}

// ---- page ------------------------------------------------------------------------------------
const TABS = { release: releaseTab, services: servicesTab, file: fileTab, history: historyTab };
function setTab(name, focus) {
  closeLogs();
  tab = name;
  draw();
  if (name === "services") loadServices(); else if (name === "file") loadFile();
  if (focus) $(`tab-${name}`).focus();
}
function choose(id) {
  closeLogs();
  selected = id; services = null; fileText = undefined;
  if (run?.profileId !== id) { stream?.close(); run = null; }
  tab = "release";
  const active = state.active.find((r) => r.profileId === id && r.kind !== "logs");
  if (active && run?.id !== active.id) follow(active);
  draw();
}
async function reload() { state = await call("state"); }
const setting = guard(async (key, value) => { await call("settings.set", { key, value }); state.settings[key] = value; draw(); if (tab === "services" && !services) loadServices(); });

function draw() {
  const focus = document.activeElement?.id, typed = $("f-tag")?.value;
  const { language, theme } = state.settings;
  const dark = theme === "dark" || (theme === "auto" && !matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.lang = language;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  closeLogs();
  const p = profile();
  const names = Object.keys(TABS);
  $("app").replaceChildren(
    h("header", {}, h("img", { src: "/logo.svg", alt: "" }), h("h1", {}, "DeployPilot"), h("span", { class: "muted small" }, state.version), h("span", { class: "gap" }),
      h("button", { type: "button", id: "language", class: "plain", lang: language === "en" ? "tr" : "en", onclick: () => setting("language", language === "en" ? "tr" : "en") }, language === "en" ? "Türkçe" : "English"),
      button(dark ? "theme.light" : "theme.dark", () => setting("theme", dark ? "light" : "dark"), "plain", { id: "theme" })),
    h("div", { class: "layout" },
      h("aside", { "aria-label": t("profile.list") },
        h("div", { class: "row between" }, h("h3", {}, t("profile.list")), button("action.add", () => editProfile(NEW, true), "", { id: "add" })),
        h("ul", { class: "servers" }, state.profiles.map((x) => h("li", {}, h("button", { type: "button", id: `p-${x.id}`, "aria-current": String(x.id === selected), onclick: () => choose(x.id) }, h("strong", {}, x.name), h("span", { class: "muted small" }, `${t(`option.${x.environment}`)} · ${x.host}`))))),
        h("div", { class: "row" }, h("input", { type: "file", id: "import", accept: ".json", hidden: true, "aria-label": t("action.import"), onchange: importProfiles }), button("action.import", () => $("import").click(), "plain"), state.profiles.length > 0 && h("a", { class: "button plain-link", href: "/api/export", download: "deploypilot-profiles.json" }, t("action.export")))),
      h("main", {}, !p ? h("div", { class: "empty" }, h("h2", {}, t("empty.title")), h("p", { class: "muted" }, t("empty.text")), button("profile.new", () => editProfile(NEW, true), "primary")) : [
        h("div", { class: "row between" }, h("div", {}, h("h2", {}, p.name), h("p", { class: "muted mono" }, `${p.user}@${p.host}:${p.port} ${p.dir}/${p.composeFile}`)),
          h("div", { class: "row" }, button("action.edit", () => editProfile(p)), button("action.copy", () => editProfile({ ...p, name: `${p.name} 2`.slice(0, 80) }, true)), button("action.delete", removeProfile, "danger"))),
        h("div", { class: "tabs", role: "tablist", onkeydown: (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) setTab(names[(names.indexOf(tab) + d + names.length) % names.length], true); } }, names.map((n) => h("button", { type: "button", role: "tab", id: `tab-${n}`, "aria-selected": String(n === tab), "aria-controls": "panel", tabindex: n === tab ? "0" : "-1", onclick: () => setTab(n, true) }, t(`tab.${n}`)))),
        h("section", { id: "panel", role: "tabpanel", "aria-labelledby": `tab-${tab}` , class: "panel" }, TABS[tab]()),
      ])));
  if (typed && $("f-tag") && !$("f-tag").value) $("f-tag").value = typed;
  if (focus) $(focus)?.focus();
}

try {
  [texts.en, texts.tr] = await Promise.all(["en", "tr"].map(async (l) => (await fetch(`/locales/${l}.json`)).json()));
  await reload();
  choose((state.active.find((r) => r.kind !== "logs") ?? state.profiles[0])?.[state.active.some((r) => r.kind !== "logs") ? "profileId" : "id"] ?? "");
} catch (e) { document.body.replaceChildren(h("p", {}, e.message)); }
