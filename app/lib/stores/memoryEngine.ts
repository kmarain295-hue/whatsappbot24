import { atom } from 'nanostores';

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  memoryEngine — the UNIFIED memory system for canvas Memory nodes
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Replaces the previous THREE separate stores (plain per-node history,
 *  per-node neural state, localStorage long-term atom) with ONE engine that
 *  backs everything: agent retrieval, the live neural-tree visualization, the
 *  memory manager UI, and workflow export/import.
 *
 *  Key properties:
 *   - Stores full EXCHANGE PAIRS (user + assistant), fixing the old bug where
 *     retrieval only returned the user half — the agent now remembers its own
 *     previous answers too.
 *   - REAL vector-space embeddings (word unigrams + bigrams + char trigrams,
 *     sublinear TF, L2-normalized) with cosine-similarity retrieval.
 *   - ADAPTIVE hybrid retrieval: similarity + recency + importance (with
 *     time-decay), an adaptive count and a relevance floor — the agent gets
 *     exactly the right memories, not an arbitrary top-N.
 *   - PERSISTED in IndexedDB (thousands of records) — per-node brains plus a
 *     GLOBAL cross-session tier — replacing the 50-entry localStorage cap.
 *     Embeddings are cached in the records so reloads need zero recompute.
 *   - MEMORY LIFECYCLE: importance boosts on retrieval hits, time decay,
 *     near-duplicate merging (cosine > 0.95), consolidation of old clusters
 *     into compact "episode" summaries via the LLM (/api/memory-consolidate),
 *     and pinning that protects entries from consolidation + forgetting.
 *   - NON-BLOCKING: persistence is debounced + flushed on idle; force-layout
 *     + consolidation run through requestIdleCallback; nothing touches the
 *     main thread during runs.
 *   - RETRIEVAL EVENTS power the live neural tree: matched neurons fire,
 *     activation spreads along synapses, and the panel animates the cascade.
 *   - EXPORT/IMPORT: memory snapshots ride inside workflow.json (embeddings
 *     stripped; re-embedded deterministically on import), so exported
 *     workflows — including the Composio GitHub export — carry their brain.
 *
 *  SSR-safe: every browser API (indexedDB, localStorage, requestIdleCallback)
 *  is guarded; on the server the engine is simply empty.
 * ──────────────────────────────────────────────────────────────────────────
 */

/** The pseudo-nodeId used for the GLOBAL (cross-session, all-agent) tier. */
export const GLOBAL_NODE_ID = '__global__';

/** Embedding dimension — 256 dims gives the hash collisions room to spread. */
const EMBED_DIM = 256;

/** Hard cap of stored pairs per node brain (episodes count towards it). */
const NODE_CAP = 200;

/** Hard cap for the global tier. */
const GLOBAL_CAP = 400;

/** A brain is consolidated once it exceeds this many pairs. */
const CONSOLIDATE_ABOVE = 60;

/** How many old pairs a consolidation pass may absorb. */
const CONSOLIDATE_BATCH = 30;

/** Retrieval weights (similarity / recency / effective importance). */
const SIM_W = 0.62;
const REC_W = 0.16;
const IMP_W = 0.22;

/** Minimum hybrid score for a memory to be considered relevant. */
const RELEVANCE_FLOOR = 0.12;

/** Adaptive result-count bounds. */
const K_MIN = 3;
const K_MAX = 8;

/** Pairs more similar than this are treated as re-encounters (merged). */
const DEDUP_SIM = 0.95;

/** Day-based decay constants (in ms). */
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENCY_HALF_LIFE_DAYS = 14;
const IMPORTANCE_DECAY_DAYS = 30;

/* ════════════════════════════════════════════════════════════════════════ */
/*  Types                                                                    */
/* ════════════════════════════════════════════════════════════════════════ */

/** One stored exchange — a full user+assistant PAIR (the "neuron"). */
export interface MemoryPair {
  /** IndexedDB key. */
  id: string;

  /** Owning memory-node instance id, or GLOBAL_NODE_ID. */
  nodeId: string;
  userMessage: string;
  assistantResponse: string;
  ts: number;

  /** Human label of the agent that produced the exchange. */
  source: string;

  /** 0..1 — boosted on retrieval hits, drives retention + node size. */
  importance: number;
  hitCount: number;
  lastRetrieved: number;
  pinned: boolean;

  /** Consolidated summary record (compresses absorbedCount older pairs). */
  isEpisode: boolean;

  /** How many pairs an episode absorbed. */
  absorbedCount: number;

  /** Cached normalized embedding (cosine = dot product). */
  embedding: number[];

  /* ── Ephemeral visual state (NOT persisted) ── */
  /** Force-layout position, relative 0..1. */
  fx: number;
  fy: number;
  vx: number;
  vy: number;

  /** 0..1 activation from the last retrieval (persisted in-memory only). */
  activation: number;

  /** Spreading-activation display value (decays in the render loop). */
  visualActivation: number;

  /** When this neuron last fired (drives pulse animations). */
  fireTs: number;

  /** When this neuron was created (drives grow-in animation). */
  bornTs: number;
}

/** A synaptic connection between two neurons — weighted by cosine similarity. */
export interface MemorySynapse {
  from: string;
  to: string;

  /** Cosine similarity between the two embeddings (0..1). */
  weight: number;
}

/** A retrieval that just ran — powers the tree's activation cascade + stats. */
export interface RetrievalEvent {
  nodeId: string;
  query: string;
  matchedIds: string[];
  tookMs: number;
  ts: number;
}

/** A retrieved memory returned to the agent walk. */
export interface RetrievedMemory {
  pairId: string;
  userMessage: string;
  assistantResponse: string;
  ts: number;
  isEpisode: boolean;
  score: number;
}

/** Per-node instruction ("what should I always remember?"). */
export interface MemoryInstruction {
  key: string;
  value: string;
}

/** Serializable snapshot embedded in workflow exports. */
export interface MemorySnapshot {
  version: 1;
  exportedAt: number;
  instructions: Record<string, string>;

  /** Per memory-node pairs, keyed by node id. */
  nodes: Record<string, MemoryPairExport[]>;
  global: MemoryPairExport[];
}

/** A pair as serialized into exports (ephemeral visual fields + embedding stripped). */
export interface MemoryPairExport {
  id: string;
  userMessage: string;
  assistantResponse: string;
  ts: number;
  source: string;
  importance: number;
  hitCount: number;
  lastRetrieved: number;
  pinned: boolean;
  isEpisode: boolean;
  absorbedCount: number;
}

/** The live in-memory brain for one node (or the global tier). */
export interface NodeBrain {
  nodeId: string;

  /** Sorted by ts ascending. */
  pairs: MemoryPair[];

  /** Pairwise similarities above a small floor (kept deduped + sorted). */
  synapses: MemorySynapse[];
  lastRetrieval: RetrievalEvent | null;
}

/** Empty brain helper. */
const emptyBrain = (nodeId: string): NodeBrain => ({ nodeId, pairs: [], synapses: [], lastRetrieval: null });

/* ════════════════════════════════════════════════════════════════════════ */
/*  React-facing atoms (badges / manager list / activity chips)             */
/* ════════════════════════════════════════════════════════════════════════ */

/** Bumped on every engine mutation — components re-read via useStore. */
export const memoryVersion = atom(0);

/** Per-node stored-pair counts (keyed by nodeId incl. GLOBAL_NODE_ID). */
export const memoryNodeCounts = atom<Record<string, number>>({});

/** Per-node transient activity: 'reading' | 'writing' | 'idle'. */
export const memoryActivity = atom<Record<string, 'reading' | 'writing' | 'idle'>>({});

function bumpVersion() {
  memoryVersion.set(memoryVersion.get() + 1);
}

function refreshCounts() {
  const counts: Record<string, number> = {};

  for (const brain of brains.values()) {
    counts[brain.nodeId] = brain.pairs.length;
  }

  memoryNodeCounts.set(counts);
}

/** Set a node's transient activity chip (auto-clears after a moment). */
export function setMemoryActivity(nodeId: string, activity: 'reading' | 'writing' | 'idle') {
  const cur = { ...memoryActivity.get() };

  if (activity === 'idle') {
    delete cur[nodeId];
  } else {
    cur[nodeId] = activity;
  }

  memoryActivity.set(cur);
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Embedding — real vector-space model (word + bigram + char-trigram TF)   */
/* ════════════════════════════════════════════════════════════════════════ */

/*
 * Light stemming: strips the most common English inflections so "remember",
 * "remembers", "remembering" and "remembered" hash to the same token.
 */
function stem(word: string): string {
  if (word.length <= 4) {
    return word;
  }

  for (const suffix of ['ing', 'ers', 'ies']) {
    if (word.endsWith(suffix)) {
      return word.slice(0, -suffix.length) + (suffix === 'ies' ? 'y' : '');
    }
  }

  for (const suffix of ['ed', 'es', 'er', 's']) {
    if (word.endsWith(suffix)) {
      return word.slice(0, -suffix.length);
    }
  }

  return word;
}

/** Tokenize into stemmed words (lowercase alphanumerics, 2+ chars). */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2)
    .map(stem);
}

/**
 * Embed text into a normalized EMBED_DIM vector using the classic feature-
 * hashing vector-space model:
 *   - word unigrams (tf weight 2.0) — the main semantic signal
 *   - word bigrams (1.1) — captures short phrases ("api key")
 *   - character trigrams (0.45) — fuzzy robustness to typos/inflection
 * Sublinear TF (1 + ln tf) prevents repeated words from dominating, and the
 * final L2 normalization makes cosine similarity a plain dot product.
 */
export function embedText(text: string): number[] {
  const vec = new Float64Array(EMBED_DIM);
  const lower = text.toLowerCase();

  // ── word unigrams + bigrams ──
  const words = tokenize(text);
  const tf = new Map<string, number>();

  for (const w of words) {
    tf.set(w, (tf.get(w) ?? 0) + 1);
  }

  for (let i = 0; i < words.length - 1; i++) {
    const bg = `${words[i]}_${words[i + 1]}`;
    tf.set(bg, (tf.get(bg) ?? 0) + 1);
  }

  for (const [term, count] of tf) {
    const weight = term.includes('_') ? 1.1 : 2.0;
    const sublinear = 1 + Math.log(count);
    const h = hashStr(term);
    vec[h % EMBED_DIM] += weight * sublinear;
    vec[(h >>> 8) % EMBED_DIM] += weight * sublinear * 0.5; // second probe spreads collisions
  }

  // ── character trigrams ──
  for (let i = 0; i < lower.length - 2; i++) {
    const tri = lower.slice(i, i + 3);

    if (/[a-z0-9]{3}/.test(tri)) {
      vec[hashStr(tri) % EMBED_DIM] += 0.45;
    }
  }

  // ── L2 normalize ──
  let norm = 0;

  for (let i = 0; i < EMBED_DIM; i++) {
    norm += vec[i] * vec[i];
  }

  norm = Math.sqrt(norm) || 1;

  const out = new Array<number>(EMBED_DIM);

  for (let i = 0; i < EMBED_DIM; i++) {
    out[i] = vec[i] / norm;
  }

  return out;
}

/** Fast deterministic string hash (FNV-1a-ish, 32-bit). */
function hashStr(s: string): number {
  let h = 2166136261;

  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return h >>> 0;
}

/** Cosine similarity between two normalized embeddings (= dot product). */
export function cosineSimilarity(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  let dot = 0;

  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
  }

  return dot;
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Engine state + IndexedDB persistence                                    */
/* ════════════════════════════════════════════════════════════════════════ */

const DB_NAME = 'alphacode-memory';
const DB_VERSION = 1;
const PAIRS_STORE = 'pairs';
const META_STORE = 'meta';

const brains = new Map<string, NodeBrain>();
const instructions = new Map<string, string>();
const consolidationInFlight = new Set<string>();

let dbPromise: Promise<IDBDatabase | null> | null = null;
let loadPromise: Promise<void> | null = null;
let loaded = false;

/** Persist queue (debounced flush). */
const pendingPuts = new Map<string, MemoryPair>();
const pendingDeletes = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

const isClient = typeof window !== 'undefined';

/** True once IndexedDB state has been loaded (client-side). */
export function isMemoryLoaded(): boolean {
  return loaded;
}

/** Open (and upgrade) the IndexedDB database. Resolves null when unavailable. */
function openDB(): Promise<IDBDatabase | null> {
  if (!isClient || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;

      if (!db.objectStoreNames.contains(PAIRS_STORE)) {
        const store = db.createObjectStore(PAIRS_STORE, { keyPath: 'id' });
        store.createIndex('nodeId', 'nodeId', { unique: false });
        store.createIndex('ts', 'ts', { unique: false });
      }

      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });

  return dbPromise;
}

/** Serialize a pair for IndexedDB (strip ephemeral visual fields). */
function pairToRecord(pair: MemoryPair): Record<string, unknown> {
  return {
    id: pair.id,
    nodeId: pair.nodeId,
    userMessage: pair.userMessage,
    assistantResponse: pair.assistantResponse,
    ts: pair.ts,
    source: pair.source,
    importance: pair.importance,
    hitCount: pair.hitCount,
    lastRetrieved: pair.lastRetrieved,
    pinned: pair.pinned,
    isEpisode: pair.isEpisode,
    absorbedCount: pair.absorbedCount,
    embedding: pair.embedding,
  };
}

/** Queue a pair persist (debounced + flushed on idle). */
function queuePersist(pair: MemoryPair) {
  pendingDeletes.delete(pair.id);
  pendingPuts.set(pair.id, pair);

  if (!flushTimer) {
    flushTimer = setTimeout(() => flushPersistence(), 800);
  }
}

/** Queue a record delete. */
function queueDelete(pairId: string) {
  pendingPuts.delete(pairId);
  pendingDeletes.add(pairId);

  if (!flushTimer) {
    flushTimer = setTimeout(() => flushPersistence(), 800);
  }
}

/** Flush all queued writes/deletes to IndexedDB. */
async function flushPersistence() {
  flushTimer = null;

  const puts = [...pendingPuts.values()];
  const deletes = [...pendingDeletes];

  pendingPuts.clear();
  pendingDeletes.clear();

  if (puts.length === 0 && deletes.length === 0) {
    return;
  }

  const db = await openDB();

  if (!db) {
    return;
  }

  try {
    const tx = db.transaction([PAIRS_STORE], 'readwrite');
    const store = tx.objectStore(PAIRS_STORE);

    for (const pair of puts) {
      store.put(pairToRecord(pair));
    }

    for (const id of deletes) {
      store.delete(id);
    }
  } catch {
    // Persistence failures are non-fatal — the in-memory state stays correct.
  }
}

/** Read a meta value from IndexedDB. */
async function metaGet(key: string): Promise<string | null> {
  const db = await openDB();

  if (!db) {
    return null;
  }

  return new Promise((resolve) => {
    try {
      const req = db.transaction([META_STORE], 'readonly').objectStore(META_STORE).get(key);

      req.onsuccess = () => resolve((req.result as MemoryInstruction | undefined)?.value ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/** Write a meta value to IndexedDB. */
async function metaSet(key: string, value: string) {
  const db = await openDB();

  if (!db) {
    return;
  }

  try {
    db.transaction([META_STORE], 'readwrite').objectStore(META_STORE).put({ key, value });
  } catch {
    // Non-fatal.
  }
}

/*
 * ── Markov-ring layout ───────────────────────────────────────────────────
 * The brain renders as ONE evenly-spaced circle (Markov-chain style): every
 * neuron owns an equal angular slot — ordered chronologically around the
 * ring — all at the same radius. Synapses between similar memories cross
 * the open interior as chords, producing the dense web look, while ring
 * springs keep the perimeter perfectly circular and evenly spaced.
 */
export const MEMORY_RING_RADIUS = 0.44;

/** Radius of a neuron's "personal space" bubble (short-range repulsion only). */
const MEMORY_PERSONAL_SPACE = 0.11;

/** Peak personal-space force (linear falloff to zero at the bubble edge). */
const MEMORY_PERSONAL_FORCE = 0.004;

/**
 * Stable ring order — chronological (ts ascending). Shared by the layout's
 * angular slots and the perimeter synapses so both agree on who neighbours
 * whom on the circle.
 */
function ringOrder(brain: NodeBrain): MemoryPair[] {
  return [...brain.pairs].sort((a, b) => a.ts - b.ts);
}

/** Rebuild a record from IndexedDB into a full live MemoryPair. */
function recordToPair(rec: Record<string, unknown>, nodeId: string): MemoryPair {
  const embedding = Array.isArray(rec.embedding)
    ? (rec.embedding as number[])
    : embedText(`${rec.userMessage} ${rec.assistantResponse}`);

  /*
   * Bloom spawn: random angle near the center; the ring springs in
   * stepBrainLayout carry the neuron outward to its Markov-ring slot.
   */
  const ang = Math.random() * Math.PI * 2;
  const rad = 0.05 + Math.random() * 0.09;

  return {
    id: String(rec.id),
    nodeId,
    userMessage: String(rec.userMessage ?? ''),
    assistantResponse: String(rec.assistantResponse ?? ''),
    ts: Number(rec.ts ?? Date.now()),
    source: String(rec.source ?? 'unknown'),
    importance: Math.min(1, Math.max(0, Number(rec.importance ?? 0.4))),
    hitCount: Number(rec.hitCount ?? 0),
    lastRetrieved: Number(rec.lastRetrieved ?? 0),
    pinned: Boolean(rec.pinned),
    isEpisode: Boolean(rec.isEpisode),
    absorbedCount: Number(rec.absorbedCount ?? 0),
    embedding,

    // New memories bloom outward from the core toward their ring.
    fx: 0.5 + Math.cos(ang) * rad,
    fy: 0.5 + Math.sin(ang) * rad,
    vx: 0,
    vy: 0,
    activation: 0,
    visualActivation: 0,
    fireTs: 0,
    bornTs: Date.now(),
  };
}

/**
 * Recompute all synapses for a brain from the pair embeddings. Similarity
 * chords (cosine > 0.12) criss-cross the ring interior — the dense web —
 * while chronological ring neighbours are ALWAYS linked with a weight
 * floor so the circle's perimeter outline reads continuously.
 */
function rebuildSynapses(brain: NodeBrain) {
  const chords: MemorySynapse[] = [];
  const byKey = new Map<string, MemorySynapse>();
  const keyOf = (a: string, b: string) => (a < b ? `${a}#${b}` : `${b}#${a}`);

  for (let i = 0; i < brain.pairs.length; i++) {
    for (let j = i + 1; j < brain.pairs.length; j++) {
      const weight = cosineSimilarity(brain.pairs[i].embedding, brain.pairs[j].embedding);

      if (weight > 0.12) {
        const syn: MemorySynapse = { from: brain.pairs[i].id, to: brain.pairs[j].id, weight };
        chords.push(syn);
        byKey.set(keyOf(syn.from, syn.to), syn);
      }
    }
  }

  /*
   * Ring perimeter: chronological neighbours are ALWAYS linked — existing
   * chords get a weight floor, missing links are appended AFTER the cap —
   * so slicing for drawing performance can never punch a gap in the
   * circle's outline (the Markov-ring silhouette stays continuous).
   */
  const ordered = ringOrder(brain);
  const perimeter: MemorySynapse[] = [];
  const floored = new Set<string>();

  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i];
    const b = ordered[(i + 1) % ordered.length];

    if (a.id === b.id) {
      continue;
    }

    const key = keyOf(a.id, b.id);
    const existing = byKey.get(key);

    if (existing) {
      existing.weight = Math.max(existing.weight, 0.3);
      floored.add(key);
    } else {
      perimeter.push({ from: a.id, to: b.id, weight: 0.3 });
    }
  }

  // Strongest chords first (capped for drawing performance).
  chords.sort((a, b) => b.weight - a.weight);

  const capped = chords.slice(0, Math.max(0, 600 - perimeter.length));
  const cappedKeys = new Set(capped.map((s) => keyOf(s.from, s.to)));

  // Re-append any floored perimeter chord the cap sliced off.
  for (const syn of chords) {
    const key = keyOf(syn.from, syn.to);

    if (floored.has(key) && !cappedKeys.has(key)) {
      capped.push(syn);
      cappedKeys.add(key);
    }
  }

  brain.synapses = capped.concat(perimeter);
}

/** Get (or create) the live brain for a node. */
function getBrain(nodeId: string): NodeBrain {
  let brain = brains.get(nodeId);

  if (!brain) {
    brain = emptyBrain(nodeId);
    brains.set(nodeId, brain);
  }

  return brain;
}

/*
 * Migrate the old localStorage long-term store (`bolt.canvas.longTermMemory`,
 * role-tagged entries appended user-then-assistant) into global pairs.
 */
function migrateLegacyLongTermMemory() {
  if (!isClient) {
    return;
  }

  let legacy: Array<{ role: string; content: string; source?: string; ts: number }> | null = null;

  try {
    const raw = localStorage.getItem('bolt.canvas.longTermMemory');

    if (raw) {
      legacy = JSON.parse(raw);
    }
  } catch {
    legacy = null;
  }

  if (!legacy || legacy.length === 0) {
    return;
  }

  const brain = getBrain(GLOBAL_NODE_ID);
  let seq = brain.pairs.length;

  for (let i = 0; i < legacy.length; i += 2) {
    const user = legacy[i];
    const assistant = legacy[i + 1];

    if (!user) {
      break;
    }

    const pair = makePair(
      GLOBAL_NODE_ID,
      user.content,
      assistant && assistant.role === 'assistant' ? assistant.content : '',
      user.ts ?? Date.now(),
      user.source ?? 'legacy',
      seq++,
    );

    brain.pairs.push(pair);
  }

  try {
    localStorage.removeItem('bolt.canvas.longTermMemory');
  } catch {
    // Ignore.
  }
}

/** Construct a full MemoryPair (with embedding + visual state). */
function makePair(
  nodeId: string,
  userMessage: string,
  assistantResponse: string,
  ts: number,
  source: string,
  seq: number,
): MemoryPair {
  /*
   * Bloom spawn: random angle near the center; the ring springs in
   * stepBrainLayout carry the newborn outward to its Markov-ring slot.
   */
  const ang = Math.random() * Math.PI * 2;
  const rad = 0.05 + Math.random() * 0.09;

  return {
    id: `mp-${ts}-${seq}-${Math.floor(Math.random() * 1e6)}`,
    nodeId,
    userMessage,
    assistantResponse,
    ts,
    source,
    importance: 0.4,
    hitCount: 0,
    lastRetrieved: 0,
    pinned: false,
    isEpisode: false,
    absorbedCount: 0,
    embedding: embedText(`${userMessage}\n${assistantResponse}`),
    fx: 0.5 + Math.cos(ang) * rad,
    fy: 0.5 + Math.sin(ang) * rad,
    vx: 0,
    vy: 0,
    activation: 0,
    visualActivation: 0,
    fireTs: 0,
    bornTs: Date.now(),
  };
}

/**
 * Load all persisted state into memory (client-side, once). Safe to call
 * repeatedly — subsequent calls return the same promise.
 */
export function ensureMemoryLoaded(): Promise<void> {
  if (!isClient) {
    return Promise.resolve();
  }

  if (loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    const db = await openDB();

    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const req = db.transaction([PAIRS_STORE], 'readonly').objectStore(PAIRS_STORE).getAll();

          req.onsuccess = () => {
            const records = (req.result ?? []) as Array<Record<string, unknown>>;

            for (const rec of records) {
              const nodeId = String(rec.nodeId ?? GLOBAL_NODE_ID);
              getBrain(nodeId).pairs.push(recordToPair(rec, nodeId));
            }

            resolve();
          };

          req.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }

    // Load instructions + the migration flag.
    const migrated = await metaGet('migrated:legacy-v1');

    if (!migrated) {
      migrateLegacyLongTermMemory();
      metaSet('migrated:legacy-v1', '1');
    }

    // Sort brains by ts + rebuild synapses + force an initial layout spread.
    for (const brain of brains.values()) {
      brain.pairs.sort((a, b) => a.ts - b.ts);
      rebuildSynapses(brain);
      seedPositions(brain);
    }

    loaded = true;
    refreshCounts();
    bumpVersion();
  })();

  return loadPromise;
}

/**
 * Seed pairs directly onto their Markov-ring slots — the evenly-spaced
 * circle is visible the instant the tree opens (no waiting for the force
 * sim to settle into shape).
 */
function seedPositions(brain: NodeBrain) {
  const ordered = ringOrder(brain);
  const n = ordered.length;

  ordered.forEach((pair, i) => {
    const angle = -Math.PI / 2 + (Math.PI * 2 * i) / Math.max(1, n);

    pair.fx = 0.5 + Math.cos(angle) * MEMORY_RING_RADIUS;
    pair.fy = 0.5 + Math.sin(angle) * MEMORY_RING_RADIUS;
    pair.vx = 0;
    pair.vy = 0;
  });
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Writing memories                                                        */
/* ════════════════════════════════════════════════════════════════════════ */

/**
 * Store one exchange (user + assistant). Near-duplicates (cosine > 0.95) are
 * merged into the existing neuron as a re-encounter (importance boost) instead
 * of adding noise. Schedules consolidation when the brain grows past its
 * target.
 */
export async function addMemoryExchange(
  nodeId: string,
  userMessage: string,
  assistantResponse: string,
  source: string,
): Promise<void> {
  await ensureMemoryLoaded();

  const brain = getBrain(nodeId);
  const embedding = embedText(`${userMessage}\n${assistantResponse}`);

  // ── Dedup: merge near-identical exchanges ──
  let best: MemoryPair | null = null;
  let bestSim = 0;

  for (const pair of brain.pairs) {
    const sim = cosineSimilarity(embedding, pair.embedding);

    if (sim > bestSim) {
      bestSim = sim;
      best = pair;
    }
  }

  if (best && bestSim > DEDUP_SIM) {
    best.importance = Math.min(1, best.importance + 0.12);
    best.hitCount += 1;
    best.lastRetrieved = Date.now();
    best.fireTs = Date.now();
    best.visualActivation = 1;
    queuePersist(best);
    bumpVersion();

    return;
  }

  // ── New neuron ──
  const pair = makePair(nodeId, userMessage, assistantResponse, Date.now(), source, brain.pairs.length);

  pair.embedding = embedding;
  brain.pairs.push(pair);

  // Synapses to every existing neuron above the floor.
  for (const other of brain.pairs) {
    if (other.id === pair.id) {
      continue;
    }

    const weight = cosineSimilarity(embedding, other.embedding);

    if (weight > 0.12) {
      brain.synapses.push({ from: pair.id, to: other.id, weight });
    }
  }

  brain.synapses.sort((a, b) => b.weight - a.weight);
  brain.synapses = brain.synapses.slice(0, 600);

  /*
   * Ring perimeter: link the newborn to its chronological ring neighbours
   * (appended AFTER the cap) so the Markov ring's outline stays unbroken.
   */
  const ordered = ringOrder(brain);
  const newbornIdx = ordered.findIndex((p) => p.id === pair.id);

  if (newbornIdx >= 0 && ordered.length > 1) {
    for (const step of [-1, 1]) {
      const neighbour = ordered[(newbornIdx + step + ordered.length) % ordered.length];

      if (neighbour.id === pair.id) {
        continue;
      }

      const weight = cosineSimilarity(embedding, neighbour.embedding);

      if (weight <= 0.12) {
        brain.synapses.push({ from: pair.id, to: neighbour.id, weight: 0.3 });
      }
    }
  }

  queuePersist(pair);

  // ── Capacity: consolidate / forget beyond the cap ──
  const cap = nodeId === GLOBAL_NODE_ID ? GLOBAL_CAP : NODE_CAP;

  if (brain.pairs.length > cap) {
    forgetLowestValue(brain, brain.pairs.length - cap);
  } else if (brain.pairs.length > CONSOLIDATE_ABOVE) {
    scheduleConsolidation(nodeId);
  }

  refreshCounts();
  bumpVersion();
}

/** Delete the lowest-value (unpinned, unimportant, stale) pairs. */
function forgetLowestValue(brain: NodeBrain, count: number) {
  const ranked = [...brain.pairs]
    .filter((p) => !p.pinned)
    .map((p) => ({
      pair: p,
      value:
        p.importance * Math.exp(-((Date.now() - p.lastRetrieved) / IMPORTANCE_DECAY_DAYS / DAY_MS)) +
        (p.isEpisode ? 0.2 : 0),
    }))
    .sort((a, b) => a.value - b.value)
    .slice(0, count);

  const doomed = new Set(ranked.map((r) => r.pair.id));

  brain.pairs = brain.pairs.filter((p) => !doomed.has(p.id));

  /*
   * Rebuild from the survivors: forgetting removes perimeter links, and the
   * Markov ring's outline must heal around the gap (stale synapses to the
   * doomed pairs drop out automatically — only live pairs get re-linked).
   */
  rebuildSynapses(brain);

  for (const id of doomed) {
    queueDelete(id);
  }
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Retrieval — adaptive hybrid ranking + spreading activation              */
/* ════════════════════════════════════════════════════════════════════════ */

/**
 * Retrieve the most relevant memories for a query from one node's brain.
 *
 * Scoring is a hybrid of cosine similarity, recency (14-day half-life) and
 * effective importance (importance with 30-day retrieval decay). The result
 * count is ADAPTIVE — every memory above the relevance floor, clamped to
 * 3..8 — and matched neurons fire: activation + importance are boosted and
 * activation spreads along synapses so the neural tree animates the cascade.
 *
 * Returns full user+assistant pairs (the agent now remembers its answers too).
 */
export async function retrieveMemories(nodeId: string, query: string): Promise<RetrievedMemory[]> {
  await ensureMemoryLoaded();

  const brain = getBrain(nodeId);
  const started = performance.now();

  if (brain.pairs.length === 0 || !query.trim()) {
    return [];
  }

  const queryEmb = embedText(query);
  const now = Date.now();

  const scored = brain.pairs.map((pair) => {
    const sim = Math.max(0, cosineSimilarity(queryEmb, pair.embedding));
    const ageDays = (now - pair.ts) / DAY_MS;
    const recency = Math.exp(-ageDays / RECENCY_HALF_LIFE_DAYS);
    const sinceRetrievalDays = pair.lastRetrieved > 0 ? (now - pair.lastRetrieved) / DAY_MS : 30;
    const effectiveImportance = pair.importance * Math.exp(-sinceRetrievalDays / IMPORTANCE_DECAY_DAYS);
    const score = SIM_W * sim + REC_W * recency + IMP_W * effectiveImportance;

    return { pair, sim, score };
  });

  // Adaptive count: everything above the floor, clamped to K_MIN..K_MAX.
  const relevant = scored
    .filter((s) => s.score > RELEVANCE_FLOOR)
    .sort((a, b) => b.score - a.score)
    .slice(0, K_MAX);

  if (relevant.length === 0) {
    brain.lastRetrieval = { nodeId, query, matchedIds: [], tookMs: performance.now() - started, ts: now };
    bumpVersion();

    return [];
  }

  const floor = Math.min(relevant.length, K_MIN);
  const keep = relevant.slice(0, Math.max(floor, relevant.filter((s) => s.score > RELEVANCE_FLOOR * 1.6).length));

  // ── Fire the matched neurons + spread activation along synapses ──
  const pairById = new Map(brain.pairs.map((p) => [p.id, p]));
  const neighborsOf = new Map<string, Array<{ id: string; weight: number }>>();

  for (const syn of brain.synapses) {
    for (const [a, b] of [
      [syn.from, syn.to],
      [syn.to, syn.from],
    ]) {
      const list = neighborsOf.get(a) ?? [];
      list.push({ id: b, weight: syn.weight });
      neighborsOf.set(a, list);
    }
  }

  for (const { pair, sim } of keep) {
    pair.activation = Math.max(0.15, sim);
    pair.visualActivation = 1;
    pair.fireTs = now;
    pair.hitCount += 1;
    pair.lastRetrieved = now;
    pair.importance = Math.min(1, pair.importance + 0.06);
    queuePersist(pair);

    // Spread to the strongest neighbors (capped so the graph doesn't flash).
    const neighbors = (neighborsOf.get(pair.id) ?? []).sort((a, b) => b.weight - a.weight).slice(0, 6);

    for (const nb of neighbors) {
      const target = pairById.get(nb.id);

      if (target) {
        target.visualActivation = Math.max(target.visualActivation, pair.activation * nb.weight * 0.55);
        target.fireTs = now;
      }
    }
  }

  brain.lastRetrieval = {
    nodeId,
    query,
    matchedIds: keep.map((k) => k.pair.id),
    tookMs: performance.now() - started,
    ts: now,
  };

  bumpVersion();

  return keep.map(({ pair, score }) => ({
    pairId: pair.id,
    userMessage: pair.userMessage,
    assistantResponse: pair.assistantResponse,
    ts: pair.ts,
    isEpisode: pair.isEpisode,
    score,
  }));
}

/** Retrieve from the GLOBAL cross-session tier (small fixed count). */
export async function retrieveGlobalMemories(query: string, n = 3): Promise<RetrievedMemory[]> {
  const results = await retrieveMemories(GLOBAL_NODE_ID, query);

  return results.slice(0, n);
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Consolidation — compress old clusters into episode summaries            */
/* ════════════════════════════════════════════════════════════════════════ */

/** Schedule consolidation on idle (never blocks a run). */
function scheduleConsolidation(nodeId: string) {
  if (consolidationInFlight.has(nodeId)) {
    return;
  }

  const run = () => consolidateNodeMemory(nodeId).catch(() => undefined);

  if (isClient && 'requestIdleCallback' in window) {
    window.requestIdleCallback(run, { timeout: 4000 });
  } else {
    setTimeout(run, 1500);
  }
}

/**
 * Consolidate one node's brain: cluster the oldest non-pinned pairs by
 * similarity, ask the LLM to compress each cluster into a single episode
 * summary, and replace the cluster with that episode. Falls back to a local
 * extractive summary when the API is unavailable.
 */
export async function consolidateNodeMemory(nodeId: string): Promise<number> {
  await ensureMemoryLoaded();

  if (consolidationInFlight.has(nodeId)) {
    return 0;
  }

  consolidationInFlight.add(nodeId);

  try {
    const brain = getBrain(nodeId);
    const candidates = brain.pairs
      .filter((p) => !p.pinned && !p.isEpisode)
      .sort((a, b) => a.ts - b.ts)
      .slice(0, CONSOLIDATE_BATCH);

    // Clusters need at least a few memories to be worth compressing.
    if (candidates.length < 6) {
      return 0;
    }

    // ── Union-find clustering (similarity > 0.4 joins) ──
    const parent = new Map<string, string>();

    const find = (x: string): string => {
      let root = x;

      while (parent.get(root) !== root) {
        root = parent.get(root) ?? root;
      }

      return root;
    };

    const union = (a: string, b: string) => {
      const ra = find(a);
      const rb = find(b);

      if (ra !== rb) {
        parent.set(ra, rb);
      }
    };

    for (const c of candidates) {
      parent.set(c.id, c.id);
    }

    for (let i = 0; i < candidates.length; i++) {
      for (let j = i + 1; j < candidates.length; j++) {
        if (cosineSimilarity(candidates[i].embedding, candidates[j].embedding) > 0.4) {
          union(candidates[i].id, candidates[j].id);
        }
      }
    }

    const clusters = new Map<string, MemoryPair[]>();

    for (const c of candidates) {
      const root = find(c.id);
      const list = clusters.get(root) ?? [];
      list.push(c);
      clusters.set(root, list);
    }

    // Only clusters with 2+ members get compressed; singletons survive as-is.
    const compressible = [...clusters.values()].filter((list) => list.length >= 2).slice(0, 8);
    const absorbedIds = new Set(compressible.flatMap((list) => list.map((p) => p.id)));

    if (compressible.length === 0) {
      return 0;
    }

    // ── Ask the LLM for compact episode summaries (fallback: extractive) ──
    const summaries: string[] = [];

    try {
      const res = await fetch('/api/memory-consolidate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clusters: compressible.map((list) =>
            list
              .slice(0, 14)
              .map((p) => `User: ${p.userMessage.slice(0, 160)}\nAssistant: ${p.assistantResponse.slice(0, 160)}`),
          ),
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { summaries?: string[] };
        summaries.push(...(data.summaries ?? []));
      }
    } catch {
      // Fall through to extractive summaries.
    }

    // ── Replace clusters with episode neurons ──
    const now = Date.now();

    for (let i = 0; i < compressible.length; i++) {
      const list = compressible[i];
      const llmSummary = summaries[i];
      const summary =
        (llmSummary && llmSummary.trim()) ||
        `${list[0].userMessage.slice(0, 90)}${list.length > 1 ? ` (+${list.length - 1} related exchanges)` : ''}`;
      const episode = makePair(nodeId, summary, '', now + i, `${list[0].source} (consolidated)`, brain.pairs.length);

      episode.isEpisode = true;
      episode.absorbedCount = list.length;
      episode.importance = Math.min(1, 0.35 + list.reduce((sum, p) => sum + p.importance, 0) / (list.length * 2));
      brain.pairs.push(episode);
      queuePersist(episode);
    }

    brain.pairs = brain.pairs.filter((p) => !absorbedIds.has(p.id));

    for (const id of absorbedIds) {
      queueDelete(id);
    }

    rebuildSynapses(brain);
    refreshCounts();
    bumpVersion();

    return compressible.length;
  } finally {
    consolidationInFlight.delete(nodeId);
  }
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Manager operations (pin / edit / delete / clear / search)               */
/* ════════════════════════════════════════════════════════════════════════ */

/** All pairs of one brain (newest first), safe before load completes. */
export function getMemoryPairs(nodeId: string): MemoryPair[] {
  const brain = brains.get(nodeId);

  return brain ? [...brain.pairs].sort((a, b) => b.ts - a.ts) : [];
}

/** Toggle a pair's pin (pinned entries survive consolidation + forgetting). */
export async function toggleMemoryPin(pairId: string): Promise<void> {
  await ensureMemoryLoaded();

  for (const brain of brains.values()) {
    const pair = brain.pairs.find((p) => p.id === pairId);

    if (pair) {
      pair.pinned = !pair.pinned;
      queuePersist(pair);
      bumpVersion();

      return;
    }
  }
}

/** Edit a pair's contents (re-embeds so future retrieval stays accurate). */
export async function updateMemoryPair(pairId: string, userMessage: string, assistantResponse: string): Promise<void> {
  await ensureMemoryLoaded();

  for (const brain of brains.values()) {
    const pair = brain.pairs.find((p) => p.id === pairId);

    if (pair) {
      pair.userMessage = userMessage;
      pair.assistantResponse = assistantResponse;
      pair.embedding = embedText(`${userMessage}\n${assistantResponse}`);
      queuePersist(pair);
      rebuildSynapses(brain);
      bumpVersion();

      return;
    }
  }
}

/** Delete a single pair. */
export async function deleteMemoryPair(pairId: string): Promise<void> {
  await ensureMemoryLoaded();

  for (const brain of brains.values()) {
    const idx = brain.pairs.findIndex((p) => p.id === pairId);

    if (idx >= 0) {
      brain.pairs.splice(idx, 1);

      // Rebuild so the ring perimeter heals around the removed neuron.
      rebuildSynapses(brain);
      queueDelete(pairId);
      refreshCounts();
      bumpVersion();

      return;
    }
  }
}

/** Clear one node's brain (or the global tier). */
export async function clearNodeMemory(nodeId: string): Promise<void> {
  await ensureMemoryLoaded();

  const brain = getBrain(nodeId);

  for (const pair of brain.pairs) {
    queueDelete(pair.id);
  }

  brain.pairs = [];
  brain.synapses = [];
  brain.lastRetrieval = null;
  refreshCounts();
  bumpVersion();
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Per-node instruction ("what should I always remember?")                 */
/* ════════════════════════════════════════════════════════════════════════ */

/** Get a memory node's instruction (cached; empty string when unset). */
export function getMemoryInstruction(nodeId: string): string {
  return instructions.get(nodeId) ?? '';
}

/** All loaded instructions (for exports). */
export function getAllMemoryInstructions(): Record<string, string> {
  return Object.fromEntries(instructions);
}

/** Save a memory node's instruction (persisted to IndexedDB). */
export async function setMemoryInstruction(nodeId: string, value: string): Promise<void> {
  await ensureMemoryLoaded();

  instructions.set(nodeId, value);
  await metaSet(`instruction:${nodeId}`, value);
  bumpVersion();
}

/** Load one instruction into the cache (called during engine load + panel open). */
async function loadInstruction(nodeId: string): Promise<void> {
  const value = await metaGet(`instruction:${nodeId}`);

  instructions.set(nodeId, value ?? '');
}

/** Ensure instructions for a set of nodes are in the cache. */
export async function ensureInstructionsLoaded(nodeIds: string[]): Promise<void> {
  await ensureMemoryLoaded();

  for (const id of nodeIds) {
    if (!instructions.has(id)) {
      await loadInstruction(id);
    }
  }
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Export / import (workflow.json carries the brain)                       */
/* ════════════════════════════════════════════════════════════════════════ */

/** Build a serializable snapshot (embeddings + visual state stripped). */
export async function exportMemorySnapshot(): Promise<MemorySnapshot> {
  await ensureMemoryLoaded();

  const toExport = (pair: MemoryPair): MemoryPairExport => ({
    id: pair.id,
    userMessage: pair.userMessage,
    assistantResponse: pair.assistantResponse,
    ts: pair.ts,
    source: pair.source,
    importance: pair.importance,
    hitCount: pair.hitCount,
    lastRetrieved: pair.lastRetrieved,
    pinned: pair.pinned,
    isEpisode: pair.isEpisode,
    absorbedCount: pair.absorbedCount,
  });

  const nodes: Record<string, MemoryPairExport[]> = {};
  let global: MemoryPairExport[] = [];

  for (const brain of brains.values()) {
    if (brain.nodeId === GLOBAL_NODE_ID) {
      global = brain.pairs.map(toExport);
    } else if (brain.pairs.length > 0) {
      nodes[brain.nodeId] = brain.pairs.map(toExport);
    }
  }

  return {
    version: 1,
    exportedAt: Date.now(),
    instructions: getAllMemoryInstructions(),
    nodes,
    global,
  };
}

/**
 * Restore a snapshot. `idRemap` maps OLD node ids → NEW node ids (workflow
 * import reassigns instance ids); pairs are re-embedded locally (embeddings
 * are stripped from exports) and re-persisted. Also used by the memory
 * manager's file import with no remap.
 */
export async function importMemorySnapshot(
  snapshot: Partial<MemorySnapshot> | undefined,
  idRemap?: Map<string, string>,
): Promise<number> {
  if (!snapshot) {
    return 0;
  }

  await ensureMemoryLoaded();

  let imported = 0;
  const ingest = (nodeId: string, pairs: MemoryPairExport[] | undefined) => {
    if (!pairs || pairs.length === 0) {
      return;
    }

    const brain = getBrain(nodeId);
    let seq = brain.pairs.length;

    for (const rec of pairs) {
      const pair = makePair(nodeId, rec.userMessage, rec.assistantResponse, rec.ts, rec.source, seq++);

      pair.importance = rec.importance ?? 0.4;
      pair.hitCount = rec.hitCount ?? 0;
      pair.lastRetrieved = rec.lastRetrieved ?? 0;
      pair.pinned = Boolean(rec.pinned);
      pair.isEpisode = Boolean(rec.isEpisode);
      pair.absorbedCount = rec.absorbedCount ?? 0;
      brain.pairs.push(pair);
      queuePersist(pair);
      imported += 1;
    }

    brain.pairs.sort((a, b) => a.ts - b.ts);
    rebuildSynapses(brain);
    seedPositions(brain);
  };

  /*
   * Per-node brains (remapped to the imported nodes' fresh ids). Without a
   * remap (the Manager's Import button) pairs restore under their ORIGINAL
   * node ids — same fallback the instructions loop below uses.
   */
  for (const [oldNodeId, pairs] of Object.entries(snapshot.nodes ?? {})) {
    ingest(idRemap?.get(oldNodeId) ?? oldNodeId, pairs);
  }

  // Global tier + instructions.
  ingest(GLOBAL_NODE_ID, snapshot.global);

  for (const [nodeId, value] of Object.entries(snapshot.instructions ?? {})) {
    const newNodeId = idRemap?.get(nodeId) ?? nodeId;

    instructions.set(newNodeId, value);
    metaSet(`instruction:${newNodeId}`, value);
  }

  refreshCounts();
  bumpVersion();

  return imported;
}

/* ════════════════════════════════════════════════════════════════════════ */
/*  Live view accessors (neural tree panel)                                 */
/* ════════════════════════════════════════════════════════════════════════ */

/*
 * The live brain reference for the neural-tree render loop. The panel reads
 * this object EVERY FRAME and mutates visual fields in place — no React
 * re-render needed. Do not hold this across loads; re-read each frame.
 */
export function getLiveBrain(nodeId: string): NodeBrain {
  return getBrain(nodeId);
}

/** Latest retrieval event for stats (null when none). */
export function getLastRetrieval(nodeId: string): RetrievalEvent | null {
  return brains.get(nodeId)?.lastRetrieval ?? null;
}

/**
 * One simulation step (called by the tree's rAF loop — small steps keep the
 * motion smooth without hogging the main thread). MARKOV-RING layout: every
 * neuron owns an equal angular slot (chronological order) on a single
 * circle. A radial spring pins the ring radius, a tangential spring glides
 * each neuron to its slot angle, and a SHORT-RANGE "personal space"
 * repulsion — sized to the ring's slot spacing — separates genuine overlaps
 * (newborns blooming outward from the center) without fighting the ring
 * geometry. Synapse springs act only as gentle organic hints so the
 * similar-memory lean never breaks the evenly-spaced perimeter.
 */
export function stepBrainLayout(brain: NodeBrain, iterations = 1) {
  const n = brain.pairs.length;

  if (n === 0) {
    return;
  }

  // Equal angular slots in chronological order, starting at 12 o'clock.
  const slot = new Map<string, number>();

  ringOrder(brain).forEach((p, i) => {
    slot.set(p.id, -Math.PI / 2 + (Math.PI * 2 * i) / n);
  });

  /*
   * Personal space shrinks with crowd size: ~90% of the expected slot
   * spacing means settled ring neighbours never repel — only real overlaps
   * push apart, so the tangential springs hold the polygon perfect.
   */
  const personal = Math.min(MEMORY_PERSONAL_SPACE, ((Math.PI * 2 * MEMORY_RING_RADIUS) / n) * 0.9);

  const pairById = new Map(brain.pairs.map((p) => [p.id, p]));

  for (let iter = 0; iter < iterations; iter++) {
    // Personal-space repulsion — only within the adaptive bubble.
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = brain.pairs[i];
        const b = brain.pairs[j];
        let dx = b.fx - a.fx;
        let dy = b.fy - a.fy;
        let dist = Math.sqrt(dx * dx + dy * dy);

        if (dist < 0.0005) {
          dx = (Math.random() - 0.5) * 0.001;
          dy = (Math.random() - 0.5) * 0.001;
          dist = 0.001;
        }

        if (dist >= personal) {
          continue;
        }

        const force = MEMORY_PERSONAL_FORCE * (1 - dist / personal);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Synapse springs — gentle similarity hints (ring springs dominate).
    for (const syn of brain.synapses) {
      const a = pairById.get(syn.from);
      const b = pairById.get(syn.to);

      if (!a || !b) {
        continue;
      }

      const dx = b.fx - a.fx;
      const dy = b.fy - a.fy;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
      const force = (dist - 0.24) * syn.weight * 0.003;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Ring springs: radial onto the circle + tangential to the slot angle.
    for (const pair of brain.pairs) {
      let dx = pair.fx - 0.5;
      let dy = pair.fy - 0.5;
      let dist = Math.sqrt(dx * dx + dy * dy);
      const target = slot.get(pair.id) ?? -Math.PI / 2;

      if (dist < 0.002) {
        // Degenerate exact-center point — nudge along the slot direction.
        dx = Math.cos(target) * 0.002;
        dy = Math.sin(target) * 0.002;
        dist = 0.002;
      }

      const ux = dx / dist;
      const uy = dy / dist;

      /*
       * Radial spring onto the ring, plus a stiffer containment push once
       * past the rim. Inside the circle it is negative — newborns bloom
       * outward from the center toward their slot.
       */
      const overshoot = Math.max(0, dist - MEMORY_RING_RADIUS);
      const radial = (dist - MEMORY_RING_RADIUS) * 0.02 + overshoot * 0.08;

      pair.vx -= ux * radial;
      pair.vy -= uy * radial;

      // Tangential spring toward the slot (shortest arc around the circle).
      let dAng = target - Math.atan2(dy, dx);

      while (dAng > Math.PI) {
        dAng -= Math.PI * 2;
      }

      while (dAng < -Math.PI) {
        dAng += Math.PI * 2;
      }

      const tangential = dAng * 0.02;

      pair.vx += -uy * tangential;
      pair.vy += ux * tangential;

      pair.fx += pair.vx;
      pair.fy += pair.vy;

      // Hard clamp: project anything beyond the rim back onto the circle.
      dx = pair.fx - 0.5;
      dy = pair.fy - 0.5;
      dist = Math.sqrt(dx * dx + dy * dy);

      if (dist > MEMORY_RING_RADIUS) {
        pair.fx = 0.5 + (dx / dist) * MEMORY_RING_RADIUS;
        pair.fy = 0.5 + (dy / dist) * MEMORY_RING_RADIUS;
      }

      pair.vx *= 0.72;
      pair.vy *= 0.72;
    }
  }
}
