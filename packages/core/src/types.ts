// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

export type EntityType = "person" | "place" | "era" | "buddhist";
export type BuddhistKind = "person" | "place" | "sutra";

export interface RawPersonRecord {
  t: "p";
  id: number;
  n: string;
  nt?: string;
  py?: string;
  dy?: string;
  by?: number;
  ey?: number;
  iy?: number;
  pl?: string;
  al?: string[];
  of?: string[];
  wk?: string[];
  rl?: string[];
  sc: number;
}

export interface RawPlaceRecord {
  t: "g";
  id: string;
  n: string;
  nt?: string;
  ft?: string;
  by?: number;
  ey?: number;
  pr?: string;
  now?: string;
  xy?: [number, number];
  desc?: string;
  sc: number;
}

export interface RawBuddhistRecord {
  t: "b";
  k: BuddhistKind;
  id: string;
  n: string;
  nt?: string;
  sa?: string;
  dy?: string;
  by?: number;
  ey?: number;
  al?: string[];
  now?: string;
  xy?: [number, number];
  desc?: string;
  sc: number;
}

export type RawShardRecord = RawPersonRecord | RawPlaceRecord | RawBuddhistRecord;

export interface RawEraRecord {
  n: string;
  nt?: string;
  d: string; // dynasty
  e: string; // emperor
  s: number; // start year (negative = BCE, no year 0)
  f: number; // end year
  w: number; // prominence weight
}

export interface PersonEntry {
  type: "person";
  id: number;
  name: string;
  tradName?: string;
  pinyin?: string;
  dynasty?: string;
  birthYear?: number;
  deathYear?: number;
  indexYear?: number;
  nativePlace?: string;
  aliases: string[];
  offices: string[];
  works: string[];
  relations: string[];
  score: number;
}

export interface PlaceEntry {
  type: "place";
  id: string;
  name: string;
  tradName?: string;
  featureType?: string;
  beginYear?: number;
  endYear?: number;
  parent?: string;
  presentLocation?: string;
  coords?: [number, number];
  description?: string;
  score: number;
}

export interface BuddhistEntry {
  type: "buddhist";
  kind: BuddhistKind;
  id: string;
  name: string;
  tradName?: string;
  sanskrit?: string;
  dynasty?: string;
  beginYear?: number;
  endYear?: number;
  aliases: string[];
  presentLocation?: string;
  coords?: [number, number];
  description?: string;
  score: number;
}

export interface EraConversionItem {
  eraName: string;
  tradEraName?: string;
  dynasty: string;
  emperor?: string;
  startYear: number;
  endYear: number;
  ordinalYear?: number;
  ceYear?: number;
  ganzhi?: string;
  note?: string;
}

export interface EraEntry {
  type: "era";
  queryKind: "era-year" | "era-only" | "ce-year" | "ganzhi";
  headline: string;
  subheadline?: string;
  ganzhi?: string;
  ceYear?: number;
  items: EraConversionItem[];
  score: number;
}

export type LookupEntry = PersonEntry | PlaceEntry | BuddhistEntry | EraEntry;

export interface LookupResponse {
  query: string;
  normalizedQuery: string;
  matchedTerm: string;
  isSubstringMatch: boolean;
  elapsedMs: number;
  entries: LookupEntry[];
}

export interface SuggestItem {
  name: string;
  type: EntityType;
  subtitle: string;
}

export interface PackMeta {
  packVersion: string;
  numShards: number;
  bloomBits: number;
  counts: {
    persons: number;
    places: number;
    buddhist: number;
    eras: number;
    indexedKeys: number;
    suggestions: number;
  };
  sizesBytes: {
    shards: number;
    bloom: number;
    eras: number;
    t2s: number;
    suggest: number;
    total: number;
  };
  sources: {
    cbdb: string;
    chgis: string;
    dila: string;
  };
}

export interface DataProvider {
  getBinary(relPath: string): Promise<ArrayBuffer>;
}

export interface LookupOptions {
  enabledTypes?: EntityType[];
  allowSubstring?: boolean;
  limit?: number;
}
