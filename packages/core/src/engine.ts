// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import { EraEngine } from "./era-engine.js";
import {
  bloomHas,
  DEFAULT_BLOOM_BITS,
  DEFAULT_NUM_SHARDS,
  extractCandidateSubstrings,
  normalizeQuery,
  shardId,
} from "./normalize.js";
import { gunzipToJson, ShardLoader } from "./pack-loader.js";
import type {
  BuddhistEntry,
  DataProvider,
  EntityType,
  LookupEntry,
  LookupOptions,
  LookupResponse,
  PackMeta,
  PersonEntry,
  PlaceEntry,
  RawEraRecord,
  RawShardRecord,
  SuggestItem,
} from "./types.js";

type RawSuggestRow = [string, "p" | "g" | "b" | "e", string];

const CODE_TO_TYPE: Record<"p" | "g" | "b" | "e", EntityType> = {
  p: "person",
  g: "place",
  b: "buddhist",
  e: "era",
};

function decodeShardRecord(raw: RawShardRecord): PersonEntry | PlaceEntry | BuddhistEntry {
  if (raw.t === "p") {
    return {
      type: "person",
      id: raw.id,
      name: raw.n,
      tradName: raw.nt,
      pinyin: raw.py,
      dynasty: raw.dy,
      birthYear: raw.by,
      deathYear: raw.ey,
      indexYear: raw.iy,
      nativePlace: raw.pl,
      aliases: raw.al ?? [],
      offices: raw.of ?? [],
      works: raw.wk ?? [],
      relations: raw.rl ?? [],
      score: raw.sc,
    };
  }
  if (raw.t === "g") {
    return {
      type: "place",
      id: raw.id,
      name: raw.n,
      tradName: raw.nt,
      featureType: raw.ft,
      beginYear: raw.by,
      endYear: raw.ey,
      parent: raw.pr,
      presentLocation: raw.now,
      coords: raw.xy,
      description: raw.desc,
      score: raw.sc,
    };
  }
  return {
    type: "buddhist",
    kind: raw.k,
    id: raw.id,
    name: raw.n,
    tradName: raw.nt,
    sanskrit: raw.sa,
    dynasty: raw.dy,
    beginYear: raw.by,
    endYear: raw.ey,
    aliases: raw.al ?? [],
    presentLocation: raw.now,
    coords: raw.xy,
    description: raw.desc,
    score: raw.sc,
  };
}

export class WenShiEngine {
  private readonly provider: DataProvider;
  private readonly shards: ShardLoader;
  private initPromise: Promise<void> | null = null;
  private suggestPromise: Promise<RawSuggestRow[]> | null = null;

  private meta: PackMeta | null = null;
  private t2sMap: Record<string, string> = {};
  private bloom: Uint8Array | null = null;
  private eraEngine: EraEngine | null = null;
  private numShards = DEFAULT_NUM_SHARDS;
  private bloomBits = DEFAULT_BLOOM_BITS;

  constructor(provider: DataProvider, maxCachedShards: number = 14) {
    this.provider = provider;
    this.shards = new ShardLoader(provider, maxCachedShards);
  }

  public async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      const [metaBuf, t2sBuf, erasBuf, bloomBuf] = await Promise.all([
        this.provider.getBinary("meta.json"),
        this.provider.getBinary("t2s.json.gz"),
        this.provider.getBinary("eras.json.gz"),
        this.provider.getBinary("bloom.bin"),
      ]);
      this.meta = JSON.parse(new TextDecoder().decode(metaBuf)) as PackMeta;
      this.numShards = this.meta.numShards || DEFAULT_NUM_SHARDS;
      this.bloomBits = this.meta.bloomBits || DEFAULT_BLOOM_BITS;
      this.t2sMap = await gunzipToJson<Record<string, string>>(t2sBuf);
      const eras = await gunzipToJson<RawEraRecord[]>(erasBuf);
      this.eraEngine = new EraEngine(eras);
      this.bloom = new Uint8Array(bloomBuf);
    })();
    return this.initPromise;
  }

  public async getMeta(): Promise<PackMeta> {
    await this.init();
    return this.meta!;
  }

  private async lookupShardKey(key: string, enabled: Set<EntityType>): Promise<LookupEntry[]> {
    if (!key || key.length < 2) return [];
    if (this.bloom && !bloomHas(this.bloom, key, this.bloomBits)) {
      return [];
    }
    const sid = shardId(key, this.numShards);
    const shard = await this.shards.getShard(sid);
    const rawList = shard[key];
    if (!rawList || rawList.length === 0) return [];
    const results: LookupEntry[] = [];
    for (const raw of rawList) {
      const decoded = decodeShardRecord(raw);
      if (enabled.has(decoded.type)) {
        results.push(decoded);
      }
    }
    return results;
  }

  public async lookup(rawQuery: string, options: LookupOptions = {}): Promise<LookupResponse> {
    const t0 = performance.now();
    await this.init();

    const enabled = new Set<EntityType>(
      options.enabledTypes ?? ["person", "place", "era", "buddhist"]
    );
    const allowSubstring = options.allowSubstring ?? true;
    const limit = options.limit ?? 12;

    const trimmed = rawQuery.trim();
    const norm = normalizeQuery(trimmed, this.t2sMap);

    if (!trimmed || trimmed.length > 32) {
      return {
        query: trimmed,
        normalizedQuery: norm,
        matchedTerm: norm,
        isSubstringMatch: false,
        elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
        entries: [],
      };
    }

    const entries: LookupEntry[] = [];
    let matchedTerm = norm || trimmed;
    let isSubstringMatch = false;

    // 1. Era / CE Year / Ganzhi Engine
    if (enabled.has("era") && this.eraEngine) {
      const eraHit = this.eraEngine.lookup(trimmed, norm);
      if (eraHit) {
        entries.push(eraHit);
      }
    }

    // 2. Exact shard lookup (with 干 <-> 乾 fallback for OCR/web typos like 干隆)
    if (norm.length >= 2) {
      const exactHits = await this.lookupShardKey(norm, enabled);
      entries.push(...exactHits);
      if (exactHits.length === 0 && norm.includes("干")) {
        const qianAlt = norm.replace(/干/g, "乾");
        const qianHits = await this.lookupShardKey(qianAlt, enabled);
        if (qianHits.length > 0) {
          entries.push(...qianHits);
          matchedTerm = qianAlt;
        }
        if (enabled.has("era") && this.eraEngine && !entries.some((e) => e.type === "era")) {
          const eraAlt = this.eraEngine.lookup(qianAlt, qianAlt);
          if (eraAlt) {
            entries.push(eraAlt);
            matchedTerm = qianAlt;
          }
        }
      }
    }

    // 3. Smart substring fallback if exact match returned nothing (e.g. user over-selected "北宋苏轼" or "唐玄奘法师")
    if (entries.length === 0 && allowSubstring && norm.length >= 3 && norm.length <= 16) {
      const candidates = extractCandidateSubstrings(norm);
      let bestTerm = "";
      let bestScore = -1;
      let bestEntries: LookupEntry[] = [];
      let matchedLen = 0;

      for (const sub of candidates) {
        // Once we found hits at a longer length, don't drop to shorter lengths
        if (matchedLen > 0 && sub.length < matchedLen) break;

        const subEntries: LookupEntry[] = [];
        if (enabled.has("era") && this.eraEngine) {
          const eraSub = this.eraEngine.lookup(sub, sub);
          if (eraSub && (eraSub.queryKind === "era-year" || sub.length >= 3)) {
            subEntries.push(eraSub);
          }
        }
        const subHits = await this.lookupShardKey(sub, enabled);
        subEntries.push(...subHits);

        if (subEntries.length > 0) {
          const topSc = Math.max(...subEntries.map((e) => e.score));
          if (matchedLen === 0 || topSc > bestScore) {
            matchedLen = sub.length;
            bestScore = topSc;
            bestTerm = sub;
            bestEntries = subEntries;
          }
        }
      }

      if (bestEntries.length > 0) {
        entries.push(...bestEntries);
        matchedTerm = bestTerm;
        isSubstringMatch = true;
      }
    }

    // Sort by prominence score (exact era-year conversion surfaces first when explicitly queried)
    entries.sort((a, b) => b.score - a.score);

    return {
      query: trimmed,
      normalizedQuery: norm,
      matchedTerm,
      isSubstringMatch,
      elapsedMs: Math.round((performance.now() - t0) * 100) / 100,
      entries: entries.slice(0, limit),
    };
  }

  private async loadSuggest(): Promise<RawSuggestRow[]> {
    if (!this.suggestPromise) {
      this.suggestPromise = (async () => {
        const buf = await this.provider.getBinary("suggest.json.gz");
        return gunzipToJson<RawSuggestRow[]>(buf);
      })();
    }
    return this.suggestPromise;
  }

  public async suggest(rawPrefix: string, limit: number = 10, enabledTypes?: EntityType[]): Promise<SuggestItem[]> {
    await this.init();
    const norm = normalizeQuery(rawPrefix, this.t2sMap);
    if (!norm) return [];
    const enabled = new Set<EntityType>(enabledTypes ?? ["person", "place", "era", "buddhist"]);
    const rows = await this.loadSuggest();

    const prefixHits: SuggestItem[] = [];
    const containsHits: SuggestItem[] = [];

    for (const [name, code, subtitle] of rows) {
      const type = CODE_TO_TYPE[code];
      if (!enabled.has(type)) continue;
      if (name.startsWith(norm)) {
        prefixHits.push({ name, type, subtitle });
        if (prefixHits.length >= limit) break;
      } else if (containsHits.length < limit && name.includes(norm)) {
        containsHits.push({ name, type, subtitle });
      }
    }

    return [...prefixHits, ...containsHits].slice(0, limit);
  }
}
