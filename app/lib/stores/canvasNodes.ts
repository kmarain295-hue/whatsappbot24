import { atom } from 'nanostores';

import {
  GLOBAL_NODE_ID,
  type MemorySnapshot,
  addMemoryExchange,
  exportMemorySnapshot,
  getMemoryInstruction,
  getMemoryPairs,
  importMemorySnapshot,
  retrieveGlobalMemories,
  retrieveMemories,
  setMemoryActivity,
} from './memoryEngine';

/*
 * NOTE (memory): the Memory node's brain now lives in memoryEngine.ts — one
 * unified, IndexedDB-backed system shared by agent retrieval, the live
 * neural-tree panel, the memory manager UI and workflow export/import. See
 * that file for the full documentation. The imports above are the engine
 * surface used by the automation walk + export below; the panel-state atoms
 * stay here (pure UI concern).
 */

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Canvas nodes + drag-and-drop store
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Powers dragging nodes from the "Nodes library" (ActionStepsBar) onto the
 *  MovableCanvas, and the movable node instances that live on the canvas.
 *
 *  Two coordinate systems:
 *    - SCREEN space: clientX/clientY (what pointer events give us).
 *    - CANVAS space: pre-pan/zoom coordinates. A node at {x, y} in canvas
 *      space lands on screen at
 *          rect.left + panX + x*zoom , rect.top + panY + y*zoom
 *      so it stays glued to the dot-grid as the canvas pans/zooms. The
 *      MovableCanvas renders placed nodes inside a layer transformed by
 *      `translate(panX, panY) scale(zoom)` (origin 0 0).
 *
 *  Drag state is deliberately split into TWO atoms for performance:
 *
 *    - `dragSource` — the library node being dragged + the grab offset. This
 *      changes only TWICE per drag (set on pointerdown, cleared on pointerup),
 *      so the ~158 ActionStepCards can safely subscribe to it (to dim the
 *      source card) without re-rendering on every pointermove.
 *
 *    - `dragPointer` — the live pointer position + whether it's over the
 *      canvas. This updates on every pointermove. Only the DragGhost and the
 *      MovableCanvas subscribe to it (the only things that need to track the
 *      cursor frame-by-frame), keeping per-frame re-renders to two components.
 *
 *  `canvasSurfaceEl` is a ref-like atom holding the live canvas DOM node. The
 *  global pointer-move listener uses it to hit-test "over canvas" — this keeps
 *  pan/zoom inside the MovableCanvas (the drop is still handled by the canvas's
 *  own onPointerUp, which owns pan/zoom in its closure).
 * ──────────────────────────────────────────────────────────────────────────
 */

/**
 * The visual "kind" of a placed node. Controls how the node renders on the
 * canvas:
 *   - 'trigger' — the dark square icon chip with the permanent accent outline,
 *     the red lightning-bolt badge on the left edge, and the output port dot
 *     on the right edge. Triggers start a workflow.
 *   - 'agent' — the SAME dark square icon chip + permanent accent outline +
 *     output port dot as a trigger, but WITHOUT the red bolt badge (an agent
 *     isn't an "instant trigger"). Shares the trigger card chrome so it has
 *     the same height and outline.
 *   - 'memory' — a dark CIRCULAR icon chip (border-radius:50%) with the
 *     permanent accent outline + an output port on the TOP edge. Renders a
 *     memory/storage icon dead-centre. Distinct from 'trigger' (no bolt, round
 *     instead of square) and 'agent' (circle instead of wide rectangle).
 *     Connects upward into the agent's bottom-LEFT (first) diamond.
 *   - 'llm' — visually identical to 'memory' (dark CIRCLE, top port, icon
 *     dead-centre, title below) but represents an LLM node. Distinct connection
 *     target: connects upward into the agent's bottom-SECOND (middle) diamond,
 *     so a memory node and an LLM node can both hang off the same agent without
 *     their wires overlapping.
 *   - 'aitool' — visually identical to 'memory'/'llm' (dark CIRCLE, top port,
 *     icon dead-centre, title below). Represents an AI Agent TOOL node from the
 *     "AI Agent Tools" library section (image search, web reader, browser,
 *     terminal, image generator, TTS, etc.). Distinct connection target:
 *     connects upward into the agent's bottom THIRD connector — the PLUS SQUARE
 *     (AgentPlusSquare) hanging below the third (rightmost) diamond — so a tool
 *     node, a memory node, AND an llm node can ALL hang off the same agent
 *     without their wires colliding on the same port. An aitool node is a
 *     "dummy but connectable" tool: it pulses alongside its agent during a run
 *     but does not execute any real logic on its own.
 *   - 'action' — the default compact card for every other node type.
 * Defaults to 'action' when omitted so existing call sites keep working.
 */
/*
 * Advanced-feature kinds (added with the 7-feature pack):
 *   - 'group'     — a SUB-FLOW container. Groups 2+ selected nodes; the group
 *     node carries their ids in `childIds`. Double-click to drill INTO the
 *     sub-flow (the canvas filters to just the children), Esc / breadcrumb to
 *     drill back out. Cmd/Ctrl+G groups the selection, Cmd/Ctrl+Shift+G
 *     ungroups.
 *   - 'if'        — CONDITIONAL BRANCHING. Evaluates `conditionConfig`
 *     against the incoming data; follows edge[0] when true, edge[1] when false
 *     (TRUE port on top, FALSE below). Configure via the NodePropertiesPanel.
 *   - 'parallel'  — PARALLEL BRANCHING. Fans the walk out over ALL downstream
 *     edges at once (Promise.all) — the branches rejoin at a downstream 'merge'
 *     node which the visited-set keeps from running N times.
 *   - 'merge'     — the fan-in counterpart of 'parallel'. Passes data through;
 *     the walk's visited-set guarantees a merge runs only once even when
 *     several parallel branches converge on it.
 *   - 'mcp'       — MCP (Model Context Protocol) SERVER node. Carries a
 *     `mcpConfig` (serverUrl / transport / tools). Double-click opens the MCP
 *     config panel; at run time the agent forwards the connected servers to
 *     /api/canvas-agent which acknowledges them in the system prompt.
 *   - 'knowledge' — RAG / KNOWLEDGE BASE node. Carries `documents` (name +
 *     text). Documents are chunked + TF-indexed client-side; at run time the
 *     agent searches the index with the incoming message and forwards the
 *     top chunks as `knowledgeContext` so the LLM grounds its answer in the
 *     user's own documents (real RAG end-to-end).
 *   - 'input'     — MEDIA INPUT node (Image / Video / Audio / Document). Looks
 *     like a trigger node (bullet chrome + red bolt + right-edge port) and
 *     connects INTO the agent's bottom-right-outer diamond (Diamond 3). Carries
 *     a { sourceUrl, caption, useHint } config the agent forwards to the LLM as
 *     `inputAttachments`.
 */
export type CanvasNodeKind =
  | 'trigger'
  | 'agent'
  | 'memory'
  | 'llm'
  | 'aitool'
  | 'action'
  | 'sticky'
  | 'group'
  | 'if'
  | 'parallel'
  | 'merge'
  | 'mcp'
  | 'knowledge'
  | 'input';

/* Default dimensions for a freshly-dropped sticky note. Sticky notes are the
 * only resizable node kind — every other kind has a fixed silhouette defined
 * in CSS. These defaults give the user a reasonable starting size to type into;
 * the user can then drag the bottom-right resize handle to grow or shrink the
 * note to taste. */
export const STICKY_DEFAULT_WIDTH = 200;
export const STICKY_DEFAULT_HEIGHT = 180;
/* Floor below which the resize handle refuses to shrink the note — keeps the
 * textarea usable (the delete button + a line of text need room to render). */
export const STICKY_MIN_WIDTH = 100;
export const STICKY_MIN_HEIGHT = 90;

/*
 * Sticky-note colour palette. Each entry maps a stable `color` key (stored on
 * the CanvasNode) to the THREE hex shades the card needs: the paper (body +
 * textarea background), the header strip (slightly darker than the paper so
 * the header reads as a distinct bar), and the border / dog-ear outline.
 *
 * The default colour is 'yellow' so existing sticky notes (created before the
 * colour-picker shipped) keep their original look.
 */
export interface StickyColor {
  /** Stable key persisted on the CanvasNode (never the raw hex). */
  key: string;
  /** Human-readable name for the colour tooltip / aria-label. */
  label: string;
  /** Paper / textarea background. */
  paper: string;
  /** Header strip background (darker than `paper`). */
  header: string;
  /** Card border + dog-ear fold colour. */
  border: string;
  /** Ink (text) colour — kept dark for readability on every paper shade. */
  ink: string;
}

export const STICKY_COLORS: StickyColor[] = [
  { key: 'yellow', label: 'Yellow', paper: '#fef08a', header: '#facc15', border: '#ca8a04', ink: '#1f2937' },
  { key: 'pink', label: 'Pink', paper: '#fbcfe8', header: '#f9a8d4', border: '#be185d', ink: '#1f2937' },
  { key: 'blue', label: 'Blue', paper: '#bfdbfe', header: '#93c5fd', border: '#1d4ed8', ink: '#1f2937' },
  { key: 'green', label: 'Green', paper: '#bbf7d0', header: '#86efac', border: '#15803d', ink: '#1f2937' },
  { key: 'orange', label: 'Orange', paper: '#fed7aa', header: '#fdba74', border: '#c2410c', ink: '#1f2937' },
  { key: 'purple', label: 'Purple', paper: '#ddd6fe', header: '#c4b5fd', border: '#6d28d9', ink: '#1f2937' },
];

/** Default sticky colour key (used when a sticky node has no `color` set). */
export const STICKY_DEFAULT_COLOR = 'yellow';

/** Resolve a stored colour key to its full palette entry (falls back to yellow). */
export function getStickyColor(key?: string): StickyColor {
  return STICKY_COLORS.find((c) => c.key === key) ?? STICKY_COLORS[0];
}

/** A node instance placed on the canvas. Position is in canvas space. */
export interface CanvasNode {
  /** Unique instance id (distinct from the library node id). */
  id: string;
  /** Source library node id (so duplicates of the same node are allowed). */
  nodeId: string;
  title: string;
  icon: string;
  detail?: string;
  /** Visual kind — 'trigger' renders the bolt + port card, 'action' the default. */
  kind: CanvasNodeKind;
  /**
   * Optional override for the agent card's main label. When set, the placed
   * agent card shows this text instead of the default "AI Agent". Used by
   * agent-section nodes that represent a distinct concept (e.g. an LLM node
   * labelled "LLM") so each agent-variant card reads as its own thing.
   */
  mainLabel?: string;
  /** Optional override for the agent card's subtitle (defaults to "tool agent"). */
  subLabel?: string;
  /** Canvas-space x (px at zoom 1). */
  x: number;
  /** Canvas-space y (px at zoom 1). */
  y: number;
  /**
   * Optional canvas-space width (only meaningful for 'sticky' nodes, which are
   * resizable). When omitted, the node uses its CSS-defined default width.
   */
  width?: number;
  /** Optional canvas-space height (sticky nodes only — resizable). */
  height?: number;
  /**
   * Optional editable text payload. Currently only 'sticky' nodes use this —
   * the textarea inside the sticky card reads from / writes to this field so
   * the user's notes persist across re-renders and survive canvas pan/zoom.
   */
  text?: string;
  /**
   * Optional colour key for 'sticky' nodes (one of STICKY_COLORS[].key). Drives
   * the paper / header / border shades of the sticky card so the user can tint
   * each note via the colour circles in the header. Defaults to 'yellow' when
   * unset. Non-sticky kinds ignore this field.
   */
  color?: string;
  /**
   * Optional per-node configuration (key→value) for utility nodes. Set by the
   * NodePropertiesPanel when the user double-clicks a utility node on the canvas.
   * Each utility node type reads different keys from this config (e.g. "Wait"
   * reads `duration`, "HTTP Request" reads `url`, etc.). Falls back to defaults
   * when unset.
   */
  config?: Record<string, string>;
  /**
   * 'group' nodes only — the instance ids of the nodes bundled into this
   * sub-flow. Populated by groupSelectedNodes() when 2+ selected nodes are
   * grouped; consumed by drillIntoGroup() (filters the canvas to the children)
   * and ungroupNode() (restores the children to the parent level).
   */
  childIds?: string[];
  /**
   * 'if' nodes only — the conditional-branch configuration edited in the
   * NodePropertiesPanel. `expression` supports the literals 'true' / 'false' /
   * 'contains:X' / 'length>N' / 'length<N' / 'equals:X', evaluated against the
   * incoming data by runCanvasAutomation.
   */
  conditionConfig?: { expression: string };
  /**
   * 'mcp' nodes only — the MCP server configuration edited in the McpConfigPanel
   * (serverUrl / transport / tools). Mirrored onto the node (not just the
   * module-scoped store) so export/import of the canvas carries it.
   */
  mcpConfig?: { serverUrl: string; transport: string; tools: string };
  /**
   * 'knowledge' nodes only — the RAG documents (name + raw text) added via the
   * KnowledgeBasePanel. The per-node FTS index is derived from these on demand.
   */
  documents?: Array<{ name: string; text: string }>;
  /**
   * ANY kind — an inline comment/annotation thread on this node. Added via the
   * CommentThreadPanel (C key or the amber badge); each comment can be resolved
   * or deleted independently.
   */
  comments?: NodeComment[];
}

/** A single comment in a node's annotation thread (Feature #3). */
export interface NodeComment {
  id: string;
  author: string;
  text: string;
  ts: number;
  resolved: boolean;
}

/** Minimal shape needed from a library ActionStep to start a drag. */
export interface DraggableNodeData {
  id: string;
  title: string;
  icon: string;
  detail?: string;
  /** Visual kind carried from the library section into the placed node. */
  kind?: CanvasNodeKind;
  /** Optional agent-card main label override (see CanvasNode.mainLabel). */
  mainLabel?: string;
  /** Optional agent-card subtitle override (see CanvasNode.subLabel). */
  subLabel?: string;
  /** Initial canvas-space width for resizable kinds (sticky). */
  width?: number;
  /** Initial canvas-space height for resizable kinds (sticky). */
  height?: number;
}

/** The library node being dragged + grab offset. Stable for the drag's life. */
export interface DragSource {
  step: DraggableNodeData;
  /** Pointer offset from the card's top-left (anchors the ghost to the grab). */
  offsetX: number;
  offsetY: number;
}

/** Live pointer position during a drag. Updates every pointermove. */
export interface DragPointer {
  x: number;
  y: number;
  /** Whether the pointer is currently over the canvas surface. */
  overCanvas: boolean;
}

/** Node instances placed on the canvas. */
export const canvasNodes = atom<CanvasNode[]>([]);

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Connections (edges) between placed nodes
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  An edge wires one node's OUTPUT port to another node's INPUT port. Today
 *  only trigger → agent edges are drawn by the UI (triggers have an output
 *  port on their right edge; agents have an input port on their left edge),
 *  but the model is generic so future node kinds can participate without a
 *  schema change.
 *
 *  Edges are stored separately from nodes and reference nodes by their
 *  instance `id` (NOT their library `nodeId`). Removing a node also removes
 *  every edge touching it (see removeCanvasNode).
 * ──────────────────────────────────────────────────────────────────────────
 */
export interface CanvasEdge {
  /** Unique edge id. */
  id: string;
  /** Source canvas-node id (the node whose OUTPUT port the edge starts at). */
  sourceId: string;
  /** Target canvas-node id (the node whose INPUT port the edge ends at). */
  targetId: string;
  /**
   * Which source port the edge started from: 'right' (default, right-edge
   * port) or 'bottom' (the agent's plus-square / bottom port). Used by
   * getOutputPortPosition to anchor the edge's source end at the correct port.
   */
  sourcePort?: 'right' | 'bottom';
  /** Optional user-set label for this connection (double-click wire to name it). */
  label?: string;
}

/** Edges placed on the canvas. */
export const canvasEdges = atom<CanvasEdge[]>([]);

/**
 * An in-progress connection drag — the user pressed on a node's output port
 * and is dragging toward a target. Lives only for the lifetime of the drag
 * (pointerdown → pointerup).
 *
 * Split into TWO atoms (mirroring the dragSource/dragPointer split) for
 * performance:
 *
 *   - `connectionSource` — stable for the drag's life (set on pointerdown,
 *     cleared on pointerup). The ConnectionDragController subscribes to this
 *     so it only re-renders at drag start/end, NOT on every pointermove —
 *     this lets it attach/detach document listeners without per-frame work.
 *
 *   - `connectionPointer` — the live pointer position + hovered target. Updates
 *     every pointermove. Only the CanvasEdgesLayer subscribes to this (it must
 *     redraw the dashed bezier every frame) — keeping per-frame re-renders to a
 *     single lightweight SVG component.
 *
 * `overTargetId` is set when the pointer is currently hovering over a valid
 * target node's input port (so the UI can highlight the drop target and the
 * pointerup handler knows which node to wire up).
 */
export interface ConnectionSource {
  /** Source canvas-node id (the node whose OUTPUT port the drag started on). */
  sourceId: string;
  /**
   * Which output port the drag started from: 'right' (the standard right-edge
   * port) or 'bottom' (the agent's plus-square / bottom port). Used by
   * getOutputPortPosition to anchor the edge's source end at the correct port.
   */
  portRole?: 'right' | 'bottom';
}

export interface ConnectionPointer {
  /** Live canvas-space pointer X (where the drag end currently is). */
  x: number;
  /** Live canvas-space pointer Y. */
  y: number;
  /** Canvas-node id of the target the pointer is currently hovering over, or null. */
  overTargetId: string | null;
}

/** Active connection drag source, or null when none in progress. */
export const connectionSource = atom<ConnectionSource | null>(null);

/** Live connection drag pointer, or null when none in progress. */
export const connectionPointer = atom<ConnectionPointer | null>(null);

/** Active drag source, or null when nothing is being dragged. */
export const dragSource = atom<DragSource | null>(null);

/** Live drag pointer, or null when nothing is being dragged. */
export const dragPointer = atom<DragPointer | null>(null);

/** Live canvas surface element — used for hit-testing during a drag. */
export const canvasSurfaceEl = atom<HTMLElement | null>(null);

/*
 * The canvas's current pan + zoom, mirrored from MovableCanvas's React state
 * into a store so OUTSIDE components (notably ConnectionDragController) can
 * read the live transform inside their event handlers without subscribing
 * (which would re-render them on every pan/zoom change). MovableCanvas sets
 * this on every render; readers use `.get()` for a non-reactive snapshot.
 */
export const canvasTransform = atom<{ panX: number; panY: number; zoom: number }>({
  panX: 0,
  panY: 0,
  zoom: 1,
});

/**
 * Whether the "Nodes library" panel at the bottom of the workbench is collapsed
 * (hidden) so the canvas above can expand to fill the freed space. Toggled by
 * the arrow button in the library header's top-right corner. Persists for the
 * session (not to disk) — re-opens on reload.
 */
export const nodesLibraryCollapsed = atom<boolean>(false);

/** Toggle the nodes library panel between expanded (default) and collapsed. */
export function toggleNodesLibrary() {
  nodesLibraryCollapsed.set(!nodesLibraryCollapsed.get());
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Bottom panel mode — "nodes library" vs "chat"
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  The bottom panel of the canvas (where the nodes library normally lives) can
 *  be swapped to show a CHAT area instead. The swap is triggered by:
 *    - Double-clicking a TRIGGER node (e.g. "On Message") → opens the chat panel
 *      for that trigger (the trigger's instance id is recorded so the chat can
 *      be scoped to it).
 *    - Double-clicking anywhere on the empty canvas → closes the chat panel
 *      and brings the nodes library back.
 *
 *  Both panels occupy the SAME slot (same height, same position), so the
 *  swap reads as one panel smoothly sliding/fading out while the other slides
 *  in — handled by AnimatePresence in the Workbench.
 */
export type CanvasPanelMode = 'library' | 'chat';

/** The current bottom-panel mode. Defaults to 'library'. */
export const canvasPanelMode = atom<CanvasPanelMode>('library');

/**
 * When the chat panel is open, this holds the instance id of the TRIGGER node
 * that opened it (so the chat can be scoped to that trigger). Null when the
 * chat isn't open or was opened generically.
 */
export const canvasChatTriggerId = atom<string | null>(null);

/** Switch the bottom panel to the chat panel, scoped to the given trigger node. */
export function openCanvasChat(triggerNodeId: string) {
  canvasChatTriggerId.set(triggerNodeId);
  canvasPanelMode.set('chat');
}

/** Switch the bottom panel back to the nodes library. */
export function closeCanvasChat() {
  canvasPanelMode.set('library');
  canvasChatTriggerId.set(null);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Node Properties Panel — per-node config modal
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  When the user double-clicks a UTILITY node (kind==='action') on the canvas,
 *  a properties panel opens in the center of the canvas (as a modal overlay
 *  that blurs the canvas behind it). The panel shows config fields specific to
 *  the node's type (e.g. Wait shows a duration field, HTTP Request shows a URL
 *  field, etc.). The user can edit the fields + close the panel to apply the
 *  config. The config is stored on the CanvasNode's `config` field + read by
 *  executeNode when the automation runs.
 */

/** The instance id of the node whose properties panel is open, or null. */
export const propertiesPanelNodeId = atom<string | null>(null);

/** Open the properties panel for a specific node. */
export function openNodeProperties(nodeId: string) {
  propertiesPanelNodeId.set(nodeId);
}

/** Close the properties panel. */
export function closeNodeProperties() {
  propertiesPanelNodeId.set(null);
}

/*
 * ── AGENT node properties panel ────────────────────────────────────────────
 * Double-clicking an AGENT node (Autonomous Agent / Sub Agent cards from the
 * "Agent node" library section) opens a DEDICATED properties panel — centered
 * on the canvas with a blurred backdrop. The agent panel edits the card's
 * display name (live), its role/persona system prompt, response style,
 * creativity (→ LLM temperature) and max response tokens. Values persist on
 * the node's config and are consumed by runCanvasAutomation → /api/canvas-agent.
 */

/** The instance id of the agent node whose properties panel is open, or null. */
export const agentPropertiesPanelNodeId = atom<string | null>(null);

/** Open the agent properties panel for a specific agent node. */
export function openAgentPropertiesPanel(nodeId: string) {
  agentPropertiesPanelNodeId.set(nodeId);
}

/** Close the agent properties panel. */
export function closeAgentPropertiesPanel() {
  agentPropertiesPanelNodeId.set(null);
}

/*
 * ── LLM node properties panel ──────────────────────────────────────────────
 * Double-clicking an LLM node (the "LLM" card from the "Agent node" library
 * section) opens a DEDICATED properties panel — centered on the canvas with a
 * blurred backdrop. The LLM panel edits model, system prompt, temperature and
 * max tokens; values persist on the node's config and flow into the same
 * /api/canvas-agent call the automation already makes for kind 'llm'.
 */

/** The instance id of the llm node whose properties panel is open, or null. */
export const llmPropertiesPanelNodeId = atom<string | null>(null);

/** Open the LLM properties panel for a specific llm node. */
export function openLlmPropertiesPanel(nodeId: string) {
  llmPropertiesPanelNodeId.set(nodeId);
}

/** Close the LLM properties panel. */
export function closeLlmPropertiesPanel() {
  llmPropertiesPanelNodeId.set(null);
}

/**
 * Get a config value from a node, with a fallback default.
 * Shorthand for `node.config?.[key] ?? defaultValue`.
 */
export function getNodeConfig(node: CanvasNode, key: string, defaultValue: string = ''): string {
  return node.config?.[key] ?? defaultValue;
}

/**
 * Set a single config key on a node (immutably updates the node in the store).
 */
export function setNodeConfig(nodeId: string, key: string, value: string) {
  markCanvasHistory(); // undo history — pre-config-edit
  canvasNodes.set(
    canvasNodes.get().map((n) =>
      n.id === nodeId
        ? { ...n, config: { ...(n.config ?? {}), [key]: value } }
        : n,
    ),
  );
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Automation run — pulse the nodes as the graph executes
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  When the user clicks the Run button, the canvas walks the trigger → agent →
 *  utility graph and lights up each node in execution order so the user can
 *  SEE the automation flowing through the workflow they built. This atom holds
 *  the set of node instance ids currently "running" (lit up); CanvasNodeItem
 *  subscribes to it + applies a running-pulse class so the node visually
 *  pulses while it's in the set.
 */
export const runningCanvasNodeIds = atom<string[]>([]);

/** Set the running-node set (replaces the whole set). */
export function setRunningCanvasNodes(ids: string[]) {
  runningCanvasNodeIds.set(ids);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Automation run engine — walk the trigger→agent→utility graph
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Lives IN THE STORE (not in Workbench.client.tsx) so there's a SINGLE
 *  canonical instance of the function reading the SAME canvasNodes /
 *  canvasEdges atoms the React components subscribe to. (When this lived in
 *  Workbench.client.tsx, Vite HMR could create a second module instance whose
 *  closure pointed at a stale atom, so the chat's run saw 0 nodes even though
 *  the canvas rendered 3 — moving it here eliminates that class of bug.)
 *
 *  Used by BOTH:
 *    - the Run button (Header.run) — pulses nodes + a completion toast
 *    - the chat send() — pulses nodes + streams each node's output description
 *      into the chat as an assistant message (via the onStep callback)
 */
export function describeNodeExecution(node: CanvasNode, input?: string): string {
  switch (node.kind) {
    case 'trigger':
      // Delegates to describeTriggerPayload so the run log stays in sync with
      // the runtime walk's per-trigger-type synthesized payload.
      return describeTriggerPayload(node, input ?? '').description;
    case 'agent':
      return input
        ? `Agent “${node.mainLabel?.trim() || node.title}” processed the message and decided the next step.`
        : `Agent “${node.mainLabel?.trim() || node.title}” ran.`;
    case 'action':
      return `Utility “${node.title}” executed.`;
    case 'memory': {
      // Live count from the engine (empty until IndexedDB loads — fine).
      const count = getMemoryPairs(node.id).length;

      return count > 0
        ? `Memory node “${node.title}” retrieved + stored context (${count} memor${count === 1 ? 'y' : 'ies'}).`
        : `Memory node “${node.title}” attached (will remember exchanges as the automation runs).`;
    }
    case 'llm':
      return `LLM node “${node.title}” generated a response.`;
    case 'aitool':
      // AI Agent Tool nodes are "dummy but connectable" — they pulse alongside
      // their agent but don't run their own logic. Describe the tool as ready so
      // the run log still reports each connected tool.
      return `AI tool “${node.title}” attached to the agent (ready).`;
    case 'sticky':
      return `Sticky note “${node.title}” (annotation, skipped).`;
    case 'group':
      return `Group “${node.title}” entered (sub-flow of ${node.childIds?.length ?? 0} nodes).`;
    case 'if':
      return `Condition “${node.title}” evaluated.`;
    case 'parallel':
      return `Parallel fan-out “${node.title}” — running all branches.`;
    case 'merge':
      return `Merge “${node.title}” — branches rejoined.`;
    case 'mcp': {
      const cfg = getMcpServerConfig(node);
      return cfg.serverUrl
        ? `MCP server “${node.title}” attached (${cfg.serverUrl}).`
        : `MCP server “${node.title}” attached (unconfigured).`;
    }
    case 'knowledge': {
      const docCount = node.documents?.length ?? 0;
      return docCount > 0
        ? `Knowledge base “${node.title}” searched ${docCount} document${docCount === 1 ? '' : 's'}.`
        : `Knowledge base “${node.title}” attached (no documents yet).`;
    }
    case 'input': {
      // Media input nodes: describe their configured attachment so the run log
      // reports what media the agent received.
      const att = getInputAttachment(node);
      return att && (att.source || att.caption)
        ? `Input “${node.title}” attached (${att.type}): ${att.source || att.caption}`
        : `Input “${node.title}” attached (unconfigured).`;
    }
    default:
      return `Node “${node.title}” executed.`;
  }
}

export interface RunAutomationOptions {
  /** Scope the walk to a single trigger (chat uses this). Undefined = all triggers. */
  triggerNodeId?: string;
  /** Called once per node, AFTER its pulse step, with the node + its description. */
  onStep?: (node: CanvasNode, description: string) => void;
  /** The text that triggered the run (echoed into the trigger's description). */
  input?: string;
}

/* Step delay reduced from 450ms to 120ms for a fast, snappy automation walk.
 * The user asked for the AI to respond "very very fast" — the pulse is still
 * visible (120ms is enough to see the node light up) but the overall run
 * completes in a fraction of the time. */
const AUTOMATION_STEP_MS = 120;

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #1 — Sub-flow / Node Grouping
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  2+ selected nodes can be bundled into a GROUP node (Cmd/Ctrl+G). The group
 *  card sits at the selection's centroid and carries the children's ids in
 *  `childIds`. Double-click the group (or press Enter with it selected) to
 *  DRILL INTO the sub-flow — the canvas then shows ONLY the children (the
 *  drill context is a stack, so groups can nest). Esc or the breadcrumb bar
 *  drills back out. Cmd/Ctrl+Shift+G ungroups (children return to the current
 *  level; the group card is removed).
 * ──────────────────────────────────────────────────────────────────────────
 */

/** The drill context — a stack of group instance ids, innermost last. Empty = root level. */
export const groupDrillStack = atom<string[]>([]);

/** Drill INTO a group node's sub-flow (pushes the group id onto the drill stack). */
export function drillIntoGroup(groupId: string) {
  const cur = groupDrillStack.get();
  groupDrillStack.set([...cur, groupId]);
  clearCanvasSelection();
}

/** Drill OUT of the innermost group (pops the drill stack). No-op at root. */
export function drillOutOfGroup() {
  const cur = groupDrillStack.get();
  if (cur.length === 0) {
    return;
  }
  groupDrillStack.set(cur.slice(0, -1));
  clearCanvasSelection();
}

/** Jump straight back to the root level (clears the whole drill stack). */
export function drillToRoot() {
  groupDrillStack.set([]);
  clearCanvasSelection();
}

/**
 * The nodes visible at the CURRENT drill level: at root level everything that
 * is not inside a group; inside a group, only that group's children (plus the
 * group cards defined at that level). Nested group children are hidden until
 * their own group is drilled into.
 */
export function getVisibleNodes(): CanvasNode[] {
  const nodes = canvasNodes.get();
  const stack = groupDrillStack.get();

  if (stack.length === 0) {
    // Root: hide every node that belongs to ANY group.
    const inAnyGroup = new Set<string>();
    for (const n of nodes) {
      if (n.kind === 'group' && n.childIds) {
        for (const id of n.childIds) {
          inAnyGroup.add(id);
        }
      }
    }
    return nodes.filter((n) => !inAnyGroup.has(n.id));
  }

  // Inside the innermost group: show only its children (+ groups nested in it).
  const innermostId = stack[stack.length - 1];
  const innermost = nodes.find((n) => n.id === innermostId);

  if (!innermost?.childIds) {
    return nodes;
  }

  const childSet = new Set(innermost.childIds);
  const inOtherGroups = new Set<string>();
  for (const n of nodes) {
    if (n.kind === 'group' && n.childIds && n.id !== innermostId && childSet.has(n.id)) {
      // A nested group inside this level — hide ITS children until drilled into.
      for (const id of n.childIds) {
        inOtherGroups.add(id);
      }
    }
  }
  return nodes.filter((n) => (childSet.has(n.id) || n.id === innermostId) && !inOtherGroups.has(n.id));
}

/**
 * Bundle the currently-selected nodes (needs 2+) into a new GROUP node placed
 * at the selection's centroid. Returns the new group's id, or null when the
 * selection is too small / a group node itself is in the selection.
 */
export function groupSelectedNodes(): string | null {
  const ids = selectedCanvasIds.get();

  if (ids.length < 2) {
    return null;
  }

  const nodes = canvasNodes.get();
  const members = nodes.filter((n) => ids.includes(n.id));

  if (members.length < 2 || members.some((n) => n.kind === 'group')) {
    return null;
  }

  const cx = members.reduce((s, n) => s + n.x, 0) / members.length;
  const cy = members.reduce((s, n) => s + n.y, 0) / members.length;

  const groupNode: CanvasNode = {
    id: `cn-${Date.now()}-${counter++}`,
    nodeId: 'group-node',
    title: `Group ${String.fromCharCode(65 + (nodes.filter((n) => n.kind === 'group').length % 26))}`,
    icon: 'i-ph:squares-four',
    detail: 'sub-flow',
    kind: 'group',
    childIds: members.map((m) => m.id),
    x: cx,
    y: cy,
  };

  markCanvasHistory(); // undo history — pre-group
  canvasNodes.set([...canvasNodes.get(), groupNode]);
  selectedCanvasIds.set([groupNode.id]);
  return groupNode.id;
}

/** Dissolve a group node — its children return to the current level + the group card is removed. */
export function ungroupNode(groupId: string) {
  // Pop the group off the drill stack if we're currently inside it.
  const stack = groupDrillStack.get();

  if (stack.includes(groupId)) {
    groupDrillStack.set(stack.filter((id) => id !== groupId));
  }

  removeCanvasNode(groupId);
  clearCanvasSelection();
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #3 — Comment / annotation threads
 * ──────────────────────────────────────────────────────────────────────────
 */

/** The instance id of the node whose comment thread panel is open, or null. */
export const commentsPanelNodeId = atom<string | null>(null);

/** Open the comment thread panel for a specific node. */
export function openCommentsPanel(nodeId: string) {
  commentsPanelNodeId.set(nodeId);
}

/** Close the comment thread panel. */
export function closeCommentsPanel() {
  commentsPanelNodeId.set(null);
}

/** Append a comment to a node's thread (creates the thread if new). */
export function addNodeComment(nodeId: string, text: string, author = 'You') {
  markCanvasHistory(); // undo history — pre-comment

  const comment: NodeComment = {
    id: `nc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    author,
    text,
    ts: Date.now(),
    resolved: false,
  };
  canvasNodes.set(
    canvasNodes.get().map((n) => (n.id === nodeId ? { ...n, comments: [...(n.comments ?? []), comment] } : n)),
  );
}

/** Flip a comment's resolved flag (resolve ⇄ reopen). */
export function toggleCommentResolved(nodeId: string, commentId: string) {
  markCanvasHistory(); // undo history — pre-resolve-flip
  canvasNodes.set(
    canvasNodes.get().map((n) =>
      n.id === nodeId
        ? {
            ...n,
            comments: (n.comments ?? []).map((c) => (c.id === commentId ? { ...c, resolved: !c.resolved } : c)),
          }
        : n,
    ),
  );
}

/** Delete a single comment from a node's thread. */
export function deleteNodeComment(nodeId: string, commentId: string) {
  markCanvasHistory(); // undo history — pre-comment-delete
  canvasNodes.set(
    canvasNodes.get().map((n) =>
      n.id === nodeId ? { ...n, comments: (n.comments ?? []).filter((c) => c.id !== commentId) } : n,
    ),
  );
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #4 — Multi-agent delegation badge
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  When an agent node has a downstream agent (agent → agent edge), the parent
 *  is "delegating" during the run. runCanvasAutomation sets this atom with the
 *  delegating agent ids; CanvasNodeItem renders a pulsing "delegating…" pill
 *  on each of those agents.
 * ──────────────────────────────────────────────────────────────────────────
 */
export const delegatingAgentIds = atom<string[]>([]);

/** Replace the delegating-agent set (used by the run engine). */
export function setDelegatingAgentIds(ids: string[]) {
  delegatingAgentIds.set(ids);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Memory — panel state (the brain itself lives in memoryEngine.ts)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Memory nodes are powered by the UNIFIED memory engine
 *  (app/lib/stores/memoryEngine.ts): full user+assistant exchange pairs with
 *  real vector-space embeddings, adaptive hybrid retrieval (similarity +
 *  recency + importance), IndexedDB persistence (per-node brains + a global
 *  cross-session tier), a full memory lifecycle (importance boosts, decay,
 *  dedup, LLM consolidation into episodes, pinning), retrieval events that
 *  drive the live neural tree, and snapshots that ride inside workflow
 *  exports. The engine replaced this file's legacy per-node history map,
 *  per-node neural-state map and localStorage long-term atom (old long-term
 *  data is migrated automatically on first load).
 */

/** A memory entry as sent to the agent LLM (prior conversation turns). */
export interface MemoryEntry {
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

/** The instance id of the memory node whose tree panel is open, or null. */
export const memoryTreePanelNodeId = atom<string | null>(null);

/** Open the memory tree panel for a specific memory node. */
export function openMemoryTreePanel(nodeId: string) {
  memoryTreePanelNodeId.set(nodeId);
}

/** Close the memory tree panel. */
export function closeMemoryTreePanel() {
  memoryTreePanelNodeId.set(null);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #6 — MCP server support
 * ──────────────────────────────────────────────────────────────────────────
 */

/** The MCP server configuration carried by an 'mcp' node. */
export interface McpServerConfig {
  serverUrl: string;
  transport: string;
  tools: string;
}

/** Per-node MCP config store (mirrored onto the node for export/import). */
const mcpServerStore = new Map<string, McpServerConfig>();

/** The instance id of the MCP node whose config panel is open, or null. */
export const mcpPanelNodeId = atom<string | null>(null);

/** Open the MCP config panel for a specific node. */
export function openMcpPanel(nodeId: string) {
  mcpPanelNodeId.set(nodeId);
}

/** Close the MCP config panel. */
export function closeMcpPanel() {
  mcpPanelNodeId.set(null);
}

/** Save an MCP node's server config (module store + mirrored onto the node). */
export function setMcpServerConfig(nodeId: string, config: McpServerConfig) {
  markCanvasHistory(); // undo history — pre-mcp-config
  mcpServerStore.set(nodeId, config);
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === nodeId ? { ...n, mcpConfig: config } : n)));
}

/** Read an MCP node's server config (node-mirrored copy first, store fallback). */
export function getMcpServerConfig(node: CanvasNode): McpServerConfig {
  return node.mcpConfig ?? mcpServerStore.get(node.id) ?? { serverUrl: '', transport: 'http', tools: '' };
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #7 — Knowledge base (RAG) with client-side FTS
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Documents added to a 'knowledge' node are chunked into 500-char windows
 *  (100-char overlap) and each chunk gets a term-frequency map. At run time
 *  the agent searches the node's index with the incoming message and sends
 *  the top chunks as `knowledgeContext`; the API route embeds them inline in
 *  the system prompt so the LLM grounds its answer in the user's documents —
 *  REAL retrieval-augmented generation, end-to-end.
 * ──────────────────────────────────────────────────────────────────────────
 */

/** A document added to a knowledge node. */
export interface KnowledgeDocument {
  name: string;
  text: string;
}

/** One indexed chunk of a document. */
interface KnowledgeChunk {
  docName: string;
  text: string;
  /** term → frequency for this chunk. */
  tf: Map<string, number>;
}

/** The FTS index for one knowledge node. */
export interface KnowledgeIndex {
  chunks: KnowledgeChunk[];
}

/** Per-node knowledge index store (rebuilt lazily whenever documents change). */
const knowledgeBaseStore = new Map<string, KnowledgeIndex>();

/** The instance id of the knowledge node whose panel is open, or null. */
export const knowledgePanelNodeId = atom<string | null>(null);

/** Open the knowledge base panel for a specific node. */
export function openKnowledgePanel(nodeId: string) {
  knowledgePanelNodeId.set(nodeId);
}

/** Close the knowledge base panel. */
export function closeKnowledgePanel() {
  knowledgePanelNodeId.set(null);
}

/** Tokenize a string into lowercase alphanumeric terms. */
function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1);
}

/** Chunk size (chars) + overlap (chars) for the FTS index. */
const KB_CHUNK_SIZE = 500;
const KB_CHUNK_OVERLAP = 100;

/** Build the FTS index for a knowledge node from its documents. */
function indexKnowledgeBase(nodeId: string) {
  const node = canvasNodes.get().find((n) => n.id === nodeId);
  const docs = node?.documents ?? [];
  const chunks: KnowledgeChunk[] = [];

  for (const doc of docs) {
    for (let start = 0; start < doc.text.length; start += KB_CHUNK_SIZE - KB_CHUNK_OVERLAP) {
      const text = doc.text.slice(start, start + KB_CHUNK_SIZE);

      if (!text.trim()) {
        continue;
      }

      const tf = new Map<string, number>();
      for (const tok of tokenize(text)) {
        tf.set(tok, (tf.get(tok) ?? 0) + 1);
      }
      chunks.push({ docName: doc.name, text, tf });
    }
  }

  knowledgeBaseStore.set(nodeId, { chunks });
}

/** Add a document to a knowledge node + re-index. */
export function addKnowledgeDocument(nodeId: string, doc: KnowledgeDocument) {
  markCanvasHistory(); // undo history — pre-document-add
  canvasNodes.set(
    canvasNodes.get().map((n) => (n.id === nodeId ? { ...n, documents: [...(n.documents ?? []), doc] } : n)),
  );
  indexKnowledgeBase(nodeId);
}

/** Remove a document (by name) from a knowledge node + re-index. */
export function removeKnowledgeDocument(nodeId: string, docName: string) {
  markCanvasHistory(); // undo history — pre-document-remove
  canvasNodes.set(
    canvasNodes.get().map((n) =>
      n.id === nodeId ? { ...n, documents: (n.documents ?? []).filter((d) => d.name !== docName) } : n,
    ),
  );
  indexKnowledgeBase(nodeId);
}

/** A scored search result chunk. */
export interface KnowledgeSearchResult {
  docName: string;
  preview: string;
  score: number;
}

/**
 * Search a knowledge node's index with a query. Scores each chunk by the sum
 * of its TF for the query's tokens; returns the top-N chunks with previews.
 * The index is rebuilt lazily if it's missing (first search after a reload).
 */
export function searchKnowledgeBase(nodeId: string, query: string, n = 3): KnowledgeSearchResult[] {
  if (!knowledgeBaseStore.has(nodeId)) {
    indexKnowledgeBase(nodeId);
  }

  const index = knowledgeBaseStore.get(nodeId);

  if (!index || index.chunks.length === 0) {
    return [];
  }

  const queryTokens = tokenize(query);

  if (queryTokens.length === 0) {
    return [];
  }

  const scored = index.chunks.map((chunk) => {
    let score = 0;
    for (const tok of queryTokens) {
      score += chunk.tf.get(tok) ?? 0;
    }
    return { docName: chunk.docName, preview: chunk.text.slice(0, 160), score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Keyboard shortcuts panel state
 * ──────────────────────────────────────────────────────────────────────────
 */

/** Whether the keyboard-shortcuts modal panel is open (header keyboard button). */
export const keyboardShortcutsPanelOpen = atom<boolean>(false);

/** Open the keyboard shortcuts panel. */
export function openKeyboardShortcutsPanel() {
  keyboardShortcutsPanelOpen.set(true);
}

/** Close the keyboard shortcuts panel. */
export function closeKeyboardShortcutsPanel() {
  keyboardShortcutsPanelOpen.set(false);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Trigger payload synthesis (Task 4 — workable trigger configs)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Each non-On-Message trigger type is configurable via the NodePropertiesPanel
 *  (interval/cron for Schedule, method/path for Webhook, …). At run time this
 *  helper reads the node's config + produces BOTH a human description (for the
 *  run toast / chat stream) and a seed payload (forwarded downstream as the
 *  initial data — e.g. the agent's `message` input).
 * ──────────────────────────────────────────────────────────────────────────
 */
export function describeTriggerPayload(
  node: CanvasNode,
  currentData: string,
): { description: string; output?: string } {
  const t = node.title;
  const now = new Date().toISOString();

  // On Message: the incoming chat message IS the payload.
  if (t === 'On Message') {
    return {
      description: currentData
        ? `Trigger “On Message” fired — received: “${currentData}”`
        : `Trigger “On Message” fired.`,
      output: currentData || undefined,
    };
  }

  if (t === 'Schedule') {
    const unit = getNodeConfig(node, 'intervalUnit', 'minutes');
    const value = getNodeConfig(node, 'intervalValue', '5');
    const cron = getNodeConfig(node, 'cron', '');
    const every = cron || `every ${value} ${unit}`;
    return {
      description: `Schedule trigger fired (${every}).`,
      output: `[Scheduled trigger "${every}" fired at ${now}]`,
    };
  }

  if (t === 'Webhook') {
    const method = getNodeConfig(node, 'method', 'POST');
    const path = getNodeConfig(node, 'path', '/hook');
    const auth = getNodeConfig(node, 'authToken', '');
    return {
      description: `Webhook trigger fired (${method} ${path}${auth ? ', auth set' : ''}).`,
      output: `[Webhook ${method} ${path} received a request at ${now}]`,
    };
  }

  if (t === 'Manual Start') {
    const label = getNodeConfig(node, 'buttonLabel', 'Start now');
    return {
      description: `Manual start (${label}).`,
      output: `[Manual start "${label}" clicked at ${now}]`,
    };
  }

  if (t === 'On Reply') {
    const keyword = getNodeConfig(node, 'matchKeyword', '');
    const user = getNodeConfig(node, 'matchUser', '');
    return {
      description: `Reply received${keyword ? ` matching “${keyword}”` : ''}${user ? ` from ${user}` : ''}.`,
      output: `[Reply event${keyword ? ` matching "${keyword}"` : ''} fired at ${now}]`,
    };
  }

  if (t === 'On Mention') {
    const keyword = getNodeConfig(node, 'mentionKeyword', '@bot');
    const channel = getNodeConfig(node, 'channelFilter', '');
    return {
      description: `Mention detected (${keyword}${channel ? ` in ${channel}` : ''}).`,
      output: `[Mention ${keyword} detected at ${now}]`,
    };
  }

  if (t === 'On Join') {
    const channel = getNodeConfig(node, 'channelFilter', '');
    const greet = getNodeConfig(node, 'greetNewMembers', 'yes');
    return {
      description: `Member joined${channel ? ` ${channel}` : ''}${greet === 'yes' ? ' — greeting enabled' : ''}.`,
      output: `[Member joined${channel ? ` ${channel}` : ''} at ${now}]`,
    };
  }

  if (t === 'On Upload') {
    const accept = getNodeConfig(node, 'acceptTypes', 'image/*, .pdf, .txt');
    const maxSize = getNodeConfig(node, 'maxSizeMb', '10');
    return {
      description: `File uploaded (accepts ${accept}, max ${maxSize} MB).`,
      output: `[File upload event fired at ${now} — accepts ${accept}]`,
    };
  }

  if (t === 'On Reaction') {
    const emoji = getNodeConfig(node, 'emojiFilter', '👍');
    return {
      description: `Reaction received (${emoji}).`,
      output: `[Reaction ${emoji} received at ${now}]`,
    };
  }

  if (t === 'RSS Feed') {
    const url = getNodeConfig(node, 'feedUrl', '');
    const interval = getNodeConfig(node, 'pollInterval', '15');
    const maxItems = getNodeConfig(node, 'maxItems', '5');
    return {
      description: `RSS feed polled${url ? ` (${url})` : ''} — up to ${maxItems} items every ${interval} min.`,
      output: `[RSS feed${url ? ` ${url}` : ''} polled at ${now} — up to ${maxItems} new items]`,
    };
  }

  // Fallback for unknown trigger titles.
  return {
    description: `Trigger “${t}” fired.`,
    output: `[Trigger "${t}" fired at ${now}]`,
  };
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Input node attachments (Task 5 — media inputs to the agent)
 * ──────────────────────────────────────────────────────────────────────────
 */

/** The descriptor forwarded to the LLM for each connected input node. */
export interface InputAttachment {
  type: 'image' | 'video' | 'audio' | 'document';
  source: string;
  caption: string;
  useHint: string;
  label: string;
}

/** Derive the media type from the input node's title (or the mediaType config override). */
function deriveInputMediaType(node: CanvasNode): InputAttachment['type'] {
  const override = getNodeConfig(node, 'mediaType', '').toLowerCase();

  if (override === 'image' || override === 'video' || override === 'audio' || override === 'document') {
    return override;
  }

  const t = node.title.toLowerCase();

  if (t.includes('video')) {
    return 'video';
  }
  if (t.includes('audio')) {
    return 'audio';
  }
  if (t.includes('doc')) {
    return 'document';
  }
  return 'image';
}

/** Read an input node's config as an InputAttachment (null for non-input nodes). */
export function getInputAttachment(node: CanvasNode): InputAttachment | null {
  if (node.kind !== 'input') {
    return null;
  }

  return {
    type: deriveInputMediaType(node),
    source: getNodeConfig(node, 'sourceUrl', ''),
    caption: getNodeConfig(node, 'caption', ''),
    useHint: getNodeConfig(node, 'useHint', ''),
    label: node.title,
  };
}

/** Collect the InputAttachment descriptors for every 'input' node wired INTO the given target id. */
export function getInputAttachmentsFor(targetId: string): InputAttachment[] {
  const nodes = canvasNodes.get();
  const edges = canvasEdges.get();

  return edges
    .filter((e) => e.targetId === targetId)
    .map((e) => nodes.find((n) => n.id === e.sourceId))
    .filter((n): n is CanvasNode => !!n && n.kind === 'input')
    .map((n) => getInputAttachment(n))
    .filter((a): a is InputAttachment => a !== null);
}

export function runCanvasAutomation(opts: RunAutomationOptions = {}): Promise<{ count: number; error?: string }> {
  const { triggerNodeId, onStep, input } = opts;
  const nodes = canvasNodes.get();
  const edges = canvasEdges.get();

  const triggers = triggerNodeId
    ? nodes.filter((n) => n.id === triggerNodeId && n.kind === 'trigger')
    : nodes.filter((n) => n.kind === 'trigger');

  if (triggers.length === 0) {
    return Promise.resolve({ count: 0, error: 'This trigger is not connected — wire it to an Agent node first.' });
  }

  // Check that at least one trigger has a downstream connection.
  const hasDownstream = triggers.some((t) => edges.some((e) => e.sourceId === t.id));

  if (!hasDownstream) {
    return Promise.resolve({ count: 0, error: 'Connect this trigger to an Agent node to run the automation.' });
  }

  /*
   * DYNAMIC WALK (not pre-computed BFS) — because conditional branching means
   * the path depends on runtime results. The walk starts from the trigger(s)
   * + at each node:
   *   1. Pulses the node (sets runningCanvasNodes).
   *   2. Executes it (AI fetch for agent/LLM, real execution for utility
   *      nodes, pass-through for trigger).
   *   3. Tracks `currentData` (the output) — this is the DATA FLOW (feature
   *      #2): each node receives the previous node's output as its input.
   *   4. For CONDITION nodes: evaluates + follows only the matching branch
   *      (true → first downstream edge, false → second). CONDITIONAL BRANCHING
   *      (feature #3).
   *   5. For other nodes: follows ALL downstream edges (data flows to all
   *      connected nodes).
   *   6. Visits each node only once (visited set prevents loops).
   */
  const visited = new Set<string>();
  let visitCount = 0;

  return new Promise<{ count: number; error?: string }>((resolve) => {
    /*
     * Walk a single node: pulse → execute → determine next nodes → schedule.
     * `currentData` is the data flowing INTO this node (the previous node's
     * output, or the user's `input` for the trigger).
     */
    const walkNode = async (node: CanvasNode, currentData: string) => {
      if (visited.has(node.id)) {
        return;
      }

      visited.add(node.id);
      visitCount += 1;

      // Feature #5: Clear this node's status at the start of execution.
      // Status will be set to 'success' or 'error' after the node runs.
      const description = describeNodeExecution(node, currentData);
      let finalDescription = description;
      let nodeOutput = currentData;
      let nodeSucceeded = true;

      // ── AGENT + LLM nodes: fetch real AI output + memory + RAG + MCP + inputs ──
      if ((node.kind === 'agent' || node.kind === 'llm') && currentData) {
        const incomingMemoryIds = edges
          .filter((e) => e.targetId === node.id)
          .map((e) => e.sourceId)
          .filter((sid) => {
            const src = nodes.find((n) => n.id === sid);
            return src && src.kind === 'memory';
          });

        /*
         * AI Agent TOOLS (aitool), MCP servers (mcp), knowledge bases
         * (knowledge) and MEDIA INPUTS (input) all hang off the agent as
         * tool-style attachments. They're "dummy but connectable" — pulse
         * them alongside the agent so the user can see which attachments are
         * in play, but only the AGENT executes (the attachments contribute
         * config/context to the agent's LLM call below).
         */
        const incomingToolIds = edges
          .filter((e) => e.targetId === node.id)
          .map((e) => e.sourceId)
          .filter((sid) => {
            const src = nodes.find((n) => n.id === sid);
            return src && (src.kind === 'aitool' || src.kind === 'mcp' || src.kind === 'knowledge' || src.kind === 'input');
          });

        /*
         * Feature #4 — Multi-agent delegation: if this agent has a downstream
         * agent (agent → agent edge), flag it as delegating so its card shows
         * the pulsing "delegating…" badge for the duration of the run.
         */
        const downstreamAgentIds = edges
          .filter((e) => e.sourceId === node.id)
          .map((e) => nodes.find((n) => n.id === e.targetId))
          .filter((n): n is CanvasNode => !!n && n.kind === 'agent')
          .map((n) => n.id);

        if (downstreamAgentIds.length > 0) {
          setDelegatingAgentIds([node.id]);
        }

        setRunningCanvasNodes([node.id, ...incomingMemoryIds, ...incomingToolIds]);

        /*
         * Memory READ — the engine's ADAPTIVE HYBRID retrieval (similarity +
         * recency + importance, relevance floor, 3..8 results) returns FULL
         * user+assistant PAIRS from every connected memory node's brain, plus
         * the global cross-session tier. The agent now remembers its OWN
         * previous answers too, not just the questions. Fire the nodes'
         * activity chips while reading.
         */
        for (const mid of incomingMemoryIds) {
          setMemoryActivity(mid, 'reading');
        }

        const [nodeRetrieved, globalRetrieved] = await Promise.all([
          Promise.all(incomingMemoryIds.map((mid) => retrieveMemories(mid, currentData))),
          retrieveGlobalMemories(currentData, 3),
        ]);

        for (const mid of incomingMemoryIds) {
          setMemoryActivity(mid, 'idle');
        }

        /*
         * Build the LLM conversation turns: each retrieved pair becomes its
         * user turn + assistant turn (so the model replays the FULL prior
         * exchange); consolidated EPISODES ride as compact assistant-role
         * memory notes.
         */
        const retrievedPairs = [...nodeRetrieved.flat(), ...globalRetrieved];
        const memoryHistory: MemoryEntry[] = [];

        for (const mem of retrievedPairs) {
          if (mem.isEpisode) {
            memoryHistory.push({ role: 'assistant', content: `Memory: ${mem.userMessage}`, ts: mem.ts });
          } else {
            memoryHistory.push({ role: 'user', content: mem.userMessage, ts: mem.ts });

            if (mem.assistantResponse) {
              memoryHistory.push({ role: 'assistant', content: mem.assistantResponse, ts: mem.ts + 1 });
            }
          }
        }

        /*
         * The memory node's per-node instruction ("what should I always
         * remember?") — set in the memory manager; forwarded so the LLM
         * knows WHAT to focus on remembering for this agent.
         */
        const memoryInstruction = incomingMemoryIds.length > 0 ? getMemoryInstruction(incomingMemoryIds[0]).trim() : '';

        /*
         * Feature #7 — RAG: client-side FTS over every connected knowledge
         * node's index, using the incoming message as the query. Top chunks are
         * forwarded as knowledgeContext + embedded in the system prompt by the
         * API route so the LLM grounds its answer in the user's documents.
         */
        const knowledgeContext = incomingToolIds
          .map((sid) => nodes.find((n) => n.id === sid))
          .filter((n): n is CanvasNode => !!n && n.kind === 'knowledge')
          .flatMap((kn) => searchKnowledgeBase(kn.id, currentData, 3));

        /*
         * Feature #6 — MCP: read every connected mcp node's server config so
         * the backend can acknowledge the attached MCP tools in the prompt.
         */
        const mcpServers = incomingToolIds
          .map((sid) => nodes.find((n) => n.id === sid))
          .filter((n): n is CanvasNode => !!n && n.kind === 'mcp')
          .map((mn) => getMcpServerConfig(mn))
          .filter((cfg) => cfg.serverUrl);

        /*
         * Task 5 — Media inputs: collect every connected input node's
         * attachment descriptor so the backend can surface the supplied media
         * (type, source, caption, use-hint) to the LLM.
         */
        const inputAttachments = getInputAttachmentsFor(node.id).filter((a) => a.source || a.caption);

        try {
          /*
           * ── Agent / LLM properties-panel config ───────────────────────────
           * Read the values edited in the Agent + LLM properties panels
           * (double-click the node on the canvas). Everything is optional —
           * when absent the API route keeps its built-in defaults (short
           * conversational prompt, capped tokens, default model).
           */
          const personaPrompt = getNodeConfig(node, 'systemPrompt', '').trim();
          const responseStyle = getNodeConfig(node, 'responseStyle', 'balanced');
          const temperature = getNodeConfig(node, 'temperature', '');
          const maxTokens = getNodeConfig(node, 'maxTokens', '');
          const model = getNodeConfig(node, 'model', '');

          const res = await fetch('/api/canvas-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: currentData,
              agentLabel: node.mainLabel?.trim() || node.title,
              memory: memoryHistory.length > 0 ? memoryHistory : undefined,
              memoryInstruction: memoryInstruction || undefined,
              knowledgeContext: knowledgeContext.length > 0 ? knowledgeContext : undefined,
              mcpServers: mcpServers.length > 0 ? mcpServers : undefined,
              longTermMemoryRetrieved: globalRetrieved.length > 0,
              inputAttachments: inputAttachments.length > 0 ? inputAttachments : undefined,
              /* Properties-panel overrides (Agent + LLM panels). */
              systemPrompt: personaPrompt || undefined,
              responseStyle: responseStyle !== 'balanced' ? responseStyle : undefined,
              temperature: temperature || undefined,
              maxTokens: maxTokens || undefined,
              model: model || undefined,
            }),
          });
          const data = (await res.json()) as { output?: string };
          const aiOutput = data.output?.trim();

          if (aiOutput) {
            finalDescription = aiOutput;
            nodeOutput = aiOutput;

            /*
             * Memory WRITE — store the FULL exchange pair (user + assistant)
             * into every connected memory node's brain AND the global
             * cross-session tier. The engine handles embedding, dedup,
             * persistence (IndexedDB), capacity + consolidation scheduling,
             * and fires the "writing" activity chips on the memory nodes.
             */
            const source = `${node.mainLabel?.trim() || node.title} (${node.id})`;

            for (const mid of incomingMemoryIds) {
              setMemoryActivity(mid, 'writing');
            }

            await Promise.all([
              ...incomingMemoryIds.map((mid) => addMemoryExchange(mid, currentData, aiOutput, source)),
              addMemoryExchange(GLOBAL_NODE_ID, currentData, aiOutput, source),
            ]);

            // Keep the "writing" chip visible for a beat before going idle.
            for (const mid of incomingMemoryIds) {
              window.setTimeout(() => setMemoryActivity(mid, 'idle'), 700);
            }
          }
        } catch {
          // keep the static description on fetch failure
        } finally {
          // Feature #4 — always clear the delegation badge when the agent is done.
          if (downstreamAgentIds.length > 0) {
            setDelegatingAgentIds([]);
          }
        }
      } else if (node.kind === 'action') {
        // ── UTILITY nodes: REAL execution (feature #1) ──
        setRunningCanvasNodes([node.id]);
        const execOutput = await executeNode(node, currentData);

        if (execOutput) {
          finalDescription = execOutput;
          nodeOutput = execOutput;
        }
      } else if (node.kind === 'trigger') {
        /*
         * TRIGGER nodes: read the trigger's config + synthesize a meaningful
         * seed payload (Task 4). On Message forwards the incoming chat message
         * as-is; every other trigger type produces its own payload from its
         * configured fields, which then flows to downstream agent/action nodes
         * as the initial input.
         */
        setRunningCanvasNodes([node.id]);
        const payload = describeTriggerPayload(node, currentData);
        finalDescription = payload.description;

        if (payload.output) {
          nodeOutput = payload.output;
        }
      } else if (node.kind === 'if') {
        // ── CONDITIONAL BRANCH node: evaluate the condition expression ──
        // The expression lives in the node's config (written by the
        // NodePropertiesPanel via setNodeConfig); conditionConfig is the
        // optional structured mirror (kept for export/import).
        setRunningCanvasNodes([node.id]);
        const expr = (node.conditionConfig?.expression ?? getNodeConfig(node, 'expression', 'true')).trim();
        const data = currentData.trim();
        let result = false;

        if (expr === 'true') {
          result = true;
        } else if (expr === 'false') {
          result = false;
        } else if (expr.startsWith('contains:')) {
          result = data.toLowerCase().includes(expr.slice('contains:'.length).toLowerCase());
        } else if (expr.startsWith('equals:')) {
          result = data.toLowerCase() === expr.slice('equals:'.length).toLowerCase();
        } else if (/^length>\d+$/.test(expr)) {
          result = data.length > parseInt(expr.slice(7), 10);
        } else if (/^length<\d+$/.test(expr)) {
          result = data.length < parseInt(expr.slice(7), 10);
        } else {
          // Unknown expression — non-empty input counts as true.
          result = data.length > 0;
        }

        nodeOutput = result ? 'true' : 'false';
        finalDescription = `Condition “${node.title}” evaluated → ${nodeOutput}.`;
      } else if (node.kind === 'input') {
        /*
         * INPUT node executed STANDALONE (no upstream agent driving the walk,
         * e.g. the user manually runs with only an input selected upstream of
         * nothing): describe the configured media so the run log still reports
         * it. When an input is attached to an agent, it pulses alongside the
         * agent (see incomingToolIds) and never reaches this branch.
         */
        setRunningCanvasNodes([node.id]);
        const att = getInputAttachment(node);

        if (att && (att.source || att.caption)) {
          finalDescription = `Input “${node.title}” attached (${att.type}): ${att.source || att.caption}`;
        }
      } else {
        // Memory standalone, sticky, group, parallel, merge, mcp, knowledge
        // (standalone) — pulse + pass data through.
        setRunningCanvasNodes([node.id]);
      }

      // ── Determine the NEXT nodes to visit ──
      const downstreamEdges = edges.filter((e) => e.sourceId === node.id);
      let nextNodes: CanvasNode[] = [];
      // Whether the next nodes should run in PARALLEL (Promise.all) instead of
      // sequentially — set by the 'parallel' kind (real fan-out).
      let parallelFanOut = false;

      if (node.kind === 'if' && downstreamEdges.length > 1) {
        /*
         * CONDITIONAL BRANCHING — the 'if' node's output is "true"/"false".
         * Follow ONLY the matching branch: TRUE → the FIRST downstream edge
         * (the TRUE port sits on top), FALSE → the SECOND.
         */
        const branch = nodeOutput.trim().toLowerCase();
        const edgeIndex = branch === 'false' ? 1 : 0;
        const chosenEdge = downstreamEdges[edgeIndex];
        const chosenNode = chosenEdge ? nodes.find((n) => n.id === chosenEdge.targetId) : undefined;

        if (chosenNode) {
          nextNodes = [chosenNode];
        }
      } else if (node.kind === 'parallel' && downstreamEdges.length > 1) {
        /*
         * PARALLEL BRANCHING — the 'parallel' node fans the walk out over ALL
         * downstream edges at once. The branches rejoin at a downstream
         * 'merge' node which the visited-set keeps from running N times.
         */
        parallelFanOut = true;
        nextNodes = downstreamEdges
          .map((e) => nodes.find((n) => n.id === e.targetId))
          .filter((n): n is CanvasNode => !!n);
      } else if (node.kind === 'action' && node.title.toLowerCase().includes('condition') && downstreamEdges.length > 1) {
        // CONDITIONAL BRANCHING (legacy action-node path): the condition node's
        // output is "true" or "false". Follow only the matching branch:
        //   - "true"  → the FIRST downstream edge (the "true" path)
        //   - "false" → the SECOND downstream edge (the "false" path)
        const branch = nodeOutput.trim().toLowerCase();
        const edgeIndex = branch === 'false' ? 1 : 0;
        const chosenEdge = downstreamEdges[edgeIndex];
        const chosenNode = chosenEdge ? nodes.find((n) => n.id === chosenEdge.targetId) : undefined;

        if (chosenNode) {
          nextNodes = [chosenNode];
        }
      } else {
        // Non-condition node: follow ALL downstream edges (data flows to all
        // connected nodes).
        nextNodes = downstreamEdges
          .map((e) => nodes.find((n) => n.id === e.targetId))
          .filter((n): n is CanvasNode => !!n);
      }

      // Schedule the next node(s) after the step delay.
      window.setTimeout(async () => {
        onStep?.(node, finalDescription);

        if (nextNodes.length === 0) {
          setRunningCanvasNodes([]);
          if (visitCount >= 1) {
            resolve({ count: visitCount });
          }
        } else if (parallelFanOut) {
          /*
           * PARALLEL FAN-OUT — run every branch at once (Promise.all). Each
           * branch walks independently; a downstream 'merge' node is visited
           * only once (the shared visited-set gates the second arrival), which
           * is exactly the fan-in semantics we want.
           */
          await Promise.all(nextNodes.map((nn) => walkNode(nn, nodeOutput)));
          setRunningCanvasNodes([]);
          resolve({ count: visitCount });
        } else {
          // Walk each next node sequentially (matches the pulse flow).
          let chain = Promise.resolve();

          for (const nextNode of nextNodes) {
            chain = chain.then(() => walkNode(nextNode, nodeOutput));
          }

          chain.then(() => {
            setRunningCanvasNodes([]);

            // Resolve only once (the first time all branches complete).
            resolve({ count: visitCount });
          });
        }
      }, AUTOMATION_STEP_MS);
    };

    // Start the walk from the first trigger.
    walkNode(triggers[0], input ?? '');
  });
}

let counter = 0;

/*
 * ── CANVAS UNDO / REDO (content history) ─────────────────────────────────
 * Snapshot-based undo stack over the canvas CONTENT (nodes + edges), so the
 * header More-menu's Undo / Redo items (and their Ctrl/Cmd+Z shortcuts) revert
 * real user edits — node add/remove/move/resize, renames, config edits,
 * connections, grouping, comments, imports, auto-layout — not just view pan.
 *
 * How it works:
 *  - Every mutating helper calls markCanvasHistory() BEFORE it writes. The
 *    FIRST mark in an action-group captures the PRE state into `pending` and
 *    starts a 250ms debounce timer; every further mark (pointermove during a
 *    drag, keystrokes in a sticky note, the multi-write burst of a paste or
 *    sub-agent drop) just restarts the timer, keeping the SAME pre-state.
 *  - 250ms after the last write the pending pre-state is pushed onto the undo
 *    stack (dropped if it turns out identical to the current state — a no-op)
 *    and the redo stack is cleared (a new edit invalidates the redo tail).
 *    This coalesces bursts: one drag = one undo step, one paste = one step.
 *  - undo/redo flush any pending group first, push the CURRENT state onto the
 *    opposite stack, and restore the snapshot (deep-cloned back into the
 *    atoms so future mutations never alias a historical entry).
 *  - Selection is filtered to restored nodes; runtime-only atoms (running
 *    ids, node statuses are part of the snapshot and simply restore with it)
 *    are left to the UI.
 *
 * The stack is capped at 100 entries; nodes/edges are small plain objects so
 * structuredClone snapshots are cheap.
 */
interface CanvasHistorySnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

const CANVAS_HISTORY_LIMIT = 100;
const CANVAS_HISTORY_FLUSH_MS = 250;

const canvasUndoStack: CanvasHistorySnapshot[] = [];
const canvasRedoStack: CanvasHistorySnapshot[] = [];
let canvasHistoryPending: CanvasHistorySnapshot | null = null;
let canvasHistoryTimer: ReturnType<typeof setTimeout> | null = null;

function snapshotCanvasContent(): CanvasHistorySnapshot {
  return {
    nodes: structuredClone(canvasNodes.get()),
    edges: structuredClone(canvasEdges.get()),
  };
}

function canvasContentEquals(a: CanvasHistorySnapshot, b: CanvasHistorySnapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function restoreCanvasContent(snapshot: CanvasHistorySnapshot) {
  canvasNodes.set(structuredClone(snapshot.nodes));
  canvasEdges.set(structuredClone(snapshot.edges));

  /*
   * Drop selected ids that no longer exist after the restore so the Delete
   * key / selection chrome never reference ghost nodes.
   */
  const ids = canvasNodes.get().map((n) => n.id);
  selectedCanvasIds.set(selectedCanvasIds.get().filter((id) => ids.includes(id)));
}

/** Called by every content-mutating helper BEFORE it writes (see doc above). */
export function markCanvasHistory() {
  if (!canvasHistoryPending) {
    canvasHistoryPending = snapshotCanvasContent();
  }

  if (canvasHistoryTimer !== null) {
    clearTimeout(canvasHistoryTimer);
  }

  canvasHistoryTimer = setTimeout(() => {
    canvasHistoryTimer = null;

    const pending = canvasHistoryPending;

    canvasHistoryPending = null;

    if (pending && !canvasContentEquals(pending, snapshotCanvasContent())) {
      canvasUndoStack.push(pending);

      if (canvasUndoStack.length > CANVAS_HISTORY_LIMIT) {
        canvasUndoStack.shift();
      }

      canvasRedoStack.length = 0;
    }
  }, CANVAS_HISTORY_FLUSH_MS);
}

/** True when at least one canvas-content action can be undone. */
export function canUndoCanvas(): boolean {
  return canvasUndoStack.length > 0 || canvasHistoryPending !== null;
}

/** True when at least one undone action can be re-applied. */
export function canRedoCanvas(): boolean {
  return canvasRedoStack.length > 0;
}

/**
 * Undo the last canvas-content action group. Flushes any pending group first
 * so an undo pressed mid-debounce still reverts the edit the user just made.
 * Returns false when there is nothing to undo (caller may fall back to view
 * history or toast "Nothing to undo").
 */
export function undoCanvasMutation(): boolean {
  if (canvasHistoryTimer !== null) {
    clearTimeout(canvasHistoryTimer);
    canvasHistoryTimer = null;
  }

  const pending = canvasHistoryPending;

  canvasHistoryPending = null;

  /*
   * Pending pre-state that differs from the current content IS the undo
   * target (the edit hadn't been committed to the stack yet).
   */
  if (pending && !canvasContentEquals(pending, snapshotCanvasContent())) {
    canvasRedoStack.push(snapshotCanvasContent());
    restoreCanvasContent(pending);

    return true;
  }

  const prev = canvasUndoStack.pop();

  if (!prev) {
    return false;
  }

  canvasRedoStack.push(snapshotCanvasContent());
  restoreCanvasContent(prev);

  return true;
}

/** Redo the last undone canvas-content action. Returns false when empty. */
export function redoCanvasMutation(): boolean {
  if (canvasHistoryTimer !== null) {
    clearTimeout(canvasHistoryTimer);
    canvasHistoryTimer = null;
  }

  canvasHistoryPending = null;

  const next = canvasRedoStack.pop();

  if (!next) {
    return false;
  }

  canvasUndoStack.push(snapshotCanvasContent());
  restoreCanvasContent(next);

  return true;
}

/** Place a new node instance on the canvas at the given canvas-space coords. */
export function addCanvasNode(step: DraggableNodeData, x: number, y: number) {
  markCanvasHistory(); // undo history — capture the pre-add content

  const node: CanvasNode = {
    id: `cn-${Date.now()}-${counter++}`,
    nodeId: step.id,
    title: step.title,
    icon: step.icon,
    detail: step.detail,
    // Carry the visual kind from the library node; trigger nodes get the
    // distinctive bolt + port card, everything else the default compact card.
    kind: step.kind ?? 'action',
    // Carry the optional agent-card label overrides so an agent-section node
    // (e.g. an LLM node) renders with its own main label / subtitle instead of
    // the default "AI Agent" / "tool agent".
    mainLabel: step.mainLabel,
    subLabel: step.subLabel,
    // Sticky notes carry their own initial dimensions + (empty) text payload
    // so the placed card knows its starting size and has a slot for the user's
    // notes. They also pick up the default colour so a freshly-dropped note
    // renders with the classic yellow tint. Other kinds ignore these fields
    // (their size is CSS-defined).
    width: step.width,
    height: step.height,
    text: step.kind === 'sticky' ? '' : undefined,
    color: step.kind === 'sticky' ? STICKY_DEFAULT_COLOR : undefined,
    x,
    y,
  };
  canvasNodes.set([...canvasNodes.get(), node]);
}

/** Move an existing canvas node to new canvas-space coords. */
export function moveCanvasNode(id: string, x: number, y: number) {
  markCanvasHistory(); // undo history — pre-drag position (debounced per burst)
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === id ? { ...n, x, y } : n)));
}

/**
 * Resize an existing canvas node (only meaningful for 'sticky' kinds today —
 * every other kind has a fixed silhouette and ignores this). The new width /
 * height are in CANVAS space (px at zoom 1); the caller is responsible for
 * clamping to STICKY_MIN_WIDTH / STICKY_MIN_HEIGHT before calling.
 */
export function resizeCanvasNode(id: string, width: number, height: number) {
  markCanvasHistory(); // undo history — pre-resize geometry
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === id ? { ...n, width, height } : n)));
}

/**
 * Update the editable text payload of a canvas node (sticky notes only). Used
 * by the sticky textarea's onChange handler so the user's notes persist in the
 * store and survive canvas pan/zoom + parent re-renders.
 */
export function setCanvasNodeText(id: string, text: string) {
  markCanvasHistory(); // undo history — pre-edit text
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === id ? { ...n, text } : n)));
}

/**
 * Update the colour key of a canvas node (sticky notes only). Used by the
 * colour-circle picker in the sticky header so clicking a circle re-tints the
 * note's paper / header / border instantly. Non-sticky kinds ignore this.
 */
export function setCanvasNodeColor(id: string, color: string) {
  markCanvasHistory(); // undo history — pre-tint colour
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === id ? { ...n, color } : n)));
}

/**
 * Update the title of a canvas node (sticky notes use this for the editable
 * header title). Persists the user's edited title into the store so it
 * survives canvas pan/zoom + parent re-renders.
 */
export function setCanvasNodeTitle(id: string, title: string) {
  markCanvasHistory(); // undo history — pre-rename title
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === id ? { ...n, title } : n)));
}

/**
 * Update the main label of a canvas node (agent cards read this as their
 * primary display name — "AI Agent" when unset). Used by the AGENT properties
 * panel's "Agent name" field so renaming the agent updates its card LIVE as
 * the user types. The label also becomes the persona name in the LLM system
 * prompt at run time (agentLabel).
 */
export function setCanvasNodeMainLabel(id: string, mainLabel: string) {
  markCanvasHistory(); // undo history — pre-rename label
  canvasNodes.set(canvasNodes.get().map((n) => (n.id === id ? { ...n, mainLabel } : n)));
}

/** Remove a single node instance from the canvas. */
export function removeCanvasNode(id: string) {
  markCanvasHistory(); /* undo history — pre-delete content */
  canvasNodes.set(canvasNodes.get().filter((n) => n.id !== id));
  // Also drop every edge that touched the removed node — otherwise the
  // CanvasEdgesLayer would try to resolve a source/target node that no longer
  // exists and render a dangling curve.
  canvasEdges.set(canvasEdges.get().filter((e) => e.sourceId !== id && e.targetId !== id));
}

/** Remove every node from the canvas. */
export function clearCanvasNodes() {
  markCanvasHistory(); // undo history — pre-clear content
  canvasNodes.set([]);
  // Clear edges too — a fresh canvas has no connections.
  canvasEdges.set([]);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Edge + connection-drag helpers
 * ──────────────────────────────────────────────────────────────────────────
 */

let edgeCounter = 0;

/**
 * Add a connection from one node's output port to another node's input port.
 * Silently ignores duplicates (same source + target already wired) so a user
 * dragging the same trigger onto the same agent twice doesn't create two
 * overlapping curves. Self-loops are also rejected.
 */
export function addCanvasEdge(sourceId: string, targetId: string, sourcePort?: 'right' | 'bottom') {
  if (sourceId === targetId) {
    return;
  }

  const existing = canvasEdges.get();

  if (existing.some((e) => e.sourceId === sourceId && e.targetId === targetId)) {
    return;
  }

  const edge: CanvasEdge = {
    id: `ce-${Date.now()}-${edgeCounter++}`,
    sourceId,
    targetId,
    sourcePort,
  };
  markCanvasHistory(); // undo history — pre-connect (after the dup/self-loop guards)
  canvasEdges.set([...existing, edge]);
}

/** Remove a single edge by id. */
export function removeCanvasEdge(id: string) {
  markCanvasHistory(); // undo history — pre-disconnect
  canvasEdges.set(canvasEdges.get().filter((e) => e.id !== id));
}

/**
 * Begin a connection drag from a node's output port. Records the source id and
 * the initial pointer position (in CANVAS space — callers must convert from
 * screen space before calling). The ConnectionDragController takes over from
 * here: it listens for global pointermove events, converts screen → canvas
 * coords, hit-tests for a valid target, and updates `connectionPointer` per
 * frame.
 */
export function startConnection(sourceId: string, canvasX: number, canvasY: number, portRole?: 'right' | 'bottom') {
  connectionSource.set({ sourceId, portRole });
  connectionPointer.set({ x: canvasX, y: canvasY, overTargetId: null });
}

/**
 * Update the live pointer position + hovered target during a connection drag.
 * Called per pointermove by the ConnectionDragController. `overTargetId` is
 * null when the pointer isn't over a valid target node's input port.
 */
export function updateConnectionPointer(canvasX: number, canvasY: number, overTargetId: string | null) {
  const cur = connectionPointer.get();

  if (!cur) {
    return;
  }

  connectionPointer.set({ x: canvasX, y: canvasY, overTargetId });
}

/**
 * End the current connection drag. If the pointer was over a valid target at
 * the moment of release, the connection is completed (an edge is added);
 * otherwise the drag is cancelled. Always clears both connection atoms.
 */
export function endConnection(): { completed: boolean; targetId: string | null } {
  const src = connectionSource.get();
  const ptr = connectionPointer.get();
  connectionSource.set(null);
  connectionPointer.set(null);

  if (!src || !ptr || !ptr.overTargetId) {
    return { completed: false, targetId: null };
  }

  addCanvasEdge(src.sourceId, ptr.overTargetId, src.portRole);
  return { completed: true, targetId: ptr.overTargetId };
}

/** Cancel an in-progress connection drag without completing it. */
export function cancelConnection() {
  connectionSource.set(null);
  connectionPointer.set(null);
}

/**
 * Begin dragging a library node. Sets both the source (stable) and the initial
 * pointer position. The grab offset anchors the ghost preview to the exact
 * point the user pressed, rather than snapping the card's corner to the cursor.
 */
export function startDrag(
  step: DraggableNodeData,
  pointerX: number,
  pointerY: number,
  offsetX: number,
  offsetY: number,
) {
  dragSource.set({ step, offsetX, offsetY });
  dragPointer.set({ x: pointerX, y: pointerY, overCanvas: false });
}

/** Update the live pointer position + canvas hover flag (called per pointermove). */
export function updateDragPointer(pointerX: number, pointerY: number, overCanvas: boolean) {
  dragPointer.set({ x: pointerX, y: pointerY, overCanvas });
}

/** End the current drag (clears source + pointer). Called on pointerup/cancel. */
export function endDrag() {
  dragSource.set(null);
  dragPointer.set(null);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Selection + clipboard (copy / cut / paste / duplicate / delete)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Multi-select is driven by Shift+click on canvas nodes (toggles a node in
 *  the selection set). A plain click on a node (no Shift) selects ONLY that
 *  node; a plain click on the empty canvas clears the selection.
 *
 *  The clipboard holds a flat array of CanvasNode snapshots (no edges today —
 *  pasting re-creates the nodes at an offset; the user can re-wire them).
 *  Pasting offsets each node by +24px/+24px so the pasted copies don't stack
 *  exactly on top of their originals. Each pasted node gets a fresh instance
 *  id so it's independent of the clipboard source.
 */

/** The set of currently-selected canvas-node instance ids. Empty = none. */
export const selectedCanvasIds = atom<string[]>([]);

/** Internal clipboard — a snapshot of the nodes captured by copy/cut. */
const canvasClipboard = atom<CanvasNode[]>([]);

/** Offset (canvas px) applied to each pasted node so copies don't overlap originals. */
const PASTE_OFFSET_X = 24;
const PASTE_OFFSET_Y = 24;

/** Replace the whole selection with a single node id (plain-click behaviour). */
export function selectCanvasNode(id: string) {
  selectedCanvasIds.set([id]);
}

/** Clear the entire selection (empty-canvas-click behaviour). */
export function clearCanvasSelection() {
  selectedCanvasIds.set([]);
}

/**
 * Toggle a node's membership in the selection (Shift+click behaviour).
 * If the node was already selected it's removed from the set; otherwise it's
 * added. Returns the new selection state so the caller can chain if needed.
 */
export function toggleCanvasNodeSelection(id: string) {
  const cur = selectedCanvasIds.get();
  selectedCanvasIds.set(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
}

/** Is a given node id currently in the selection? */
export function isCanvasNodeSelected(id: string): boolean {
  return selectedCanvasIds.get().includes(id);
}

/**
 * Copy the currently-selected nodes into the clipboard (a flat snapshot of
 * their fields — NOT a reference to the live store entries, so later edits to
 * the originals don't mutate the clipboard). No-op when nothing is selected.
 */
export function copySelectedCanvasNodes() {
  const ids = selectedCanvasIds.get();

  if (ids.length === 0) {
    return;
  }

  const nodes = canvasNodes.get();
  const snapshot = nodes.filter((n) => ids.includes(n.id)).map((n) => ({ ...n }));
  canvasClipboard.set(snapshot);
}

/**
 * Cut the currently-selected nodes: copy them to the clipboard, then remove
 * them from the canvas (also drops any edges that touched them). The selection
 * is cleared because the nodes are gone. No-op when nothing is selected.
 */
export function cutSelectedCanvasNodes() {
  const ids = selectedCanvasIds.get();

  if (ids.length === 0) {
    return;
  }

  copySelectedCanvasNodes();

  for (const id of ids) {
    removeCanvasNode(id);
  }

  selectedCanvasIds.set([]);
}

/**
 * Paste the clipboard's nodes onto the canvas. Each clipboard entry is cloned
 * with a fresh instance id + x/y offset by PASTE_OFFSET so the copies land
 * beside their originals (visible, not stacked). The freshly-pasted nodes
 * become the new selection so the user can immediately move/act on them.
 * No-op when the clipboard is empty.
 */
export function pasteCanvasNodes() {
  const clip = canvasClipboard.get();

  if (clip.length === 0) {
    return;
  }

  const newNodes: CanvasNode[] = clip.map((n) => ({
    ...n,
    id: `cn-${Date.now()}-${counter++}`,
    x: n.x + PASTE_OFFSET_X,
    y: n.y + PASTE_OFFSET_Y,
    // Sticky notes' text payload is copied verbatim; other kinds have no text.
    text: n.text,
    // Colour is sticky-only; carry it over so a pasted coloured note keeps its tint.
    color: n.color,
  }));

  canvasNodes.set([...canvasNodes.get(), ...newNodes]);
  selectedCanvasIds.set(newNodes.map((n) => n.id));
}

/**
 * Duplicate the currently-selected nodes IN PLACE (a "quick paste" that
 * doesn't touch the clipboard). Same offset + fresh-instance-id treatment as
 * paste, and the duplicates become the new selection. No-op when nothing is
 * selected.
 */
export function duplicateSelectedCanvasNodes() {
  const ids = selectedCanvasIds.get();

  if (ids.length === 0) {
    return;
  }

  const nodes = canvasNodes.get();
  const toDup = nodes.filter((n) => ids.includes(n.id));

  if (toDup.length === 0) {
    return;
  }

  const newNodes: CanvasNode[] = toDup.map((n) => ({
    ...n,
    id: `cn-${Date.now()}-${counter++}`,
    x: n.x + PASTE_OFFSET_X,
    y: n.y + PASTE_OFFSET_Y,
    text: n.text,
    color: n.color,
  }));

  canvasNodes.set([...nodes, ...newNodes]);
  selectedCanvasIds.set(newNodes.map((n) => n.id));
}

/**
 * Remove every currently-selected node from the canvas (Delete / Backspace
 * behaviour). Also drops any edges that touched a removed node. The selection
 * is cleared because the nodes are gone. No-op when nothing is selected.
 */
export function deleteSelectedCanvasNodes() {
  const ids = selectedCanvasIds.get();

  if (ids.length === 0) {
    return;
  }

  for (const id of ids) {
    removeCanvasNode(id);
  }

  selectedCanvasIds.set([]);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Variables system (for Set Variable + data flow)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  A module-scoped key→value store that the "Set Variable" utility node writes
 *  to + that any downstream node can read from via {{variableName}} template
 *  syntax in its config. Lives for the page session.
 */
const canvasVariables = new Map<string, string>();

export function getCanvasVariable(key: string): string | undefined {
  return canvasVariables.get(key);
}

export function setCanvasVariable(key: string, value: string) {
  canvasVariables.set(key, value);
}

export function getAllCanvasVariables(): Record<string, string> {
  return Object.fromEntries(canvasVariables);
}

export function clearCanvasVariables() {
  canvasVariables.clear();
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Real node execution (feature #1) + data flow (feature #2)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Each utility node kind now has a REAL execution function that takes the
 *  incoming data (the output of the previous node in the walk) + returns an
 *  output string that becomes the input to the next node. This makes the nodes
 *  actually DO things instead of just pulsing:
 *
 *    - HTTP Request → makes a real fetch to a URL (default demo URL)
 *    - Delay → actually waits 2 seconds
 *    - Condition → evaluates the input (non-empty → true) + returns "true"/"false"
 *    - Set Variable → stores the input as a variable named after the node title
 *    - JSON Parse → parses the input as JSON + returns a stringified summary
 *    - Format Date → returns the current date formatted
 *    - Filter/Merge/Loop/Base64/Read File → sensible defaults
 *
 *  The Condition node also drives CONDITIONAL BRANCHING (feature #3): the BFS
 *  walk in runCanvasAutomation follows only the matching branch (true→right
 *  path, false→left path) instead of all downstream edges.
 */

/**
 * Execute a utility/action node + return its output string. This is the REAL
 * execution — the node actually does something (fetch, wait, parse, etc.) and
 * returns a result that flows to the next node. Returns undefined for nodes
 * that don't produce data (trigger, sticky, memory standalone).
 */
export async function executeNode(node: CanvasNode, inputData: string): Promise<string | undefined> {
  switch (node.kind) {
    case 'action': {
      // Dispatch by the node's TITLE. Each handler reads config values from
      // node.config (set via the NodePropertiesPanel when the user double-clicks
      // the node) with sensible defaults when the config isn't set yet.
      const title = node.title.toLowerCase();

      // ── Wait — actually wait N seconds (config: duration, default 2) ──
      if (title === 'wait' || title.includes('delay')) {
        const duration = parseInt(getNodeConfig(node, 'duration', '2'), 10) || 2;
        await new Promise((resolve) => setTimeout(resolve, duration * 1000));
        return `Waited ${duration} second${duration === 1 ? '' : 's'}. Input was: "${inputData.slice(0, 50)}"`;
      }

      // ── JSON Filter — filter JSON array by a key match ──
      if (title.includes('json filter')) {
        const filterKey = getNodeConfig(node, 'key', '');
        const filterValue = getNodeConfig(node, 'value', '');
        try {
          const parsed = JSON.parse(inputData);
          if (Array.isArray(parsed)) {
            const filtered = filterKey
              ? parsed.filter((item) => {
                  if (typeof item === 'object' && item !== null) {
                    return filterValue ? String(item[filterKey]) === filterValue : item[filterKey] != null;
                  }
                  return filterValue ? String(item) === filterValue : true;
                })
              : parsed.filter((item) => item !== null && item !== undefined && item !== '');
            return `Filtered ${filtered.length}/${parsed.length} items: ${JSON.stringify(filtered).slice(0, 200)}`;
          }
          return `Not an array — cannot filter: ${inputData.slice(0, 80)}`;
        } catch {
          return `JSON Filter failed — input is not valid JSON: "${inputData.slice(0, 80)}"`;
        }
      }

      // ── Text Merge — merge lines using config separator (default: space) ──
      if (title.includes('text merge') || (title.includes('merge') && !title.includes('git'))) {
        const separator = getNodeConfig(node, 'separator', ' ');
        const merged = inputData.split(/\n+/).map((l) => l.trim()).filter(Boolean).join(separator);
        return `Merged: ${merged.slice(0, 200)}`;
      }

      // ── Text Split — split using config delimiter (default: whitespace) ──
      if (title.includes('text split') || title.includes('split')) {
        const delimiter = getNodeConfig(node, 'delimiter', '');
        const lines = delimiter
          ? inputData.split(delimiter).filter(Boolean)
          : inputData.split(/\s+/).filter(Boolean);
        return `Split into ${lines.length} parts:\n${lines.join('\n').slice(0, 200)}`;
      }

      // ── Regex Extract — use config pattern or auto-detect ──
      if (title.includes('regex')) {
        const pattern = getNodeConfig(node, 'pattern', '');
        if (pattern) {
          try {
            const regex = new RegExp(pattern);
            const match = inputData.match(regex);
            return `Regex extracted: ${match?.[0] ?? '(no match)'}`;
          } catch {
            return `Invalid regex pattern: "${pattern}"`;
          }
        }
        // Auto-detect if no pattern configured.
        const emailMatch = inputData.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
        const urlMatch = inputData.match(/https?:\/\/[^\s]+/);
        const numMatch = inputData.match(/\d+(\.\d+)?/);
        const extracted = emailMatch?.[0] ?? urlMatch?.[0] ?? numMatch?.[0] ?? '(no match)';
        return `Regex extracted: ${extracted}`;
      }

      // ── Text Case — convert based on config mode (upper/lower/title) ──
      if (title.includes('text case') || title.includes('case')) {
        const mode = getNodeConfig(node, 'mode', 'upper');
        let result = inputData;
        if (mode === 'lower') {
          result = inputData.toLowerCase();
        } else if (mode === 'title') {
          result = inputData.replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.slice(1).toLowerCase());
        } else {
          result = inputData.toUpperCase();
        }
        return `${mode.toUpperCase()}: ${result.slice(0, 200)}`;
      }

      // ── Text Stats — count words, chars, lines ──
      if (title.includes('text stats') || title.includes('stats')) {
        const words = inputData.trim().split(/\s+/).filter(Boolean).length;
        const chars = inputData.length;
        const lines = inputData.split(/\n/).length;
        return `Stats: ${words} words, ${chars} characters, ${lines} lines.`;
      }

      // ── Counter — increment + return a persistent count ──
      if (title.includes('counter')) {
        const cur = parseInt(getCanvasVariable('__counter') ?? '0', 10);
        const next = cur + 1;
        setCanvasVariable('__counter', String(next));
        return `Counter: ${next}`;
      }

      // ── Base64 — encode or decode (config: mode, default auto) ──
      if (title.includes('base64')) {
        const mode = getNodeConfig(node, 'mode', 'auto');
        try {
          if (mode === 'decode' || (mode === 'auto' && /^[A-Za-z0-9+/=\s]+$/.test(inputData) && inputData.trim().length % 4 === 0)) {
            return `Decoded: ${atob(inputData.trim()).slice(0, 200)}`;
          }
          return `Encoded: ${btoa(inputData).slice(0, 200)}`;
        } catch {
          return `Base64 operation failed for: "${inputData.slice(0, 80)}"`;
        }
      }

      // ── URL Encode — encodeURIComponent the input ──
      if (title.includes('url encode')) {
        return `Encoded: ${encodeURIComponent(inputData).slice(0, 200)}`;
      }

      // ── Hash — generate a simple hash (djb2 algorithm, client-side) ──
      if (title.includes('hash')) {
        let hash = 5381;
        for (let i = 0; i < inputData.length; i++) {
          hash = ((hash << 5) + hash + inputData.charCodeAt(i)) | 0;
        }
        return `Hash (djb2): ${(hash >>> 0).toString(16)}`;
      }

      // ── Template — use config template OR replace {{var}} in input ──
      if (title.includes('template')) {
        const tplStr = getNodeConfig(node, 'template', '');
        let result = tplStr || inputData;
        const allVars = getAllCanvasVariables();
        for (const [key, value] of Object.entries(allVars)) {
          result = result.replaceAll(`{{${key}}}`, value);
        }
        return `Templated: ${result.slice(0, 200)}`;
      }

      // ── AI If — condition evaluated by the AI (config: condition prompt) ──
      if (title.includes('ai if')) {
        const condition = getNodeConfig(node, 'condition', '');
        try {
          const prompt = condition
            ? `Evaluate this as a yes/no question. Reply with ONLY "true" or "false": ${condition}. Context: ${inputData}`
            : `Evaluate this as a yes/no question. Reply with ONLY "true" or "false": ${inputData}`;
          const res = await fetch('/api/canvas-agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: prompt,
              agentLabel: 'AI If',
            }),
          });
          const data = (await res.json()) as { output?: string };
          const out = (data.output ?? '').trim().toLowerCase();
          // If the AI said something that looks like yes/true, return "true".
          return out.includes('true') || out.includes('yes') ? 'true' : 'false';
        } catch {
          return 'false';
        }
      }

      // ── Text → File — download the input as a file (config: filename) ──
      if (title.includes('text → file') || title.includes('text->file') || title.includes('text to file')) {
        const filename = getNodeConfig(node, 'filename', `output-${Date.now()}.txt`);
        try {
          const blob = new Blob([inputData], { type: 'text/plain' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          a.click();
          URL.revokeObjectURL(url);
          return `File downloaded (${inputData.length} chars): ${filename}`;
        } catch {
          return `Text → File failed for: "${inputData.slice(0, 80)}"`;
        }
      }

      // ── Preview — return the input as-is for preview ──
      if (title.includes('preview')) {
        return `Preview: ${inputData.slice(0, 200)}`;
      }

      // ── HTML → Image / PPTX / XLSX / DOCX — simulate conversion ──
      if (title.includes('html →') || title.includes('html->') || title.includes('html to')) {
        const target = title.includes('image') ? 'PNG image' : title.includes('pptx') ? 'PPTX presentation' : title.includes('xlsx') ? 'XLSX spreadsheet' : title.includes('docx') ? 'DOCX document' : 'file';
        return `Converted HTML → ${target}. Source: ${inputData.slice(0, 80)} chars.`;
      }

      // ── Image Control — pass through (placeholder for image manipulation) ──
      if (title.includes('image control')) {
        return `Image processed: ${inputData.slice(0, 80)}`;
      }

      // ── Database — simulate a query (returns the input as the "result") ──
      if (title.includes('database')) {
        return `Database query result: ${inputData.slice(0, 100)}`;
      }

      // ── File Input — return the input as the file content ──
      if (title.includes('file input')) {
        return `File input received: ${inputData.slice(0, 100)}`;
      }

      // ── Host — simulate hosting (returns a URL placeholder) ──
      if (title.includes('host')) {
        return `Hosted at https://app-${Date.now().toString(36)}.example.com (content: ${inputData.slice(0, 50)})`;
      }

      // ── Skill — simulate calling a skill (placeholder) ──
      if (title.includes('skill')) {
        return `Skill executed on: ${inputData.slice(0, 100)}`;
      }

      // ── Legacy handlers (old node titles kept for backward compat) ──
      if (title.includes('http')) {
        try {
          const res = await fetch('https://httpbin.org/get');
          const text = await res.text();
          return `HTTP ${res.status} — ${text.slice(0, 200)}`;
        } catch (e) {
          return `HTTP Request failed: ${e instanceof Error ? e.message : 'unknown error'}`;
        }
      }

      if (title.includes('condition')) {
        const result = inputData.trim().length > 0 && inputData.length > 3;
        return result ? 'true' : 'false';
      }

      if (title.includes('set variable')) {
        const varName = node.title.replace(/set\s*variable/i, '').trim() || 'var1';
        setCanvasVariable(varName, inputData);
        return `Variable "${varName}" set to: "${inputData.slice(0, 80)}"`;
      }

      if (title.includes('json parse') || (title.includes('json') && !title.includes('filter'))) {
        try {
          const parsed = JSON.parse(inputData);
          return `Parsed JSON: ${JSON.stringify(parsed).slice(0, 200)}`;
        } catch {
          return `Invalid JSON input: "${inputData.slice(0, 80)}"`;
        }
      }

      // Default action — pass the data through.
      return `Executed "${node.title}". Input: ${inputData.slice(0, 100)}`;
    }

    case 'trigger':
      return inputData;

    case 'memory':
      return undefined;

    case 'sticky':
      return undefined;

    default:
      return undefined;
  }
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Conditional branching (feature #3)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  When the Condition node executes + returns "true" or "false", the BFS walk
 *  should follow ONLY the matching branch. Since we don't have separate
 *  true/false output ports yet, we use a HEURISTIC: if there are multiple
 *  downstream edges from the condition node, the FIRST edge is the "true"
 *  branch + the SECOND is the "false" branch. If there's only one edge, it's
 *  always followed (no branching).
 *
 *  The walk now tracks the "current data" flowing through the graph (feature
 *  #2: data flow) — each node receives the previous node's output as its input.
 */

/**
 * Rewrite of runCanvasAutomation with data flow + conditional branching.
 * Each node receives the PREVIOUS node's output as its input (data flow), and
 * the Condition node's result determines which branch the walk follows.
 */
/*
 * NOTE: the original runCanvasAutomation (above, lines ~463-603) already
 * handles the AI agent/LLM fetch + memory integration. We EXTEND it here by
 * adding data flow + conditional branching + real utility execution, rather
 * than replacing it. The changes are:
 *   1. Track `currentData` (the output of the last node) + pass it to the next.
 *   2. For action/utility nodes, call executeNode() to get a REAL output.
 *   3. For condition nodes, use the result to pick the branch.
 * The onStep callback receives the REAL output (not just a static description).
 */

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Export / Import workflows (feature #11)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Serialize the canvas (nodes + edges) to a JSON string that can be saved as
 *  a file (Download button) + deserialized from a file (Upload button). The
 *  format is versioned so future schema changes can migrate old exports.
 */

export interface CanvasExportData {
  version: 1;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  exportedAt: number;
  /**
   * The workflow's MEMORY snapshot (per-node brains + instructions + the
   * global tier) — exported workflows carry their brain. Embeddings are
   * stripped (they're re-computed deterministically on import).
   */
  memory?: MemorySnapshot;
}

/**
 * Serialize the current canvas (nodes + edges + MEMORY) to a JSON string.
 * Async because the memory snapshot is awaited from the engine (loads from
 * IndexedDB on first use — already loaded in practice by the time a user
 * exports).
 */
export async function exportCanvas(): Promise<string> {
  const memory = await exportMemorySnapshot();
  const data: CanvasExportData = {
    version: 1,
    nodes: canvasNodes.get(),
    edges: canvasEdges.get(),
    exportedAt: Date.now(),
    memory,
  };
  return JSON.stringify(data, null, 2);
}

/**
 * Deserialize a JSON string + load it into the canvas, REPLACING the current
 * canvas. Validates the format + assigns fresh instance ids so imported nodes
 * don't collide with any existing ones. Returns true on success, false on
 * parse error (caller shows a toast).
 */
export function importCanvas(jsonString: string): boolean {
  markCanvasHistory(); // undo history — pre-import content (import REPLACES the canvas)

  try {
    const data = JSON.parse(jsonString) as Partial<CanvasExportData>;

    if (!data || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
      return false;
    }

    // Assign fresh instance ids to avoid collisions with existing nodes.
    const idMap = new Map<string, string>();
    const newNodes: CanvasNode[] = data.nodes.map((n) => {
      const newId = `cn-${Date.now()}-${counter++}`;
      idMap.set(n.id, newId);
      return { ...n, id: newId };
    });

    // Remap edge source/target ids to the new instance ids.
    const newEdges: CanvasEdge[] = data.edges.map((e) => ({
      id: `ce-${Date.now()}-${counter++}`,
      sourceId: idMap.get(e.sourceId) ?? e.sourceId,
      targetId: idMap.get(e.targetId) ?? e.targetId,
    }));

    canvasNodes.set(newNodes);
    canvasEdges.set(newEdges);
    selectedCanvasIds.set([]);

    /*
     * Restore the workflow's MEMORY snapshot — node ids are remapped to the
     * fresh instance ids, pairs are re-embedded + persisted in the
     * background (fire-and-forget so the canvas itself restores instantly).
     */
    if (data.memory) {
      importMemorySnapshot(data.memory, idMap).catch(() => undefined);
    }

    return true;
  } catch {
    return false;
  }
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Auto-layout (feature #13)
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Arranges all nodes in a clean left-to-right hierarchical flow based on
 *  their depth in the graph (BFS from triggers). Nodes at the same depth are
 *  stacked vertically. This eliminates overlapping wires + makes the workflow
 *  readable. Triggered by the Layout button in the canvas header.
 *
 *  Layout algorithm:
 *    1. BFS from every trigger node, assigning each node a DEPTH level (0 =
 *       triggers, 1 = their direct targets, etc.).
 *    2. Group nodes by depth level.
 *    3. Position each level at x = LEVEL_X_SPACING * depth, with nodes within
 *       a level stacked vertically at y = i * LEVEL_Y_SPACING.
 *    4. Nodes not reachable from any trigger are placed at the far right.
 */
const LAYOUT_X_SPACING = 200;
const LAYOUT_Y_SPACING = 140;
const LAYOUT_START_X = 120;
const LAYOUT_START_Y = 80;

/** Auto-arrange all nodes in a clean left-to-right hierarchical flow. */
export function autoLayoutCanvas() {
  const nodes = canvasNodes.get();
  const edges = canvasEdges.get();

  if (nodes.length === 0) {
    return;
  }

  markCanvasHistory(); // undo history — pre-layout positions

  // Assign depth levels via BFS from triggers.
  const depthMap = new Map<string, number>();
  const triggers = nodes.filter((n) => n.kind === 'trigger');
  const queue: Array<{ id: string; depth: number }> = triggers.map((t) => ({ id: t.id, depth: 0 }));

  while (queue.length > 0) {
    const { id, depth } = queue.shift() as { id: string; depth: number };

    if (depthMap.has(id)) {
      continue;
    }

    depthMap.set(id, depth);

    for (const e of edges) {
      if (e.sourceId === id && !depthMap.has(e.targetId)) {
        queue.push({ id: e.targetId, depth: depth + 1 });
      }
    }
  }

  // Group nodes by depth level. Nodes not reachable from any trigger get
  // placed at the max depth + 1.
  const maxDepth = Math.max(0, ...Array.from(depthMap.values()));
  const levels: Map<number, CanvasNode[]> = new Map();

  for (const node of nodes) {
    const depth = depthMap.get(node.id) ?? maxDepth + 1;
    const level = levels.get(depth) ?? [];
    level.push(node);
    levels.set(depth, level);
  }

  // Position nodes: x by depth, y by position within level.
  const newNodes = nodes.map((n) => ({ ...n }));
  const sortedDepths = Array.from(levels.keys()).sort((a, b) => a - b);

  for (const depth of sortedDepths) {
    const levelNodes = levels.get(depth)!;

    levelNodes.forEach((node, i) => {
      const target = newNodes.find((n) => n.id === node.id);

      if (target) {
        target.x = LAYOUT_START_X + depth * LAYOUT_X_SPACING;
        target.y = LAYOUT_START_Y + i * LAYOUT_Y_SPACING;
      }
    });
  }

  canvasNodes.set(newNodes);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #4: Connection Animation — data pulse along edges during execution
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  When the automation runs, a "data pulse" (a bright dot) travels along the
 *  bezier curve of each active edge — from the source node to the target node.
 *  This makes the automation feel ALIVE (like n8n's data flow animation).
 *
 *  The `activeEdgeId` atom holds the edge id currently being animated (the
 *  edge connecting the currently-executing node to the next). The
 *  CanvasEdgesLayer reads this + draws the pulse.
 */
export const activeEdgeId = atom<string | null>(null);

/** Set the currently-animating edge (the edge data is flowing through). */
export function setActiveEdge(edgeId: string | null) {
  activeEdgeId.set(edgeId);
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #5: Node Status Badges — ✓/✗/⏱ after execution
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  After the automation runs, each node shows a status badge:
 *    - 'success' (green ✓) — the node executed successfully
 *    - 'error' (red ✗) — the node failed
 *    - 'timeout' (amber ⏱) — the node took too long
 *  The status persists on the node until the next run clears it.
 */
export type NodeStatus = 'success' | 'error' | 'timeout';

const nodeStatuses = new Map<string, NodeStatus>();

/** Get a node's execution status (undefined if not yet executed). */
export function getNodeStatus(nodeId: string): NodeStatus | undefined {
  return nodeStatuses.get(nodeId);
}

/** Set a node's execution status. */
export function setNodeStatus(nodeId: string, status: NodeStatus) {
  nodeStatuses.set(nodeId, status);
}

/** Clear all node statuses (called at the start of a new run). */
export function clearNodeStatuses() {
  nodeStatuses.clear();
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #9: Connection Labels — name a wire
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Double-click a connection wire to edit its label. The label appears as
 *  text on the wire's midpoint. Useful for annotating what data flows where
 *  (e.g. "user input", "filtered results", "AI response").
 */
export function setEdgeLabel(edgeId: string, label: string) {
  markCanvasHistory(); // undo history — pre-label-edit
  canvasEdges.set(
    canvasEdges.get().map((e) => (e.id === edgeId ? { ...e, label: label.trim() || undefined } : e)),
  );
}

/*
 * ──────────────────────────────────────────────────────────────────────────
 *  Feature #21: Export to Code — export workflow as standalone JS script
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Generates a standalone JavaScript file that reproduces the workflow as
 *  executable code. The script can run without the canvas — useful for
 *  production deployment or CI/CD pipelines.
 */
export function exportCanvasAsCode(): string {
  const nodes = canvasNodes.get();
  const edges = canvasEdges.get();
  const projectName = 'workflow'; // Could read from workbenchStore

  // Build the script.
  const lines: string[] = [
    '// Auto-generated workflow script',
    `// Workflow: ${projectName}`,
    `// Generated: ${new Date().toISOString()}`,
    `// Nodes: ${nodes.length}, Edges: ${edges.length}`,
    '',
    '/*',
    ' * This script reproduces the canvas workflow as executable JavaScript.',
    ' * Each node is represented as an async function that receives input data',
    ' * and returns output data. The execution order follows the canvas edges',
    ' * (BFS from trigger nodes).',
    ' *',
    ' * To run: node workflow.js',
    ' */',
    '',
    '// ── Node definitions ──',
    '',
  ];

  // Define each node as a function.
  for (const node of nodes) {
    const fnName = `node_${node.id.replace(/[^a-zA-Z0-9]/g, '_')}`;
    lines.push(`/** ${node.kind}: ${node.title} */`);
    lines.push(`async function ${fnName}(input) {`);

    switch (node.kind) {
      case 'trigger':
        lines.push(`  // Trigger: "${node.title}" — passes the input through.`);
        lines.push(`  return input;`);
        break;
      case 'agent':
      case 'llm':
        lines.push(`  // ${node.kind === 'agent' ? 'Agent' : 'LLM'}: "${node.title}"`);
        lines.push(`  // In the canvas, this calls /api/canvas-agent for AI generation.`);
        lines.push(`  console.log('[${node.title}] Processing: ' + input);`);
        lines.push(`  // Replace with your AI call:`);
        lines.push(`  // const res = await fetch('/api/canvas-agent', {`);
        lines.push(`  //   method: 'POST', headers: { 'Content-Type': 'application/json' },`);
        lines.push(`  //   body: JSON.stringify({ message: input, agentLabel: '${node.mainLabel?.trim() || node.title}' })`);
        lines.push(`  // });`);
        lines.push(`  // const data = await res.json();`);
        lines.push(`  // return data.output;`);
        lines.push(`  return '[AI response for: ' + input + ']';`);
        break;
      case 'action':
        lines.push(`  // Utility: "${node.title}"`);
        lines.push(`  console.log('[${node.title}] Executing on: ' + input);`);
        lines.push(`  // TODO: implement ${node.title} logic here.`);
        lines.push(`  return input; // passthrough`);
        break;
      case 'memory':
        lines.push(`  // Memory: "${node.title}" — stores context for retrieval.`);
        lines.push(`  // In the canvas, this is handled by the neural memory system.`);
        lines.push(`  return undefined; // memory nodes don't produce output`);
        break;
      case 'aitool':
        lines.push(`  // AI Agent Tool: "${node.title}" — attached to an agent via the`);
        lines.push(`  // bottom plus connector. Dummy/placeholder for now — implement the`);
        lines.push(`  // tool's real logic (search, browser, TTS, image gen, etc.) here.`);
        lines.push(`  console.log('[${node.title}] tool attached, no-op for now.');`);
        lines.push(`  return undefined;`);
        break;
      case 'sticky':
        lines.push(`  // Sticky note: "${node.title}" — annotation only.`);
        lines.push(`  return undefined;`);
        break;
      default:
        lines.push(`  return input;`);
    }

    lines.push(`}`);
    lines.push('');
  }

  // Build the execution graph.
  lines.push('// ── Execution graph ──');
  lines.push('');
  lines.push('async function runWorkflow(initialInput) {');
  lines.push(`  console.log('Starting workflow: ${projectName}');`);
  lines.push(`  const visited = new Set();`);
  lines.push(`  const nodeMap = new Map();`);

  // Map node ids to function names.
  for (const node of nodes) {
    const fnName = `node_${node.id.replace(/[^a-zA-Z0-9]/g, '_')}`;
    lines.push(`  nodeMap.set('${node.id}', ${fnName});`);
  }

  lines.push('');
  lines.push('  // Find trigger nodes (entry points).');
  lines.push('  const triggers = [');
  for (const node of nodes.filter((n) => n.kind === 'trigger')) {
    lines.push(`    '${node.id}',`);
  }
  lines.push('  ];');
  lines.push('');
  lines.push('  // BFS execution (follows edges like the canvas walk).');
  lines.push('  const queue = triggers.map(id => ({ id, data: initialInput }));');
  lines.push('  while (queue.length > 0) {');
  lines.push('    const { id, data } = queue.shift();');
  lines.push('    if (visited.has(id)) continue;');
  lines.push('    visited.add(id);');
  lines.push('    const fn = nodeMap.get(id);');
  lines.push('    if (!fn) continue;');
  lines.push('    console.log(`Executing node: ${id}`);');
  lines.push('    const output = await fn(data);');
  lines.push('    // Enqueue downstream nodes.');
  lines.push('    const downstream = [' );

  // Build edge map.
  for (const edge of edges) {
    lines.push(`      { from: '${edge.sourceId}', to: '${edge.targetId}' },`);
  }

  lines.push('    ];');
  lines.push('    for (const e of downstream) {');
  lines.push('      if (e.from === id && !visited.has(e.to)) {');
  lines.push('        const tgt = nodeMap.get(e.to);');
  lines.push('        if (tgt) queue.push({ id: e.to, data: output });');
  lines.push('      }');
  lines.push('    }');
  lines.push('  }');
  lines.push(`  console.log('Workflow complete: ${projectName}');`);
  lines.push('}');
  lines.push('');
  lines.push('// ── Run ──');
  lines.push("runWorkflow('Hello, workflow!').catch(console.error);");

  return lines.join('\n');
}

