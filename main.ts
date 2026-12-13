/**
 * Glimmerdeep — dossier entrypoint.
 *
 * Glimmerdeep is an original cavern maze game: a lantern-lit delver explores
 * a braided (loopy) maze under fog-of-war, collecting gems to unseal the exit
 * arch while a timer and step counter track the run. Multiple levels grow in
 * size and darkness; best times persist in localStorage; sounds are
 * WebAudio-synthesized. The game itself is pure static files under game/ and
 * needs no network or build step — open game/index.html to play.
 *
 * How to run this script (Node 22, standard library only):
 *   MAKEFUN_OUTPUT_DIR=out node main.ts
 * It copies game/ (and screenshots/, if present) into the output dir and
 * builds a dossier.json via the vendored builder, then exits non-zero on any
 * DossierError.
 */

import { mkdir, cp, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, DossierError } from "./vendor/makefun-game.ts";
import type { DossierCaps } from "./vendor/makefun-game.ts";

const here = path.dirname(fileURLToPath(import.meta.url));

const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

async function main(): Promise<void> {
  await mkdir(outputDir, { recursive: true });
  await cp(path.join(here, "game"), path.join(outputDir, "game"), {
    recursive: true,
  });
  const shotsDir = path.join(here, "screenshots");
  if (existsSync(shotsDir)) {
    await cp(shotsDir, path.join(outputDir, "screenshots"), {
      recursive: true,
    });
  }
  const dossier = await buildDossier(outputDir, caps);
  await writeFile(path.join(outputDir, "dossier.json"), dossier, "utf8");
}

main().catch((err) => {
  if (err instanceof DossierError) {
    console.error(err.message);
    process.exitCode = 1;
    return;
  }
  throw err;
});
