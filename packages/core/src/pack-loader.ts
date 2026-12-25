// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import type { DataProvider, RawShardRecord } from "./types.js";
import { shardFileName } from "./normalize.js";

/**
 * Decompress a gzip ArrayBuffer into parsed JSON using Web-standard DecompressionStream.
 * Supported natively in Chrome 80+, Edge 80+, Firefox 113+, Safari 16.4+, Electron/Obsidian, and Node 18+.
 */
export async function gunzipToJson<T>(buf: ArrayBuffer): Promise<T> {
  const ds = new DecompressionStream("gzip");
  const stream = new Blob([buf]).stream().pipeThrough(ds);
  const text = await new Response(stream).text();
  return JSON.parse(text) as T;
}

export type ShardData = Record<string, RawShardRecord[]>;

/**
 * LRU-cached sharded pack loader.
 * Keeps MV3 Service Worker memory small (< 20 MB) while guaranteeing < 10 ms lookups.
 */
export class ShardLoader {
  private readonly provider: DataProvider;
  private readonly maxCached: number;
  private readonly cache = new Map<number, ShardData>();
  private readonly inflight = new Map<number, Promise<ShardData>>();

  constructor(provider: DataProvider, maxCached: number = 14) {
    this.provider = provider;
    this.maxCached = maxCached;
  }

  public async getShard(id: number): Promise<ShardData> {
    const cached = this.cache.get(id);
    if (cached) {
      // Refresh LRU position
      this.cache.delete(id);
      this.cache.set(id, cached);
      return cached;
    }

    const pending = this.inflight.get(id);
    if (pending) return pending;

    const promise = (async () => {
      const buf = await this.provider.getBinary(shardFileName(id));
      const data = await gunzipToJson<ShardData>(buf);
      this.cache.set(id, data);
      if (this.cache.size > this.maxCached) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) {
          this.cache.delete(oldestKey);
        }
      }
      return data;
    })();

    this.inflight.set(id, promise);
    try {
      return await promise;
    } finally {
      this.inflight.delete(id);
    }
  }

  public clear(): void {
    this.cache.clear();
  }
}
