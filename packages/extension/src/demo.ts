// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import { WenShiEngine, type DataProvider, type EntityType, type LookupResponse } from "@wenshi-lookup/core";
import { buildMarkdownSummary, getCardStyles, renderLookupPanelHtml } from "./card-ui";

class RelativeFetchProvider implements DataProvider {
  async getBinary(relPath: string): Promise<ArrayBuffer> {
    const resp = await fetch(`./data/${relPath}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${relPath}`);
    return resp.arrayBuffer();
  }
}

const engine = new WenShiEngine(new RelativeFetchProvider(), 16);

// Mount Shadow DOM floating card for the standalone demo
const host = document.createElement("wenshi-demo-host");
host.style.all = "initial";
host.style.position = "fixed";
host.style.zIndex = "2147483647";
host.style.top = "0";
host.style.left = "0";
host.style.pointerEvents = "none";

const shadow = host.attachShadow({ mode: "open" });
const styleEl = document.createElement("style");
styleEl.textContent = getCardStyles();
const rootEl = document.createElement("div");
rootEl.className = "ws-root";
rootEl.dataset.theme = "light";
shadow.appendChild(styleEl);
shadow.appendChild(rootEl);
document.body.appendChild(host);

let cardEl: HTMLDivElement | null = null;
let currentResp: LookupResponse | null = null;
let activeFilter: EntityType | "all" = "all";
let historyStack: LookupResponse[] = [];
let pinned = false;
let pos = { x: 24, y: 120 };
let dragOffset: { dx: number; dy: number } | null = null;

function renderCard(): void {
  if (!currentResp) return;
  if (!cardEl) {
    cardEl = document.createElement("div");
    cardEl.className = "ws-floating-card";
    cardEl.style.pointerEvents = "auto";
    cardEl.addEventListener("click", onCardClick);
    cardEl.addEventListener("mousedown", onCardMouseDown);
    rootEl.appendChild(cardEl);
  }
  cardEl.innerHTML = renderLookupPanelHtml(currentResp, {
    activeFilter,
    canGoBack: historyStack.length > 0,
    isPinned: pinned,
    showWindowControls: true,
  });
  const rect = cardEl.getBoundingClientRect();
  const maxX = Math.max(12, window.innerWidth - rect.width - 12);
  const maxY = Math.max(12, window.innerHeight - rect.height - 12);
  pos.x = Math.round(Math.min(Math.max(12, pos.x), maxX));
  pos.y = Math.round(Math.min(Math.max(12, pos.y), maxY));
  cardEl.style.left = `${pos.x}px`;
  cardEl.style.top = `${pos.y}px`;
}

function closeCard(): void {
  if (cardEl) {
    cardEl.remove();
    cardEl = null;
  }
  currentResp = null;
  historyStack = [];
}

function placeNear(rect: DOMRect): void {
  const cardW = Math.min(400, window.innerWidth - 24);
  let x = Math.max(12, Math.min(rect.left, window.innerWidth - cardW - 12));
  let y = rect.bottom + 10;
  if (y + 380 > window.innerHeight - 12 && rect.top - 390 > 12) {
    y = Math.max(12, rect.top - 390);
  }
  y = Math.min(Math.max(12, y), Math.max(12, window.innerHeight - 260));
  pos = { x: Math.round(x), y: Math.round(y) };
}

async function lookupAndShow(query: string, rect?: DOMRect, pushHistory = false): Promise<void> {
  const resp = await engine.lookup(query);
  if (resp.entries.length === 0) return;
  if (pushHistory && currentResp) {
    historyStack.push(currentResp);
  } else if (!pushHistory) {
    historyStack = [];
    if (!pinned && rect) placeNear(rect);
  }
  currentResp = resp;
  activeFilter = "all";
  renderCard();
}

function onCardMouseDown(e: MouseEvent): void {
  if (!cardEl) return;
  const target = e.target as HTMLElement | null;
  if (!target || target.closest("button, a")) return;
  if (target.closest("[data-ws-drag-handle]")) {
    const r = cardEl.getBoundingClientRect();
    dragOffset = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    e.preventDefault();
  }
}

document.addEventListener("mousemove", (e) => {
  if (!dragOffset || !cardEl) return;
  pos.x = Math.round(Math.min(Math.max(8, e.clientX - dragOffset.dx), window.innerWidth - 100));
  pos.y = Math.round(Math.min(Math.max(8, e.clientY - dragOffset.dy), window.innerHeight - 60));
  cardEl.style.left = `${pos.x}px`;
  cardEl.style.top = `${pos.y}px`;
});
document.addEventListener("mouseup", () => {
  dragOffset = null;
});

async function onCardClick(e: MouseEvent): Promise<void> {
  if (!currentResp) return;
  const target = e.target as HTMLElement | null;
  if (!target) return;

  const filterBtn = target.closest<HTMLElement>("[data-ws-filter]");
  if (filterBtn) {
    activeFilter = (filterBtn.dataset.wsFilter as EntityType | "all") ?? "all";
    renderCard();
    return;
  }

  const actionBtn = target.closest<HTMLElement>("[data-ws-action]");
  if (actionBtn) {
    const act = actionBtn.dataset.wsAction;
    if (act === "close") closeCard();
    else if (act === "pin") {
      pinned = !pinned;
      renderCard();
    } else if (act === "back" && historyStack.length > 0) {
      currentResp = historyStack.pop()!;
      activeFilter = "all";
      renderCard();
    } else if (act === "copy") {
      navigator.clipboard?.writeText(buildMarkdownSummary(currentResp)).then(() => {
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
    await lookupAndShow(lookupBtn.dataset.wsLookup, undefined, true);
  }
}

// Clickable demo terms
document.querySelectorAll<HTMLElement>(".term").forEach((el) => {
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    const term = el.textContent?.trim();
    if (term) lookupAndShow(term, el.getBoundingClientRect());
  });
});

// Selection lookup on the demo page
document.addEventListener("mouseup", (e) => {
  const path = e.composedPath ? e.composedPath() : [];
  if (path.includes(host)) return;
  window.setTimeout(() => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (text.length >= 2 && text.length <= 20 && sel && sel.rangeCount > 0) {
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      lookupAndShow(text, rect);
    }
  }, 50);
});

document.addEventListener("mousedown", (e) => {
  const path = e.composedPath ? e.composedPath() : [];
  if (path.includes(host)) return;
  if (!pinned && cardEl && !(e.target as HTMLElement | null)?.closest(".term, .search-bar")) {
    closeCard();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeCard();
});

// Search bar
const demoInput = document.getElementById("demo-input") as HTMLInputElement;
const demoSearch = document.getElementById("demo-search") as HTMLButtonElement;
function runBarSearch(): void {
  const q = demoInput.value.trim();
  if (!q) return;
  lookupAndShow(q, demoInput.getBoundingClientRect());
}
demoSearch.addEventListener("click", runBarSearch);
demoInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") runBarSearch();
});

// Theme toggle
const toggleBtn = document.getElementById("toggle-theme") as HTMLButtonElement;
toggleBtn.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  rootEl.dataset.theme = next;
});

// Load metadata banner
engine.getMeta().then((meta) => {
  const strip = document.getElementById("stats-strip");
  if (!strip) return;
  const mb = (meta.sizesBytes.total / 1024 / 1024).toFixed(1);
  strip.innerHTML = `
    <span class="stat-pill">CBDB 人物 <strong>${meta.counts.persons.toLocaleString()}</strong></span>
    <span class="stat-pill">CHGIS 地名 <strong>${meta.counts.places.toLocaleString()}</strong></span>
    <span class="stat-pill">DILA 佛学 <strong>${meta.counts.buddhist.toLocaleString()}</strong></span>
    <span class="stat-pill">历代年号 <strong>${meta.counts.eras.toLocaleString()}</strong></span>
    <span class="stat-pill">离线索引键 <strong>${meta.counts.indexedKeys.toLocaleString()}</strong> (${mb} MB)</span>
  `;
});
