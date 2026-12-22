// Host-side inventory scan: reads every sibling space's space.json from
// ~/workspace/ts-spaces so the spaces registry can reflect what is actually
// on disk. Read-only; only slug/name/description/runtime leave this handler.
// Court's description is redacted here — its details stay in Court.
//
// Proven in Dayne's Spaces hub: the production artifact runtime is isolated
// and this scan usually sees only this space. The action treats an
// implausibly small scan (<5) as unavailable rather than truth, and the
// durable refresh path is the agent-pushed saveSync action.

import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { definePrivilegedContracts, definePrivilegedHandlers, z } from "@hatch/space-sdk";

// The contract argument is copied verbatim into the generated descriptor
// module (only `z` is in scope there), so the schema must be self-contained.
export const contracts = definePrivilegedContracts({
  readInventory: {
    request: z.object({}),
    response: z.object({
      scanned_at: z.string(),
      spaces: z.array(
        z.object({
          slug: z.string(),
          name: z.string(),
          description: z.string(),
          runtime: z.string(),
        }),
      ),
    }),
    timeoutMs: 15000,
  },
});

type ScannedSpace = { slug: string; name: string; description: string; runtime: string };

async function scanRoot(root: string): Promise<ScannedSpace[] | null> {
  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return null;
  }
  const spaces: ScannedSpace[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    let raw: string;
    try {
      raw = await readFile(join(root, entry.name, "space.json"), "utf8");
    } catch {
      continue; // not a space folder
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    const slug = typeof parsed.slug === "string" && parsed.slug ? parsed.slug : entry.name;
    spaces.push({
      slug,
      name: typeof parsed.name === "string" && parsed.name ? parsed.name : slug,
      description:
        slug === "court" ? "" : typeof parsed.description === "string" ? parsed.description : "",
      runtime: typeof parsed.runtime === "string" ? parsed.runtime : "",
    });
  }
  spaces.sort((a, b) => a.slug.localeCompare(b.slug));
  return spaces;
}

export const handlers = definePrivilegedHandlers(contracts, {
  async readInventory() {
    const candidates = [
      join(homedir(), "workspace", "ts-spaces"),
      "/home/hatch/workspace/ts-spaces",
      join(process.cwd(), ".."),
    ];
    let best: ScannedSpace[] = [];
    for (const root of [...new Set(candidates)]) {
      const found = await scanRoot(root);
      if (found && found.length > best.length) best = found;
    }
    return { scanned_at: new Date().toISOString(), spaces: best };
  },
});
