// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import { WenShiEngine, type DataProvider } from "@wenshi-lookup/core";
import type { ExtensionRequest, ExtensionResponse } from "./shared/storage";

class ExtensionDataProvider implements DataProvider {
  async getBinary(relPath: string): Promise<ArrayBuffer> {
    const url = chrome.runtime.getURL(`data/${relPath}`);
    const resp = await fetch(url);
    if (!resp.ok) {
      throw new Error(`Failed to load offline pack resource: ${relPath} (${resp.status})`);
    }
    return resp.arrayBuffer();
  }
}

const engine = new WenShiEngine(new ExtensionDataProvider(), 14);

const CONTEXT_MENU_ID = "wenshi-lookup-selection";

function setupContextMenu(): void {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "文史划词查询「%s」",
      contexts: ["selection"],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  setupContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  setupContextMenu();
});

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== CONTEXT_MENU_ID || !tab?.id || !info.selectionText) return;
  chrome.tabs.sendMessage(tab.id, {
    type: "wenshi:context-lookup",
    query: info.selectionText.trim(),
  }).catch(() => {
    // Ignore tabs where content script is restricted (e.g. chrome:// pages)
  });
});

chrome.runtime.onMessage.addListener(
  (
    msg: ExtensionRequest,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (resp: ExtensionResponse) => void
  ) => {
    if (!msg || typeof msg !== "object" || !("type" in msg)) return false;

    if (msg.type === "wenshi:lookup") {
      engine
        .lookup(msg.query, {
          enabledTypes: msg.enabledTypes,
          allowSubstring: msg.allowSubstring,
          limit: msg.limit,
        })
        .then((data) => sendResponse({ ok: true, data }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === "wenshi:suggest") {
      engine
        .suggest(msg.prefix, msg.limit ?? 8, msg.enabledTypes)
        .then((suggestions) => sendResponse({ ok: true, suggestions }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    if (msg.type === "wenshi:meta") {
      engine
        .getMeta()
        .then((meta) => sendResponse({ ok: true, meta }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    return false;
  }
);
