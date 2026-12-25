// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import type { EntityType, LookupResponse } from "@wenshi-lookup/core";
import { buildMarkdownSummary, getCardStyles, renderLookupPanelHtml } from "./card-ui";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  watchSettings,
  type ExtensionResponse,
  type ThemeMode,
  type UserSettings,
} from "./shared/storage";

const HOST_TAG = "wenshi-lookup-host";
const HAS_CJK_OR_YEAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff]|(?:公元|前|BC)?\d{3,4}年?/i;

interface CardState {
  response: LookupResponse;
  activeFilter: EntityType | "all";
  history: LookupResponse[];
  pinned: boolean;
  x: number;
  y: number;
}

class WenShiFloatingController {
  private settings: UserSettings = { ...DEFAULT_SETTINGS };
  private host: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;
  private rootEl: HTMLDivElement | null = null;
  private cardEl: HTMLDivElement | null = null;
  private triggerEl: HTMLButtonElement | null = null;
  private state: CardState | null = null;
  private pendingLookupId = 0;
  private debounceTimer: number | null = null;
  private dragOffset: { dx: number; dy: number } | null = null;

  public async start(): Promise<void> {
    this.settings = await loadSettings();
    watchSettings((next) => {
      this.settings = next;
      this.syncTheme();
      if (!next.enabled) {
        this.hideAll();
      }
    });

    document.addEventListener("mouseup", (e) => this.onMouseUp(e), true);
    document.addEventListener("mousedown", (e) => this.onMouseDown(e), true);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (this.cardEl || this.triggerEl)) {
        this.hideAll(true);
      }
    });

    document.addEventListener("mousemove", (e) => this.onDragMove(e), true);
    document.addEventListener("mouseup", () => {
      this.dragOffset = null;
    }, true);

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === "wenshi:context-lookup" && typeof msg.query === "string") {
        const rect = this.getSelectionRect();
        this.triggerDirectLookup(msg.query, rect);
      }
    });
  }

  private resolveTheme(mode: ThemeMode): "light" | "dark" {
    if (mode === "light" || mode === "dark") return mode;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  private ensureHost(): HTMLDivElement {
    if (this.rootEl) return this.rootEl;
    const host = document.createElement(HOST_TAG);
    host.style.all = "initial";
    host.style.position = "fixed";
    host.style.zIndex = "2147483647";
    host.style.top = "0";
    host.style.left = "0";
    host.style.pointerEvents = "none";

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = getCardStyles();
    const root = document.createElement("div");
    root.className = "ws-root";
    root.dataset.theme = this.resolveTheme(this.settings.theme);

    shadow.appendChild(style);
    shadow.appendChild(root);
    (document.body || document.documentElement).appendChild(host);

    this.host = host;
    this.shadow = shadow;
    this.rootEl = root;
    return root;
  }

  private syncTheme(): void {
    if (this.rootEl) {
      this.rootEl.dataset.theme = this.resolveTheme(this.settings.theme);
    }
  }

  private isEventInsideHost(e: Event): boolean {
    if (!this.host) return false;
    const path = e.composedPath ? e.composedPath() : [];
    return path.includes(this.host);
  }

  private isEditableElement(el: EventTarget | null): boolean {
    if (!(el instanceof HTMLElement)) return false;
    const tag = el.tagName;
    return tag === "INPUT" || tag === "TEXTAREA" || el.isContentEditable;
  }

  private onMouseDown(e: MouseEvent): void {
    if (this.isEventInsideHost(e)) return;
    if (this.triggerEl) {
      this.removeTrigger();
    }
    if (this.cardEl && this.state && !this.state.pinned) {
      this.removeCard();
    }
  }

  private onMouseUp(e: MouseEvent): void {
    if (!this.settings.enabled) return;
    if (e.button !== 0) return;
    if (this.isEventInsideHost(e)) return;
    if (this.isEditableElement(e.target)) return;

    if (this.settings.triggerMode === "alt" && !e.altKey) return;

    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
    }

    const clientX = e.clientX;
    const clientY = e.clientY;

    this.debounceTimer = window.setTimeout(() => {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : "";
      if (!text || text.length < 2 || text.length > 24) return;
      if (!HAS_CJK_OR_YEAR_RE.test(text)) return;

      const rect = this.getSelectionRect() ?? new DOMRect(clientX, clientY, 0, 18);
      this.handleSelection(text, rect);
    }, 55);
  }

  private getSelectionRect(): DOMRect | null {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;
    return rect;
  }

  private async queryBackground(query: string): Promise<LookupResponse | null> {
    try {
      const resp = (await chrome.runtime.sendMessage({
        type: "wenshi:lookup",
        query,
        enabledTypes: this.settings.enabledTypes,
        allowSubstring: this.settings.allowSubstring,
        limit: this.settings.maxResults,
      })) as ExtensionResponse;
      if (resp && resp.ok && "data" in resp) {
        return resp.data;
      }
    } catch {
      // Extension context may be reloaded
    }
    return null;
  }

  private async handleSelection(text: string, rect: DOMRect): Promise<void> {
    const reqId = ++this.pendingLookupId;
    const data = await this.queryBackground(text);
    if (reqId !== this.pendingLookupId) return;
    if (!data || data.entries.length === 0) {
      this.removeTrigger();
      return;
    }

    if (this.settings.triggerMode === "icon") {
      this.showTriggerButton(data, rect);
    } else {
      this.showCard(data, rect);
    }
  }

  private async triggerDirectLookup(text: string, rect: DOMRect | null): Promise<void> {
    const data = await this.queryBackground(text);
    if (!data) return;
    const anchor = rect ?? new DOMRect(window.innerWidth / 2 - 200, 120, 0, 0);
    this.showCard(data, anchor);
  }

  private showTriggerButton(data: LookupResponse, rect: DOMRect): void {
    const root = this.ensureHost();
    this.syncTheme();
    this.removeTrigger();

    const btn = document.createElement("button");
    btn.className = "ws-trigger-btn";
    btn.style.pointerEvents = "auto";
    btn.innerHTML = `<span class="ws-seal">史</span><span>${data.entries.length} 条</span>`;

    const left = Math.min(Math.max(12, rect.right + 6), window.innerWidth - 96);
    const top = Math.min(Math.max(12, rect.top - 4), window.innerHeight - 40);
    btn.style.left = `${Math.round(left)}px`;
    btn.style.top = `${Math.round(top)}px`;

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.removeTrigger();
      this.showCard(data, rect);
    });

    root.appendChild(btn);
    this.triggerEl = btn;
  }

  private computeCardPosition(rect: DOMRect): { x: number; y: number } {
    const cardW = Math.min(400, window.innerWidth - 24);
    const estH = 380;
    let x = rect.left;
    if (x + cardW > window.innerWidth - 12) {
      x = window.innerWidth - cardW - 12;
    }
    x = Math.max(12, x);

    let y = rect.bottom + 10;
    if (y + estH > window.innerHeight - 12 && rect.top - estH - 10 > 12) {
      y = Math.max(12, rect.top - estH - 10);
    }
    y = Math.min(Math.max(12, y), Math.max(12, window.innerHeight - 240));
    return { x: Math.round(x), y: Math.round(y) };
  }

  private showCard(data: LookupResponse, rect: DOMRect, pushHistory: boolean = false): void {
    const root = this.ensureHost();
    this.syncTheme();
    this.removeTrigger();

    if (pushHistory && this.state) {
      this.state = {
        ...this.state,
        history: [...this.state.history, this.state.response],
        response: data,
        activeFilter: "all",
      };
    } else {
      const pos = this.state?.pinned
        ? { x: this.state.x, y: this.state.y }
        : this.computeCardPosition(rect);
      this.state = {
        response: data,
        activeFilter: "all",
        history: [],
        pinned: this.state?.pinned ?? false,
        x: pos.x,
        y: pos.y,
      };
    }

    if (!this.cardEl) {
      const card = document.createElement("div");
      card.className = "ws-floating-card";
      card.style.pointerEvents = "auto";
      card.addEventListener("click", (e) => this.onCardClick(e));
      card.addEventListener("mousedown", (e) => this.onCardMouseDown(e));
      root.appendChild(card);
      this.cardEl = card;
    }

    this.renderCard();
  }

  private renderCard(): void {
    if (!this.cardEl || !this.state) return;
    this.cardEl.innerHTML = renderLookupPanelHtml(this.state.response, {
      activeFilter: this.state.activeFilter,
      canGoBack: this.state.history.length > 0,
      isPinned: this.state.pinned,
      showWindowControls: true,
    });
    const rect = this.cardEl.getBoundingClientRect();
    const maxX = Math.max(12, window.innerWidth - rect.width - 12);
    const maxY = Math.max(12, window.innerHeight - rect.height - 12);
    this.state.x = Math.round(Math.min(Math.max(12, this.state.x), maxX));
    this.state.y = Math.round(Math.min(Math.max(12, this.state.y), maxY));
    this.cardEl.style.left = `${this.state.x}px`;
    this.cardEl.style.top = `${this.state.y}px`;
  }

  private onCardMouseDown(e: MouseEvent): void {
    if (!this.cardEl || !this.state) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest("button, a")) return;
    if (target.closest("[data-ws-drag-handle]")) {
      const rect = this.cardEl.getBoundingClientRect();
      this.dragOffset = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
      e.preventDefault();
    }
  }

  private onDragMove(e: MouseEvent): void {
    if (!this.dragOffset || !this.cardEl || !this.state) return;
    const nx = Math.min(Math.max(8, e.clientX - this.dragOffset.dx), window.innerWidth - 100);
    const ny = Math.min(Math.max(8, e.clientY - this.dragOffset.dy), window.innerHeight - 60);
    this.state.x = Math.round(nx);
    this.state.y = Math.round(ny);
    this.cardEl.style.left = `${this.state.x}px`;
    this.cardEl.style.top = `${this.state.y}px`;
  }

  private async onCardClick(e: MouseEvent): Promise<void> {
    if (!this.state) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const filterBtn = target.closest<HTMLElement>("[data-ws-filter]");
    if (filterBtn) {
      this.state.activeFilter = (filterBtn.dataset.wsFilter as EntityType | "all") ?? "all";
      this.renderCard();
      return;
    }

    const actionBtn = target.closest<HTMLElement>("[data-ws-action]");
    if (actionBtn) {
      const act = actionBtn.dataset.wsAction;
      if (act === "close") {
        this.hideAll(true);
      } else if (act === "pin") {
        this.state.pinned = !this.state.pinned;
        this.renderCard();
      } else if (act === "back" && this.state.history.length > 0) {
        const prev = this.state.history.pop()!;
        this.state.response = prev;
        this.state.activeFilter = "all";
        this.renderCard();
      } else if (act === "copy") {
        const md = buildMarkdownSummary(this.state.response);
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
    if (lookupBtn && lookupBtn.dataset.wsLookup) {
      const nextTerm = lookupBtn.dataset.wsLookup;
      const data = await this.queryBackground(nextTerm);
      if (data && data.entries.length > 0) {
        const rect = this.cardEl?.getBoundingClientRect() ?? new DOMRect(this.state.x, this.state.y, 0, 0);
        this.showCard(data, rect, true);
      }
    }
  }

  private removeTrigger(): void {
    if (this.triggerEl) {
      this.triggerEl.remove();
      this.triggerEl = null;
    }
  }

  private removeCard(): void {
    if (this.cardEl) {
      this.cardEl.remove();
      this.cardEl = null;
    }
    this.state = null;
  }

  private hideAll(force: boolean = false): void {
    this.removeTrigger();
    if (force || !this.state?.pinned) {
      this.removeCard();
    }
  }
}

new WenShiFloatingController().start();
