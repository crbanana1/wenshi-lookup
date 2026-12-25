// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import {
  formatHistYear,
  toChineseOrdinal,
  yearToGanzhi,
  type BuddhistEntry,
  type EntityType,
  type EraEntry,
  type LookupEntry,
  type LookupResponse,
  type PersonEntry,
  type PlaceEntry,
} from "@wenshi-lookup/core";

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const TYPE_META: Record<EntityType, { label: string; cls: string }> = {
  person: { label: "人物", cls: "ws-tag-person" },
  place: { label: "古地名", cls: "ws-tag-place" },
  era: { label: "年号干支", cls: "ws-tag-era" },
  buddhist: { label: "佛学", cls: "ws-tag-buddhist" },
};

const BUDDHIST_KIND_LABEL: Record<BuddhistEntry["kind"], string> = {
  person: "高僧 / 人物",
  place: "寺院 / 圣地",
  sutra: "大藏经目",
};

function formatLifespan(by?: number, ey?: number, iy?: number): string {
  if (by !== undefined || ey !== undefined) {
    const bStr = by !== undefined ? formatHistYear(by) : "?";
    const eStr = ey !== undefined ? formatHistYear(ey) : "?";
    const bGz = by !== undefined ? yearToGanzhi(by) : "";
    const eGz = ey !== undefined ? yearToGanzhi(ey) : "";
    const gzPart = bGz && eGz ? ` · ${bGz}–${eGz}` : "";
    return `${bStr}–${eStr}${gzPart}`;
  }
  if (iy !== undefined) {
    return `约 ${formatHistYear(iy)} 年（${yearToGanzhi(iy)}）`;
  }
  return "";
}

function renderPersonCard(entry: PersonEntry): string {
  const lifespan = formatLifespan(entry.birthYear, entry.deathYear, entry.indexYear);
  const tradHtml =
    entry.tradName && entry.tradName !== entry.name
      ? `<span class="ws-trad">${escapeHtml(entry.tradName)}</span>`
      : "";
  const pyHtml = entry.pinyin ? `<span class="ws-pinyin">${escapeHtml(entry.pinyin)}</span>` : "";

  const metaBits: string[] = [];
  if (entry.dynasty) metaBits.push(`<span class="ws-pill ws-pill-dyn">${escapeHtml(entry.dynasty)}</span>`);
  if (lifespan) metaBits.push(`<span class="ws-meta-text">${escapeHtml(lifespan)}</span>`);
  if (entry.nativePlace) {
    metaBits.push(
      `<button class="ws-inline-link" data-ws-lookup="${escapeHtml(entry.nativePlace)}" title="查询地名「${escapeHtml(entry.nativePlace)}」">籍贯·${escapeHtml(entry.nativePlace)}</button>`
    );
  }

  const rows: string[] = [];
  if (entry.aliases.length > 0) {
    rows.push(`
      <div class="ws-row">
        <span class="ws-lbl">字号</span>
        <div class="ws-chips">${entry.aliases.map((a) => `<span class="ws-chip">${escapeHtml(a)}</span>`).join("")}</div>
      </div>
    `);
  }
  if (entry.offices.length > 0) {
    rows.push(`
      <div class="ws-row">
        <span class="ws-lbl">历官</span>
        <div class="ws-chips">${entry.offices.map((o) => `<span class="ws-chip ws-chip-soft">${escapeHtml(o)}</span>`).join("")}</div>
      </div>
    `);
  }
  if (entry.works.length > 0) {
    rows.push(`
      <div class="ws-row">
        <span class="ws-lbl">著述</span>
        <div class="ws-works">${entry.works.map((w) => `《${escapeHtml(w)}》`).join(" ")}</div>
      </div>
    `);
  }
  if (entry.relations.length > 0) {
    const relBtns = entry.relations
      .map((r) => {
        const idx = r.indexOf("·");
        const target = idx >= 0 ? r.slice(idx + 1) : r;
        return `<button class="ws-rel-btn" data-ws-lookup="${escapeHtml(target)}" title="卡片内跳转查询「${escapeHtml(target)}」">${escapeHtml(r)}</button>`;
      })
      .join("");
    rows.push(`
      <div class="ws-row">
        <span class="ws-lbl">关系</span>
        <div class="ws-chips">${relBtns}</div>
      </div>
    `);
  }

  const cbdbUrl = `https://cbdb.fas.harvard.edu/cbdbapi/person.php?id=${entry.id}&o=html`;
  const wikiUrl = `https://zh.wikipedia.org/wiki/${encodeURIComponent(entry.name)}`;

  return `
    <article class="ws-entry" data-type="person">
      <div class="ws-entry-head">
        <div class="ws-entry-title-wrap">
          <span class="ws-badge ws-tag-person">人物</span>
          <span class="ws-entry-title">${escapeHtml(entry.name)}</span>
          ${tradHtml}
          ${pyHtml}
        </div>
        <span class="ws-src-id">CBDB #${entry.id}</span>
      </div>
      ${metaBits.length ? `<div class="ws-meta-line">${metaBits.join("")}</div>` : ""}
      ${rows.join("")}
      <div class="ws-entry-foot">
        <a class="ws-ext-link" href="${cbdbUrl}" target="_blank" rel="noopener noreferrer">CBDB 详档 ↗</a>
        <a class="ws-ext-link" href="${wikiUrl}" target="_blank" rel="noopener noreferrer">维基百科 ↗</a>
      </div>
    </article>
  `;
}

function renderPlaceCard(entry: PlaceEntry): string {
  const span =
    entry.beginYear !== undefined || entry.endYear !== undefined
      ? `${entry.beginYear !== undefined ? formatHistYear(entry.beginYear) : "?"}–${entry.endYear !== undefined ? formatHistYear(entry.endYear) : "?"}`
      : "";
  const tradHtml =
    entry.tradName && entry.tradName !== entry.name
      ? `<span class="ws-trad">${escapeHtml(entry.tradName)}</span>`
      : "";

  const metaBits: string[] = [];
  if (entry.featureType) metaBits.push(`<span class="ws-pill ws-pill-place">${escapeHtml(entry.featureType)}</span>`);
  if (span) metaBits.push(`<span class="ws-meta-text">${escapeHtml(span)}</span>`);
  if (entry.parent) {
    metaBits.push(
      `<button class="ws-inline-link" data-ws-lookup="${escapeHtml(entry.parent)}">属·${escapeHtml(entry.parent)}</button>`
    );
  }

  const nowHtml = entry.presentLocation
    ? `<div class="ws-now-box"><span class="ws-now-lbl">今址</span><span>${escapeHtml(entry.presentLocation)}</span></div>`
    : "";

  const descHtml = entry.description
    ? `<p class="ws-desc">${escapeHtml(entry.description)}</p>`
    : "";

  let coordHtml = "";
  if (entry.coords) {
    const [lon, lat] = entry.coords;
    const osmUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=10/${lat}/${lon}`;
    coordHtml = `<a class="ws-ext-link" href="${osmUrl}" target="_blank" rel="noopener noreferrer">地图坐标 (${lon.toFixed(2)}°E, ${lat.toFixed(2)}°N) ↗</a>`;
  }

  return `
    <article class="ws-entry" data-type="place">
      <div class="ws-entry-head">
        <div class="ws-entry-title-wrap">
          <span class="ws-badge ws-tag-place">古地名</span>
          <span class="ws-entry-title">${escapeHtml(entry.name)}</span>
          ${tradHtml}
        </div>
        <span class="ws-src-id">CHGIS</span>
      </div>
      ${metaBits.length ? `<div class="ws-meta-line">${metaBits.join("")}</div>` : ""}
      ${nowHtml}
      ${descHtml}
      ${coordHtml ? `<div class="ws-entry-foot">${coordHtml}</div>` : ""}
    </article>
  `;
}

function renderEraCard(entry: EraEntry): string {
  const rowsHtml = entry.items
    .map((it) => {
      const ordStr = it.ordinalYear ? `${toChineseOrdinal(it.ordinalYear)}年` : "";
      const spanStr = `${formatHistYear(it.startYear)}–${formatHistYear(it.endYear)}`;
      const rightCol =
        entry.queryKind === "era-only"
          ? `${spanStr}（${it.ganzhi ?? ""}）`
          : `公元 ${formatHistYear(it.ceYear ?? it.startYear)} 年（${it.ganzhi ?? ""}）`;
      const empStr = [it.dynasty, it.emperor].filter(Boolean).join(" · ");
      const noteHtml = it.note ? `<div class="ws-era-note">${escapeHtml(it.note)}</div>` : "";
      return `
        <div class="ws-era-row">
          <div class="ws-era-left">
            <span class="ws-era-dyn">${escapeHtml(empStr || "历代")}</span>
            <span class="ws-era-name">${escapeHtml(it.eraName)}${escapeHtml(ordStr)}</span>
            ${noteHtml}
          </div>
          <div class="ws-era-right">${escapeHtml(rightCol)}</div>
        </div>
      `;
    })
    .join("");

  return `
    <article class="ws-entry ws-entry-era" data-type="era">
      <div class="ws-entry-head">
        <div class="ws-entry-title-wrap">
          <span class="ws-badge ws-tag-era">年号干支</span>
          <span class="ws-entry-title ws-era-headline">${escapeHtml(entry.headline)}</span>
        </div>
      </div>
      ${entry.subheadline ? `<div class="ws-era-sub">${escapeHtml(entry.subheadline)}</div>` : ""}
      ${rowsHtml ? `<div class="ws-era-list">${rowsHtml}</div>` : ""}
    </article>
  `;
}

function renderBuddhistCard(entry: BuddhistEntry): string {
  const kindLabel = BUDDHIST_KIND_LABEL[entry.kind];
  const tradHtml =
    entry.tradName && entry.tradName !== entry.name
      ? `<span class="ws-trad">${escapeHtml(entry.tradName)}</span>`
      : "";
  const saHtml = entry.sanskrit
    ? `<span class="ws-sanskrit">${escapeHtml(entry.sanskrit)}</span>`
    : "";

  const lifespan = formatLifespan(entry.beginYear, entry.endYear);
  const metaBits: string[] = [`<span class="ws-pill ws-pill-buddhist">${escapeHtml(kindLabel)}</span>`];
  if (entry.dynasty) metaBits.push(`<span class="ws-pill ws-pill-dyn">${escapeHtml(entry.dynasty)}</span>`);
  if (lifespan) metaBits.push(`<span class="ws-meta-text">${escapeHtml(lifespan)}</span>`);

  const aliasHtml =
    entry.aliases.length > 0
      ? `<div class="ws-row"><span class="ws-lbl">异称</span><div class="ws-chips">${entry.aliases.map((a) => `<span class="ws-chip">${escapeHtml(a)}</span>`).join("")}</div></div>`
      : "";

  const locHtml = entry.presentLocation
    ? `<div class="ws-now-box"><span class="ws-now-lbl">方位</span><span>${escapeHtml(entry.presentLocation)}</span></div>`
    : "";

  const descHtml = entry.description
    ? `<p class="ws-desc">${escapeHtml(entry.description)}</p>`
    : "";

  let coordHtml = "";
  if (entry.coords) {
    const [lon, lat] = entry.coords;
    const osmUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=11/${lat}/${lon}`;
    coordHtml = `<a class="ws-ext-link" href="${osmUrl}" target="_blank" rel="noopener noreferrer">坐标 (${lon.toFixed(2)}°E, ${lat.toFixed(2)}°N) ↗</a>`;
  }

  return `
    <article class="ws-entry" data-type="buddhist">
      <div class="ws-entry-head">
        <div class="ws-entry-title-wrap">
          <span class="ws-badge ws-tag-buddhist">佛学</span>
          <span class="ws-entry-title">${escapeHtml(entry.name)}</span>
          ${tradHtml}
          ${saHtml}
        </div>
        <span class="ws-src-id">DILA ${escapeHtml(entry.id)}</span>
      </div>
      <div class="ws-meta-line">${metaBits.join("")}</div>
      ${aliasHtml}
      ${locHtml}
      ${descHtml}
      ${coordHtml ? `<div class="ws-entry-foot">${coordHtml}</div>` : ""}
    </article>
  `;
}

export function renderEntryHtml(entry: LookupEntry): string {
  switch (entry.type) {
    case "person":
      return renderPersonCard(entry);
    case "place":
      return renderPlaceCard(entry);
    case "era":
      return renderEraCard(entry);
    case "buddhist":
      return renderBuddhistCard(entry);
  }
}

export function buildMarkdownSummary(resp: LookupResponse): string {
  const lines: string[] = [`### ${resp.matchedTerm || resp.query}`];
  for (const e of resp.entries.slice(0, 4)) {
    if (e.type === "person") {
      const life = formatLifespan(e.birthYear, e.deathYear, e.indexYear);
      const parts = [e.dynasty, life, e.nativePlace ? `籍贯：${e.nativePlace}` : ""].filter(Boolean);
      lines.push(`- **${e.name}**（CBDB #${e.id}）：${parts.join("，")}`);
      if (e.aliases.length) lines.push(`  - 字号：${e.aliases.join("、")}`);
      if (e.offices.length) lines.push(`  - 历官：${e.offices.join("、")}`);
      if (e.works.length) lines.push(`  - 著述：${e.works.map((w) => `《${w}》`).join("、")}`);
    } else if (e.type === "place") {
      const span = e.beginYear || e.endYear ? `${formatHistYear(e.beginYear ?? 0)}–${formatHistYear(e.endYear ?? 0)}` : "";
      lines.push(`- **${e.name}**（CHGIS ${e.featureType ?? "古地名"}，${span}）：${e.presentLocation ?? ""} ${e.description ?? ""}`.trim());
    } else if (e.type === "era") {
      lines.push(`- **${e.headline}**（${e.subheadline ?? ""}）`);
    } else if (e.type === "buddhist") {
      lines.push(`- **${e.name}**（DILA ${BUDDHIST_KIND_LABEL[e.kind]}）：${e.presentLocation ?? ""} ${e.description ?? ""}`.trim());
    }
  }
  return lines.join("\n");
}

export interface RenderPanelOptions {
  activeFilter: EntityType | "all";
  canGoBack?: boolean;
  isPinned?: boolean;
  showWindowControls?: boolean;
}

export function renderLookupPanelHtml(resp: LookupResponse, opts: RenderPanelOptions): string {
  const typeCounts = new Map<EntityType, number>();
  for (const e of resp.entries) {
    typeCounts.set(e.type, (typeCounts.get(e.type) ?? 0) + 1);
  }

  const filtered =
    opts.activeFilter === "all"
      ? resp.entries
      : resp.entries.filter((e) => e.type === opts.activeFilter);

  let tabsHtml = "";
  if (typeCounts.size >= 2) {
    const pills: string[] = [
      `<button class="ws-tab ${opts.activeFilter === "all" ? "is-active" : ""}" data-ws-filter="all">全部 <span>${resp.entries.length}</span></button>`,
    ];
    for (const t of ["era", "person", "place", "buddhist"] as EntityType[]) {
      const c = typeCounts.get(t);
      if (c) {
        pills.push(
          `<button class="ws-tab ${opts.activeFilter === t ? "is-active" : ""}" data-ws-filter="${t}">${TYPE_META[t].label} <span>${c}</span></button>`
        );
      }
    }
    tabsHtml = `<div class="ws-tabs">${pills.join("")}</div>`;
  }

  const subNotice = resp.isSubstringMatch
    ? `<div class="ws-sub-notice">从「${escapeHtml(resp.query)}」智能识别词条 <strong>${escapeHtml(resp.matchedTerm)}</strong></div>`
    : "";

  const bodyHtml =
    filtered.length > 0
      ? filtered.map(renderEntryHtml).join("")
      : `<div class="ws-empty">未在离线文史库中找到「${escapeHtml(resp.query)}」</div>`;

  const controlsHtml = opts.showWindowControls
    ? `
      <div class="ws-actions">
        ${opts.canGoBack ? `<button class="ws-icon-btn" data-ws-action="back" title="返回上一条">←</button>` : ""}
        <button class="ws-icon-btn" data-ws-action="copy" title="复制 Markdown 摘要">复制</button>
        <button class="ws-icon-btn ${opts.isPinned ? "is-pinned" : ""}" data-ws-action="pin" title="${opts.isPinned ? "取消固定" : "固定卡片"}">${opts.isPinned ? "已钉" : "固定"}</button>
        <button class="ws-icon-btn ws-close-btn" data-ws-action="close" title="关闭 (Esc)">×</button>
      </div>
    `
    : `
      <div class="ws-actions">
        ${opts.canGoBack ? `<button class="ws-icon-btn" data-ws-action="back" title="返回上一条">← 返回</button>` : ""}
        <button class="ws-icon-btn" data-ws-action="copy" title="复制 Markdown 摘要">复制</button>
      </div>
    `;

  return `
    <div class="ws-header" data-ws-drag-handle="1">
      <div class="ws-brand">
        <span class="ws-seal">史</span>
        <span class="ws-query-title">${escapeHtml(resp.matchedTerm || resp.query)}</span>
        <span class="ws-latency">${resp.elapsedMs.toFixed(1)} ms · 离线</span>
      </div>
      ${controlsHtml}
    </div>
    ${subNotice}
    ${tabsHtml}
    <div class="ws-body">${bodyHtml}</div>
  `;
}

export function getCardStyles(): string {
  return `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif;
      --ws-bg: #faf7f0;
      --ws-surface: #ffffff;
      --ws-surface-soft: #f3ede0;
      --ws-border: rgba(74, 58, 42, 0.15);
      --ws-text: #1f1b18;
      --ws-text-muted: #6c6258;
      --ws-accent: #b33a2b;
      --ws-accent-soft: #fdf0ed;
      --ws-place: #266b5f;
      --ws-place-soft: #ebf6f3;
      --ws-era: #995f14;
      --ws-era-soft: #fbf4e6;
      --ws-buddhist: #68498a;
      --ws-buddhist-soft: #f4effa;
      --ws-shadow: 0 14px 36px rgba(31, 24, 16, 0.18), 0 2px 8px rgba(31, 24, 16, 0.08);
      color: var(--ws-text);
      font-size: 13px;
      line-height: 1.55;
    }

    .ws-root[data-theme="dark"] {
      color-scheme: dark;
      --ws-bg: #1b1917;
      --ws-surface: #252220;
      --ws-surface-soft: #2e2a26;
      --ws-border: rgba(245, 236, 220, 0.13);
      --ws-text: #eee8dc;
      --ws-text-muted: #a69c8e;
      --ws-accent: #e06b5a;
      --ws-accent-soft: rgba(224, 107, 90, 0.16);
      --ws-place: #58b8a6;
      --ws-place-soft: rgba(88, 184, 166, 0.15);
      --ws-era: #e3a74f;
      --ws-era-soft: rgba(227, 167, 79, 0.15);
      --ws-buddhist: #b492de;
      --ws-buddhist-soft: rgba(180, 146, 222, 0.16);
      --ws-shadow: 0 16px 40px rgba(0, 0, 0, 0.55), 0 2px 10px rgba(0, 0, 0, 0.35);
    }

    * {
      box-sizing: border-box;
    }

    .ws-floating-card {
      position: fixed;
      z-index: 2147483647;
      width: 400px;
      max-width: calc(100vw - 24px);
      max-height: min(520px, calc(100vh - 32px));
      display: flex;
      flex-direction: column;
      background: var(--ws-bg);
      color: var(--ws-text);
      border: 1px solid var(--ws-border);
      border-radius: 12px;
      box-shadow: var(--ws-shadow);
      overflow: hidden;
      animation: wsFadeIn 0.14s ease-out;
    }

    .ws-embedded-card {
      display: flex;
      flex-direction: column;
      background: var(--ws-bg);
      color: var(--ws-text);
      border: 1px solid var(--ws-border);
      border-radius: 10px;
      overflow: hidden;
    }

    @keyframes wsFadeIn {
      from { opacity: 0; transform: translateY(4px) scale(0.99); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    .ws-trigger-btn {
      position: fixed;
      z-index: 2147483647;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 28px;
      padding: 0 9px 0 6px;
      border: 1px solid rgba(179, 58, 43, 0.35);
      border-radius: 16px;
      background: var(--ws-bg);
      color: var(--ws-accent);
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 6px 18px rgba(31, 24, 16, 0.18);
      transition: transform 0.12s ease, background 0.12s ease;
      font-family: inherit;
    }
    .ws-trigger-btn:hover {
      transform: translateY(-1px);
      background: var(--ws-accent);
      color: #fff;
    }
    .ws-trigger-btn:hover .ws-seal {
      background: #fff;
      color: var(--ws-accent);
    }

    .ws-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 12px;
      background: var(--ws-surface);
      border-bottom: 1px solid var(--ws-border);
      user-select: none;
      cursor: grab;
    }
    .ws-header:active { cursor: grabbing; }

    .ws-brand {
      display: flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
    }

    .ws-seal {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      border-radius: 4px;
      background: var(--ws-accent);
      color: #fffaf4;
      font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
      font-size: 12px;
      font-weight: 700;
      flex-shrink: 0;
    }

    .ws-query-title {
      font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
      font-size: 15px;
      font-weight: 700;
      color: var(--ws-text);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .ws-latency {
      font-size: 10.5px;
      color: var(--ws-text-muted);
      background: var(--ws-surface-soft);
      padding: 1px 6px;
      border-radius: 99px;
      flex-shrink: 0;
    }

    .ws-actions {
      display: flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    .ws-icon-btn {
      border: 1px solid var(--ws-border);
      background: transparent;
      color: var(--ws-text-muted);
      font-size: 11px;
      padding: 3px 7px;
      border-radius: 6px;
      cursor: pointer;
      font-family: inherit;
      line-height: 1.2;
      transition: all 0.12s ease;
    }
    .ws-icon-btn:hover {
      color: var(--ws-text);
      background: var(--ws-surface-soft);
    }
    .ws-icon-btn.is-pinned {
      background: var(--ws-accent-soft);
      color: var(--ws-accent);
      border-color: rgba(179, 58, 43, 0.35);
    }
    .ws-close-btn {
      font-size: 15px;
      padding: 1px 7px;
    }

    .ws-sub-notice {
      padding: 5px 12px;
      font-size: 11.5px;
      color: var(--ws-text-muted);
      background: var(--ws-surface-soft);
      border-bottom: 1px solid var(--ws-border);
    }

    .ws-tabs {
      display: flex;
      gap: 5px;
      padding: 7px 12px;
      background: var(--ws-bg);
      border-bottom: 1px solid var(--ws-border);
      flex-wrap: wrap;
    }
    .ws-tab {
      border: 1px solid var(--ws-border);
      background: var(--ws-surface);
      color: var(--ws-text-muted);
      font-size: 11.5px;
      padding: 2px 9px;
      border-radius: 99px;
      cursor: pointer;
      font-family: inherit;
    }
    .ws-tab span {
      opacity: 0.7;
      font-size: 10.5px;
      margin-left: 2px;
    }
    .ws-tab.is-active {
      background: var(--ws-accent);
      border-color: var(--ws-accent);
      color: #fff;
    }

    .ws-body {
      padding: 10px 12px 12px;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 10px;
      scrollbar-width: thin;
      scrollbar-color: var(--ws-border) transparent;
    }
    .ws-body::-webkit-scrollbar {
      width: 6px;
    }
    .ws-body::-webkit-scrollbar-track {
      background: transparent;
    }
    .ws-body::-webkit-scrollbar-thumb {
      background: var(--ws-border);
      border-radius: 99px;
    }

    .ws-entry {
      background: var(--ws-surface);
      border: 1px solid var(--ws-border);
      border-radius: 9px;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .ws-entry-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }

    .ws-entry-title-wrap {
      display: flex;
      align-items: baseline;
      flex-wrap: wrap;
      gap: 6px;
      min-width: 0;
    }

    .ws-entry-title {
      font-family: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
      font-size: 15.5px;
      font-weight: 700;
      color: var(--ws-text);
    }

    .ws-trad {
      font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
      font-size: 13px;
      color: var(--ws-text-muted);
    }

    .ws-pinyin {
      font-size: 11.5px;
      color: var(--ws-text-muted);
    }

    .ws-sanskrit {
      font-family: Georgia, "Times New Roman", serif;
      font-style: italic;
      font-size: 12px;
      color: var(--ws-buddhist);
    }

    .ws-src-id {
      font-size: 10.5px;
      color: var(--ws-text-muted);
      opacity: 0.8;
      white-space: nowrap;
      flex-shrink: 0;
    }

    .ws-badge {
      display: inline-block;
      font-size: 10.5px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 4px;
      flex-shrink: 0;
      line-height: 1.4;
    }
    .ws-tag-person { background: var(--ws-accent-soft); color: var(--ws-accent); }
    .ws-tag-place { background: var(--ws-place-soft); color: var(--ws-place); }
    .ws-tag-era { background: var(--ws-era-soft); color: var(--ws-era); }
    .ws-tag-buddhist { background: var(--ws-buddhist-soft); color: var(--ws-buddhist); }

    .ws-meta-line {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 6px;
      font-size: 12px;
    }

    .ws-pill {
      font-size: 11px;
      font-weight: 600;
      padding: 1px 7px;
      border-radius: 99px;
      background: var(--ws-surface-soft);
      color: var(--ws-text);
    }
    .ws-pill-dyn { background: var(--ws-surface-soft); color: var(--ws-text); }
    .ws-pill-place { background: var(--ws-place-soft); color: var(--ws-place); }
    .ws-pill-buddhist { background: var(--ws-buddhist-soft); color: var(--ws-buddhist); }

    .ws-meta-text {
      color: var(--ws-text-muted);
      font-size: 12px;
    }

    .ws-inline-link {
      border: none;
      background: transparent;
      padding: 0;
      color: var(--ws-place);
      font-size: 12px;
      cursor: pointer;
      font-family: inherit;
      text-decoration: underline;
      text-decoration-style: dotted;
      text-underline-offset: 2px;
    }
    .ws-inline-link:hover { opacity: 0.8; }

    .ws-row {
      display: grid;
      grid-template-columns: 34px 1fr;
      gap: 6px;
      align-items: start;
      font-size: 12px;
    }

    .ws-lbl {
      color: var(--ws-text-muted);
      font-size: 11.5px;
      padding-top: 2px;
    }

    .ws-chips {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
    }

    .ws-chip {
      font-size: 11.5px;
      padding: 1px 7px;
      border-radius: 5px;
      background: var(--ws-surface-soft);
      color: var(--ws-text);
    }
    .ws-chip-soft {
      background: transparent;
      border: 1px solid var(--ws-border);
    }

    .ws-works {
      font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
      font-size: 12.5px;
      color: var(--ws-text);
      line-height: 1.5;
    }

    .ws-rel-btn {
      font-size: 11.5px;
      padding: 1px 7px;
      border-radius: 5px;
      border: 1px solid rgba(179, 58, 43, 0.25);
      background: var(--ws-accent-soft);
      color: var(--ws-accent);
      cursor: pointer;
      font-family: inherit;
      transition: background 0.12s ease;
    }
    .ws-rel-btn:hover {
      background: var(--ws-accent);
      color: #fff;
    }

    .ws-now-box {
      display: flex;
      align-items: baseline;
      gap: 6px;
      padding: 5px 8px;
      border-radius: 6px;
      background: var(--ws-place-soft);
      color: var(--ws-text);
      font-size: 12.5px;
      font-weight: 500;
    }
    .ws-now-lbl {
      font-size: 11px;
      font-weight: 700;
      color: var(--ws-place);
      flex-shrink: 0;
    }

    .ws-desc {
      margin: 0;
      font-size: 12px;
      color: var(--ws-text-muted);
      line-height: 1.55;
    }

    .ws-era-headline {
      font-size: 14.5px;
      color: var(--ws-era);
    }
    .ws-era-sub {
      font-size: 12px;
      color: var(--ws-text-muted);
    }
    .ws-era-list {
      display: flex;
      flex-direction: column;
      gap: 4px;
      margin-top: 2px;
    }
    .ws-era-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
      padding: 5px 8px;
      border-radius: 6px;
      background: var(--ws-surface-soft);
      font-size: 12px;
    }
    .ws-era-left {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 5px;
    }
    .ws-era-dyn {
      font-weight: 600;
      color: var(--ws-text);
    }
    .ws-era-name {
      color: var(--ws-era);
      font-weight: 600;
    }
    .ws-era-right {
      color: var(--ws-text-muted);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      font-size: 11.5px;
    }
    .ws-era-note {
      width: 100%;
      font-size: 11px;
      color: var(--ws-accent);
    }

    .ws-entry-foot {
      display: flex;
      gap: 12px;
      padding-top: 4px;
      border-top: 1px dashed var(--ws-border);
      margin-top: 2px;
    }
    .ws-ext-link {
      font-size: 11px;
      color: var(--ws-text-muted);
      text-decoration: none;
    }
    .ws-ext-link:hover {
      color: var(--ws-accent);
      text-decoration: underline;
    }

    .ws-empty {
      padding: 20px 10px;
      text-align: center;
      color: var(--ws-text-muted);
      font-size: 12.5px;
    }
  `;
}
