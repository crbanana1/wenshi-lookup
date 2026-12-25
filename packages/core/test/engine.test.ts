// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  formatHistYear,
  parseOrdinalYear,
  WenShiEngine,
  yearToGanzhi,
  type BuddhistEntry,
  type DataProvider,
  type EraEntry,
  type PersonEntry,
  type PlaceEntry,
} from "../src/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// dist/test/engine.test.js -> ../../.. -> packages -> extension/public/data
const DATA_DIR = path.resolve(__dirname, "../../../extension/public/data");

class NodeFsDataProvider implements DataProvider {
  constructor(private readonly baseDir: string) {}
  async getBinary(relPath: string): Promise<ArrayBuffer> {
    const buf = await readFile(path.join(this.baseDir, relPath));
    return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  }
}

const engine = new WenShiEngine(new NodeFsDataProvider(DATA_DIR));

test("Calendar helpers: yearToGanzhi & parseOrdinalYear", () => {
  assert.equal(yearToGanzhi(4), "甲子");
  assert.equal(yearToGanzhi(1), "辛酉");
  assert.equal(yearToGanzhi(-1), "庚申");
  assert.equal(yearToGanzhi(1070), "庚戌");
  assert.equal(yearToGanzhi(1082), "壬戌");
  assert.equal(yearToGanzhi(1894), "甲午");
  assert.equal(formatHistYear(-140), "前140");
  assert.equal(parseOrdinalYear("元"), 1);
  assert.equal(parseOrdinalYear("三"), 3);
  assert.equal(parseOrdinalYear("四十五"), 45);
  assert.equal(parseOrdinalYear("廿三"), 23);
  assert.equal(parseOrdinalYear("13"), 13);
});

test("Pack metadata loads cleanly", async () => {
  const meta = await engine.getMeta();
  assert.equal(meta.numShards, 64);
  assert.ok(meta.counts.persons > 50000);
  assert.ok(meta.counts.places > 20000);
  assert.ok(meta.counts.buddhist > 15000);
  assert.ok(meta.counts.eras > 500);
});

test("CBDB Person lookup: Simplified, Traditional, and Alias (苏轼 / 蘇軾 / 苏东坡)", async () => {
  const r1 = await engine.lookup("苏轼");
  assert.ok(r1.entries.length > 0);
  const p1 = r1.entries.find((e): e is PersonEntry => e.type === "person");
  assert.ok(p1);
  assert.equal(p1.name, "苏轼");
  assert.equal(p1.birthYear, 1036);
  assert.equal(p1.deathYear, 1101);
  assert.ok(p1.aliases.length > 0);

  const rTrad = await engine.lookup("蘇軾");
  const pTrad = rTrad.entries.find((e): e is PersonEntry => e.type === "person");
  assert.ok(pTrad);
  assert.equal(pTrad.id, p1.id);

  const rAlias = await engine.lookup("苏东坡");
  const pAlias = rAlias.entries.find((e): e is PersonEntry => e.type === "person");
  assert.ok(pAlias);
  assert.equal(pAlias.name, "苏轼");
});

test("CHGIS Place lookup: 会稽 / 會稽郡 / 临安府", async () => {
  const r1 = await engine.lookup("會稽郡");
  const places = r1.entries.filter((e): e is PlaceEntry => e.type === "place");
  assert.ok(places.length > 0);
  assert.ok(places.some((p) => (p.presentLocation ?? "").includes("绍兴")));

  const r2 = await engine.lookup("会稽");
  assert.ok(r2.entries.some((e) => e.type === "place"));
});

test("Era & Ganzhi engine: 熙宁三年 / 乾隆四十五年 / 1082年 / 甲午", async () => {
  const r1 = await engine.lookup("熙宁三年");
  const e1 = r1.entries.find((e): e is EraEntry => e.type === "era");
  assert.ok(e1);
  assert.equal(e1.queryKind, "era-year");
  assert.equal(e1.ceYear, 1070);
  assert.equal(e1.ganzhi, "庚戌");

  const r2 = await engine.lookup("乾隆四十五年");
  const e2 = r2.entries.find((e): e is EraEntry => e.type === "era");
  assert.ok(e2);
  assert.equal(e2.ceYear, 1780);

  const r3 = await engine.lookup("公元1082年");
  const e3 = r3.entries.find((e): e is EraEntry => e.type === "era");
  assert.ok(e3);
  assert.equal(e3.ganzhi, "壬戌");
  assert.ok(e3.items.some((it) => it.eraName === "元丰" && it.ordinalYear === 5));

  const r4 = await engine.lookup("甲午");
  const e4 = r4.entries.find((e): e is EraEntry => e.type === "era");
  assert.ok(e4);
  assert.equal(e4.queryKind, "ganzhi");
  assert.ok(e4.items.some((it) => it.ceYear === 1894));
});

test("DILA Buddhist lookup: 玄奘 / 鳩摩羅什 / 妙法莲华经", async () => {
  const r1 = await engine.lookup("玄奘");
  const b1 = r1.entries.find((e): e is BuddhistEntry => e.type === "buddhist" && e.kind === "person");
  assert.ok(b1);
  assert.equal(b1.name, "玄奘");

  const r2 = await engine.lookup("鳩摩羅什");
  const b2 = r2.entries.find((e): e is BuddhistEntry => e.type === "buddhist");
  assert.ok(b2);
  assert.equal(b2.name, "鸠摩罗什");

  const r3 = await engine.lookup("妙法莲华经");
  const b3 = r3.entries.find((e): e is BuddhistEntry => e.type === "buddhist" && e.kind === "sutra");
  assert.ok(b3);
});

test("Smart substring fallback & autocomplete suggestions", async () => {
  const rSub = await engine.lookup("北宋苏轼");
  assert.equal(rSub.isSubstringMatch, true);
  assert.ok(rSub.entries.some((e) => e.type === "person" && e.name === "苏轼"));

  const sug = await engine.suggest("苏", 8);
  assert.ok(sug.length > 0);
  assert.ok(sug.some((s) => s.name === "苏轼"));
});
