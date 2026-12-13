// render.js — canvas painting for Glimmerdeep.
//
// render(canvas, state, now) is called each frame (and once for screenshot
// modes). It is *pure with respect to game logic*: animation positions are
// derived from timestamps in state, never advanced here.
//
// Expected state shape (produced by game.js):
// {
//   grid          — {cols, rows, walls, start} from generateMaze()
//   level         — current level number (affects palette slightly)
//   exit          — {x, y}
//   exitOpen      — true when the exit gate is unlocked
//   gems          — [{x, y}] all gem positions
//   collected     — Set of cell indices already picked up
//   player        — {x, y, fromX, fromY, toX, toY, animStart}
//                   (x,y) = logical cell; from/to + animStart describe the
//                   smooth glide: t = (now - animStart) / MOVE_MS, clamped 0..1
//   explored      — Set of cell indices ever seen
//   visible       — Set of cell indices currently torchlit (null = all lit)
//   trail         — [{x, y}] recent breadcrumbs, oldest first
//   path          — [{x, y}] queued click-to-move cells still to walk
//   camera        — {x, y} world-pixel camera center (mutated/initialized here)
// }

import { idx, inBounds, DIRS } from "./maze.js";

const CELL = 40;            // world pixels per maze cell
const WALL = 6;             // wall thickness inside the cell
const MOVE_MS = 110;        // player glide duration between cells
const MINIMAP_BOX = 150;    // target minimap box size (CSS px)
const MINIMAP_PAD = 12;

// render.js draws with CELL; game.js click-picking uses the same value.
// Keep in sync.

// ---------- helpers ----------

function cellCenter(x, y) {
  return { px: x * CELL + CELL / 2, py: y * CELL + CELL / 2 };
}

function playerPixel(state, now) {
  const p = state.player;
  let t = 0;
  if (p.animStart !== undefined && p.animStart !== null) {
    t = Math.max(0, Math.min(1, (now - p.animStart) / MOVE_MS));
    t = t * t * (3 - 2 * t); // smoothstep
  }
  const fx = p.fromX !== undefined ? p.fromX : p.x;
  const fy = p.fromY !== undefined ? p.fromY : p.y;
  const tx = p.toX !== undefined ? p.toX : p.x;
  const ty = p.toY !== undefined ? p.toY : p.y;
  return {
    px: (fx + (tx - fx) * t) * CELL + CELL / 2,
    py: (fy + (ty - fy) * t) * CELL + CELL / 2,
  };
}

// Fit the canvas backing store to its CSS size and DPR; returns 2D ctx.
function prepareCtx(canvas) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const rect = canvas.getBoundingClientRect();
  const cssW = rect.width || canvas.width;
  const cssH = rect.height || canvas.height;
  const bw = Math.round(cssW * dpr);
  const bh = Math.round(cssH * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssW, h: cssH };
}

// ---------- main render ----------

export function render(canvas, state, now) {
  const { ctx, w, h } = prepareCtx(canvas);
  const g = state.grid;

  // backdrop
  ctx.fillStyle = "#05070b";
  ctx.fillRect(0, 0, w, h);

  updateCamera(state, now, w, h);

  // zoom so the maze fills the canvas: whole maze when it is smaller than
  // the viewport, otherwise a comfortable close-up of the local area
  const worldW = g.cols * CELL;
  const worldH = g.rows * CELL;
  const fitScale = Math.min(w / worldW, h / worldH);
  const zoom = fitScale < 1 ? fitScale * 0.95 : Math.min(2, fitScale * 0.75);
  const cam = state.camera;
  const originX = w / 2 - cam.x * zoom;
  const originY = h / 2 - cam.y * zoom;

  ctx.save();
  ctx.translate(originX, originY);
  ctx.scale(zoom, zoom);

  drawFloors(ctx, state, now);
  drawTrail(ctx, state, now);
  drawPath(ctx, state, now);
  drawGems(ctx, state, now);
  drawExit(ctx, state, now);
  drawWalls(ctx, state);
  drawPlayer(ctx, state, now);

  ctx.restore();

  // torch vignette in screen space (player position transformed like above)
  drawVignette(ctx, state, now, w, h, originX, originY, zoom);

  drawMinimap(ctx, state, w, h);
}

// ---------- camera ----------

function updateCamera(state, now, w, h) {
  const g = state.grid;
  const worldW = g.cols * CELL;
  const worldH = g.rows * CELL;
  const target = playerPixel(state, now);

  if (!state.camera) {
    state.camera = { x: target.px, y: target.py };
    return;
  }

  // ease toward the player, a little laggy for weight
  state.camera.x += (target.px - state.camera.x) * 0.18;
  state.camera.y += (target.py - state.camera.y) * 0.18;

  // clamp so we never stare past the maze edges (pre-zoom world coords;
  // render() centers and scales, so clamping to the world box is enough)
  const halfW = w / 2;
  const halfH = h / 2;
  if (worldW <= w) state.camera.x = worldW / 2;
  else state.camera.x = Math.max(halfW, Math.min(worldW - halfW, state.camera.x));
  if (worldH <= h) state.camera.y = worldH / 2;
  else state.camera.y = Math.max(halfH, Math.min(worldH - halfH, state.camera.y));
}

// ---------- fog helpers ----------

function fogOf(state, i) {
  if (state.visible && state.visible.has(i)) return "visible";
  if (state.explored && state.explored.has(i)) return "explored";
  return "unexplored";
}

// ---------- floors ----------

function drawFloors(ctx, state, now) {
  const g = state.grid;
  for (let y = 0; y < g.rows; y++) {
    for (let x = 0; x < g.cols; x++) {
      const i = y * g.cols + x;
      const fog = fogOf(state, i);
      if (fog === "unexplored") continue;

      const px = x * CELL;
      const py = y * CELL;

      if (fog === "visible") {
        // stone floor with slight checker warmth
        const warm = 12 + ((x + y) % 2) * 5;
        ctx.fillStyle = `rgb(${20 + warm}, ${26 + warm}, ${34 + warm})`;
        ctx.fillRect(px, py, CELL, CELL);
        // faint grain speckle
        ctx.fillStyle = "rgba(255,255,255,0.015)";
        ctx.fillRect(px + 6, py + 6, 3, 3);
        ctx.fillRect(px + CELL - 14, py + CELL - 11, 2, 2);
      } else {
        // explored but not lit: dim memory of the floor — bright enough to
        // read the layout clearly in a screenshot
        const dim = 26 + ((x + y) % 2) * 6;
        ctx.fillStyle = `rgb(${dim}, ${dim + 4}, ${dim + 9})`;
        ctx.fillRect(px, py, CELL, CELL);
      }
    }
  }
}

// ---------- walls ----------

function drawWalls(ctx, state) {
  const g = state.grid;
  for (let y = 0; y < g.rows; y++) {
    for (let x = 0; x < g.cols; x++) {
      const i = y * g.cols + x;
      const fog = fogOf(state, i);
      if (fog === "unexplored") continue;

      const w = g.walls[i];
      const px = x * CELL;
      const py = y * CELL;

      // draw walls for this cell AND walls of neighbors visible from here,
      // so explored regions have continuous walls
      const bright = fog === "visible";

      for (let d = 0; d < 4; d++) {
        const dir = DIRS[d];
        if ((w & dir.bit) === 0) continue;
        let wallFog = fog;
        if (wallFog === "explored") {
          // if the neighbor across the wall is visible, light the wall up
          const nx = x + dir.dx;
          const ny = y + dir.dy;
          if (inBounds(g, nx, ny)) {
            const nf = fogOf(state, ny * g.cols + nx);
            if (nf === "visible") wallFog = "litedge";
          }
        }

        let fill;
        if (bright || wallFog === "litedge") fill = "#3d4a60";
        else fill = "#2c3850"; // explored walls: clear contrast vs floor memory
        ctx.fillStyle = fill;

        ctx.beginPath();
        if (d === 0) ctx.rect(px, py, CELL, WALL);               // N
        else if (d === 1) ctx.rect(px + CELL - WALL, py, WALL, CELL); // E
        else if (d === 2) ctx.rect(px, py + CELL - WALL, CELL, WALL); // S
        else ctx.rect(px, py, WALL, CELL);                       // W
        ctx.fill();
      }

      // soft highlight on top edge of lit walls for depth
      if (bright) {
        ctx.fillStyle = "rgba(120,150,200,0.10)";
        ctx.fillRect(px, py, CELL, 2);
      }
    }
  }
}

// ---------- trail breadcrumbs ----------

function drawTrail(ctx, state, now) {
  const trail = state.trail;
  if (!trail) return;
  const n = trail.length;
  for (let k = 0; k < n; k++) {
    const c = trail[k];
    const i = c.y * state.grid.cols + c.x;
    if (fogOf(state, i) === "unexplored") continue;
    const age = (n - 1 - k) / Math.max(1, n - 1); // 1 = freshest
    const { px, py } = cellCenter(c.x, c.y);
    const r = 1.6 + age * 1.4;
    const alpha = 0.14 + age * 0.30;
    ctx.fillStyle = `rgba(255, 207, 110, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------- planned path preview ----------

function drawPath(ctx, state, now) {
  const path = state.path;
  if (!path || path.length === 0) return;
  const pulse = 0.5 + 0.5 * Math.sin(now / 260);
  for (let k = 0; k < path.length; k++) {
    const c = path[k];
    const i = c.y * state.grid.cols + c.x;
    if (fogOf(state, i) === "unexplored") continue;
    const { px, py } = cellCenter(c.x, c.y);
    ctx.fillStyle = `rgba(110, 168, 255, ${(0.35 + pulse * 0.25).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // marker on the final target
  const last = path[path.length - 1];
  const li = last.y * state.grid.cols + last.x;
  if (fogOf(state, li) !== "unexplored") {
    const { px, py } = cellCenter(last.x, last.y);
    ctx.strokeStyle = `rgba(110, 168, 255, ${(0.5 + pulse * 0.3).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(px, py, 7, 0, Math.PI * 2);
    ctx.stroke();
  }
}

// ---------- gems ----------

function drawGems(ctx, state, now) {
  const gems = state.gems || [];
  for (const gem of gems) {
    const i = gem.y * state.grid.cols + gem.x;
    if (state.collected && state.collected.has(i)) continue;
    const fog = fogOf(state, i);
    if (fog === "unexplored") continue;

    const { px, py } = cellCenter(gem.x, gem.y);
    const bob = Math.sin(now / 420 + i * 1.7) * 3;
    const gy = py + bob;
    const lit = fog === "visible";
    const alpha = lit ? 1 : 0.28;

    // glow halo
    if (lit) {
      const glowR = 16 + Math.sin(now / 300 + i) * 3;
      const grad = ctx.createRadialGradient(px, gy, 2, px, gy, glowR);
      grad.addColorStop(0, "rgba(87, 230, 213, 0.35)");
      grad.addColorStop(1, "rgba(87, 230, 213, 0)");
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(px, gy, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    // diamond shape
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(px, gy);
    const spin = now / 1600 + i;
    const sx = Math.abs(Math.cos(spin)) * 0.7 + 0.3; // shimmer width
    ctx.scale(sx, 1);
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6.5, 0);
    ctx.lineTo(0, 8);
    ctx.lineTo(-6.5, 0);
    ctx.closePath();
    ctx.fillStyle = "#57e6d5";
    ctx.fill();
    ctx.strokeStyle = "#b9fff5";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    // inner sparkle
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.beginPath();
    ctx.moveTo(0, -4);
    ctx.lineTo(2.5, 0);
    ctx.lineTo(0, 4);
    ctx.lineTo(-2.5, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

// ---------- exit ----------

function drawExit(ctx, state, now) {
  const ex = state.exit;
  if (!ex) return;
  const i = ex.y * state.grid.cols + ex.x;
  const fog = fogOf(state, i);
  if (fog === "unexplored") return;

  const { px, py } = cellCenter(ex.x, ex.y);
  const open = state.exitOpen;
  const lit = fog === "visible";
  const alpha = lit ? 1 : 0.35;

  const pulse = 0.5 + 0.5 * Math.sin(now / (open ? 340 : 800));

  // glow
  {
    const glowR = (open ? 26 : 12) + pulse * (open ? 12 : 4);
    const grad = ctx.createRadialGradient(px, py, 2, px, py, glowR);
    if (open) {
      grad.addColorStop(0, `rgba(255, 207, 110, ${0.45 * alpha})`);
      grad.addColorStop(1, "rgba(255, 207, 110, 0)");
    } else {
      grad.addColorStop(0, `rgba(110, 130, 160, ${0.18 * alpha})`);
      grad.addColorStop(1, "rgba(110, 130, 160, 0)");
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(px, py, glowR, 0, Math.PI * 2);
    ctx.fill();
  }

  // archway
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(px, py);
  const archH = CELL * 0.62;
  const archW = CELL * 0.44;

  // outer arch
  ctx.beginPath();
  ctx.moveTo(-archW / 2, archH / 2);
  ctx.lineTo(-archW / 2, -archW / 4);
  ctx.arc(0, -archW / 4, archW / 2, Math.PI, 0);
  ctx.lineTo(archW / 2, archH / 2);
  ctx.closePath();
  if (open) {
    const gateGrad = ctx.createLinearGradient(0, -archH / 2, 0, archH / 2);
    gateGrad.addColorStop(0, "#ffe6a8");
    gateGrad.addColorStop(1, "#e8a53a");
    ctx.fillStyle = gateGrad;
    ctx.shadowColor = "rgba(255, 207, 110, 0.8)";
    ctx.shadowBlur = 14;
  } else {
    ctx.fillStyle = "#242e40";
  }
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = 2;
  ctx.strokeStyle = open ? "#fff0cc" : "#4a5a74";
  ctx.stroke();

  // bars when locked
  if (!open) {
    ctx.strokeStyle = "#5a6a84";
    ctx.lineWidth = 2;
    for (let b = -1; b <= 1; b++) {
      ctx.beginPath();
      ctx.moveTo(b * (archW / 4), archH / 2);
      ctx.lineTo(b * (archW / 4), -archW / 4 + 2);
      ctx.stroke();
    }
    // small lock hint
    ctx.fillStyle = "#8a9ab4";
    ctx.beginPath();
    ctx.arc(0, 2, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------- player ----------

function drawPlayer(ctx, state, now) {
  const { px, py } = playerPixel(state, now);
  const p = state.player;

  // lantern glow
  const glowR = 26 + Math.sin(now / 500) * 3;
  const grad = ctx.createRadialGradient(px, py, 3, px, py, glowR * 2.2);
  grad.addColorStop(0, "rgba(255, 220, 150, 0.30)");
  grad.addColorStop(0.5, "rgba(255, 207, 110, 0.10)");
  grad.addColorStop(1, "rgba(255, 207, 110, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(px, py, glowR * 2.2, 0, Math.PI * 2);
  ctx.fill();

  // soft shadow under the delver
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(px, py + 9, 9, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // body: hooded delver as a rounded teardrop
  const bob = Math.sin(now / 300) * 1.2;
  ctx.save();
  ctx.translate(px, py + bob);
  ctx.fillStyle = "#d8b46a";
  ctx.strokeStyle = "#8a6a2c";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, -11);
  ctx.bezierCurveTo(8, -8, 9, 4, 6, 8);
  ctx.lineTo(-6, 8);
  ctx.bezierCurveTo(-9, 4, -8, -8, 0, -11);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // lantern held in front
  ctx.fillStyle = "#fff2cf";
  ctx.shadowColor = "rgba(255, 235, 180, 0.95)";
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(0, 1, 4.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;

  // face hint
  ctx.fillStyle = "#3a2c14";
  ctx.beginPath();
  ctx.arc(-2.5, -4, 1.1, 0, Math.PI * 2);
  ctx.arc(2.5, -4, 1.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------- vignette ----------

function drawVignette(ctx, state, now, w, h, originX, originY, zoom) {
  const { px, py } = playerPixel(state, now);
  const sx = px * zoom + originX;
  const sy = py * zoom + originY;

  // radial darkness closing in around the torch
  const outer = Math.max(w, h) * 0.85;
  const inner = 150 * zoom;
  const v = ctx.createRadialGradient(sx, sy, inner, sx, sy, outer);
  v.addColorStop(0, "rgba(4,6,10,0)");
  v.addColorStop(0.55, "rgba(4,6,10,0.22)");
  v.addColorStop(1, "rgba(4,6,10,0.72)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, w, h);
}

// ---------- minimap ----------

function drawMinimap(ctx, state, w, h) {
  const g = state.grid;
  if (!state.explored) return;

  // scale cells so the map box is ~MINIMAP_BOX px on its larger axis
  const scale = MINIMAP_BOX / Math.max(g.cols, g.rows);
  const cell = Math.max(2, Math.floor(scale * 2) / 2); // half-pixel steps
  const mw = g.cols * cell;
  const mh = g.rows * cell;

  const labelH = 16;
  const boxW = mw + MINIMAP_PAD * 2;
  const boxH = mh + MINIMAP_PAD * 2 + labelH;
  const ox = w - boxW - MINIMAP_PAD;
  const oy = MINIMAP_PAD;

  // frame
  ctx.fillStyle = "rgba(10, 14, 22, 0.88)";
  ctx.strokeStyle = "rgba(90, 110, 148, 1)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(ox, oy, boxW, boxH, 8);
  ctx.fill();
  ctx.stroke();
  // inner hairline for a crisp double border
  ctx.strokeStyle = "rgba(60, 76, 104, 0.8)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(ox + 2.5, oy + 2.5, boxW - 5, boxH - 5, 6);
  ctx.stroke();

  // label
  ctx.fillStyle = "rgba(200, 212, 230, 0.95)";
  ctx.font = "bold 10px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText("MAP", ox + MINIMAP_PAD, oy + 2.5 + labelH / 2 - 1);
  ctx.fillStyle = "rgba(147, 161, 181, 0.7)";
  ctx.font = "10px system-ui, sans-serif";
  ctx.textAlign = "right";
  ctx.fillText(
    `${state.explored.size}/${g.cols * g.rows}`,
    ox + boxW - MINIMAP_PAD,
    oy + 2.5 + labelH / 2 - 1
  );

  const mx = ox + MINIMAP_PAD;
  const my = oy + MINIMAP_PAD + labelH;

  // explored floor
  ctx.fillStyle = "rgba(86, 104, 134, 0.75)";
  for (const i of state.explored) {
    const x = i % g.cols;
    const y = Math.floor(i / g.cols);
    ctx.fillRect(mx + x * cell, my + y * cell, cell, cell);
  }

  // gems not yet collected (only explored ones)
  if (state.gems && state.collected) {
    ctx.fillStyle = "#57e6d5";
    for (const gem of state.gems) {
      const i = gem.y * g.cols + gem.x;
      if (state.collected.has(i) || !state.explored.has(i)) continue;
      ctx.fillRect(mx + gem.x * cell, my + gem.y * cell, cell, cell);
    }
  }

  // exit (only once explored)
  if (state.exit) {
    const ei = state.exit.y * g.cols + state.exit.x;
    if (state.explored.has(ei)) {
      ctx.fillStyle = state.exitOpen ? "#ffcf6e" : "#8a94a8";
      ctx.fillRect(mx + state.exit.x * cell, my + state.exit.y * cell, cell, cell);
    }
  }

  // player blip (always shown; gentle pulse)
  const pulse = 0.5 + 0.5 * Math.sin(now / 300);
  const p = state.player;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(mx + p.x * cell, my + p.y * cell, cell, cell);
  ctx.strokeStyle = `rgba(255, 207, 110, ${(0.3 + pulse * 0.4).toFixed(2)})`;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(
    mx + p.x * cell - 2,
    my + p.y * cell - 2,
    cell + 4,
    cell + 4
  );
}
