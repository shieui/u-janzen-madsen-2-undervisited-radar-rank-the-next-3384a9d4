// Undervisited Radar: rank the Roblox games most likely to pass 100,000 visits
// within 30 days. Reads one snapshot from /input/<id>.in, writes a ranked
// shortlist of game ids as {"ranked": [...]} to /output/<id>.out.
// Node.js 22, pure standard library, no network, deterministic.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, basename } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const FOREST = JSON.parse(readFileSync(join(HERE, "forest.json"), "utf8"));
const FEATS: string[] = FOREST.feats;
const TREES: any[] = FOREST.trees;

const W = [1, 0.63093, 0.5, 0.43068, 0.38685, 0.35621, 0.33342, 0.31546, 0.30103, 0.28906];

function mean(a: number[]): number {
  let s = 0;
  for (const x of a) s += x;
  return a.length ? s / a.length : 0;
}

// Log-linear slope of log(x + 1) against the index, over 3-day moving averages.
function smoothedSlope(d: number[]): number {
  const n = d.length;
  const sm: number[] = [];
  for (let i = 0; i + 2 < n; i++) sm.push((d[i] + d[i + 1] + d[i + 2]) / 3);
  if (sm.length < 2) return 0;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < sm.length; i++) {
    xs.push(i);
    ys.push(Math.log(sm[i] + 1));
  }
  const mx = mean(xs);
  const my = mean(ys);
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) * (xs[i] - mx);
  }
  return den ? num / den : 0;
}

function features(g: any): Record<string, number> {
  const d: number[] = g.daily_visits;
  const n = d.length;
  const last3 = mean(d.slice(Math.max(0, n - 3)));
  const prev3 = n >= 6 ? mean(d.slice(n - 6, n - 3)) : last3;
  const last7 = mean(d.slice(Math.max(0, n - 7)));
  const gs = smoothedSlope(d);
  const gr = Math.log((last3 + 1) / (prev3 + 1)) / 3;
  const fav = g.favorites / Math.max(1, g.visits);
  const need = (100000 - g.visits) / 30;
  let nz = 0;
  let mx = 0;
  for (const x of d) {
    if (x > 0) nz++;
    if (x > mx) mx = x;
  }
  return {
    gs,
    gr,
    last3,
    last7,
    fav,
    sess: g.avg_session_min,
    days: g.days_since_release,
    spike: mx / Math.max(1, last3),
    nz,
    v: g.visits,
    lol3: Math.log((d[n - 1] + 1) / (last3 + 1)),
    ratio: last3 / Math.max(1, need),
    log_last3: Math.log1p(last3),
  };
}

function treeProb(t: any, x: number[]): number {
  let node = t;
  while (node.length === 4) {
    node = x[node[0]] <= node[1] ? node[2] : node[3];
  }
  return node[0];
}

function forestProb(x: number[]): number {
  let s = 0;
  for (const t of TREES) s += treeProb(t, x);
  return s / TREES.length;
}

// Median per-game log growth of the established games (visits >= 25,000),
// last 7 days vs first 7 days. Null when too few established games carry
// a full 14-day history (e.g. the brief's 7-day example).
function platformDrift(games: any[]): number | null {
  const vals: number[] = [];
  for (const g of games) {
    if (g.visits < 25000) continue;
    const d: number[] = g.daily_visits;
    if (d.length !== 14) continue;
    const a = d.slice(0, 7).reduce((s, x) => s + x, 0);
    const b = d.slice(7).reduce((s, x) => s + x, 0);
    if (a > 0) vals.push(Math.log((b + 1) / (a + 1)) / 7);
  }
  if (vals.length < 5) return null;
  vals.sort((p, q) => p - q);
  const m = vals.length;
  return m % 2 ? vals[(m - 1) / 2] : (vals[m / 2 - 1] + vals[m / 2]) / 2;
}

function expectedK(ps: number[], test: number): number {
  let bestK = 0;
  let bestV = 0;
  for (let k = 1; k <= 10; k++) {
    let denom = 0;
    for (let i = 0; i < Math.min(Math.max(k, test), W.length); i++) denom += W[i];
    let v = 0;
    for (let i = 0; i < k; i++) v += W[i] * ps[i];
    v /= denom;
    if (v > bestV) {
      bestV = v;
      bestK = k;
    }
  }
  return bestK;
}

function main(): void {
  // Locate the single input file.
  let inPath = "";
  let id = "out";
  const argvId = process.argv[2];
  // The harness mounts the case at /input and /output in containers, and
  // passes the same directories as MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR
  // on the process driver (where they are host temp dirs, not /input).
  const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || (existsSync("/output") ? "/output" : "./output");
  if (argvId) {
    inPath = argvId;
    id = basename(argvId).replace(/\.in$/, "");
  } else if (existsSync(inDir)) {
    const files = readdirSync(inDir).filter((f) => f.endsWith(".in")).sort();
    if (files.length) {
      inPath = join(inDir, files[0]);
      id = files[0].replace(/\.in$/, "");
    }
  }
  if (!inPath && existsSync("./input")) {
    const files = readdirSync("./input").filter((f) => f.endsWith(".in")).sort();
    if (files.length) {
      inPath = join("./input", files[0]);
      id = files[0].replace(/\.in$/, "");
    }
  }
  const outDirFinal = outDir;
  const outPath = join(outDirFinal, id + ".out");

  let ranked: string[] = [];
  try {
    const raw = readFileSync(inPath, "utf8").replace(/^\uFEFF/, "");
    const snap = JSON.parse(raw);
    const games: any[] = Array.isArray(snap.games) ? snap.games : [];
    const drift = platformDrift(games);

    if (drift === null || drift >= -0.015) {
      const scored: { id: string; p: number; tie: number }[] = [];
      for (const g of games) {
        if (!(g.visits < 25000)) continue;
        const f = features(g);
        const x = FEATS.map((k) => f[k]);
        const p = forestProb(x);
        const tie = f.gs * Math.max(0.01, f.fav) * Math.log1p(f.last3);
        scored.push({ id: String(g.id), p, tie });
      }
      scored.sort((a, b) => b.p - a.p || b.tie - a.tie || (a.id < b.id ? -1 : 1));
      const ps = scored.map((s) => s.p);
      const test = drift === null ? 6 : drift > 0.015 ? 14 : drift > -0.005 ? 6 : 3;
      const k = expectedK(ps, test);
      for (let i = 0; i < k && i < scored.length; i++) {
        if (ps[i] >= 0.03) ranked.push(scored[i].id);
      }
    }
  } catch {
    ranked = [];
  }

  mkdirSync(outDirFinal, { recursive: true });
  writeFileSync(outPath, JSON.stringify({ ranked }) + "\n", "utf8");
}

main();
