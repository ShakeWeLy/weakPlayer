#!/usr/bin/env node
/**
 * Stage libmpv + ffmpeg/ffprobe for the Windows installer (install_dir/bin/).
 * - libmpv-2.dll: MPV_DEV_ARCHIVE, else `mpv-dev-x86_64-*.7z` from zhongfly/mpv-winbuild
 * - ffmpeg.exe + ffprobe.exe (+ their DLLs): FFMPEG_DIR, else the first PATH dir
 *   that contains both executables.
 */
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  copyFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const CACHE = path.join(ROOT, "scripts", ".cache", "win-bundle");
const OUT_BIN = path.join(ROOT, "src-tauri", "bundle-deps", "win64", "bin");
const SEVEN_ZIP_URL = "https://www.7-zip.org/a/7zr.exe";

const MPV_DEV_ASSET_RE = /^mpv-dev-x86_64-\d{8}-git-[a-f0-9]+\.7z$/i;
const LIBMPV_RE = /^(lib)?mpv-\d+\.dll$/i;
const REQUIRED = ["ffmpeg.exe", "ffprobe.exe"];

function log(msg) {
  console.log(`[win-bundle] ${msg}`);
}

async function download(url, dest) {
  if (existsSync(dest) && statSync(dest).size > 0) {
    log(`cache hit ${path.basename(dest)}`);
    return;
  }
  mkdirSync(path.dirname(dest), { recursive: true });
  log(`downloading ${url}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`GET ${url} → ${res.status}`);
  const part = `${dest}.part`;
  await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
  renameSync(part, dest);
}

async function latestMpvDevAsset() {
  const res = await fetch(
    "https://api.github.com/repos/zhongfly/mpv-winbuild/releases/latest",
    { headers: { "User-Agent": "weakPlayer-bundle" } },
  );
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  const data = await res.json();
  const asset = (data.assets ?? []).find((a) => MPV_DEV_ASSET_RE.test(a.name));
  if (!asset) throw new Error("mpv-dev-x86_64 *.7z not found in latest mpv-winbuild release");
  return asset;
}

async function ensure7zr() {
  const seven = path.join(CACHE, "7zr.exe");
  await download(SEVEN_ZIP_URL, seven);
  return seven;
}

function extract7z(seven, archive, outDir) {
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const r = spawnSync(seven, ["x", archive, `-o${outDir}`, "-y"], {
    stdio: ["ignore", "ignore", "inherit"],
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`7zr failed for ${archive}`);
}

function walkFiles(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) walkFiles(p, acc);
    else acc.push(p);
  }
  return acc;
}

function findFfmpegDir() {
  const candidates = [];
  if (process.env.FFMPEG_DIR) candidates.push(process.env.FFMPEG_DIR);
  candidates.push(...(process.env.PATH ?? "").split(path.delimiter).filter(Boolean));
  return candidates.find((d) => REQUIRED.every((exe) => existsSync(path.join(d, exe))));
}

function isStaged() {
  if (!existsSync(OUT_BIN)) return false;
  const names = readdirSync(OUT_BIN);
  return names.some((n) => LIBMPV_RE.test(n)) && REQUIRED.every((r) => names.includes(r));
}

function findScraperSidecar() {
  const candidates = [];
  if (process.env.JAV_SCRAPER_EXE) candidates.push(process.env.JAV_SCRAPER_EXE);
  candidates.push(path.join(ROOT, "scraper", "dist", "jav-scraper.exe"));
  return candidates.find((p) => existsSync(p) && statSync(p).isFile());
}

function stageScraperSidecarIfPresent() {
  const src = findScraperSidecar();
  if (!src) return;
  const dest = path.join(OUT_BIN, "jav-scraper.exe");
  copyFileSync(src, dest);
  log(`bundled jav-scraper.exe from ${src}`);
}

async function main() {
  if (process.platform !== "win32") {
    log("skip (not Windows)");
    return;
  }
  if (isStaged()) {
    stageScraperSidecarIfPresent();
    log(`already prepared → ${OUT_BIN}`);
    return;
  }

  const ffDir = findFfmpegDir();
  if (!ffDir) {
    throw new Error(
      "ffmpeg.exe + ffprobe.exe not found. Set FFMPEG_DIR to a folder containing both (e.g. a BtbN/gyan ffmpeg build's bin/).",
    );
  }

  rmSync(OUT_BIN, { recursive: true, force: true });
  mkdirSync(OUT_BIN, { recursive: true });

  const seven = await ensure7zr();
  let archive = process.env.MPV_DEV_ARCHIVE;
  if (!archive) {
    const asset = await latestMpvDevAsset();
    archive = path.join(CACHE, asset.name);
    await download(asset.browser_download_url, archive);
  }
  const mpvOut = path.join(CACHE, "extract-mpv-dev");
  extract7z(seven, archive, mpvOut);
  for (const f of walkFiles(mpvOut)) {
    if (LIBMPV_RE.test(path.basename(f))) copyFileSync(f, path.join(OUT_BIN, path.basename(f)));
  }

  log(`ffmpeg from ${ffDir}`);
  for (const name of readdirSync(ffDir)) {
    if (REQUIRED.includes(name.toLowerCase()) || /\.dll$/i.test(name)) {
      copyFileSync(path.join(ffDir, name), path.join(OUT_BIN, name));
    }
  }

  stageScraperSidecarIfPresent();
  if (!isStaged()) throw new Error("staging incomplete (missing libmpv, ffmpeg.exe or ffprobe.exe)");
  log(`staged ${readdirSync(OUT_BIN).join(", ")}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
