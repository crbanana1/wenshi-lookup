// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import type { EntityType, LookupResponse, PackMeta, SuggestItem } from "@wenshi-lookup/core";

export type TriggerMode = "auto" | "icon" | "alt";
export type ThemeMode = "auto" | "light" | "dark";

export interface UserSettings {
  enabled: boolean;
  triggerMode: TriggerMode;
  theme: ThemeMode;
  enabledTypes: EntityType[];
  allowSubstring: boolean;
  maxResults: number;
}

export const DEFAULT_SETTINGS: UserSettings = {
  enabled: true,
  triggerMode: "auto",
  theme: "auto",
  enabledTypes: ["person", "place", "era", "buddhist"],
  allowSubstring: true,
  maxResults: 8,
};

const STORAGE_KEY = "wenshi_settings_v1";

export async function loadSettings(): Promise<UserSettings> {
  if (typeof chrome === "undefined" || !chrome.storage?.local) {
    return { ...DEFAULT_SETTINGS };
  }
  const data = await chrome.storage.local.get(STORAGE_KEY);
  const raw = data?.[STORAGE_KEY] as Partial<UserSettings> | undefined;
  if (!raw) return { ...DEFAULT_SETTINGS };
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    enabledTypes:
      Array.isArray(raw.enabledTypes) && raw.enabledTypes.length > 0
        ? raw.enabledTypes
        : DEFAULT_SETTINGS.enabledTypes,
  };
}

export async function saveSettings(patch: Partial<UserSettings>): Promise<UserSettings> {
  const current = await loadSettings();
  const next: UserSettings = { ...current, ...patch };
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    await chrome.storage.local.set({ [STORAGE_KEY]: next });
  }
  return next;
}

export function watchSettings(cb: (settings: UserSettings) => void): void {
  if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local" || !changes[STORAGE_KEY]) return;
    const raw = changes[STORAGE_KEY].newValue as Partial<UserSettings> | undefined;
    cb({ ...DEFAULT_SETTINGS, ...(raw ?? {}) });
  });
}

// Extension message types
export type ExtensionRequest =
  | {
      type: "wenshi:lookup";
      query: string;
      enabledTypes?: EntityType[];
      allowSubstring?: boolean;
      limit?: number;
    }
  | {
      type: "wenshi:suggest";
      prefix: string;
      enabledTypes?: EntityType[];
      limit?: number;
    }
  | {
      type: "wenshi:meta";
    };

export type ExtensionResponse =
  | { ok: true; data: LookupResponse }
  | { ok: true; suggestions: SuggestItem[] }
  | { ok: true; meta: PackMeta }
  | { ok: false; error: string };
