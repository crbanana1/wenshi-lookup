// SPDX-License-Identifier: LicenseRef-MITNC-1.1
// Copyright (c) 2026 crbanana1
import * as esbuild from "esbuild";
import { cp, mkdir, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distRoot = path.join(__dirname, "dist");
const chromeDir = path.join(distRoot, "chrome");
const firefoxDir = path.join(distRoot, "firefox");
const makeZip = process.argv.includes("--zip");

async function buildTarget(targetDir, manifestFile) {
  await rm(targetDir, { recursive: true, force: true });
  await mkdir(targetDir, { recursive: true });

  // 1. Background service worker (ESM)
  await esbuild.build({
    entryPoints: [path.join(__dirname, "src/background.ts")],
    bundle: true,
    format: "esm",
    target: "es2022",
    outfile: path.join(targetDir, "background.js"),
    minify: true,
    sourcemap: false,
  });

  // 2. Content script (IIFE - self-contained Shadow DOM card)
  await esbuild.build({
    entryPoints: [path.join(__dirname, "src/content.ts")],
    bundle: true,
    format: "iife",
    target: "es2022",
    outfile: path.join(targetDir, "content.js"),
    minify: true,
    sourcemap: false,
  });

  // 3. Popup UI
  await esbuild.build({
    entryPoints: [path.join(__dirname, "src/popup.ts")],
    bundle: true,
    format: "esm",
    target: "es2022",
    outfile: path.join(targetDir, "popup.js"),
    minify: true,
    sourcemap: false,
  });

  // 4. Standalone Demo / Testbench
  await esbuild.build({
    entryPoints: [path.join(__dirname, "src/demo.ts")],
    bundle: true,
    format: "esm",
    target: "es2022",
    outfile: path.join(targetDir, "demo.js"),
    minify: true,
    sourcemap: false,
  });

  // 5. Copy static assets, icons, data pack, and manifest
  await cp(path.join(__dirname, "public"), targetDir, { recursive: true });
  await cp(path.join(__dirname, "icons"), path.join(targetDir, "icons"), { recursive: true });
  await cp(path.join(__dirname, manifestFile), path.join(targetDir, "manifest.json"));
}

await buildTarget(chromeDir, "manifest.json");
await buildTarget(firefoxDir, "manifest.firefox.json");
console.log("Built Chrome/Edge MV3 ->", chromeDir);
console.log("Built Firefox MV3     ->", firefoxDir);

if (makeZip) {
  const chromeZip = path.join(distRoot, "wenshi-lookup-chrome-v1.0.0.zip");
  const firefoxZip = path.join(distRoot, "wenshi-lookup-firefox-v1.0.0.zip");
  await rm(chromeZip, { force: true });
  await rm(firefoxZip, { force: true });
  execFileSync("zip", ["-rq", chromeZip, "."], { cwd: chromeDir });
  execFileSync("zip", ["-rq", firefoxZip, "."], { cwd: firefoxDir });
  console.log("Packaged ZIPs ->", chromeZip, "and", firefoxZip);
}
