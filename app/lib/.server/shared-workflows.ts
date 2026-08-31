import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Shared-workflow storage (server only)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Backing store for the "Share via link" feature in the canvas header's
 *  download/export dropdown. A shared workflow is a JSON file on the server
 *  filesystem, under:
 *
 *      <project>/.data/shared-workflows/<id>.json
 *
 *  Each file holds the canvas export essentials (nodes + edges) plus a name
 *  and a creation timestamp. The 12-character id is unambiguous base32-ish
 *  (no 0/o/1/l/i) so links stay short and safely copyable. Reads validate the
 *  id charset so a crafted URL can never traverse the filesystem.
 *
 *  Housekeeping on write: at most MAX_ENTRIES files are kept (oldest are
 *  pruned by mtime) and each payload is capped at MAX_BYTES so a runaway
 *  canvas can't fill the disk.
 */

const STORAGE_DIR = path.join(process.cwd(), '.data', 'shared-workflows');
const MAX_ENTRIES = 200;
const MAX_BYTES = 2 * 1024 * 1024; // 2 MB per workflow

/* Unambiguous alphabet (no 0/o, 1/l/i) for share ids. */
const ID_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

export interface StoredSharedWorkflow {
  id: string;
  name: string;
  workflow: unknown;
  createdAt: number;
}

function makeId(len = 12): string {
  const bytes = randomBytes(len);
  let out = '';

  for (let i = 0; i < len; i++) {
    out += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
  }

  return out;
}

/* A share id is only ever filesystem-safe if it matches this pattern. */
const ID_PATTERN = /^[a-z0-9]{4,24}$/;

function ensureStorageDir() {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}

/**
 * Validate that a candidate workflow looks like a canvas export (an object
 * carrying `nodes` and `edges` arrays). Returns a normalized copy or null.
 */
export function normalizeWorkflow(input: unknown): { nodes: unknown[]; edges: unknown[] } | null {
  const wf = (typeof input === 'string' ? safeParse(input) : input) as Record<string, unknown> | null;

  if (!wf || typeof wf !== 'object' || Array.isArray(wf.nodes) === false || Array.isArray(wf.edges) === false) {
    return null;
  }

  return { nodes: wf.nodes, edges: wf.edges };
}

function safeParse(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/**
 * Persist a workflow and return its share id. Prunes the oldest entries when
 * the cap is exceeded. Throws on oversized payloads — the route maps that to
 * a 413 response.
 */
export function saveSharedWorkflow(workflow: unknown, name?: string): { id: string; createdAt: number } {
  const normalized = normalizeWorkflow(workflow);

  if (!normalized) {
    throw new Error('invalid-workflow');
  }

  ensureStorageDir();

  const createdAt = Date.now();
  const id = makeId();
  const record: StoredSharedWorkflow = {
    id,
    name: typeof name === 'string' ? name.slice(0, 120) : '',
    workflow: normalized,
    createdAt,
  };

  const payload = JSON.stringify(record);

  if (payload.length > MAX_BYTES) {
    throw new Error('too-large');
  }

  fs.writeFileSync(path.join(STORAGE_DIR, `${id}.json`), payload, 'utf-8');
  pruneOldEntries();

  return { id, createdAt };
}

/** Read a shared workflow by id. Returns null when missing or unreadable. */
export function getSharedWorkflow(id: string): StoredSharedWorkflow | null {
  if (!ID_PATTERN.test(id)) {
    return null;
  }

  const file = path.join(STORAGE_DIR, `${id}.json`);

  try {
    const raw = fs.readFileSync(file, 'utf-8');
    const parsed = JSON.parse(raw) as StoredSharedWorkflow;

    if (!parsed || typeof parsed !== 'object' || !parsed.workflow) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

/** Keep at most MAX_ENTRIES files — drop the oldest (by mtime). */
function pruneOldEntries() {
  try {
    const files = fs
      .readdirSync(STORAGE_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const full = path.join(STORAGE_DIR, f);

        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => a.mtime - b.mtime);

    const excess = files.length - MAX_ENTRIES;

    for (let i = 0; i < excess; i++) {
      fs.rmSync(files[i].full, { force: true });
    }
  } catch {
    // Storage housekeeping must never fail a share save.
  }
}
