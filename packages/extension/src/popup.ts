// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import type { EntityType, LookupResponse, PackMeta, SuggestItem } from "@wenshi-lookup/core";
import { buildMarkdownSummary, escapeHtml, getCardStyles, renderLookupPanelHtml } from "./card-ui";
import {
  loadSettings,
  saveSettings,
  type ExtensionResponse,
  type ThemeMode,
  type TriggerMode,
  type UserSettings,
} from "./shared/storage";

const searchInput = document.getElementById("search-input") as HTMLInputElement;
const searchBtn = document.getElementById("search-btn") as HTMLButtonElement;
const suggestList = document.getElementById("suggest-list") as HTMLDivElement;
const resultHost = document.getElementById("result-host") as HTMLDivElement;
const panelSearch = document.getElementById("panel-search") as HTMLElement;
const panelSettings = document.getElementById("panel-settings") as HTMLElement;
const packStatsEl = document.getElementById("pack-stats") as HTMLDivElement;

const optEnabled = document.getElementById("opt-enabled") as HTMLInputElement;
const optTrigger = document.getElementById("opt-trigger") as HTMLSelectElement;
const optTheme = document.getElementById("opt-theme") as HTMLSelectElement;
const optSubstring = document.getElementById("opt-substring") as HTMLInputElement;
const dtypeCheckboxes = Array.from(document.querySelectorAll<HTMLInputElement>("input[data-dtype]"));

// Shadow DOM container for rendered cards inside popup
const shadow = resultHost.attachShadow({ mode: "open" });
const styleEl = document.createElement("style");
styleEl.textContent = getCardStyles();
const cardRoot = document.createElement("div");
cardRoot.className = "ws-root";
shadow.appendChild(styleEl);
shadow.appendChild(cardRoot);

let settings: UserSettings;
let currentResp: LookupResponse | null = null;
let activeFilter: EntityType | "all" = "all";
let historyStack: LookupResponse[] = [];
let suggestTimer: number | null = null;

function resolveTheme(mode: ThemeMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(mode: ThemeMode): void {
  document.documentElement.dataset.theme = mode;
  cardRoot.dataset.theme = resolveTheme(mode);
}

async function sendMessage<T extends ExtensionResponse>(payload: unknown): Promise<T | null> {
  try {
    return (await chrome.runtime.sendMessage(payload)) as T;
  } catch {
    return null;
  }
}

function renderCard(): void {
  if (!currentResp) {
    cardRoot.innerHTML = "";
    return;
  }
  cardRoot.innerHTML = `<div class="ws-embedded-card">${renderLookupPanelHtml(currentResp, {
    activeFilter,
    canGoBack: historyStack.length > 0,
    showWindowControls: false,
  })}</div>`;
}

async function runLookup(query: string, pushHistory = false): Promise<void> {
  const q = query.trim();
  if (!q) return;
  suggestList.classList.remove("is-open");

  const resp = await sendMessage<ExtensionResponse>({
    type: "wenshi:lookup",
    query: q,
    enabledTypes: settings.enabledTypes,
    allowSubstring: settings.allowSubstring,
    limit: settings.maxResults,
  });

  if (resp && resp.ok && "data" in resp) {
    if (pushHistory && currentResp) {
      historyStack.push(currentResp);
    } else if (!pushHistory) {
      historyStack = [];
    }
    currentResp = resp.data;
    activeFilter = "all";
    renderCard();
  }
}

function renderSuggestions(items: SuggestItem[]): void {
  if (items.length === 0) {
    suggestList.classList.remove("is-open");
    return;
  }
  suggestList.innerHTML = items
    .map(
      (it) => `
      <div class="suggest-item" data-s="${escapeHtml(it.name)}">
        <span class="suggest-name">${escapeHtml(it.name)}</span>
        <span class="suggest-sub">${escapeHtml(it.subtitle)}</span>
      </div>
    `
    )
    .join("");
  suggestList.classList.add("is-open");
}

cardRoot.addEventListener("click", async (e) => {
  const target = e.target as HTMLElement | null;
  if (!target || !currentResp) return;

  const filterBtn = target.closest<HTMLElement>("[data-ws-filter]");
  if (filterBtn) {
    activeFilter = (filterBtn.dataset.wsFilter as EntityType | "all") ?? "all";
    renderCard();
    return;
  }

  const actionBtn = target.closest<HTMLElement>("[data-ws-action]");
  if (actionBtn) {
    const act = actionBtn.dataset.wsAction;
    if (act === "back" && historyStack.length > 0) {
      currentResp = historyStack.pop()!;
      activeFilter = "all";
      searchInput.value = currentResp.matchedTerm || currentResp.query;
      renderCard();
    } else if (act === "copy") {
      const md = buildMarkdownSummary(currentResp);
      navigator.clipboard?.writeText(md).then(() => {
        actionBtn.textContent = "已复制";
        window.setTimeout(() => {
          if (actionBtn.isConnected) actionBtn.textContent = "复制";
        }, 1200);
      }).catch(() => {});
    }
    return;
  }

  const lookupBtn = target.closest<HTMLElement>("[data-ws-lookup]");
  if (lookupBtn?.dataset.wsLookup) {
    searchInput.value = lookupBtn.dataset.wsLookup;
    await runLookup(lookupBtn.dataset.wsLookup, true);
  }
});

// Search events
searchBtn.addEventListener("click", () => runLookup(searchInput.value));
searchInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    runLookup(searchInput.value);
  } else if (e.key === "Escape") {
    suggestList.classList.remove("is-open");
  }
});

searchInput.addEventListener("input", () => {
  const val = searchInput.value.trim();
  if (suggestTimer !== null) window.clearTimeout(suggestTimer);
  if (!val) {
    suggestList.classList.remove("is-open");
    return;
  }
  suggestTimer = window.setTimeout(async () => {
    const resp = await sendMessage<ExtensionResponse>({
      type: "wenshi:suggest",
      prefix: val,
      enabledTypes: settings.enabledTypes,
      limit: 8,
    });
    if (resp && resp.ok && "suggestions" in resp) {
      renderSuggestions(resp.suggestions);
    }
  }, 90);
});

suggestList.addEventListener("click", (e) => {
  const item = (e.target as HTMLElement | null)?.closest<HTMLElement>("[data-s]");
  if (item?.dataset.s) {
    searchInput.value = item.dataset.s;
    runLookup(item.dataset.s);
  }
});

document.querySelectorAll<HTMLButtonElement>(".ex-chip").forEach((btn) => {
  btn.addEventListener("click", () => {
    const q = btn.dataset.q ?? "";
    searchInput.value = q;
    runLookup(q);
  });
});

// Tabs switching
document.querySelectorAll<HTMLButtonElement>(".nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("is-active"));
    btn.classList.add("is-active");
    const tab = btn.dataset.tab;
    panelSearch.classList.toggle("hidden", tab !== "search");
    panelSettings.classList.toggle("hidden", tab !== "settings");
  });
});

async function renderMeta(): Promise<void> {
  const resp = await sendMessage<ExtensionResponse>({ type: "wenshi:meta" });
  if (!resp || !resp.ok || !("meta" in resp)) return;
  const meta: PackMeta = resp.meta;
  const mb = (meta.sizesBytes.total / 1024 / 1024).toFixed(1);
  packStatsEl.innerHTML = `
    <div class="stat-box"><div class="stat-val">${meta.counts.persons.toLocaleString()}</div><div class="stat-lbl">CBDB 历代人物</div></div>
    <div class="stat-box"><div class="stat-val">${meta.counts.places.toLocaleString()}</div><div class="stat-lbl">CHGIS 历史地名</div></div>
    <div class="stat-box"><div class="stat-val">${meta.counts.buddhist.toLocaleString()}</div><div class="stat-lbl">DILA 佛学词条</div></div>
    <div class="stat-box"><div class="stat-val">${meta.counts.eras.toLocaleString()}</div><div class="stat-lbl">历代年号 (${mb} MB)</div></div>
  `;
}

async function init(): Promise<void> {
  settings = await loadSettings();
  applyTheme(settings.theme);

  optEnabled.checked = settings.enabled;
  optTrigger.value = settings.triggerMode;
  optTheme.value = settings.theme;
  optSubstring.checked = settings.allowSubstring;
  dtypeCheckboxes.forEach((cb) => {
    cb.checked = settings.enabledTypes.includes(cb.dataset.dtype as EntityType);
  });

  optEnabled.addEventListener("change", async () => {
    settings = await saveSettings({ enabled: optEnabled.checked });
  });
  optTrigger.addEventListener("change", async () => {
    settings = await saveSettings({ triggerMode: optTrigger.value as TriggerMode });
  });
  optTheme.addEventListener("change", async () => {
    settings = await saveSettings({ theme: optTheme.value as ThemeMode });
    applyTheme(settings.theme);
  });
  optSubstring.addEventListener("change", async () => {
    settings = await saveSettings({ allowSubstring: optSubstring.checked });
  });
  dtypeCheckboxes.forEach((cb) => {
    cb.addEventListener("change", async () => {
      const checked = dtypeCheckboxes
        .filter((c) => c.checked)
        .map((c) => c.dataset.dtype as EntityType);
      if (checked.length === 0) {
        cb.checked = true;
        return;
      }
      settings = await saveSettings({ enabledTypes: checked });
    });
  });

  renderMeta();
  // Show a rich initial sample card so popup feels alive immediately
  runLookup("苏轼");
}

init();
