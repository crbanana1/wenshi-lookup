// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

const STRIP_PUNCT_RE = /[\s·•・‧\-—_《》〈〉「」『』（）()\[\]【】"'.,，。、；;：:！？!?]/g;
const CJK_ONLY_RE = /^[\u3400-\u4dbf\u4e00-\u9fff]+$/;
const DRY_QIAN_CONTEXT = new Set("旱燥枯淨净糧粮濕湿脆涸魚鱼肉果菜草柴貝贝");

export const DEFAULT_NUM_SHARDS = 64;
export const DEFAULT_BLOOM_BITS = 1 << 20;

/**
 * Deterministic UTF-16 code-unit FNV-1a 32-bit hash.
 * Must match Python data-pipeline/opencc_utils.py:fnv1a_32 byte-for-byte.
 */
export function fnv1a32(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function shardId(normKey: string, numShards: number = DEFAULT_NUM_SHARDS): number {
  return fnv1a32(normKey) % numShards;
}

export function shardFileName(id: number): string {
  return `shards/${id.toString(16).padStart(2, "0")}.json.gz`;
}

export function bloomHas(buf: Uint8Array, normKey: string, bloomBits: number = DEFAULT_BLOOM_BITS): boolean {
  const mask = bloomBits - 1;
  const h1 = fnv1a32(normKey);
  const h2 = fnv1a32(normKey + "\u0001");
  for (let k = 0; k < 3; k++) {
    const bit = ((h1 + Math.imul(k, h2)) >>> 0) & mask;
    if ((buf[bit >>> 3] & (1 << (bit & 7))) === 0) {
      return false;
    }
  }
  return true;
}

export function toSimplified(text: string, t2sMap: Record<string, string>): string {
  if (!text) return "";
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "乾") {
      const left = i > 0 ? text[i - 1] : "";
      const right = i + 1 < text.length ? text[i + 1] : "";
      if (DRY_QIAN_CONTEXT.has(left) || DRY_QIAN_CONTEXT.has(right)) {
        out += "干";
      } else {
        out += "乾";
      }
      continue;
    }
    out += t2sMap[ch] ?? ch;
  }
  return out;
}

export function normalizeQuery(raw: string, t2sMap: Record<string, string>): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const simp = toSimplified(trimmed, t2sMap);
  return simp.replace(STRIP_PUNCT_RE, "");
}

export function isCjkOnly(s: string): boolean {
  return CJK_ONLY_RE.test(s);
}

/**
 * Generate smart candidate sub-windows for slightly over-selected phrases
 * (e.g., "北宋苏轼" -> ["北宋苏轼", "苏轼", "北宋"], "赴会稽郡" -> ["会稽郡", "会稽"]).
 * Ordered longest-first so specific terms beat generic 2-char stems.
 */
export function extractCandidateSubstrings(norm: string, maxLen: number = 10): string[] {
  const clean = norm.length > 16 ? norm.slice(0, 16) : norm;
  if (!isCjkOnly(clean) || clean.length < 3) return [];
  const seen = new Set<string>([clean]);
  const out: string[] = [];
  const upper = Math.min(clean.length - 1, maxLen);
  for (let len = upper; len >= 2; len--) {
    for (let start = 0; start + len <= clean.length; start++) {
      const sub = clean.slice(start, start + len);
      if (!seen.has(sub)) {
        seen.add(sub);
        out.push(sub);
      }
    }
  }
  return out;
}
