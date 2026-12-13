// game.js — Glimmerdeep main wiring: state, levels, input, HUD, win flow,
// localStorage bests, and deterministic ?shot= / ?seed= screenshot modes.

import {
  generateMaze,
  decorate,
  bfs,
  bfsPath,
  computeVisible,
  idx,
  canMove,
  makeRng,
} from "./maze.js";
import * as audio from "./audio.js";
import { render } from "./render.js";

// render.js draws with these constants; keep them in sync
const CELL = 40;
const MOVE_MS = 110;

const DEFAULT_SEED = 1337;
const FIXED_NOW = 10000; // deterministic timestamp for shot modes
const BEST_KEY = (lvl) => `glimmerdeep_best_L${lvl}`;
const MUTED_KEY = "glimmerdeep_muted";

// ---------- DOM ----------

const $ = (id) => document.getElementById(id);
const els = {
  canvas: $("game-canvas"),
  screenTitle: $("screen-title"),
  screenPlay: $("screen-play"),
  hudLevel: $("hud-level"),
  hudTime: $("hud-time"),
  hudSteps: $("hud-steps"),
  hudGems: $("hud-gems"),
  hudBest: $("hud-best"),
  btnStart: $("btn-start-title"),
  btnRestart: $("btn-restart"),
  btnMute: $("btn-mute"),
  btnNext: $("btn-next"),
  btnReplay: $("btn-replay"),
  overlay: $("overlay-win"),
  winTime: $("win-time"),
  winSteps: $("win-steps"),
  winGems: $("win-gems"),
  winScore: $("win-score"),
  winRecord: $("win-record"),
};

// ---------- query params ----------

const params = new URLSearchParams(window.location.search);
const shotMode = params.get("shot"); // "start" | "play" | "end" | null
const seedParam = params.get("seed");
const hasSeed = seedParam !== null && !Number.isNaN(parseInt(seedParam, 10));
const baseSeed = hasSeed
  ? parseInt(seedParam, 10) >>> 0
  : shotMode
    ? DEFAULT_SEED // shots are deterministic even without ?seed
    : (Math.random() * 0xffffffff) >>> 0;

// ---------- level progression ----------

function levelParams(level) {
  return {
    cols: Math.min(43, 15 + (level - 1) * 4),
    rows: Math.min(25, 11 + (level - 1) * 3),
    gems: Math.min(8, 2 + level),
    torch: Math.max(3, 6 - Math.floor((level - 1) / 2)),
  };
}

// ---------- game state ----------

let G = null;

function buildLevel(level) {
  const cfg = levelParams(level);
  const seed = (baseSeed + level * 7919) >>> 0;
  const rng = makeRng(seed);
  const grid = generateMaze(cfg.cols, cfg.rows, rng);
  const { start, exit, gems } = decorate(grid, rng, { gems: cfg.gems });
  const { dist } = bfs(grid, start.x, start.y);

  const gemIndices = new Set(gems.map((g) => idx(grid, g.x, g.y)));

  G = {
    grid,
    level,
    start,
    exit,
    exitOpen: false,
    gems,
    gemIndices,
    collected: new Set(),
    player: {
      x: start.x,
      y: start.y,
      fromX: start.x,
      fromY: start.y,
      toX: start.x,
      toY: start.y,
      animStart: null,
    },
    explored: new Set(),
    visible: null,
    trail: [],
    path: [],
    camera: null,
    steps: 0,
    par: dist[idx(grid, exit.x, exit.y)],
    torchRadius: cfg.torch,
    elapsed: 0,
    startedAt: 0,
    running: false,
    won: false,
  };

  lightTorch(start.x, start.y);
  updateHudAll();
  hideOverlay();
}

function lightTorch(x, y) {
  G.visible = computeVisible(G.grid, x, y, G.torchRadius);
  for (const v of G.visible) G.explored.add(v);
}

function pushTrail(cell) {
  G.trail.push({ x: cell.x, y: cell.y });
  if (G.trail.length > 60) G.trail.shift();
}

function atRest(now) {
  const p = G.player;
  return p.animStart === null || now - p.animStart >= MOVE_MS;
}

// ---------- movement ----------

function doMove(cell, now) {
  const p = G.player;
  if (cell.x === p.x && cell.y === p.y) return;
  p.fromX = p.x;
  p.fromY = p.y;
  p.toX = cell.x;
  p.toY = cell.y;
  p.x = cell.x;
  p.y = cell.y;
  p.animStart = now;

  G.steps++;
  pushTrail(cell);
  audio.playStep();

  lightTorch(cell.x, cell.y);

  // gem pickup
  const i = idx(G.grid, cell.x, cell.y);
  if (G.gemIndices.has(i) && !G.collected.has(i)) {
    G.collected.add(i);
    audio.playCollect();
    if (G.collected.size >= G.gems.length) {
      G.exitOpen = true; // the gate unlocks once every gem is held
    }
    updateHudGems();
  }

  updateHudSteps();

  // win check
  if (G.exitOpen && cell.x === G.exit.x && cell.y === G.exit.y) {
    winLevel(now);
  }
}

function tryDir(d, now) {
  const p = G.player;
  if (!canMove(G.grid, p.x, p.y, d)) {
    denyBump(now);
    return false;
  }
  doMove({ x: p.x + DIRS_X[d], y: p.y + DIRS_Y[d] }, now);
  return true;
}

const DIRS_X = [0, 1, 0, -1];
const DIRS_Y = [-1, 0, 1, 0];

let lastDeny = 0;
function denyBump(now) {
  if (now - lastDeny > 250) {
    lastDeny = now;
    audio.playDeny();
  }
}

// ---------- win flow ----------

function winLevel(now) {
  G.running = false;
  G.won = true;
  G.elapsed = Math.max(0, now - G.startedAt);
  audio.playWin();
  showResults();
  showOverlay();
}

function computeScore() {
  const gemPoints = G.collected.size * 150;
  const waste = Math.max(0, G.steps - G.par);
  const efficiency = Math.max(0, 1200 - waste * 6);
  return gemPoints + efficiency;
}

function loadBest(level) {
  try {
    const v = window.localStorage.getItem(BEST_KEY(level));
    return v === null ? null : parseInt(v, 10);
  } catch {
    return null;
  }
}

function saveBest(level, ms) {
  try {
    window.localStorage.setItem(BEST_KEY(level), String(ms));
  } catch {
    /* headless / blocked storage: ignore */
  }
}

function showResults() {
  els.winTime.textContent = formatTime(G.elapsed);
  els.winSteps.textContent = String(G.steps);
  els.winGems.textContent = `${G.collected.size} / ${G.gems.length}`;
  els.winScore.textContent = String(computeScore());

  let isRecord = false;
  if (!shotMode) {
    const best = loadBest(G.level);
    if (best === null || G.elapsed < best) {
      saveBest(G.level, G.elapsed);
      isRecord = true;
    }
  }
  els.winRecord.hidden = !isRecord;
  updateHudBest();
}

// ---------- screens / overlay ----------

function showPlayScreen() {
  els.screenTitle.classList.remove("screen--visible");
  els.screenPlay.classList.add("screen--visible");
}

function showTitleScreen() {
  els.screenTitle.classList.add("screen--visible");
  els.screenPlay.classList.remove("screen--visible");
}

function showOverlay() {
  els.overlay.hidden = false;
}

function hideOverlay() {
  els.overlay.hidden = true;
}

// ---------- HUD ----------

function formatTime(ms) {
  const totalTenths = Math.floor(ms / 100);
  const tenths = totalTenths % 10;
  const s = Math.floor(totalTenths / 10) % 60;
  const m = Math.floor(totalTenths / 600);
  return `${m}:${String(s).padStart(2, "0")}.${tenths}`;
}

function updateHudTime() {
  els.hudTime.textContent = formatTime(G.elapsed);
}

function updateHudGems() {
  els.hudGems.textContent = `${G.collected.size} / ${G.gems.length}`;
}

function updateHudSteps() {
  els.hudSteps.textContent = String(G.steps);
}

function updateHudBest() {
  const best = loadBest(G.level);
  els.hudBest.textContent = best === null ? "—" : formatTime(best);
}

function updateHudAll() {
  els.hudLevel.textContent = String(G.level);
  updateHudGems();
  updateHudSteps();
  updateHudBest();
  updateHudTime();
}

// ---------- start / restart / next ----------

function startGame(level) {
  buildLevel(level);
  showPlayScreen();
  G.running = true;
  G.startedAt = performance.now();
  G.elapsed = 0;
}

function restartLevel() {
  startGame(G.level);
}

function nextLevel() {
  startGame(G.level + 1);
}

// ---------- input: keyboard ----------

const KEY_DIRS = {
  w: 0, arrowup: 0,
  d: 1, arrowright: 1,
  s: 2, arrowdown: 2,
  a: 3, arrowleft: 3,
};

// most-recently-pressed first
let heldDirs = [];

function keyDirIndex(e) {
  return KEY_DIRS[e.key.toLowerCase()];
}

window.addEventListener("keydown", (e) => {
  if (shotMode) return; // shot modes ignore all input for determinism
  audio.unlockAudio();
  const k = e.key.toLowerCase();
  const d = keyDirIndex(e);

  if (d !== undefined) {
    e.preventDefault();

    // "just start walking" from the title screen
    if (els.screenTitle.classList.contains("screen--visible")) {
      startGame(1);
    }

    if (els.overlay.hidden === false) return; // win overlay eats movement
    if (!G || !G.running) return;

    // keyboard takes control back from an auto-path
    if (G.path.length > 0) G.path = [];

    if (!heldDirs.includes(d)) heldDirs.push(d);
    const now = performance.now();
    if (atRest(now)) tryDir(d, now);
    return;
  }

  if (k === "r") {
    if (G) restartLevel();
    return;
  }
  if (k === "m") {
    toggleMute();
    return;
  }
  if (k === "enter" || k === "n") {
    if (G && G.won && els.overlay.hidden === false) nextLevel();
  }
});

window.addEventListener("keyup", (e) => {
  const d = keyDirIndex(e);
  if (d !== undefined) heldDirs = heldDirs.filter((x) => x !== d);
});

// ---------- input: mouse (click-to-pathfind) ----------

function pickCell(clientX, clientY) {
  const rect = els.canvas.getBoundingClientRect();
  // mirror render.js zoom math: whole maze fits when smaller than viewport
  const worldW = G.grid.cols * CELL;
  const worldH = G.grid.rows * CELL;
  const fitScale = Math.min(rect.width / worldW, rect.height / worldH);
  const zoom = fitScale < 1 ? fitScale * 0.95 : Math.min(2, fitScale * 0.75);
  const originX = rect.width / 2 - G.camera.x * zoom;
  const originY = rect.height / 2 - G.camera.y * zoom;
  const px = (clientX - rect.left - originX) / zoom;
  const py = (clientY - rect.top - originY) / zoom;
  return {
    x: Math.floor(px / CELL),
    y: Math.floor(py / CELL),
  };
}

els.canvas.addEventListener("click", (e) => {
  if (shotMode) return; // shot modes ignore all input for determinism
  audio.unlockAudio();
  if (!G || !G.running || !G.camera) return;
  if (els.overlay.hidden === false) return;

  const cell = pickCell(e.clientX, e.clientY);
  if (
    cell.x < 0 || cell.y < 0 ||
    cell.x >= G.grid.cols || cell.y >= G.grid.rows
  ) {
    return;
  }

  const path = bfsPath(G.grid, { x: G.player.x, y: G.player.y }, cell);
  if (!path || path.length < 2) {
    audio.playDeny();
    return;
  }
  audio.playClick();
  G.path = path.slice(1); // drop current cell; rest is walked by the loop
});

// ---------- buttons ----------

function bindButton(el, fn) {
  el.addEventListener("click", () => {
    if (shotMode) return; // shot modes ignore all input for determinism
    audio.unlockAudio();
    audio.playClick();
    fn();
  });
}

bindButton(els.btnStart, () => startGame(1));
bindButton(els.btnRestart, () => G && restartLevel());
bindButton(els.btnNext, () => nextLevel());
bindButton(els.btnReplay, () => restartLevel());

// ---------- mute ----------

function applyMuteUi() {
  const muted = audio.isMuted();
  els.btnMute.textContent = muted ? "🔇 Muted" : "🔊 Sound";
  els.btnMute.setAttribute("aria-pressed", muted ? "true" : "false");
  els.btnMute.classList.toggle("btn--muted", muted);
}

function toggleMute() {
  audio.toggleMute();
  applyMuteUi();
  try {
    window.localStorage.setItem(MUTED_KEY, audio.isMuted() ? "1" : "0");
  } catch {
    /* ignore */
  }
}

bindButton(els.btnMute, () => toggleMute());

(function initMute() {
  try {
    const v = window.localStorage.getItem(MUTED_KEY);
    if (v === "1") audio.setMuted(true);
  } catch {
    /* ignore */
  }
  applyMuteUi();
})();

// ---------- main loop ----------

let lastHudTime = 0;

function tick(now) {
  if (G && G.running) {
    G.elapsed = now - G.startedAt;
    if (now - lastHudTime > 100) {
      updateHudTime();
      lastHudTime = now;
    }

    if (atRest(now)) {
      if (G.path.length > 0) {
        const next = G.path.shift();
        if (canMoveBetween(G.player, next)) doMove(next, now);
        else G.path = [];
      } else if (heldDirs.length > 0) {
        for (const d of heldDirs) {
          if (tryDir(d, now)) break;
        }
      }
    }
  }

  if (G) render(els.canvas, G, now);
  requestAnimationFrame(tick);
}

function canMoveBetween(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return false;
  const d = dx === 1 ? 1 : dx === -1 ? 3 : dy === 1 ? 2 : 0;
  return canMove(G.grid, a.x, a.y, d);
}

// ---------- deterministic simulation for shot modes ----------

function simWalk(cells) {
  for (const c of cells) {
    G.player.x = c.x;
    G.player.y = c.y;
    G.steps++;
    pushTrail(c);
    lightTorch(c.x, c.y);
    const i = idx(G.grid, c.x, c.y);
    if (G.gemIndices.has(i) && !G.collected.has(i)) {
      G.collected.add(i);
      if (G.collected.size >= G.gems.length) G.exitOpen = true;
    }
  }
  const p = G.player;
  p.fromX = p.x;
  p.fromY = p.y;
  p.toX = p.x;
  p.toY = p.y;
  p.animStart = null;
}

function shotPlay() {
  buildLevel(1);
  showPlayScreen();

  // walk to the first gem, then halfway to the exit: mid-game feel
  const p1 = bfsPath(G.grid, G.start, G.gems[0]);
  simWalk(p1.slice(1));
  const p2 = bfsPath(G.grid, G.gems[0], G.exit);
  const rest = p2.slice(1);
  const half = Math.max(1, Math.floor(rest.length / 2));
  simWalk(rest.slice(0, half));
  G.path = rest.slice(half); // show the route still queued

  G.elapsed = G.steps * 150;
  G.running = false;
  updateHudAll();
  render(els.canvas, G, FIXED_NOW);
}

function shotEnd() {
  buildLevel(1);
  showPlayScreen();

  // greedy nearest-gem tour, then the exit: a full clear
  let cur = { ...G.start };
  const remaining = G.gems.map((g) => ({ ...g }));
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let k = 0; k < remaining.length; k++) {
      const dd = bfs(G.grid, cur.x, cur.y).dist[idx(G.grid, remaining[k].x, remaining[k].y)];
      if (dd < bestDist) {
        bestDist = dd;
        bestIdx = k;
      }
    }
    const target = remaining.splice(bestIdx, 1)[0];
    simWalk(bfsPath(G.grid, cur, target).slice(1));
    cur = target;
  }
  simWalk(bfsPath(G.grid, cur, G.exit).slice(1));

  G.exitOpen = G.collected.size >= G.gems.length;
  G.won = true;
  G.elapsed = G.steps * 150 + 400;
  G.running = false;
  updateHudAll();
  showResults();
  showOverlay();
  render(els.canvas, G, FIXED_NOW);
}

// ---------- boot ----------

if (shotMode === "start") {
  showTitleScreen(); // just the title card, fully deterministic
} else if (shotMode === "play") {
  shotPlay();
  // re-render on resize so headless viewport changes stay deterministic
  window.addEventListener("resize", () => render(els.canvas, G, FIXED_NOW));
} else if (shotMode === "end") {
  shotEnd();
  window.addEventListener("resize", () => render(els.canvas, G, FIXED_NOW));
} else {
  showTitleScreen();
  requestAnimationFrame(tick);
}
