const state = {
  lang: "en",
  theme: "dark",
  catalogs: {},
  profiles: [],
  deployments: [],
  tools: [],
  activeProfileId: null
};

function t(key) {
  return state.catalogs[state.lang]?.[key] ?? state.catalogs.en?.[key] ?? key;
}

function applyTranslations() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  document.getElementById("btn-lang").textContent = state.lang === "en" ? "TR" : "EN";
  document.getElementById("btn-theme").textContent = state.theme === "dark" ? t("theme.light") : t("theme.dark");
}

function activeProfile() {
  return state.profiles.find((p) => p.id === state.activeProfileId) || state.profiles[0] || null;
}

async function renderAll() {
  const plist = document.getElementById("profile-list");
  plist.innerHTML = "";
  for (const p of state.profiles) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `prof-card${p.id === state.activeProfileId ? " active" : ""}`;
    b.innerHTML = `<strong>${p.name}</strong><div class="panel-sub mono">${p.sshUser}@${p.sshHost}:${p.sshPort} · ${p.activeRelease}</div>`;
    b.onclick = () => { state.activeProfileId = p.id; renderAll(); };
    plist.appendChild(b);
  }

  const tlist = document.getElementById("tools-list");
  tlist.innerHTML = "";
  for (const tool of state.tools) {
    const row = document.createElement("div");
    row.className = "check-row";
    row.innerHTML = `<span>${tool.name}</span><span class="pill mono">${tool.installed ? "OK" : "missing"}</span>`;
    tlist.appendChild(row);
  }

  const prof = activeProfile();
  if (prof) {
    document.getElementById("prof-title").textContent = `${prof.name} (${prof.environment})`;
    document.getElementById("prof-meta").textContent = `ssh://${prof.sshUser}@${prof.sshHost}:${prof.sshPort}${prof.deployDir}/${prof.composeFile}`;
    document.getElementById("badge-active").textContent = prof.activeRelease;
    document.getElementById("badge-prev").textContent = prof.previousRelease || "-";

    const compRes = await fetch("/api/compose", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: prof.id, releaseTag: document.getElementById("in-tag").value })
    });
    const compData = await compRes.json();
    document.getElementById("compose-out").textContent = compData.yaml || compData.error || "";
  }

  const hlist = document.getElementById("history-list");
  hlist.innerHTML = "";
  for (const d of state.deployments) {
    const card = document.createElement("div");
    card.className = "check-row";
    card.innerHTML = `<span class="mono">${d.startedUtc} · ${d.action.toUpperCase()} · ${d.releaseTag}</span><span class="pill mono">${d.status}</span>`;
    hlist.appendChild(card);
  }
}

async function refreshState() {
  const res = await fetch("/api/state");
  const data = await res.json();
  state.profiles = data.profiles || [];
  state.deployments = data.deployments || [];
  state.tools = data.tools || [];
  if (!state.activeProfileId && state.profiles.length > 0) state.activeProfileId = state.profiles[0].id;
  await renderAll();
}

async function init() {
  const [en, tr] = await Promise.all([
    fetch("/locales/en.json").then((r) => r.json()),
    fetch("/locales/tr.json").then((r) => r.json())
  ]);
  state.catalogs = { en, tr };

  const params = new URLSearchParams(window.location.search);
  if (params.get("theme") === "light") {
    state.theme = "light";
    document.documentElement.setAttribute("data-theme", "light");
  }
  if (params.get("lang") === "tr") state.lang = "tr";

  applyTranslations();
  await refreshState();
}

document.querySelectorAll(".nav-tab").forEach((btn) => {
  btn.onclick = () => {
    const target = btn.getAttribute("data-tab");
    document.querySelectorAll(".nav-tab").forEach((b) => b.classList.toggle("active", b === btn));
    document.getElementById("view-checklist").style.display = target === "checklist" ? "grid" : "none";
    document.getElementById("view-compose").style.display = target === "compose" ? "block" : "none";
    document.getElementById("view-logs").style.display = target === "logs" ? "block" : "none";
  };
});

document.getElementById("btn-lang").onclick = () => { state.lang = state.lang === "en" ? "tr" : "en"; applyTranslations(); };
document.getElementById("btn-theme").onclick = () => {
  state.theme = state.theme === "dark" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", state.theme);
  applyTranslations();
};

async function runDeploy(dryRun) {
  const prof = activeProfile();
  if (!prof) return;
  const res = await fetch("/api/deploy", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profileId: prof.id, releaseTag: document.getElementById("in-tag").value, dryRun })
  });
  const data = await res.json();
  document.getElementById("live-log").textContent = data.record?.logText || data.error || "Done";
  await refreshState();
}

document.getElementById("btn-dry").onclick = () => runDeploy(true);
document.getElementById("btn-deploy").onclick = () => runDeploy(false);
document.getElementById("btn-rollback").onclick = async () => {
  const prof = activeProfile();
  if (!prof) return;
  const res = await fetch("/api/rollback", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profileId: prof.id })
  });
  const data = await res.json();
  document.getElementById("live-log").textContent = data.record?.logText || data.error || "Rolled back";
  await refreshState();
};
document.getElementById("btn-probe").onclick = async () => {
  const prof = activeProfile();
  if (!prof) return;
  const res = await fetch("/api/health", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ profileId: prof.id })
  });
  const data = await res.json();
  document.getElementById("live-log").textContent = JSON.stringify(data, null, 2);
};

init();
