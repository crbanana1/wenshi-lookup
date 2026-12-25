#!/usr/bin/env bash
# SPDX-License-Identifier: LicenseRef-MITNC-1.1
# Copyright (c) 2026 crbanana1
# Download upstream open academic datasets for reproducible offline pack builds.

set -euo pipefail

RAW_DIR="${1:-.raw-data}"
mkdir -p "$RAW_DIR"

echo "1/3 Downloading CBDB SQLite (Harvard/PKU/Sinica)..."
curl -fSL "https://huggingface.co/datasets/cbdb/cbdb-sqlite/resolve/main/latest.zip" -o "$RAW_DIR/cbdb_latest.zip"
rm -rf "$RAW_DIR/cbdb"
unzip -qo "$RAW_DIR/cbdb_latest.zip" -d "$RAW_DIR/cbdb"

echo "2/3 Downloading CHGIS v6 / TGAZ SQLite (Harvard/Fudan via kltng/tgaz-sqlite)..."
curl -fSL "https://media.githubusercontent.com/media/kltng/tgaz-sqlite/main/tgaz.db" -o "$RAW_DIR/tgaz.db"

echo "3/3 Cloning DILA Authority Databases (Dharma Drum Institute of Liberal Arts)..."
if [ -d "$RAW_DIR/dila/.git" ]; then
  git -C "$RAW_DIR/dila" pull --ff-only --quiet
else
  git clone --depth 1 --quiet "https://github.com/DILA-edu/Authority-Databases.git" "$RAW_DIR/dila"
fi

echo "Done! All raw sources are ready in $RAW_DIR"
ls -lh "$RAW_DIR"
