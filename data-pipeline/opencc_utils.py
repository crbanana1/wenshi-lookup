# SPDX-License-Identifier: LicenseRef-MITNC-1.1
# Copyright (c) 2026 crbanana1
"""Historical-safe OpenCC helpers & deterministic FNV-1a sharding hash.

Matches the exact FNV-1a 32-bit hash and T2S normalization used by @wenshi-lookup/core
so Python-compiled offline shards and TypeScript runtime lookups agree 100%.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from opencc import OpenCC

DRY_QIAN_CONTEXT = set("旱燥枯淨净糧粮濕湿脆涸魚鱼肉果菜草柴貝贝")
CJK_CHAR_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")

_t2s = OpenCC("t2s")
_s2t = OpenCC("s2t")


def to_simp(trad: str) -> str:
    """Convert Traditional Chinese to Simplified with historical 乾 and BMP protection."""
    if not trad:
        return ""
    s = _t2s.convert(trad)
    if len(trad) == len(s):
        chars = list(s)
        changed = False
        for i, tch in enumerate(trad):
            # Preserve 乾 (qián) outside dry-meaning context (e.g., 乾隆, 乾興, 乾元)
            if tch == "乾" and chars[i] == "干":
                left = trad[i - 1] if i > 0 else ""
                right = trad[i + 1] if i + 1 < len(trad) else ""
                if left not in DRY_QIAN_CONTEXT and right not in DRY_QIAN_CONTEXT:
                    chars[i] = "乾"
                    changed = True
            # Prevent BMP Traditional characters (e.g., 顗 in 智顗) from turning into Ext-B tofu
            elif ord(tch) <= 0xFFFF and ord(chars[i]) > 0xFFFF:
                chars[i] = tch
                changed = True
        if changed:
            s = "".join(chars)
    return s


def to_trad(simp: str) -> str:
    if not simp:
        return ""
    return _s2t.convert(simp)


def normalize_key(text: str) -> str:
    """Normalize a lookup key into compact Simplified CJK form (strip spaces/punctuation)."""
    s = to_simp(text.strip())
    s = re.sub(r"[\s·•・‧\-—_《》〈〉「」『』（）()\[\]【】\"'.,，。、；;：:！？!?]", "", s)
    return s


def fnv1a_32(text: str) -> int:
    """Deterministic UTF-16 code-unit FNV-1a 32-bit hash matching JS charCodeAt()."""
    h = 0x811C9DC5
    encoded = text.encode("utf-16-le")
    for i in range(0, len(encoded), 2):
        code_unit = encoded[i] | (encoded[i + 1] << 8)
        h ^= code_unit
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def shard_id(norm_key: str, num_shards: int = 64) -> int:
    return fnv1a_32(norm_key) % num_shards


def build_char_t2s_map(extra_chars: set[str] | None = None) -> dict[str, str]:
    """Build a compact single-char Traditional -> Simplified map covering BMP CJK."""
    mapping: dict[str, str] = {}
    # Scan CJK Unified Ideographs + Ext A
    for cp in list(range(0x4E00, 0x9FFF + 1)) + list(range(0x3400, 0x4DBF + 1)):
        ch = chr(cp)
        conv = to_simp(ch)
        if len(conv) == 1 and conv != ch and ord(conv) <= 0xFFFF:
            # Keep 乾 -> 乾 in historical lookup default (caller also tries 干 fallback if needed)
            if ch == "乾":
                continue
            mapping[ch] = conv
    if extra_chars:
        for ch in extra_chars:
            if len(ch) == 1 and ch != "乾":
                conv = to_simp(ch)
                if len(conv) == 1 and conv != ch and ord(conv) <= 0xFFFF:
                    mapping[ch] = conv
    return mapping


def write_json_gz(path: Path, obj: object) -> int:
    import gzip
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    path.parent.mkdir(parents=True, exist_ok=True)
    with gzip.open(path, "wb", compresslevel=9) as f:
        f.write(raw)
    return path.stat().st_size
