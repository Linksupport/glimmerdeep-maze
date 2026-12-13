# Glimmerdeep — a maze of light and greed

An original cavern-delving maze game, built as pure static files under `game/`.
No build step, no network, no external assets or fonts. Open
`game/index.html` in desktop Chrome and play offline.

You are a lantern-bearing delver in the Glimmerdeep. Your torch shows only a
few paces; the map fills in as you explore. Collect every gem to unseal the
exit arch, then step through to descend to the next level. Mazes are braided
(loopy, not perfect), so there are multiple routes — the timer and step
counter reward the smart ones. Best time per level is kept in localStorage.

## Files

- `game/index.html` — page, HUD DOM, screens, win overlay
- `game/style.css` — all styling (system fonts only)
- `game/src/maze.js` — seeded RNG (mulberry32), braided maze generation,
  gem/exit placement, BFS pathfinding, torch visibility
- `game/src/audio.js` — WebAudio-synthesized bleeps (step/collect/click/win/deny),
  mute toggle, unlocked on first user gesture
- `game/src/render.js` — canvas painting: fog-of-war, animated player, exit
  arch, gems, breadcrumb trail, path preview, minimap, torch vignette
- `game/src/game.js` — state, levels, input, HUD, win flow, bests, shot modes

## Controls

- **Move** — WASD or arrow keys (hold to keep walking; last key pressed wins)
- **Travel** — click any reachable floor tile: BFS routes you there, walking
  the path cell by cell; pressing a movement key cancels the auto-path
- **Restart level** — `R` or the Restart button
- **Mute** — `M` or the Sound button (state persists)
- **Next level** — "Descend deeper" button on the win overlay (Enter also works)

Pressing any movement key on the title screen starts the game immediately.

## Mechanics

- Fog of war: unexplored cells are pitch dark, explored-but-unlit cells are
  dim, torchlit cells are bright. Light passes only through open passages.
- Gems gate the exit: the arch stays barred until every gem on the level is
  collected. Gems sparkle and show on the minimap once explored.
- Trail breadcrumbs fade behind you; queued click-paths are drawn in blue.
- Levels grow: 15×11 up to 43×25, 3→8 gems, and the torch radius shrinks
  every other level (6 down to 3), so deeper floors feel darker.
- Score on the win screen = 150 per gem + up to 1200 for step efficiency
  against the BFS shortest-path par to the exit.

## Screenshot modes

Deterministic, render without any user input, driven by query params:

- `game/index.html?shot=start` — the title screen
- `game/index.html?shot=play` — mid-game state: the delver has walked to the
  first gem and halfway to the exit, remaining route queued, HUD populated
- `game/index.html?shot=end` — a fully cleared level with the win overlay
  showing time/steps/gems/score

`?seed=N` makes maze generation deterministic (seeded RNG; the base seed also
feeds per-level seeds). Without `?seed=`, normal play uses a random seed; shot
modes default to seed 1337 so they are always reproducible. Shot modes ignore
all input (keyboard, clicks, buttons) and use a fixed render timestamp.
