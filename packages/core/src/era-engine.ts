// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import type { EraConversionItem, EraEntry, RawEraRecord } from "./types.js";

const STEMS = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸"];
const BRANCHES = ["子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

const GANZHI_60: string[] = Array.from({ length: 60 }, (_, i) => STEMS[i % 10] + BRANCHES[i % 12]);
const GANZHI_INDEX = new Map<string, number>(GANZHI_60.map((gz, i) => [gz, i]));

const CN_DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

/**
 * Format historical year (no year 0: -140 => "前140", 1070 => "1070").
 */
export function formatHistYear(year: number): string {
  return year < 0 ? `前${Math.abs(year)}` : String(year);
}

/**
 * Add offset years on the historical timeline (skipping non-existent year 0).
 * Example: addHistYears(-2, 2) => 1 (2 BCE + 2 years = 1 CE).
 */
export function addHistYears(startYear: number, offset: number): number {
  let y = startYear + offset;
  if (startYear < 0 && y >= 0) {
    y += 1;
  } else if (startYear > 0 && y <= 0) {
    y -= 1;
  }
  return y;
}

/**
 * Difference in ordinal years from startYear to targetYear on the historical timeline.
 */
export function diffHistYears(startYear: number, targetYear: number): number {
  if (startYear < 0 && targetYear > 0) {
    return targetYear - startYear - 1;
  }
  if (startYear > 0 && targetYear < 0) {
    return targetYear - startYear + 1;
  }
  return targetYear - startYear;
}

/**
 * Convert historical year (BCE negative, no year 0) to Sexagenary Cycle (干支).
 * Verified: 4 CE = 甲子, 1 CE = 辛酉, -1 (1 BCE) = 庚申, 1082 = 壬戌, 1894 = 甲午.
 */
export function yearToGanzhi(year: number): string {
  if (year === 0) return "";
  const astroYear = year > 0 ? year : year + 1;
  const idx = (((astroYear - 4) % 60) + 60) % 60;
  return GANZHI_60[idx];
}

/**
 * Parse ordinal year token from Chinese numerals or Arabic digits.
 * Supports: 元/初 => 1, 一..九十九, 十/十一/二十/廿一/卅/卌, 1..99.
 */
export function parseOrdinalYear(token: string): number | null {
  const t = token.trim();
  if (!t) return null;
  if (t === "元" || t === "初") return 1;
  if (/^\d{1,3}$/.test(t)) {
    const v = parseInt(t, 10);
    return v >= 1 && v <= 120 ? v : null;
  }
  // 廿 (20), 卅 (30), 卌 (40)
  if (t.startsWith("廿")) {
    if (t.length === 1) return 20;
    const d = CN_DIGIT[t[1]];
    return d !== undefined && t.length === 2 ? 20 + d : null;
  }
  if (t.startsWith("卅")) {
    if (t.length === 1) return 30;
    const d = CN_DIGIT[t[1]];
    return d !== undefined && t.length === 2 ? 30 + d : null;
  }
  if (t.startsWith("卌")) {
    if (t.length === 1) return 40;
    const d = CN_DIGIT[t[1]];
    return d !== undefined && t.length === 2 ? 40 + d : null;
  }

  let total = 0;
  let hasTen = false;
  let cur = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "十") {
      hasTen = true;
      total += (cur === 0 ? 1 : cur) * 10;
      cur = 0;
    } else if (ch in CN_DIGIT) {
      cur = CN_DIGIT[ch];
    } else {
      return null;
    }
  }
  total += cur;
  if (!hasTen && t.length > 1) return null;
  return total >= 1 && total <= 120 ? total : null;
}

export function toChineseOrdinal(n: number): string {
  if (n === 1) return "元";
  const digits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];
  if (n < 10) return digits[n];
  if (n === 10) return "十";
  if (n < 20) return "十" + digits[n - 10];
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return digits[tens] + "十" + (ones === 0 ? "" : digits[ones]);
}

const DYNASTY_PREFIX_RE = /^(西汉|东汉|前汉|后汉|曹魏|蜀汉|东吴|西晋|东晋|刘宋|南齐|南梁|南陈|北魏|东魏|西魏|北齐|北周|前秦|后秦|前燕|后燕|南燕|北燕|隋|唐|武周|后梁|后唐|后晋|后汉|后周|北宋|南宋|宋|辽|金|西夏|元|明|南明|清|汉|魏|晋|秦|民国)/;
const ERA_YEAR_RE = /^([\u3400-\u4dbf\u4e00-\u9fff]{2,8}?)(元|初|[一二三四五六七八九十廿卅卌]{1,3}|\d{1,2})[年载]?$/;
const CE_YEAR_RE = /^(?:公元)?(前|BC|BCE|-)?(\d{1,4})年?$/i;
const GANZHI_RE = /^([甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥])年?$/;

export class EraEngine {
  private readonly eras: RawEraRecord[];
  private readonly byName: Map<string, RawEraRecord[]>;

  constructor(eras: RawEraRecord[]) {
    this.eras = eras;
    this.byName = new Map();
    for (const e of eras) {
      const list = this.byName.get(e.n) ?? [];
      list.push(e);
      this.byName.set(e.n, list);
    }
  }

  public lookup(rawQuery: string, normQuery: string): EraEntry | null {
    const trimmed = rawQuery.trim();
    if (!trimmed) return null;

    // 1. CE year reverse lookup (e.g. "1082年", "公元1082年", "公元前140年", "前221年")
    const ceMatch = trimmed.replace(/\s+/g, "").match(CE_YEAR_RE);
    if (ceMatch) {
      const isBce = Boolean(ceMatch[1]);
      const absYear = parseInt(ceMatch[2], 10);
      if (absYear >= 1 && absYear <= 2025) {
        // Avoid triggering on bare 1-2 digit numbers without "年" or "公元"
        const hasUnit = /[年公元前BC]/i.test(trimmed);
        if (hasUnit || absYear >= 100) {
          const year = isBce ? -absYear : absYear;
          return this.lookupByCeYear(year);
        }
      }
    }

    // 2. Sexagenary cycle lookup (e.g. "甲午", "甲午年", "壬戌", "辛亥")
    const gzMatch = normQuery.match(GANZHI_RE);
    if (gzMatch) {
      return this.lookupByGanzhi(gzMatch[1]);
    }

    // 3. Exact era name only (e.g. "熙宁", "贞观", "乾隆", "唐贞观")
    const exactEra = this.matchEraName(normQuery);
    if (exactEra) {
      return this.buildEraOnlyEntry(normQuery, exactEra);
    }

    // 4. Era name + ordinal year (e.g. "熙宁三年", "乾隆四十五年", "宋神宗熙宁三年", "唐贞观十三年")
    const eyMatch = normQuery.match(ERA_YEAR_RE);
    if (eyMatch) {
      const prefixPart = eyMatch[1];
      const ordVal = parseOrdinalYear(eyMatch[2]);
      if (ordVal !== null) {
        const matched = this.matchEraPrefix(prefixPart);
        if (matched) {
          return this.buildEraYearEntry(matched.eraKey, ordVal, matched.records);
        }
      }
    }

    return null;
  }

  private matchEraName(norm: string): RawEraRecord[] | null {
    const direct = this.byName.get(norm);
    if (direct && direct.length > 0) return direct;

    // Try stripping optional dynasty prefix like "北宋熙宁" or "唐贞观"
    const dm = norm.match(DYNASTY_PREFIX_RE);
    if (dm && norm.length > dm[1].length + 1) {
      const dyn = dm[1];
      const rest = norm.slice(dyn.length);
      const recs = this.byName.get(rest);
      if (recs && recs.length > 0) {
        const filtered = recs.filter((r) => r.d.includes(dyn) || dyn.includes(r.d));
        return filtered.length > 0 ? filtered : recs;
      }
    }
    return null;
  }

  private matchEraPrefix(prefix: string): { eraKey: string; records: RawEraRecord[] } | null {
    // Direct era name match
    const direct = this.byName.get(prefix);
    if (direct && direct.length > 0) {
      return { eraKey: prefix, records: direct };
    }
    // Check suffix of length 2..4 (handles "宋神宗熙宁", "清高宗乾隆", "唐贞观")
    for (let len = Math.min(4, prefix.length - 1); len >= 2; len--) {
      const suffix = prefix.slice(prefix.length - len);
      const recs = this.byName.get(suffix);
      if (recs && recs.length > 0) {
        const lead = prefix.slice(0, prefix.length - len);
        const filtered = recs.filter(
          (r) =>
            (r.d && (lead.includes(r.d) || r.d.includes(lead))) ||
            (r.e && lead.includes(r.e))
        );
        return { eraKey: suffix, records: filtered.length > 0 ? filtered : recs };
      }
    }
    return null;
  }

  private buildEraOnlyEntry(query: string, recs: RawEraRecord[]): EraEntry {
    const sorted = [...recs].sort((a, b) => b.w - a.w || a.s - b.s).slice(0, 6);
    const primary = sorted[0];
    const items: EraConversionItem[] = sorted.map((r) => ({
      eraName: r.n,
      tradEraName: r.nt,
      dynasty: r.d,
      emperor: r.e || undefined,
      startYear: r.s,
      endYear: r.f,
      ganzhi: yearToGanzhi(r.s),
    }));
    return {
      type: "era",
      queryKind: "era-only",
      headline: `${primary.n}（${formatHistYear(primary.s)}–${formatHistYear(primary.f)}）`,
      subheadline: [primary.d, primary.e, `共 ${diffHistYears(primary.s, primary.f) + 1} 年`].filter(Boolean).join(" · "),
      ganzhi: yearToGanzhi(primary.s),
      ceYear: primary.s,
      items,
      score: 9200,
    };
  }

  private buildEraYearEntry(eraKey: string, ordYear: number, recs: RawEraRecord[]): EraEntry {
    // Prefer eras whose actual span covers ordYear
    const scored = recs.map((r) => {
      const ce = addHistYears(r.s, ordYear - 1);
      const maxOrd = diffHistYears(r.s, r.f) + 1;
      const inRange = ordYear <= maxOrd + 1;
      return { r, ce, maxOrd, inRange };
    });
    scored.sort((a, b) => Number(b.inRange) - Number(a.inRange) || b.r.w - a.r.w || a.r.s - b.r.s);

    const top = scored.slice(0, 5);
    const primary = top[0];
    const gz = yearToGanzhi(primary.ce);

    const items: EraConversionItem[] = top.map(({ r, ce, maxOrd, inRange }) => ({
      eraName: r.n,
      tradEraName: r.nt,
      dynasty: r.d,
      emperor: r.e || undefined,
      startYear: r.s,
      endYear: r.f,
      ordinalYear: ordYear,
      ceYear: ce,
      ganzhi: yearToGanzhi(ce),
      note: inRange ? undefined : `该年号实存 ${maxOrd} 年（${formatHistYear(r.s)}–${formatHistYear(r.f)}）`,
    }));

    return {
      type: "era",
      queryKind: "era-year",
      headline: `${eraKey}${toChineseOrdinal(ordYear)}年 = 公元 ${formatHistYear(primary.ce)} 年（${gz}）`,
      subheadline: [primary.r.d, primary.r.e].filter(Boolean).join(" · "),
      ganzhi: gz,
      ceYear: primary.ce,
      items,
      score: 9800,
    };
  }

  private lookupByCeYear(year: number): EraEntry | null {
    const gz = yearToGanzhi(year);
    const matches = this.eras.filter((r) => r.s <= year && r.f >= year);
    matches.sort((a, b) => b.w - a.w || a.s - b.s);
    const items: EraConversionItem[] = matches.slice(0, 6).map((r) => {
      const ord = diffHistYears(r.s, year) + 1;
      return {
        eraName: r.n,
        tradEraName: r.nt,
        dynasty: r.d,
        emperor: r.e || undefined,
        startYear: r.s,
        endYear: r.f,
        ordinalYear: ord,
        ceYear: year,
        ganzhi: gz,
      };
    });

    if (items.length === 0 && (year < -221 || year > 1949)) {
      return {
        type: "era",
        queryKind: "ce-year",
        headline: `公元 ${formatHistYear(year)} 年（${gz}年）`,
        subheadline: "干支纪年换算",
        ganzhi: gz,
        ceYear: year,
        items: [],
        score: 8500,
      };
    }

    const first = items[0];
    return {
      type: "era",
      queryKind: "ce-year",
      headline: `公元 ${formatHistYear(year)} 年（${gz}）`,
      subheadline: first
        ? `${first.dynasty} ${first.emperor ?? ""} ${first.eraName}${toChineseOrdinal(first.ordinalYear ?? 1)}年`.replace(/\s+/g, " ").trim()
        : undefined,
      ganzhi: gz,
      ceYear: year,
      items,
      score: 9500,
    };
  }

  private lookupByGanzhi(gz: string): EraEntry | null {
    const idx = GANZHI_INDEX.get(gz);
    if (idx === undefined) return null;

    // Collect historical CE years matching this Ganzhi from 1911 down to 600 CE (focusing on major eras)
    const items: EraConversionItem[] = [];
    // First matching CE year <= 1911: year = 4 + 60*k + idx
    const base = 4 + idx;
    let y = base + Math.floor((1911 - base) / 60) * 60;
    while (y >= 100 && items.length < 7) {
      const candidates = this.eras
        .filter((r) => r.s <= y && r.f >= y && r.w >= 10)
        .sort((a, b) => b.w - a.w || a.s - b.s);
      if (candidates.length > 0) {
        const r = candidates[0];
        items.push({
          eraName: r.n,
          tradEraName: r.nt,
          dynasty: r.d,
          emperor: r.e || undefined,
          startYear: r.s,
          endYear: r.f,
          ordinalYear: diffHistYears(r.s, y) + 1,
          ceYear: y,
          ganzhi: gz,
        });
      }
      y -= 60;
    }

    return {
      type: "era",
      queryKind: "ganzhi",
      headline: `${gz}（六十干支第 ${idx + 1} 位）`,
      subheadline: `每 60 年一循环 · 常见历史年份对照`,
      ganzhi: gz,
      items,
      score: 7600,
    };
  }
}
