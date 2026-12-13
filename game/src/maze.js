// maze.js — seeded RNG, maze generation (with braiding/loops), feature
// placement, BFS pathfinding and torchlight visibility helpers.
//
// Grid representation:
//   grid.cols, grid.rows     — dimensions
//   grid.walls               — Uint8Array(cols*rows) wall bitmask per cell
//   bit 1 = N wall, 2 = E, 4 = S, 8 = W (bit set = wall present)
//   grid.start               — {x, y} delver start cell
// All coordinates are integer cell coords, x in [0, cols), y in [0, rows).

export const DIRS = [
  { dx: 0, dy: -1, bit: 1, opp: 4 }, // N
  { dx: 1, dy: 0, bit: 2, opp: 8 },  // E
  { dx: 0, dy: 1, bit: 4, opp: 1 },  // S
  { dx: -1, dy: 0, bit: 8, opp: 2 }, // W
];

const ALL_WALLS = 15;

export function idx(grid, x, y) {
  return y * grid.cols + x;
}

export function inBounds(grid, x, y) {
  return x >= 0 && y >= 0 && x < grid.cols && y < grid.rows;
}

// Can you step from (x, y) into direction d (0=N,1=E,2=S,3=W)?
export function canMove(grid, x, y, d) {
  if (!inBounds(grid, x, y)) return false;
  const dir = DIRS[d];
  const nx = x + dir.dx;
  const ny = y + dir.dy;
  if (!inBounds(grid, nx, ny)) return false;
  return (grid.walls[idx(grid, x, y)] & dir.bit) === 0;
}

// ---------- seeded RNG (mulberry32) ----------

export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// ---------- maze generation ----------

// Randomized-DFS carve, then "braiding": knock down extra walls so the maze
// has loops and is not a perfect maze. braid in [0,1] controls how many dead
// ends get opened (0 = perfect maze, 1 = no dead ends at all).
export function generateMaze(cols, rows, rng, opts = {}) {
  const braid = opts.braid === undefined ? 0.55 : opts.braid;
  const walls = new Uint8Array(cols * rows).fill(ALL_WALLS);
  const grid = { cols, rows, walls, start: { x: 0, y: 0 } };

  // start cell: a corner picked by the rng, biased away from exact center
  const corners = [
    { x: 0, y: 0 },
    { x: cols - 1, y: 0 },
    { x: 0, y: rows - 1 },
    { x: cols - 1, y: rows - 1 },
  ];
  grid.start = corners[Math.floor(rng() * corners.length)];

  // iterative randomized DFS
  const visited = new Uint8Array(cols * rows);
  const stack = [grid.start];
  visited[idx(grid, grid.start.x, grid.start.y)] = 1;

  while (stack.length > 0) {
    const cell = stack[stack.length - 1];
    const unvisited = [];
    for (let d = 0; d < 4; d++) {
      const nx = cell.x + DIRS[d].dx;
      const ny = cell.y + DIRS[d].dy;
      if (inBounds(grid, nx, ny) && !visited[idx(grid, nx, ny)]) {
        unvisited.push(d);
      }
    }
    if (unvisited.length === 0) {
      stack.pop();
      continue;
    }
    const d = unvisited[Math.floor(rng() * unvisited.length)];
    const dir = DIRS[d];
    const nx = cell.x + dir.dx;
    const ny = cell.y + dir.dy;
    walls[idx(grid, cell.x, cell.y)] &= ~dir.bit;
    walls[idx(grid, nx, ny)] &= ~dir.opp;
    visited[idx(grid, nx, ny)] = 1;
    stack.push({ x: nx, y: ny });
  }

  // braiding: open some dead ends (creates loops / multiple routes)
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const w = walls[idx(grid, x, y)];
      let open = 0;
      for (let d = 0; d < 4; d++) {
        if ((w & DIRS[d].bit) === 0) open++;
      }
      if (open > 1) continue; // not a dead end
      if (rng() > braid) continue; // leave this dead end alone
      // candidate walls to knock down: walled sides with in-bounds neighbors
      const candidates = [];
      for (let d = 0; d < 4; d++) {
        const dir = DIRS[d];
        const nx = x + dir.dx;
        const ny = y + dir.dy;
        if ((w & dir.bit) !== 0 && inBounds(grid, nx, ny)) candidates.push(d);
      }
      if (candidates.length === 0) continue;
      const d = candidates[Math.floor(rng() * candidates.length)];
      const dir = DIRS[d];
      walls[idx(grid, x, y)] &= ~dir.bit;
      walls[idx(grid, x + dir.dx, y + dir.dy)] &= ~dir.opp;
    }
  }

  return grid;
}

// ---------- BFS ----------

// Breadth-first flood of open passages. Returns:
//   dist  — Int32Array of BFS distance from (sx, sy), -1 = unreachable
//   prev  — Int32Array of predecessor cell index, -1 = none/start
export function bfs(grid, sx, sy) {
  const n = grid.cols * grid.rows;
  const dist = new Int32Array(n).fill(-1);
  const prev = new Int32Array(n).fill(-1);
  const s = idx(grid, sx, sy);
  dist[s] = 0;
  const queue = [s];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const x = cur % grid.cols;
    const y = (cur - x) / grid.cols;
    for (let d = 0; d < 4; d++) {
      if (!canMove(grid, x, y, d)) continue;
      const nxt = idx(grid, x + DIRS[d].dx, y + DIRS[d].dy);
      if (dist[nxt] !== -1) continue;
      dist[nxt] = dist[cur] + 1;
      prev[nxt] = cur;
      queue.push(nxt);
    }
  }
  return { dist, prev };
}

// Shortest open path from (from) to (to) as an array of {x, y} cells
// (including both endpoints). Returns null if unreachable.
export function bfsPath(grid, from, to) {
  const { dist, prev } = bfs(grid, from.x, from.y);
  const t = idx(grid, to.x, to.y);
  if (dist[t] === -1) return null;
  const path = [];
  for (let cur = t; cur !== -1; cur = prev[cur]) {
    path.push({ x: cur % grid.cols, y: Math.floor(cur / grid.cols) });
  }
  path.reverse();
  return path;
}

// ---------- feature placement ----------

// Places the exit at the farthest reachable cell from start, and spreads
// `gemCount` gems across cells that are reasonably far from both start and
// from each other. Gems never land on start or the exit.
export function decorate(grid, rng, opts = {}) {
  const gemCount = opts.gems === undefined ? 5 : opts.gems;
  const { dist } = bfs(grid, grid.start.x, grid.start.y);

  // exit: farthest cell from start (ties broken deterministically by rng)
  let far = -1;
  let farCells = [];
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] > far) {
      far = dist[i];
      farCells = [i];
    } else if (dist[i] === far) {
      farCells.push(i);
    }
  }
  const exitIdx = farCells[Math.floor(rng() * farCells.length)];
  const exit = {
    x: exitIdx % grid.cols,
    y: Math.floor(exitIdx / grid.cols),
  };

  // gem candidates: reachable, not start, not exit, not right next to start
  const startIdx = idx(grid, grid.start.x, grid.start.y);
  const candidates = [];
  for (let i = 0; i < dist.length; i++) {
    if (dist[i] < 3) continue;
    if (i === exitIdx) continue;
    candidates.push(i);
  }
  // shuffle deterministically
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }

  // greedy farthest-point-ish selection: keep gems spread apart
  const gems = [];
  const minGap = Math.max(2, Math.floor(Math.sqrt(dist.length) / 3));
  for (const i of candidates) {
    if (gems.length >= gemCount) break;
    const x = i % grid.cols;
    const y = Math.floor(i / grid.cols);
    let ok = true;
    for (const g of gems) {
      const gap = Math.abs(g.x - x) + Math.abs(g.y - y);
      if (gap < minGap) {
        ok = false;
        break;
      }
    }
    if (ok) gems.push({ x, y });
  }
  // top up if spreading was too strict
  for (const i of candidates) {
    if (gems.length >= gemCount) break;
    const x = i % grid.cols;
    const y = Math.floor(i / grid.cols);
    if (gems.some((g) => g.x === x && g.y === y)) continue;
    gems.push({ x, y });
  }

  return { start: { ...grid.start }, exit, gems };
}

// ---------- visibility ----------

// Torchlight: light spreads through OPEN passages only (walls block it), out
// to `radius` BFS steps. Returns a Set of visible cell indices.
export function computeVisible(grid, cx, cy, radius) {
  const n = grid.cols * grid.rows;
  const dist = new Int32Array(n).fill(-1);
  const s = idx(grid, cx, cy);
  dist[s] = 0;
  const queue = [s];
  let head = 0;
  let qEnd = 1;
  const visible = new Set();
  visible.add(s);
  while (head < qEnd) {
    const cur = queue[head++];
    if (dist[cur] >= radius) continue;
    const x = cur % grid.cols;
    const y = (cur - x) / grid.cols;
    for (let d = 0; d < 4; d++) {
      if (!canMove(grid, x, y, d)) continue;
      const nxt = idx(grid, x + DIRS[d].dx, y + DIRS[d].dy);
      if (dist[nxt] !== -1) continue;
      dist[nxt] = dist[cur] + 1;
      queue.push(nxt);
      visible.add(nxt);
      qEnd++;
    }
  }
  return visible;
}

// true if cell (x, y) is in a Set of visible indices
export function isCellVisible(grid, visible, x, y) {
  if (!inBounds(grid, x, y)) return false;
  return visible.has(idx(grid, x, y));
}
