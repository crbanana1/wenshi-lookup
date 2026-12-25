#!/usr/bin/env python3
# SPDX-License-Identifier: LicenseRef-MITNC-1.1
# Copyright (c) 2026 crbanana1
"""Compile CBDB, CHGIS/TGAZ, Era/Ganzhi, and DILA Buddhist datasets into a
compact, 64-shard gzipped offline lookup pack for WenShi Lookup (文史划词).

Output layout:
  <out_dir>/
    meta.json           # Pack version, shard count, entry counts, source attributions
    t2s.json.gz         # Compact Traditional -> Simplified single-char table
    eras.json.gz        # Complete Chinese historical era names & emperors table
    bloom.bin           # 128 KB (1M-bit, k=3) Bloom filter of all indexed keys
    suggest.json.gz     # Top curated entities for instant popup autocomplete
    shards/00.json.gz .. 3f.json.gz  # 64 FNV-1a sharded lookup dictionaries
"""

from __future__ import annotations

import argparse
import datetime
import glob
import json
import math
import re
import sqlite3
import sys
import xml.etree.ElementTree as ET
from collections import defaultdict
from pathlib import Path

from opencc_utils import (
    build_char_t2s_map,
    fnv1a_32,
    normalize_key,
    shard_id,
    to_simp,
    write_json_gz,
)

NUM_SHARDS = 64
BLOOM_BITS = 1 << 20  # 1,048,576 bits = 128 KB
BLOOM_MASK = BLOOM_BITS - 1

CJK_RE = re.compile(r"^[\u3400-\u4dbf\u4e00-\u9fff]+$")
TRAILING_PAREN_RE = re.compile(r"\s*[（(\[【][^）)\]】]*[）)\]】]\s*$")
VOL_SUFFIX_RE = re.compile(r"[:：]?\s*[一二三四五六七八九十百千萬零〇兩两\d]*\s*卷.*$")
BAD_SUBSTRS = ("未詳", "未知", "某", "不詳", "待考", "無名", "缺失", "失名", "佚名", "詳址")
BAD_CATALOG_RE = re.compile(
    r"(徵稿啟事|編輯說明|凡例|序言|目錄|勘誤|附錄|前言|後記|出版說明|校勘記|索引|第[一二三四五六七八九十百\d]+[輯冊册部]|補編|總目)"
)
STUDIO_SUFFIXES = ("堂", "齋", "斋", "軒", "轩", "閣", "阁", "樓", "楼", "館", "馆", "庵", "菴", "亭", "園", "园", "室", "居", "莊", "庄", "廬", "庐", "草堂", "書院", "书院")

TEI_NS = "{http://www.tei-c.org/ns/1.0}"
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"
XML_ID = "{http://www.w3.org/XML/1998/namespace}id"

ALT_LABEL_MAP = {
    3: "别名",
    4: "字",
    5: "号",
    6: "谥",
    8: "封爵",
    11: "赐号",
    14: "庙号",
    15: "尊号",
    19: "法号",
    20: "道号",
}

MAJOR_DYNASTY_WEIGHT = {
    "西汉": 10, "东汉": 10, "汉": 10, "秦": 10, "曹魏": 8, "蜀汉": 8, "东吴": 8,
    "西晋": 9, "东晋": 9, "隋": 10, "唐": 12, "北宋": 12, "南宋": 12, "宋": 12,
    "辽": 8, "金": 8, "西夏": 7, "元": 11, "明": 12, "清": 12, "民国": 9,
}

CANON_NAMES = {
    "T": "大正藏",
    "X": "卍续藏",
    "J": "嘉兴藏",
    "A": "赵城金藏",
    "C": "中华藏",
    "D": "国图善本",
    "F": "房山石经",
    "G": "佛教大藏经",
    "GA": "中国佛寺史志汇刊",
    "GB": "中国佛寺志丛刊",
    "I": "北朝佛教石刻",
    "K": "高丽藏",
    "L": "乾隆大藏经",
    "LC": "吕澂佛学论著",
    "M": "卍正藏",
    "N": "南传大藏经",
    "P": "永乐北藏",
    "Q": "碛砂藏",
    "S": "宋藏遗珍",
    "U": "洪武南藏",
    "W": "藏外佛教文献",
    "Y": "印顺法师佛学著作集",
    "ZS": "正史佛教资料类编",
    "ZW": "藏外佛教文献",
}


def clean_cjk(s: str | None) -> str:
    if not s:
        return ""
    s = s.strip()
    if s.startswith("[") and s.endswith("]") and "[" not in s[1:-1]:
        s = s[1:-1].strip()
    return s


def is_valid_key(k: str, min_len: int = 2, max_len: int = 12) -> bool:
    if not k or not (min_len <= len(k) <= max_len):
        return False
    if k.endswith("氏") or any(b in k for b in BAD_SUBSTRS):
        return False
    return bool(CJK_RE.match(k))


def jdn_to_year(jdn: int) -> int:
    """Convert Julian Day Number to astronomical/historical year (no year 0: -1 = 1 BCE)."""
    # Proleptic Julian calendar before Gregorian reform (JDN 2299161 = 1582-10-15)
    if jdn < 2299161:
        b = 0
        c = jdn + 32082
    else:
        a = int((jdn + 32044) * 4 + 3) // 146097
        b = a
        c = jdn + 32044 - (a * 146097) // 4
    d = (4 * c + 3) // 1461
    e = c - (1461 * d) // 4
    m = (5 * e + 2) // 153
    year = b * 100 + d - 4800 + (m // 10)
    # Astronomical year 0 is historical 1 BCE
    return year - 1 if year <= 0 else year


def parse_mysql_values(sql: str, table: str) -> list[tuple]:
    """Lightweight parser for mysqldump INSERT INTO `table` VALUES (...),(...);"""
    rows: list[tuple] = []
    prefix = f"INSERT INTO `{table}` VALUES "
    for line in sql.splitlines():
        if not line.startswith(prefix):
            continue
        body = line[len(prefix):].rstrip(";")
        i = 0
        n = len(body)
        while i < n:
            if body[i] != "(":
                i += 1
                continue
            i += 1
            vals = []
            while i < n:
                if body[i] == "'":
                    i += 1
                    buf = []
                    while i < n:
                        ch = body[i]
                        if ch == "\\" and i + 1 < n:
                            buf.append(body[i + 1])
                            i += 2
                        elif ch == "'":
                            i += 1
                            break
                        else:
                            buf.append(ch)
                            i += 1
                    vals.append("".join(buf))
                else:
                    j = i
                    while j < n and body[j] not in ",)":
                        j += 1
                    tok = body[i:j].strip()
                    if tok == "NULL":
                        vals.append(None)
                    else:
                        try:
                            vals.append(int(tok))
                        except ValueError:
                            vals.append(tok)
                    i = j
                if i < n and body[i] == ",":
                    i += 1
                elif i < n and body[i] == ")":
                    i += 1
                    break
            rows.append(tuple(vals))
    return rows


# ---------------------------------------------------------------------------
# 1. Era names (CBDB NIAN_HAO + DILA authority_time_chinese)
# ---------------------------------------------------------------------------
def build_eras(cbdb_conn: sqlite3.Connection, dila_dir: Path) -> list[dict]:
    print("[1/4] Building Chinese historical era names (CBDB + DILA authority_time)...")
    sql_path = dila_dir / "authority_time/SQL/authority_time_chinese.sql"
    dila_eras: list[dict] = []

    if sql_path.exists():
        sql = sql_path.read_text(encoding="utf-8", errors="ignore")
        dyn_names: dict[int, str] = {}
        for did, name, rank, lang in parse_mysql_values(sql, "t_dynasty_names"):
            if lang == 1 and (did not in dyn_names or rank == 0):
                dyn_names[did] = name

        emp_dyn: dict[int, int] = {}
        for eid, did in parse_mysql_values(sql, "t_emperor"):
            emp_dyn[eid] = did

        emp_names: dict[int, str] = {}
        for eid, name, rank, lang in parse_mysql_values(sql, "t_emperor_names"):
            if lang == 1 and (eid not in emp_names or rank == 0):
                emp_names[eid] = name

        era_emp: dict[int, int] = {}
        for era_id, eid in parse_mysql_values(sql, "t_era"):
            era_emp[era_id] = eid

        era_names: dict[int, str] = {}
        for era_id, name, rank, lang in parse_mysql_values(sql, "t_era_names"):
            if lang == 1 and (era_id not in era_names or rank == 0):
                era_names[era_id] = name

        # Compute start/end CE year per era_id from t_month JDN
        era_bounds: dict[int, list[int]] = {}  # era_id -> [min_ord_year, min_jdn, max_ord_year, max_jdn]
        for row in parse_mysql_values(sql, "t_month"):
            # (id, year, month, month_name, leap_month, era_id, first, last, ganzhi, ...)
            if len(row) < 8:
                continue
            ord_yr, era_id, j_first, j_last = row[1], row[5], row[6], row[7]
            if not isinstance(era_id, int) or not isinstance(j_first, int):
                continue
            b = era_bounds.get(era_id)
            if b is None:
                era_bounds[era_id] = [ord_yr, j_first, ord_yr, j_last]
            else:
                if ord_yr < b[0] or (ord_yr == b[0] and j_first < b[1]):
                    b[0] = ord_yr
                    b[1] = j_first
                if ord_yr > b[2] or (ord_yr == b[2] and j_last > b[3]):
                    b[2] = ord_yr
                    b[3] = j_last

        for era_id, (min_ord, min_jdn, max_ord, max_jdn) in era_bounds.items():
            raw_era = (era_names.get(era_id) or "").strip()
            if not raw_era or len(raw_era) < 2 or len(raw_era) > 6:
                continue
            if any(x in raw_era for x in ("未詳", "無年號", "无年号", "缺")):
                continue
            eid = era_emp.get(era_id)
            did = emp_dyn.get(eid) if eid else None
            dyn_t = dyn_names.get(did, "")
            emp_t = emp_names.get(eid, "")
            # Midpoint of first month + 150 days avoids lunar-new-year Jan/Feb drift into previous CE year
            start_yr = jdn_to_year(min_jdn + 150)
            end_yr = jdn_to_year(max_jdn - 30)
            if end_yr < start_yr:
                end_yr = start_yr
            # Only keep standard eras starting at year 1 (or record offset if continuing e.g. 后元)
            if min_ord > 1:
                start_yr = start_yr - (min_ord - 1)
            era_s = to_simp(raw_era)
            dyn_s = to_simp(dyn_t)
            emp_s = to_simp(emp_t)
            if not is_valid_key(era_s, 2, 6):
                continue
            rec = {
                "n": era_s,
                "d": dyn_s,
                "e": emp_s,
                "s": start_yr,
                "f": end_yr,
                "w": MAJOR_DYNASTY_WEIGHT.get(dyn_s, 4) + (2 if (end_yr - start_yr) >= 5 else 0),
            }
            if raw_era != era_s:
                rec["nt"] = raw_era
            dila_eras.append(rec)

    # Deduplicate and supplement with CBDB NIAN_HAO
    seen: dict[tuple[str, int], dict] = {}
    for rec in dila_eras:
        # Bucket by (era_simp, start_yr // 3) to merge ±1 yr calendar boundary discrepancies
        key = (rec["n"], round(rec["s"] / 2))
        prev = seen.get(key)
        if prev is None or (rec["e"] and not prev["e"]):
            seen[key] = rec

    cur = cbdb_conn.cursor()
    for dyn_t, nh_t, sy, ey in cur.execute("""
        SELECT c_dynasty_chn, c_nianhao_chn, c_firstyear, c_lastyear
        FROM NIAN_HAO
        WHERE c_nianhao_chn IS NOT NULL AND c_firstyear IS NOT NULL
    """):
        nh_t = nh_t.strip()
        nh_s = to_simp(nh_t)
        dyn_s = to_simp((dyn_t or "").strip())
        if not is_valid_key(nh_s, 2, 6):
            continue
        sy = int(sy)
        ey = int(ey) if ey is not None else sy
        if ey < sy:
            ey = sy
        # Check if already covered within ±2 years by DILA
        matched = False
        for (_, _), existing in seen.items():
            if existing["n"] == nh_s and abs(existing["s"] - sy) <= 2:
                # Prefer CBDB exact start/end year if DILA lacked emperor or had wider drift
                if not existing["d"] and dyn_s:
                    existing["d"] = dyn_s
                matched = True
                break
        if not matched:
            rec = {
                "n": nh_s,
                "d": dyn_s,
                "e": "",
                "s": sy,
                "f": ey,
                "w": MAJOR_DYNASTY_WEIGHT.get(dyn_s, 4) + (2 if (ey - sy) >= 5 else 0),
            }
            if nh_t != nh_s:
                rec["nt"] = nh_t
            seen[(nh_s, round(sy / 2))] = rec

    eras = sorted(seen.values(), key=lambda r: (-r["w"], r["s"]))
    print(f"   Compiled {len(eras)} historical era entries.")
    return eras


# ---------------------------------------------------------------------------
# 2. CBDB Persons
# ---------------------------------------------------------------------------
def extract_cbdb_persons(conn: sqlite3.Connection, max_persons: int = 75000):
    print("[2/4] Extracting CBDB historical persons...")
    cur = conn.cursor()

    dyn_map: dict[int, str] = {}
    for cid, chn in cur.execute("SELECT c_dy, c_dynasty_chn FROM DYNASTIES WHERE c_dynasty_chn IS NOT NULL"):
        s = to_simp(chn.strip())
        if s and s != "未详":
            dyn_map[cid] = s

    addr_map: dict[int, str] = {}
    for aid, chn in cur.execute("SELECT c_addr_id, c_name_chn FROM ADDR_CODES WHERE c_name_chn IS NOT NULL"):
        s = to_simp(chn.strip())
        if s and not any(b in s for b in BAD_SUBSTRS):
            addr_map[aid] = s

    auth_ids = [
        r[0] for r in cur.execute("""
            SELECT c_textid FROM TEXT_CODES
            WHERE c_title_chn LIKE '%中文維基百科%'
               OR c_title_chn LIKE '%人名權威資料%'
               OR c_title_chn LIKE '%中國哲學書電子化計劃%'
        """)
    ]
    auth_sql = ",".join(str(x) for x in auth_ids) if auth_ids else "-1"

    person_query = f"""
    WITH
      src AS (SELECT c_personid, COUNT(*) n FROM BIOG_SOURCE_DATA GROUP BY c_personid),
      auth AS (SELECT DISTINCT c_personid, 1 has_auth FROM BIOG_SOURCE_DATA WHERE c_textid IN ({auth_sql})),
      off AS (SELECT c_personid, COUNT(*) n FROM POSTED_TO_OFFICE_DATA GROUP BY c_personid),
      txt AS (SELECT c_personid, COUNT(*) n FROM BIOG_TEXT_DATA GROUP BY c_personid),
      ass AS (SELECT c_personid, COUNT(*) n FROM ASSOC_DATA GROUP BY c_personid),
      kin AS (SELECT c_personid, COUNT(*) n FROM KIN_DATA GROUP BY c_personid),
      ent AS (SELECT c_personid, COUNT(*) n FROM ENTRY_DATA GROUP BY c_personid),
      alt AS (SELECT c_personid, COUNT(*) n FROM ALTNAME_DATA GROUP BY c_personid)
    SELECT
      b.c_personid, b.c_name_chn, b.c_name, b.c_surname_chn,
      b.c_dy, b.c_birthyear, b.c_deathyear, b.c_index_year, b.c_index_addr_id,
      COALESCE(src.n, 0), COALESCE(auth.has_auth, 0), COALESCE(off.n, 0),
      COALESCE(txt.n, 0), COALESCE(ass.n, 0), COALESCE(kin.n, 0),
      COALESCE(ent.n, 0), COALESCE(alt.n, 0)
    FROM BIOG_MAIN b
    LEFT JOIN src ON b.c_personid = src.c_personid
    LEFT JOIN auth ON b.c_personid = auth.c_personid
    LEFT JOIN off ON b.c_personid = off.c_personid
    LEFT JOIN txt ON b.c_personid = txt.c_personid
    LEFT JOIN ass ON b.c_personid = ass.c_personid
    LEFT JOIN kin ON b.c_personid = kin.c_personid
    LEFT JOIN ent ON b.c_personid = ent.c_personid
    LEFT JOIN alt ON b.c_personid = alt.c_personid
    WHERE b.c_personid > 0 AND b.c_name_chn IS NOT NULL
    """

    candidates = []
    id_to_name_simp: dict[int, str] = {}

    for row in cur.execute(person_query):
        (
            pid, name_t, name_py, sur_t, dy_id, by, ey, iy, addr_id,
            n_src, has_auth, n_off, n_txt, n_ass, n_kin, n_ent, n_alt
        ) = row
        raw = name_t.strip()
        # Handle e.g. 武曌(武則天)
        paren_alt = None
        m = re.match(r"^([\u3400-\u4dbf\u4e00-\u9fff]{2,6})[（(]([\u3400-\u4dbf\u4e00-\u9fff]{2,6})[）)]$", raw)
        if m:
            raw = m.group(1)
            paren_alt = m.group(2)
        name_s = to_simp(raw)
        if not is_valid_key(name_s, 2, 6):
            continue
        id_to_name_simp[pid] = name_s

        rich = (
            n_src * 2.0
            + has_auth * 14.0
            + n_off * 2.0
            + n_txt * 5.0
            + min(n_ass, 100) * 1.0
            + min(n_kin, 40) * 1.0
            + n_ent * 2.0
            + n_alt * 2.0
            + (2.0 if (by and by != 0) else 0.0)
            + (2.0 if (ey and ey != 0) else 0.0)
        )
        if not (rich >= 12.0 or n_txt >= 1 or has_auth == 1):
            continue
        candidates.append((rich, pid, raw, name_s, (name_py or "").strip(), (sur_t or "").strip(), dy_id, by, ey, iy, addr_id, paren_alt))

    candidates.sort(key=lambda x: -x[0])
    selected = candidates[:max_persons]
    sel_ids = {x[1] for x in selected}
    print(f"   Selected top {len(selected)} persons (from {len(candidates)} curated candidates).")

    # Fetch aliases, offices, works, key relations ONLY for selected IDs
    print("   Loading aliases, offices, works, and relations for selected persons...")
    altnames: dict[int, list[tuple[int, str, str]]] = defaultdict(list)  # pid -> [(tcode, label_text, raw_alt_t)]
    for pid, tcode, alt_chn in cur.execute("""
        SELECT c_personid, c_alt_name_type_code, c_alt_name_chn
        FROM ALTNAME_DATA
        WHERE c_alt_name_type_code IN (3, 4, 5, 6, 8, 11, 14, 15, 19, 20)
          AND c_alt_name_chn IS NOT NULL
    """):
        if pid not in sel_ids:
            continue
        a_t = clean_cjk(alt_chn)
        a_s = to_simp(a_t)
        if not is_valid_key(a_s, 1, 6):
            continue
        lbl = ALT_LABEL_MAP.get(tcode, "")
        altnames[pid].append((tcode, f"{lbl}{a_s}" if lbl else a_s, a_t))

    # Offices: rank by frequency / earliest distinct offices
    office_name_map: dict[int, str] = {}
    for oid, chn in cur.execute("SELECT c_office_id, c_office_chn FROM OFFICE_CODES WHERE c_office_chn IS NOT NULL"):
        o = TRAILING_PAREN_RE.sub("", clean_cjk(chn)).strip()
        o_s = to_simp(o)
        if is_valid_key(o_s, 2, 10):
            office_name_map[oid] = o_s

    offices: dict[int, list[str]] = defaultdict(list)
    seen_off: dict[int, set[str]] = defaultdict(set)
    for pid, oid in cur.execute("""
        SELECT c_personid, c_office_id
        FROM POSTED_TO_OFFICE_DATA
        WHERE c_office_id > 0
        ORDER BY c_personid, COALESCE(c_firstyear, 9999) DESC
    """):
        if pid not in sel_ids or len(offices[pid]) >= 4:
            continue
        oname = office_name_map.get(oid)
        if oname and oname not in seen_off[pid]:
            seen_off[pid].add(oname)
            offices[pid].append(oname)

    # Works (TEXT_CODES)
    text_name_map: dict[int, str] = {}
    for tid, chn in cur.execute("SELECT c_textid, c_title_chn FROM TEXT_CODES WHERE c_title_chn IS NOT NULL"):
        t = VOL_SUFFIX_RE.sub("", clean_cjk(chn)).strip()
        t = TRAILING_PAREN_RE.sub("", t).strip()
        t_s = to_simp(t)
        if is_valid_key(t_s, 2, 14):
            text_name_map[tid] = t_s

    works: dict[int, list[str]] = defaultdict(list)
    seen_wk: dict[int, set[str]] = defaultdict(set)
    for pid, tid in cur.execute("SELECT c_personid, c_textid FROM BIOG_TEXT_DATA WHERE c_textid > 0"):
        if pid not in sel_ids or len(works[pid]) >= 4:
            continue
        tname = text_name_map.get(tid)
        if tname and tname not in seen_wk[pid]:
            seen_wk[pid].add(tname)
            works[pid].append(tname)

    # Key Kinship & Social Relations (prioritize famous counterparts)
    person_rich = {x[1]: x[0] for x in selected}
    kin_code_map: dict[int, str] = {}
    for kc, chn in cur.execute("SELECT c_kincode, c_kinrel_chn FROM KINSHIP_CODES WHERE c_kinrel_chn IS NOT NULL"):
        s = to_simp(chn.strip())
        if s and len(s) <= 4:
            kin_code_map[kc] = s

    # Map concise kinship labels
    SHORT_KIN = {"父": "父", "母": "母", "子": "子", "長子": "长子", "次子": "次子", "兄": "兄", "弟": "弟", "妻": "妻", "夫": "夫", "祖父": "祖父", "孫": "孙", "女": "女", "師": "师"}
    rels_cand: dict[int, list[tuple[float, str]]] = defaultdict(list)
    for pid, kid, kc in cur.execute("SELECT c_personid, c_kin_id, c_kin_code FROM KIN_DATA"):
        if pid not in sel_ids:
            continue
        kname = id_to_name_simp.get(kid)
        krel = kin_code_map.get(kc)
        if not kname or not krel:
            continue
        if krel not in ("父", "母", "子", "长子", "兄", "弟", "妻", "夫", "祖父", "孙", "女"):
            continue
        score = person_rich.get(kid, 1.0) + (20.0 if krel in ("父", "兄", "弟", "子") else 5.0)
        rels_cand[pid].append((score, f"{krel}·{kname}"))

    assoc_code_map: dict[int, str] = {}
    for ac, chn in cur.execute("SELECT c_assoc_code, c_assoc_desc_chn FROM ASSOC_CODES WHERE c_assoc_desc_chn IS NOT NULL"):
        s = to_simp(chn.strip())
        if s:
            if "師" in chn or "师" in s:
                assoc_code_map[ac] = "师友"
            elif "友" in s or "交" in s or "贈" in chn or "赠" in s or "唱和" in s:
                assoc_code_map[ac] = "交游"
            elif "薦" in chn or "荐" in s or "舉" in chn:
                assoc_code_map[ac] = "举荐"

    for pid, aid, ac in cur.execute("SELECT c_personid, c_assoc_id, c_assoc_code FROM ASSOC_DATA"):
        if pid not in sel_ids:
            continue
        if aid not in person_rich:
            continue
        aname = id_to_name_simp.get(aid)
        arel = assoc_code_map.get(ac)
        if aname and arel and aname != id_to_name_simp.get(pid):
            rels_cand[pid].append((person_rich[aid] * 0.8, f"{arel}·{aname}"))

    # Build final person entries and index keys
    records: list[tuple[list[str], dict, int]] = []  # (index_keys, entry_dict, score)
    for rich, pid, name_t, name_s, name_py, sur_t, dy_id, by, ey, iy, addr_id, paren_alt in selected:
        dy = dyn_map.get(dy_id, "")
        pl = addr_map.get(addr_id, "")
        # Deduplicate aliases (order: 字, 号, 谥, 庙号, 封爵, 别名)
        alt_priority = {4: 0, 5: 1, 6: 2, 14: 3, 8: 4, 19: 5, 20: 6, 3: 7, 11: 8, 15: 9}
        raw_alts = sorted(altnames.get(pid, []), key=lambda x: alt_priority.get(x[0], 99))
        disp_alts: list[str] = []
        seen_a: set[str] = set()
        index_keys: list[str] = [name_s]

        if paren_alt:
            ps = to_simp(paren_alt)
            if is_valid_key(ps, 2, 6):
                index_keys.append(ps)
                disp_alts.append(f"亦称{ps}")
                seen_a.add(ps)

        sur_s = to_simp(sur_t) if sur_t else ""
        for tcode, lbl_str, alt_t in raw_alts:
            alt_s = to_simp(alt_t)
            if alt_s not in seen_a and len(disp_alts) < 5:
                seen_a.add(alt_s)
                disp_alts.append(lbl_str)
            # Index notable aliases & synthesized 姓+字/号
            if is_valid_key(alt_s, 2, 6):
                if (tcode in (3, 5, 8, 11, 14, 15, 19, 20) and rich >= 22) or (tcode in (4, 6) and rich >= 60):
                    if alt_s not in index_keys:
                        index_keys.append(alt_s)
                if tcode in (4, 5) and rich >= 26 and sur_s and 1 <= len(sur_s) <= 2:
                    if len(alt_s) == 2 and not alt_s.startswith(sur_s) and not alt_s.endswith(STUDIO_SUFFIXES):
                        combo = sur_s + alt_s
                        if combo not in index_keys:
                            index_keys.append(combo)
                    elif tcode == 5 and rich >= 75 and len(sur_s) == 1 and len(alt_s) == 4 and alt_s.endswith(("居士", "先生", "道人", "山人", "散人")):
                        stem = alt_s[:2]
                        if not stem.startswith(sur_s) and not stem.endswith(STUDIO_SUFFIXES):
                            combo = sur_s + stem
                            if combo not in index_keys:
                                index_keys.append(combo)

        # Deduplicate top 4 relations
        top_rels: list[str] = []
        seen_rn: set[str] = set()
        for _, rstr in sorted(rels_cand.get(pid, []), key=lambda x: -x[0]):
            target_n = rstr.split("·", 1)[1]
            if target_n not in seen_rn:
                seen_rn.add(target_n)
                top_rels.append(rstr)
                if len(top_rels) >= 4:
                    break

        score = int(round(min(9999, rich * 10)))
        entry: dict = {
            "t": "p",
            "id": pid,
            "n": name_s,
            "sc": score,
        }
        if name_t != name_s:
            entry["nt"] = name_t
        if name_py:
            entry["py"] = name_py
        if dy:
            entry["dy"] = dy
        if by and by != 0:
            entry["by"] = int(by)
        if ey and ey != 0:
            entry["ey"] = int(ey)
        if (not by or by == 0) and (not ey or ey == 0) and iy and iy != 0:
            entry["iy"] = int(iy)
        if pl:
            entry["pl"] = pl
        if disp_alts:
            entry["al"] = disp_alts
        if offices.get(pid):
            entry["of"] = offices[pid]
        if works.get(pid):
            entry["wk"] = works[pid]
        if top_rels:
            entry["rl"] = top_rels

        records.append((index_keys, entry, score))

    return records


# ---------------------------------------------------------------------------
# 3. CHGIS / TGAZ Historical Places
# ---------------------------------------------------------------------------
def extract_chgis_places(tgaz_path: Path, max_entries: int = 45000):
    print("[3/4] Extracting CHGIS / TGAZ historical places...")
    conn = sqlite3.connect(tgaz_path)
    cur = conn.cursor()

    child_cnt = dict(cur.execute("SELECT parent_id, COUNT(*) FROM part_of GROUP BY parent_id").fetchall())
    prec_cnt = dict(cur.execute("SELECT placename_id, COUNT(*) FROM prec_by GROUP BY placename_id").fetchall())
    present_map = dict(cur.execute("SELECT placename_id, text_value FROM present_loc WHERE text_value IS NOT NULL AND text_value != ''").fetchall())
    import html as html_lib
    html_tag_re = re.compile(r"<[^>]+>")
    snote_map: dict[int, str] = {}
    for sid, txt in cur.execute("SELECT id, full_text FROM snote WHERE full_text IS NOT NULL AND full_text != ''"):
        clean = html_tag_re.sub(" ", txt)
        clean = html_lib.unescape(clean)
        clean = re.sub(r"\s+", " ", clean).strip()
        if not clean:
            continue
        if len(clean) > 120:
            clean = clean[:118].rstrip("，,；; ") + "…"
        snote_map[sid] = clean

    # Collect spelling trad/simp
    spellings: dict[int, dict[int, str]] = defaultdict(dict)
    for pid, sid, wf in cur.execute("SELECT placename_id, script_id, written_form FROM spelling WHERE script_id IN (1, 2) AND written_form IS NOT NULL"):
        if sid not in spellings[pid]:
            wf = TRAILING_PAREN_RE.sub("", wf.strip()).strip()
            if wf:
                spellings[pid][sid] = wf

    raw_places = []
    for row in cur.execute("""
        SELECT m.id, m.sys_id, m.data_src, m.name, m.ftype_vn, m.beg_yr, m.end_yr,
               m.parent_vn, m.x_coord, m.y_coord, p.snote_id
        FROM mv_pn_srch m
        LEFT JOIN placename p ON m.id = p.id
        WHERE m.name IS NOT NULL
    """):
        pid, sys_id, data_src, name, ftype, by, ey, parent_vn, xc, yc, snote_id = row
        raw_n = TRAILING_PAREN_RE.sub("", name.strip()).strip()
        sp = spellings.get(pid, {})
        name_t = sp.get(1, raw_n)
        name_s = to_simp(sp.get(2, raw_n))
        if not is_valid_key(name_s, 2, 8):
            continue

        # Clean years (9999 means still existing at 1911)
        by_v = int(by) if (by is not None and -2500 <= by <= 2000 and by != 0) else None
        ey_v = int(ey) if (ey is not None and -2500 <= ey <= 2000 and ey != 0) else (1911 if ey == 9999 else None)
        span = (ey_v - by_v) if (by_v is not None and ey_v is not None and ey_v >= by_v) else 0

        now_loc = to_simp((present_map.get(pid) or "").strip())
        parent_s = to_simp((parent_vn or "").strip())
        ftype_s = to_simp((ftype or "").strip())
        note_s = to_simp(snote_map.get(snote_id, "")) if snote_id else ""

        xy = None
        try:
            fx, fy = float(xc), float(yc)
            if 65.0 <= fx <= 145.0 and 15.0 <= fy <= 56.0:
                xy = [round(fx, 4), round(fy, 4)]
        except (TypeError, ValueError):
            pass

        rels = child_cnt.get(pid, 0) + prec_cnt.get(pid, 0) * 2
        tier_boost = 12 if ftype_s in ("行省", "省", "府", "郡", "州", "道", "路", "国", "都护府") else (5 if ftype_s in ("县", "军", "卫", "关", "厅") else 1)
        sc = (
            10
            + min(rels * 3, 150)
            + min(span // 20, 60)
            + tier_boost
            + (12 if now_loc else 0)
            + (8 if note_s else 0)
            + (5 if data_src == "CHGIS" else 0)
        )

        # Skip ultra-sparse duplicates with no now_loc, no parent, no note, no span
        if not now_loc and not parent_s and not note_s and span == 0 and rels == 0:
            continue

        raw_places.append((sc, sys_id, name_s, name_t, ftype_s, by_v, ey_v, parent_s, now_loc, xy, note_s))

    conn.close()

    # Group by (name_s, now_loc, by_v, ey_v) to remove exact duplicates
    raw_places.sort(key=lambda x: -x[0])
    dedup_seen: set[tuple] = set()
    by_name_count: dict[str, int] = defaultdict(int)
    records: list[tuple[list[str], dict, int]] = []

    for sc, sys_id, name_s, name_t, ftype_s, by_v, ey_v, parent_s, now_loc, xy, note_s in raw_places:
        if len(records) >= max_entries:
            break
        dk = (name_s, now_loc, by_v, ey_v, parent_s)
        if dk in dedup_seen:
            continue
        # Cap identical placename timeline entries to top 5 most significant historical periods
        if by_name_count[name_s] >= 5:
            continue
        dedup_seen.add(dk)
        by_name_count[name_s] += 1

        entry: dict = {
            "t": "g",
            "id": sys_id,
            "n": name_s,
            "sc": int(sc * 10),
        }
        if name_t != name_s and is_valid_key(name_t, 2, 8):
            entry["nt"] = name_t
        if ftype_s:
            entry["ft"] = ftype_s
        if by_v is not None:
            entry["by"] = by_v
        if ey_v is not None:
            entry["ey"] = ey_v
        if parent_s:
            entry["pr"] = parent_s
        if now_loc:
            entry["now"] = now_loc
        if xy:
            entry["xy"] = xy
        if note_s:
            entry["desc"] = note_s

        keys = [name_s]
        # Index bare stem for 3-char 郡/府/州/县/国 (e.g. 会稽郡 -> 会稽, 临安府 -> 临安)
        if len(name_s) >= 3 and name_s[-1] in ("郡", "府", "州", "县", "国") and sc >= 32:
            stem = name_s[:-1]
            if len(stem) >= 2 and stem not in keys:
                keys.append(stem)

        records.append((keys, entry, int(sc * 10)))

    print(f"   Selected {len(records)} CHGIS historical place entries.")
    return records


# ---------------------------------------------------------------------------
# 4. DILA Buddhist Authority Databases
# ---------------------------------------------------------------------------
def parse_tei_year(el: ET.Element | None) -> int | None:
    if el is None:
        return None
    txt = "".join(el.itertext())
    m = re.search(r"([+-]?\d{3,4})", txt)
    if m:
        y = int(m.group(1))
        if -1000 <= y <= 2025:
            return y
    return None


def extract_dila_buddhist(dila_dir: Path, max_persons: int = 12000, max_places: int = 8000, max_sutras: int = 15000):
    print("[4/4] Extracting DILA Buddhist Studies Authority entries...")
    records: list[tuple[list[str], dict, int]] = []

    # 4a. Buddhist Persons
    p_cands = []
    person_xml = dila_dir / "authority_person/Buddhist_Studies_Person_Authority.xml"
    for _, el in ET.iterparse(person_xml, events=("end",)):
        if el.tag != f"{TEI_NS}person":
            continue
        aid = el.attrib.get(XML_ID, "")
        bibls = len(el.findall(f".//{TEI_NS}bibl"))
        concise = ""
        is_monk = False
        for note in el.findall(f"{TEI_NS}note"):
            nt = note.attrib.get("type", "")
            val = re.sub(r"\s+", " ", "".join(note.itertext()).strip())
            if nt == "concise" and val:
                concise = val
            elif nt == "monk" and val == "是":
                is_monk = True

        main_zh = ""
        sa_name = ""
        alts_zh: list[str] = []
        for pn in el.findall(f"{TEI_NS}persName"):
            lang = pn.attrib.get(XML_LANG, "")
            txt = TRAILING_PAREN_RE.sub("", "".join(pn.itertext()).strip()).strip()
            if not txt:
                continue
            if lang.startswith(("san", "pli")) and not sa_name:
                sa_name = txt[:60]
                continue
            if lang and not lang.startswith("zho"):
                continue
            if pn.attrib.get("type") == "alternative":
                alts_zh.append(txt)
            elif not main_zh:
                main_zh = txt

        by = parse_tei_year(el.find(f"{TEI_NS}birth"))
        ey = parse_tei_year(el.find(f"{TEI_NS}death"))
        el.clear()

        if not main_zh:
            continue
        name_s = to_simp(main_zh)
        if not is_valid_key(name_s, 2, 8):
            continue

        rich = bibls * 3 + (12 if concise else 0) + (3 if is_monk else 0) + (4 if sa_name else 0) + min(len(alts_zh), 8)
        if rich < 4:
            continue
        p_cands.append((rich, aid, name_s, main_zh, sa_name, by, ey, alts_zh, concise))

    p_cands.sort(key=lambda x: -x[0])
    for rich, aid, name_s, name_t, sa_name, by, ey, alts_zh, concise in p_cands[:max_persons]:
        desc = to_simp(concise)
        if len(desc) > 120:
            desc = desc[:118].rstrip("，,；; ") + "…"
        alts_s = []
        keys = [name_s]
        for a in alts_zh:
            a_s = to_simp(a)
            if is_valid_key(a_s, 2, 6) and a_s != name_s and a_s not in alts_s:
                alts_s.append(a_s)
                if rich >= 14 and len(a_s) >= 2 and a_s not in keys and len(keys) < 5:
                    keys.append(a_s)
            if len(alts_s) >= 4:
                break

        sc = int(min(8000, rich * 12))
        entry: dict = {"t": "b", "k": "person", "id": aid, "n": name_s, "sc": sc}
        if name_t != name_s:
            entry["nt"] = name_t
        if sa_name:
            entry["sa"] = sa_name
        if by is not None:
            entry["by"] = by
        if ey is not None:
            entry["ey"] = ey
        if alts_s:
            entry["al"] = alts_s
        if desc:
            entry["desc"] = desc
        records.append((keys, entry, sc))
    print(f"   DILA persons: {min(len(p_cands), max_persons)}")

    # 4b. Buddhist Places & Monasteries
    pl_cands = []
    place_xml = dila_dir / "authority_place/Buddhist_Studies_Place_Authority.xml"
    for _, el in ET.iterparse(place_xml, events=("end",)):
        if el.tag != f"{TEI_NS}place":
            continue
        aid = el.attrib.get(XML_ID, "")
        main_zh = ""
        alts_zh: list[str] = []
        for pn in el.findall(f"{TEI_NS}placeName"):
            lang = pn.attrib.get(XML_LANG, "")
            if lang and not lang.startswith("zho"):
                continue
            txt = TRAILING_PAREN_RE.sub("", "".join(pn.itertext()).strip()).strip()
            if not txt:
                continue
            if not main_zh:
                main_zh = txt
            else:
                alts_zh.append(txt)

        district_el = el.find(f"{TEI_NS}district")
        district = to_simp("".join(district_el.itertext()).strip()) if district_el is not None else ""
        geo_el = el.find(f".//{TEI_NS}geo")
        xy = None
        if geo_el is not None and geo_el.text:
            parts = geo_el.text.strip().split()
            if len(parts) == 2:
                try:
                    lon, lat = float(parts[0]), float(parts[1])
                    if -180 <= lon <= 180 and -90 <= lat <= 90 and not (lon == 0 and lat == 0):
                        xy = [round(lon, 4), round(lat, 4)]
                except ValueError:
                    pass

        notes = []
        for note in el.findall(f"{TEI_NS}note"):
            nt = note.attrib.get("type", "")
            val = re.sub(r"\s+", " ", "".join(note.itertext()).strip())
            if val and nt != "category":
                notes.append(val)
        desc_raw = " ".join(notes)
        bibls = len(el.findall(f".//{TEI_NS}bibl"))
        el.clear()

        if not main_zh:
            continue
        name_s = to_simp(main_zh)
        if not is_valid_key(name_s, 2, 8):
            continue
        is_temple = name_s.endswith(("寺", "庙", "庵", "院", "塔", "山", "洞", "窟", "精舍", "道场", "兰若", "石窟", "祖庭", "禅院", "律寺"))
        if not is_temple and not desc_raw and not district:
            continue
        rich = (15 if is_temple else 3) + (12 if desc_raw else 0) + (8 if district else 0) + (4 if xy else 0) + min(bibls, 15) * 2
        pl_cands.append((rich, aid, name_s, main_zh, district, xy, desc_raw, alts_zh))

    pl_cands.sort(key=lambda x: -x[0])
    seen_pl: set[tuple[str, str]] = set()
    pl_added = 0
    for rich, aid, name_s, name_t, district, xy, desc_raw, alts_zh in pl_cands:
        if pl_added >= max_places:
            break
        if (name_s, district) in seen_pl:
            continue
        seen_pl.add((name_s, district))
        pl_added += 1
        desc = to_simp(desc_raw)
        if len(desc) > 110:
            desc = desc[:108].rstrip("，,；; ") + "…"
        sc = int(min(5000, rich * 12))
        entry: dict = {"t": "b", "k": "place", "id": aid, "n": name_s, "sc": sc}
        if name_t != name_s:
            entry["nt"] = name_t
        if district:
            entry["now"] = district.replace("-", " · ")
        if xy:
            entry["xy"] = xy
        if desc:
            entry["desc"] = desc
        records.append(([name_s], entry, sc))
    print(f"   DILA places: {pl_added}")

    # 4c. Tripitaka Catalog (大藏经经目)
    s_cands = []
    cat_dir = dila_dir / "authority_catalog/json"
    for jf in sorted(cat_dir.glob("*.json")):
        canon_code = jf.stem
        canon_name = CANON_NAMES.get(canon_code, canon_code)
        canon_boost = 30 if canon_code == "T" else (12 if canon_code in ("X", "J", "K", "Q", "A", "F", "C") else 5)
        data = json.loads(jf.read_text(encoding="utf-8"))
        if not isinstance(data, dict):
            continue
        for work_id, item in data.items():
            if not isinstance(item, dict):
                continue
            raw_title = (item.get("title") or "").strip()
            if not raw_title or BAD_CATALOG_RE.search(raw_title):
                continue
            cleaned_t = VOL_SUFFIX_RE.sub("", raw_title).strip()
            cleaned_t = TRAILING_PAREN_RE.sub("", cleaned_t).strip().strip("《》〈〉「」『』[]【】")
            name_s = to_simp(cleaned_t)
            if not is_valid_key(name_s, 2, 14):
                continue
            juans = int(item.get("juans") or 1)
            chars = int(item.get("cjk_chars") or 0)
            byline = to_simp((item.get("byline") or "").strip())
            dyn = to_simp((item.get("dynasty") or "").strip())
            cat_str = to_simp((item.get("orig_category") or item.get("category") or "").strip())
            tf = item.get("time_from")
            tt = item.get("time_to")
            score = canon_boost + min(juans, 60) * 1.5 + (8 if chars >= 10000 else 0) + (5 if byline else 0)
            s_cands.append((score, work_id, canon_name, name_s, cleaned_t, juans, byline, dyn, cat_str, tf, tt))

    s_cands.sort(key=lambda x: -x[0])
    seen_sutras: set[str] = set()
    s_added = 0
    for score, work_id, canon_name, name_s, name_t, juans, byline, dyn, cat_str, tf, tt in s_cands:
        if s_added >= max_sutras:
            break
        if name_s in seen_sutras:
            continue
        seen_sutras.add(name_s)
        s_added += 1

        parts = [f"{canon_name} {work_id}"]
        if cat_str:
            parts.append(cat_str)
        parts.append(f"{juans}卷")
        if byline:
            parts.append(byline)
        desc = " · ".join(parts)

        sc = int(min(6000, score * 15))
        entry: dict = {"t": "b", "k": "sutra", "id": work_id, "n": name_s, "sc": sc, "desc": desc}
        if name_t != name_s:
            entry["nt"] = name_t
        if dyn:
            entry["dy"] = dyn
        if isinstance(tf, int) and -600 <= tf <= 2025:
            entry["by"] = tf
        if isinstance(tt, int) and -600 <= tt <= 2025 and tt != tf:
            entry["ey"] = tt

        keys = [name_s]
        if name_s.startswith("佛说") and len(name_s) >= 5:
            short_s = name_s[2:]
            if short_s not in keys:
                keys.append(short_s)
        records.append((keys, entry, sc))
    print(f"   DILA sutras: {s_added}")

    return records


# ---------------------------------------------------------------------------
# Sharding, Bloom Filter & Packaging
# ---------------------------------------------------------------------------
def bloom_add(buf: bytearray, key: str):
    h1 = fnv1a_32(key)
    h2 = fnv1a_32(key + "\u0001")
    for k in range(3):
        bit = (h1 + k * h2) & BLOOM_MASK
        buf[bit >> 3] |= 1 << (bit & 7)


def main():
    parser = argparse.ArgumentParser(description="Compile WenShi Lookup offline data pack")
    parser.add_argument("--raw-dir", required=True, help="Directory containing cbdb/, tgaz.db, and dila/")
    parser.add_argument("--out-dir", required=True, help="Output directory (e.g. packages/extension/public/data)")
    parser.add_argument("--max-persons", type=int, default=65000, help="Max CBDB persons to bundle")
    parser.add_argument("--max-places", type=int, default=40000, help="Max CHGIS places to bundle")
    parser.add_argument("--max-dila-persons", type=int, default=10000)
    parser.add_argument("--max-dila-places", type=int, default=6000)
    parser.add_argument("--max-dila-sutras", type=int, default=12000)
    args = parser.parse_args()

    raw_dir = Path(args.raw_dir)
    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    cbdb_matches = glob.glob(str(raw_dir / "cbdb/*.sqlite3"))
    if not cbdb_matches:
        sys.exit(f"ERROR: No CBDB .sqlite3 found under {raw_dir}/cbdb/")
    cbdb_path = Path(cbdb_matches[0])
    tgaz_path = raw_dir / "tgaz.db"
    dila_dir = raw_dir / "dila"

    cbdb_conn = sqlite3.connect(cbdb_path)
    eras = build_eras(cbdb_conn, dila_dir)
    person_recs = extract_cbdb_persons(cbdb_conn, max_persons=args.max_persons)
    cbdb_conn.close()

    place_recs = extract_chgis_places(tgaz_path, max_entries=args.max_places)
    buddhist_recs = extract_dila_buddhist(
        dila_dir,
        max_persons=args.max_dila_persons,
        max_places=args.max_dila_places,
        max_sutras=args.max_dila_sutras,
    )

    # Assemble 64 shards
    print("\n[Pack] Sharding entries into 64 FNV-1a buckets + Bloom filter...")
    shards: list[dict[str, list[dict]]] = [defaultdict(list) for _ in range(NUM_SHARDS)]
    bloom = bytearray(BLOOM_BITS // 8)
    suggest_pool: list[tuple[int, str, str, str]] = []  # (score, name, type_code, subtitle)

    def add_records(recs):
        for keys, entry, score in recs:
            # Build subtitle for autocomplete
            t = entry["t"]
            if t == "p":
                parts = [entry.get("dy", "")]
                by, ey = entry.get("by"), entry.get("ey")
                if by or ey:
                    parts.append(f"{by or '?'}–{ey or '?'}")
                if entry.get("pl"):
                    parts.append(entry["pl"])
                sub = " · ".join(p for p in parts if p)
                suggest_pool.append((score, entry["n"], "p", sub))
            elif t == "g":
                parts = [entry.get("pr", ""), entry.get("now", "")]
                sub = " · ".join(p for p in parts if p)
                suggest_pool.append((score, entry["n"], "g", sub))
            elif t == "b":
                sub = entry.get("dy") or entry.get("now") or (entry.get("desc", "")[:24])
                suggest_pool.append((score, entry["n"], "b", sub))

            for raw_k in keys:
                nk = normalize_key(raw_k)
                if not nk or len(nk) < 2:
                    continue
                sid = shard_id(nk, NUM_SHARDS)
                bucket = shards[sid][nk]
                # Avoid duplicate exact same (t, id) under same key
                eid = (entry["t"], entry["id"])
                if not any((x["t"], x["id"]) == eid for x in bucket):
                    bucket.append(entry)
                bloom_add(bloom, nk)

    add_records(person_recs)
    add_records(place_recs)
    add_records(buddhist_recs)

    # Sort each key's list by score descending and cap to top 8 entries per key (keeps homonym cards snappy)
    total_keys = 0
    total_shard_bytes = 0
    shards_dir = out_dir / "shards"
    shards_dir.mkdir(parents=True, exist_ok=True)
    for sid in range(NUM_SHARDS):
        shard_obj = {}
        for nk, items in shards[sid].items():
            items.sort(key=lambda x: -x.get("sc", 0))
            shard_obj[nk] = items[:8]
        total_keys += len(shard_obj)
        sz = write_json_gz(shards_dir / f"{sid:02x}.json.gz", shard_obj)
        total_shard_bytes += sz

    # Write Bloom filter
    bloom_path = out_dir / "bloom.bin"
    bloom_path.write_bytes(bloom)

    # Write eras.json.gz
    eras_sz = write_json_gz(out_dir / "eras.json.gz", eras)

    # Write t2s.json.gz
    t2s_map = build_char_t2s_map()
    t2s_sz = write_json_gz(out_dir / "t2s.json.gz", t2s_map)

    # Write suggest.json.gz (top 20,000 deduplicated names for instant popup autocomplete)
    suggest_pool.sort(key=lambda x: -x[0])
    seen_sug: set[tuple[str, str]] = set()
    suggest_list = []
    for _, name, tcode, sub in suggest_pool:
        if (name, tcode) in seen_sug:
            continue
        seen_sug.add((name, tcode))
        suggest_list.append([name, tcode, sub])
        if len(suggest_list) >= 20000:
            break
    # Also prepend major eras into suggestions
    for e in eras[:300]:
        if (e["n"], "e") not in seen_sug:
            seen_sug.add((e["n"], "e"))
            suggest_list.append([e["n"], "e", f"{e['d']} {e['e']} ({e['s']}–{e['f']})".strip()])
    sug_sz = write_json_gz(out_dir / "suggest.json.gz", suggest_list)

    total_bytes = total_shard_bytes + bloom_path.stat().st_size + eras_sz + t2s_sz + sug_sz
    meta = {
        "packVersion": datetime.datetime.now(datetime.timezone.utc).strftime("%Y.%m.%d"),
        "numShards": NUM_SHARDS,
        "bloomBits": BLOOM_BITS,
        "counts": {
            "persons": len(person_recs),
            "places": len(place_recs),
            "buddhist": len(buddhist_recs),
            "eras": len(eras),
            "indexedKeys": total_keys,
            "suggestions": len(suggest_list),
        },
        "sizesBytes": {
            "shards": total_shard_bytes,
            "bloom": bloom_path.stat().st_size,
            "eras": eras_sz,
            "t2s": t2s_sz,
            "suggest": sug_sz,
            "total": total_bytes,
        },
        "sources": {
            "cbdb": cbdb_path.stem,
            "chgis": "CHGIS v6 / TGAZ",
            "dila": "DILA Authority Databases",
        },
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== BUILD COMPLETE ===")
    print(f"  Persons (CBDB):    {len(person_recs):,}")
    print(f"  Places (CHGIS):    {len(place_recs):,}")
    print(f"  Buddhist (DILA):   {len(buddhist_recs):,}")
    print(f"  Eras (CBDB+DILA):  {len(eras):,}")
    print(f"  Indexed keys:      {total_keys:,}")
    print(f"  Shards total:      {total_shard_bytes / 1024 / 1024:.2f} MB (avg {total_shard_bytes / NUM_SHARDS / 1024:.1f} KB/shard)")
    print(f"  Total pack size:   {total_bytes / 1024 / 1024:.2f} MB")


if __name__ == "__main__":
    main()
