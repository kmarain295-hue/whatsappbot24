import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useStore } from '@nanostores/react';
import { toast } from 'react-toastify';
import { classNames } from '~/utils/classNames';
import { cubicEasingFn } from '~/utils/easings';
import { isMac } from '~/utils/os';
import {
  workbenchStore,
  WORKBENCH_WIDTH_MIN,
  WORKBENCH_WIDTH_MAX,
  type WorkbenchViewType,
} from '~/lib/stores/workbench';
import {
  canvasNodes,
  canvasEdges,
  connectionSource,
  connectionPointer,
  dragSource,
  dragPointer,
  canvasSurfaceEl,
  canvasTransform,
  nodesLibraryCollapsed,
  toggleNodesLibrary,
  addCanvasNode,
  addCanvasEdge,
  moveCanvasNode,
  undoCanvasMutation,
  redoCanvasMutation,
  removeCanvasEdge,
  resizeCanvasNode,
  setCanvasNodeText,
  setCanvasNodeColor,
  setCanvasNodeTitle,
  startConnection,
  updateConnectionPointer,
  endConnection,
  startDrag,
  updateDragPointer,
  endDrag,
  selectedCanvasIds,
  selectCanvasNode,
  clearCanvasSelection,
  toggleCanvasNodeSelection,
  copySelectedCanvasNodes,
  cutSelectedCanvasNodes,
  pasteCanvasNodes,
  duplicateSelectedCanvasNodes,
  deleteSelectedCanvasNodes,
  canvasPanelMode,
  canvasChatTriggerId,
  openCanvasChat,
  closeCanvasChat,
  runningCanvasNodeIds,
  setRunningCanvasNodes,
  runCanvasAutomation,
  exportCanvas,
  importCanvas,
  autoLayoutCanvas,
  executeNode,
  propertiesPanelNodeId,
  openNodeProperties,
  closeNodeProperties,
  agentPropertiesPanelNodeId,
  openAgentPropertiesPanel,
  closeAgentPropertiesPanel,
  llmPropertiesPanelNodeId,
  openLlmPropertiesPanel,
  closeLlmPropertiesPanel,
  setCanvasNodeMainLabel,
  getNodeConfig,
  setNodeConfig,
  memoryTreePanelNodeId,
  openMemoryTreePanel,
  closeMemoryTreePanel,
  setEdgeLabel,
  exportCanvasAsCode,
  /* ── Advanced features (7-pack + keyboard panel + trigger configs + inputs) ── */
  groupDrillStack,
  getVisibleNodes,
  groupSelectedNodes,
  ungroupNode,
  drillIntoGroup,
  drillOutOfGroup,
  drillToRoot,
  commentsPanelNodeId,
  openCommentsPanel,
  closeCommentsPanel,
  addNodeComment,
  toggleCommentResolved,
  deleteNodeComment,
  delegatingAgentIds,
  mcpPanelNodeId,
  openMcpPanel,
  closeMcpPanel,
  setMcpServerConfig,
  getMcpServerConfig,
  knowledgePanelNodeId,
  openKnowledgePanel,
  closeKnowledgePanel,
  addKnowledgeDocument,
  removeKnowledgeDocument,
  searchKnowledgeBase,
  keyboardShortcutsPanelOpen,
  openKeyboardShortcutsPanel,
  closeKeyboardShortcutsPanel,
  STICKY_DEFAULT_WIDTH,
  STICKY_DEFAULT_HEIGHT,
  STICKY_MIN_WIDTH,
  STICKY_MIN_HEIGHT,
  STICKY_COLORS,
  getStickyColor,
  STICKY_DEFAULT_COLOR,
  type CanvasNode,
  type CanvasNodeKind,
  type DraggableNodeData,
} from '~/lib/stores/canvasNodes';
/*
 * The unified memory engine — powers the Memory node's brain: retrieval
 * (called by the automation walk in canvasNodes.ts), the live neural tree
 * panel, the memory manager and the on-canvas memory node stats.
 */
import {
  MEMORY_RING_RADIUS,
  type MemoryPair,
  deleteMemoryPair,
  ensureMemoryLoaded,
  getLiveBrain,
  getMemoryPairs,
  memoryActivity,
  memoryNodeCounts,
  memoryVersion,
  stepBrainLayout,
  toggleMemoryPin,
} from '~/lib/stores/memoryEngine';
import styles from './Workbench.module.scss';
import { ComposioGitHubDialog, openExportGitHubPanel } from './ComposioGitHubDialog';
import { openSharePanel, ShareWorkflowPanel } from './ShareWorkflowPanel';

/*
 * Workbench — the right-hand coding panel.
 *
 * This is a visual prototype: the AI backend is stubbed, so no real files are
 * streamed. The panel shows a fixed set of sample project files (a minimal
 * React + Vite app) so the Code view looks realistic. The Preview view shows
 * a placeholder since there's no WebContainer running.
 *
 * The panel slides in from the right when `workbenchStore.showWorkbench`
 * becomes true (set by Chat.client.tsx when the user sends their first
 * message). It is positioned `fixed` on the right. Its width defaults to the
 * `--workbench-width` CSS variable but can be resized by dragging the
 * `WorkbenchResizer` handle on the panel's left edge — the chosen width is
 * stored in `workbenchStore.workbenchWidth` and persisted to localStorage.
 */
export function Workbench() {
  const show = useStore(workbenchStore.showWorkbench);
  const view = useStore(workbenchStore.currentView);
  const selectedPath = useStore(workbenchStore.selectedFile);
  const width = useStore(workbenchStore.workbenchWidth);
  const libraryCollapsed = useStore(nodesLibraryCollapsed);

  return (
    <AnimatePresence>
      {show && (
        <>
          <WorkbenchResizer />
          <motion.div
            key="workbench"
            initial={{ x: '100%', opacity: 0.4 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '100%', opacity: 0.4 }}
            transition={{ duration: 0.32, ease: cubicEasingFn }}
            className={classNames(styles.Workbench, 'z-workbench')}
            data-workbench-view={view}
            data-nodes-library={libraryCollapsed ? 'collapsed' : 'expanded'}
            style={width !== null ? { width: `${width}px` } : undefined}
          >
            <Header view={view} />
            <div className={styles.WorkbenchBody}>
              {view === 'code' ? (
                <CodeView selectedPath={selectedPath} />
              ) : (
                <PreviewView />
              )}
            </div>
            {/*
              * CanvasBottomPanel — the swap container for the bottom of the
              * canvas. Renders EITHER the nodes library (ActionStepsBar) OR the
              * chat (CanvasChatPanel), cross-fading smoothly via AnimatePresence.
              * Double-click a trigger node → chat; double-click empty canvas →
              * library. Both panels occupy the same slot so the swap is smooth.
              */}
            <CanvasBottomPanel />
            {/*
              * MemoryTreePanel: mounted INSIDE the workbench motion.div (not
              * inside CodeView) so its position:absolute overlay covers the
              * COMPLETE CANVAS (header + canvas + nodes library), NOT just the
              * canvas area. This matches the user's request: "the memory node
              * property panel will open on the complete canvas."
              */}
            <MemoryTreePanel />
            {/*
              * KeyboardShortcutsPanel: mounted as a sibling of MemoryTreePanel
              * (same rationale) so its absolute overlay covers the COMPLETE
              * canvas (header + canvas + nodes library) with a blurred backdrop,
              * with the panel itself centered via flex.
              *
              * Advanced-feature overlays (comment thread / knowledge base /
              * MCP config) + the GroupBreadcrumb + the global GroupSelectedShortcuts
              * keydown listener all mount here for the same reason.
              */}
            <KeyboardShortcutsPanel />
            <CommentThreadPanel />
            <KnowledgeBasePanel />
            <McpConfigPanel />
            <GroupBreadcrumb />
            <GroupSelectedShortcuts />
          </motion.div>
          <DragController />
          <DragGhost />
          {/* ConnectionDragController: global pointer listeners for trigger→agent
              connection drags. No-op unless connectionSource is non-null. */}
          <ConnectionDragController />
          {/* CanvasKeyboardShortcuts: global keydown listener for copy/cut/paste/
              duplicate/delete on the selected canvas nodes. No-op unless nodes are
              selected (or the clipboard has something to paste). */}
          <CanvasKeyboardShortcuts />
        </>
      )}
    </AnimatePresence>
  );
}

/*
 * DragController — owns the GLOBAL pointer listeners that track a library→canvas
 * drag. It has no visual output.
 *
 * Why global listeners (and no setPointerCapture on the card)?
 *  - If the card captured the pointer, pointerup would fire on the CARD, never
 *    on the canvas — so the canvas couldn't handle the drop. By NOT capturing,
 *    pointerup fires on whatever element is under the cursor at release. When
 *    that's the canvas, the canvas's own onPointerUp handles the drop (it owns
 *    pan/zoom in its closure, so it can convert screen→canvas coords).
 *  - This controller only tracks the ghost position + hit-tests "over canvas"
 *    so the ghost can reflect the drop target. On pointerup it just clears the
 *    drag (the canvas handler, if it ran, already cleared it — endDrag is a
 *    no-op when dragState is already null).
 *
 * Listeners are attached only while a drag is active (dragState !== null) to
 * avoid overhead when the user is just clicking around.
 */
function DragController() {
  const source = useStore(dragSource);

  useEffect(() => {
    if (!source) {
      return undefined;
    }

    // While dragging, prevent text selection and show a grabbing cursor app-wide.
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'grabbing';

    const onMove = (e: PointerEvent) => {
      const surface = canvasSurfaceEl.get();
      let overCanvas = false;

      if (surface) {
        const r = surface.getBoundingClientRect();
        overCanvas = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      }

      updateDragPointer(e.clientX, e.clientY, overCanvas);
    };

    const onUp = () => {
      endDrag();
    };

    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);

    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [source !== null]); // re-run when a drag starts or stops

  return null;
}

/*
 * DragGhost — the floating preview that follows the cursor during a drag.
 * Rendered at the workbench root (outside the canvas) so it floats above
 * everything. `pointer-events: none` ensures it never intercepts the pointer —
 * pointermove/up always reach the element (or document) underneath, so the
 * canvas can receive the drop.
 *
 * The ghost now shows the REAL node card (DragNodeCard) — the exact UI that
 * will land on the canvas — anchored with its TOP-LEFT at the cursor, which
 * is the same anchor the in-canvas live drop preview and the drop itself
 * use. That keeps the card glued to the drop position for the whole drag:
 * when the cursor crosses onto the canvas the ghost hands off (spring exit
 * below) to the live preview rendered INSIDE the transformed layer at the
 * exact landing coordinates, and releasing places the node right there —
 * no jump at the boundary, no jump on release.
 *
 * Subscribes to both atoms: `dragSource` for the stable step (re-renders only
 * at drag start/end) and `dragPointer` for the live position (re-renders per
 * move — but this is the one element that must move every frame).
 */
function DragGhost() {
  const source = useStore(dragSource);
  const pointer = useStore(dragPointer);

  /*
   * Wrapped in AnimatePresence so the ghost fades out smoothly when the drag
   * ends (on cancel) or when the cursor moves over the canvas (the in-canvas
   * live preview takes over there) — the spring exit hands off nicely to the
   * node springing in at the drop point.
   */
  return (
    <AnimatePresence>
      {source && pointer && !pointer.overCanvas && (
        <motion.div
          key="drag-ghost"
          className={styles.DragGhostNodeCard}
          initial={{ scale: 0.85, opacity: 0, y: 6 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          exit={{ scale: 0.85, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 520, damping: 32, mass: 0.6 }}
          style={{
            left: pointer.x,
            top: pointer.y,
          }}
          aria-hidden
        >
          <DragNodeCard step={source.step} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/*
 * WorkbenchResizer — a thin vertical handle on the workbench's left edge.
 *
 * Drag it left/right to resize the workbench (and inversely the chat area).
 * While dragging, a `col-resize` cursor is forced over the whole document so
 * the pointer stays grabbed even when it strays off the thin handle. The new
 * width is clamped to [WORKBENCH_WIDTH_MIN, WORKBENCH_WIDTH_MAX] and committed
 * to `workbenchStore.workbenchWidth` (which persists to localStorage).
 */
function WorkbenchResizer() {
  const width = useStore(workbenchStore.workbenchWidth);
  const draggingRef = useRef(false);
  const startRef = useRef({ x: 0, width: 0 });

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    draggingRef.current = true;
    const current = workbenchStore.workbenchWidth.get();

    // Fall back to the rendered pixel width if no override is set yet.
    let baseWidth = current;

    if (baseWidth === null) {
      const el = document.querySelector(`.${styles.Workbench}`) as HTMLElement | null;
      baseWidth = el ? el.getBoundingClientRect().width : 0;
    }

    startRef.current = { x: e.clientX, width: baseWidth };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    workbenchStore.workbenchResizing.set(true);
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }

    /*
     * Dragging LEFT (negative dx) should make the workbench WIDER, because
     * the workbench is anchored to the right edge — moving the left edge
     * leftward expands it. Hence width = baseWidth - dx.
     */
    const dx = e.clientX - startRef.current.x;
    const next = startRef.current.width - dx;
    const clamped = Math.max(WORKBENCH_WIDTH_MIN, Math.min(WORKBENCH_WIDTH_MAX, next));
    workbenchStore.setWorkbenchWidth(clamped);
  }, []);

  const endDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    workbenchStore.workbenchResizing.set(false);

    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  }, []);

  const onDoubleClick = useCallback(() => {
    // Double-click resets to the default (CSS-variable) width.
    workbenchStore.setWorkbenchWidth(null);
    toast.info('Reset workbench width');
  }, []);

  return (
    <div
      className={styles.WorkbenchResizer}
      style={width !== null ? { right: `${width}px` } : undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onDoubleClick}
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat and workbench"
      title="Drag to resize · Double-click to reset"
    />
  );
}

function Header({ view: _view }: { view: WorkbenchViewType }) {
  const [isRunning, setIsRunning] = useState(false);
  const projectName = useStore(workbenchStore.projectName);
  const [draftName, setDraftName] = useState(projectName);
  /*
   * Keyboard-shortcuts panel state (KEYBOARD-SHORTCUTS-PANEL): the header's
   * keyboard icon button toggles a centered modal panel over the canvas with
   * a blurred backdrop. The button reflects the panel state (active class +
   * aria-expanded) so it reads as pressed while the panel is open.
   */
  const keyboardShortcutsOpen = useStore(keyboardShortcutsPanelOpen);

  /*
   * More-menu (three-dot) dropdown state.
   *  - menuOpen: whether the dropdown panel is visible.
   *  - showGrid: canvas dot-grid visibility, sourced from workbenchStore so
   *    the MovableCanvas (a sibling component) can read the same value.
   *    When true the grid is ON, so the menu item reads "Hide grid" with a
   *    green active dot. Toggling flips the label to "Show grid" and the dot.
   */
  const [menuOpen, setMenuOpen] = useState(false);
  const showGrid = useStore(workbenchStore.canvasGridVisible);
  const menuRef = useRef<HTMLDivElement>(null);

  /*
   * Download/Export dropdown state — the SECOND header dropdown. Its button
   * + panel are completely inspired by the three-dot button + MoreMenu: same
   * HeaderIconButton chrome, same MoreMenu panel + MenuGroup/MenuGroupLabel/
   * MenuItem/MenuDivider building blocks, same open/close behaviour (outside
   * click / Escape / action-fires-then-closes). It collects the download +
   * export actions that USED to live at the bottom of the More-menu:
   * Download/Upload (workflow JSON) + Export as image (PNG) + Export as code
   * (JS). Only one header dropdown is ever open — opening one closes the other.
   */
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  /*
   * The Composio "Export to GitHub" panel is atom-driven (like the share
   * panel): the dropdown's "Export to GitHub" item calls
   * openExportGitHubPanel(renderCanvasPngDataUrl) and the panel itself is
   * mounted inside the canvas EditorPane by CodeView below — see the
   * onExportGitHub handler for details.
   */

  // Hidden file input ref for the Upload (import) button.
  const fileInputRef = useRef<HTMLInputElement>(null);
  /*
   * renderCanvasPngDataUrl — renders the current canvas (nodes + edges,
   * the SAME obstacle-aware orthogonal router as the on-screen layer) onto
   * an offscreen <canvas> at 2× resolution and returns the PNG as a data
   * URL. Shared by the header's "Export as image" action AND the Composio
   * GitHub export dialog (workflow.png). Returns null when the canvas is
   * empty or the 2D context is unavailable.
   */
  const renderCanvasPngDataUrl = useCallback((): string | null => {
    const nodes = canvasNodes.get();
    const edges = canvasEdges.get();

    if (nodes.length === 0) {
      return null;
    }

    // Compute the bounding box of all nodes (in canvas space).
    const minX = Math.min(...nodes.map((n) => n.x)) - 40;
    const minY = Math.min(...nodes.map((n) => n.y)) - 60;
    const maxX = Math.max(...nodes.map((n) => n.x + (n.width ?? 64))) + 40;
    const maxY = Math.max(...nodes.map((n) => n.y + (n.height ?? 64))) + 80;
    const w = Math.round(maxX - minX);
    const h = Math.round(maxY - minY);

    const cnv = document.createElement('canvas');
    cnv.width = w * 2;
    cnv.height = h * 2;
    const ctx = cnv.getContext('2d');

    if (!ctx) {
      return null;
    }

    ctx.scale(2, 2);

    // Background.
    ctx.fillStyle = '#0d0d0d';
    ctx.fillRect(0, 0, w, h);

    // Helper: translate canvas-space → image-space.
    const tx = (x: number) => x - minX;
    const ty = (y: number) => y - minY;

    // Draw edges (OBSTACLE-AWARE orthogonal vertical + horizontal
    // lines — the SAME router as the on-screen SVG edges, so the
    // exported PNG matches what you see: lines step around other
    // nodes, never behind ANY node — their own endpoint cards
    // included — AND never cross over an earlier wire — the same
    // sequential oldest-first routing as the on-screen layer).
    ctx.strokeStyle = '#6b7280';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Obstacle boxes translated into image space (inflated by
    // EDGE_ROUTE_PAD, same as the on-screen routing).
    const obsById = new Map<string, RouteObstacle>();

    for (const n of nodes) {
      const b = nodeObstacleBounds(n);
      obsById.set(n.id, inflateObstacle({ x: tx(b.x), y: ty(b.y), w: b.w, h: b.h }));
    }

    // Segment boxes of the edges routed so far (wire-to-wire
    // avoidance — same sequential scheme as the on-screen layer).
    const lineBoxes: RouteObstacle[] = [];

    // IDEAL-ROUTE RESERVATIONS (image space) — every edge
    // pre-routed against the nodes only; younger wires' ideal
    // shapes are reserved for older wires, mirroring the
    // on-screen sequential pass so the export matches the screen.
    const idealBoxes: RouteObstacle[][] = edges.map((e) => {
      const s = nodes.find((n) => n.id === e.sourceId);
      const t = nodes.find((n) => n.id === e.targetId);

      if (!s || !t) {
        return [];
      }

      const spt = getOutputPortPosition(s, e.sourcePort);
      const tpt = getInputPortPosition(t, s);
      const preObs: RouteObstacle[] = [];

      for (const n of nodes) {
        if (n.id !== s.id && n.id !== t.id) {
          const o = obsById.get(n.id);

          if (o) {
            preObs.push(o);
          }
        }
      }

      return polylineToObstacleBoxes(
        orthogonalRoutePoints(
          tx(spt.x),
          ty(spt.y),
          tx(tpt.x),
          ty(tpt.y),
          preObs,
          [],
          ownSourceObstacleBoxes(s, e.sourcePort)
            .concat(ownTargetObstacleBoxes(t, s))
            .map((b) => ({ x: tx(b.x), y: ty(b.y), w: b.w, h: b.h })),
        ),
      );
    });

    for (let ei = 0; ei < edges.length; ei++) {
      const e = edges[ei];
      const src = nodes.find((n) => n.id === e.sourceId);
      const tgt = nodes.find((n) => n.id === e.targetId);

      if (!src || !tgt) {
        continue;
      }

      // Port-accurate endpoints (same helpers the SVG layer uses),
      // translated into image space.
      const sp = getOutputPortPosition(src, e.sourcePort);
      const tp = getInputPortPosition(tgt, src);
      const sx = tx(sp.x);
      const sy = ty(sp.y);
      const tx2 = tx(tp.x);
      const ty2 = ty(tp.y);

      // Obstacles: every node except this edge's own endpoints.
      const obs: RouteObstacle[] = [];

      for (const n of nodes) {
        if (n.id !== src.id && n.id !== tgt.id) {
          const o = obsById.get(n.id);

          if (o) {
            obs.push(o);
          }
        }
      }

      /*
       * LATER-EDGE PORT KEEPOUTS (image space) — mirrors the
       * on-screen sequential pass: keep this wire clear of every
       * younger wire's ports so the export matches the screen.
       */
      for (let k = ei + 1; k < edges.length; k++) {
        const later = edges[k];
        const laterSrc = nodes.find((n) => n.id === later.sourceId);
        const laterTgt = nodes.find((n) => n.id === later.targetId);

        if (!laterSrc || !laterTgt) {
          continue;
        }

        const laterPorts = [
          getOutputPortPosition(laterSrc, later.sourcePort),
          getInputPortPosition(laterTgt, laterSrc),
        ];

        for (const p of laterPorts) {
          const swallowsMyPort =
            (Math.abs(p.x - sp.x) <= PORT_KEEPOUT && Math.abs(p.y - sp.y) <= PORT_KEEPOUT) ||
            (Math.abs(p.x - tp.x) <= PORT_KEEPOUT && Math.abs(p.y - tp.y) <= PORT_KEEPOUT);

          if (!swallowsMyPort) {
            obs.push({ x: tx(p.x) - PORT_KEEPOUT, y: ty(p.y) - PORT_KEEPOUT, w: PORT_KEEPOUT * 2, h: PORT_KEEPOUT * 2 });
          }
        }
      }

      // Wire obstacles: committed wires so far + younger wires'
      // ideal reservations (minus boxes swallowing this edge's own
      // ports) — mirrors the on-screen sequential pass.
      const lineObs = lineBoxes.slice();

      for (let k = ei + 1; k < edges.length; k++) {
        for (const b of idealBoxes[k]) {
          const swallowsMyPort =
            (sx > b.x && sx < b.x + b.w && sy > b.y && sy < b.y + b.h) ||
            (tx2 > b.x && tx2 < b.x + b.w && ty2 > b.y && ty2 < b.y + b.h);

          if (!swallowsMyPort) {
            lineObs.push(b);
          }
        }
      }

      const ownObsImage = ownSourceObstacleBoxes(src, e.sourcePort)
        .concat(ownTargetObstacleBoxes(tgt, src))
        .map((b) => ({ x: tx(b.x), y: ty(b.y), w: b.w, h: b.h }));

      let pts = orthogonalRoutePoints(
        sx,
        sy,
        tx2,
        ty2,
        obs,
        lineObs,
        // The edge's OWN endpoint cards, UNINFLATED, translated
        // into image space — mirrors the on-screen layer.
        ownObsImage,
      );

      // Reservations are ADVISORY — if honoring them leaves a
      // dirty route, retry without them (mirrors the on-screen
      // sequential pass).
      if (polylineHitsObstacles(pts, obs.concat(ownObsImage)) || polylineHitsObstacles(pts, lineBoxes)) {
        pts = orthogonalRoutePoints(sx, sy, tx2, ty2, obs, lineBoxes, ownObsImage);
      }

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);

      for (let i = 1; i < pts.length; i++) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }

      ctx.stroke();

      // Feed the routed wire back as a line obstacle for the
      // remaining edges (in image space, like obs above).
      lineBoxes.push(...polylineToObstacleBoxes(pts));
    }

    // Draw nodes.
    for (const node of nodes) {
      const nx = tx(node.x);
      const ny = ty(node.y);
      // aitool nodes are LIGHTLY REDUCED to 52×52 (vs the 64×64 memory
      // / llm disc) on the canvas — mirror that smaller footprint in
      // the minimap so the minimap's silhouettes match the real cards.
      // INPUT nodes use the trigger-style 64×64 bullet (Task 6) — they
      // render as squares with a small radius (not circles), keeping
      // the teal accent so they read distinct from amber triggers /
      // green utilities in the overview.
      const isAiTool = node.kind === 'aitool';
      const aitoolSize = AITOOL_CARD_SIZE; // 52
      const nw = node.width ?? (isAiTool ? aitoolSize : 64);
      const nh = node.height ?? (isAiTool ? aitoolSize : 64);

      // Node background (dark) + border (accent).
      ctx.fillStyle = '#171717';
      // Circular kinds (memory / llm / aitool) get the teal accent + a
      // fully-round radius (half the card's width/height → a circle);
      // triggers get amber; input nodes keep the teal accent but draw
      // as a 64×64 square (radius 4) matching their bullet silhouette;
      // everything else green. Matches the placed-card silhouettes.
      const isCircularKind = node.kind === 'memory' || node.kind === 'llm' || node.kind === 'aitool';
      const isTeal = isCircularKind || node.kind === 'input';
      ctx.strokeStyle = node.kind === 'trigger' ? '#f59e0b' : isTeal ? '#10b981' : '#4ade80';
      ctx.lineWidth = 2;
      ctx.beginPath();
      // roundRect radius = half the SMALLER dimension → a circle.
      ctx.roundRect(nx, ny, nw, nh, isCircularKind ? Math.min(nw, nh) / 2 : 4);
      ctx.fill();
      ctx.stroke();

      // Title text.
      ctx.fillStyle = '#e5e7eb';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(node.title, nx + nw / 2, ny + nh + 16);
    }

    // Return the rendered PNG as a data URL (callers download or upload it).
    return cnv.toDataURL('image/png');
  }, []);


  /*
   * Keep the local draft in sync with the store until the user starts editing.
   * Once focused/edited, the input owns the value; it commits to the store on
   * blur or Enter (so typing doesn't re-render the whole workbench each keystroke).
   */
  useEffect(() => {
    if (draftName !== projectName && document.activeElement?.tagName !== 'INPUT') {
      setDraftName(projectName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectName]);

  /*
   * Close either dropdown menu (the three-dot More-menu OR the download/
   * export menu) on outside click or Escape. Each menu's own wrap ref guards
   * its button + panel, so clicking the OTHER menu's button closes this one
   * too (the buttons' onClick handlers also explicitly close each other).
   */
  useEffect(() => {
    if (!menuOpen && !exportMenuOpen) {
      return;
    }

    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }

      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenuOpen(false);
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen, exportMenuOpen]);

  const commitName = useCallback(() => {
    if (draftName.trim().length === 0) {
      setDraftName(projectName);
    } else {
      workbenchStore.setProjectName(draftName);
    }
  }, [draftName, projectName]);

  const run = useCallback(() => {
    if (isRunning) {
      return;
    }

    /*
     * RUN THE CANVAS AUTOMATION (not a dev server / preview switch).
     *
     * Delegates to the shared runCanvasAutomation engine, which BFS-walks the
     * trigger → agent → utility graph and pulses each node in execution order.
     * The Run button doesn't pass an onStep callback (it just wants the pulse +
     * the completion toast) — the chat send() passes onStep to stream each
     * node's output description into the chat. The view does NOT switch — the
     * canvas stays in place the whole time (the old Preview-UI switch was
     * removed per the user's request).
     */
    const nodes = canvasNodes.get();
    const triggers = nodes.filter((n) => n.kind === 'trigger');

    if (triggers.length === 0) {
      toast.info('Add a Trigger node to run the automation');
      return;
    }

    setIsRunning(true);
    toast.info('Running automation…');

    runCanvasAutomation().then((result) => {
      setIsRunning(false);

      if (result.error) {
        toast.info(result.error);
      } else {
        toast.success(`Automation complete — ${result.count} node${result.count === 1 ? '' : 's'} executed`);
      }
    });
  }, [isRunning]);

  return (
    <div className={styles.WorkbenchHeader}>
      <div className={styles.ProjectNameField}>
        <input
          type="text"
          className={styles.ProjectNameInput}
          value={draftName}
          spellCheck={false}
          autoComplete="off"
          aria-label="Project name"
          title="Project name"
          placeholder="Project name"
          onChange={(e) => setDraftName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              (e.currentTarget as HTMLInputElement).blur();
            }
            if (e.key === 'Escape') {
              setDraftName(projectName);
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
        />
      </div>
      <div className={styles.HeaderActions}>
        <div className={styles.MenuWrap} ref={menuRef}>
          <button
            type="button"
            className={classNames(styles.HeaderIconButton, menuOpen && styles.active)}
            onClick={() => {
              // Opening the More-menu closes the download/export dropdown.
              setExportMenuOpen(false);
              setMenuOpen((o) => !o);
            }}
            title="More actions"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <span className="i-ph:dots-three text-base" />
          </button>
          {menuOpen && (
            <MoreMenu
              showGrid={showGrid}
              onToggleGrid={() => workbenchStore.toggleCanvasGrid()}
              onUndo={() => workbenchStore.dispatchCanvasCommand('undo')}
              onRedo={() => workbenchStore.dispatchCanvasCommand('redo')}
              onFitView={() => workbenchStore.dispatchCanvasCommand('fit')}
              onAutoLayout={() => {
                autoLayoutCanvas();
                toast.success('Auto-layout applied');
              }}
              onClose={() => setMenuOpen(false)}
            />
          )}
        </div>
        {/*
         * Download & Export dropdown — the SECOND header dropdown button,
         * completely inspired by the three-dot button + its MoreMenu panel.
         * It holds the download/export actions moved out of the More-menu:
         * Download + Upload (workflow JSON), Export as image + Export as code.
         */}
        <div className={styles.MenuWrap} ref={exportMenuRef}>
          <button
            type="button"
            className={classNames(styles.HeaderIconButton, exportMenuOpen && styles.active)}
            onClick={() => {
              // Opening the download/export dropdown closes the More-menu.
              setMenuOpen(false);
              setExportMenuOpen((o) => !o);
            }}
            title="Download & export"
            aria-label="Download & export"
            aria-haspopup="menu"
            aria-expanded={exportMenuOpen}
          >
            <span className="i-ph:download-simple text-base" />
          </button>
          {exportMenuOpen && (
            <DownloadExportMenu
              onDownload={() => {
                /*
                 * Async now — exportCanvas awaits the memory snapshot from the
                 * engine so the exported workflow.json carries its brain.
                 */
                exportCanvas().then((json) => {
                  const blob = new Blob([json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  // Use the project name from the text field as the filename.
                  // Fallback to "workflow" if the name is empty. Sanitize the
                  // name so it's safe as a filename (strip slashes, etc.).
                  const rawName = (draftName || projectName || 'workflow').trim();
                  const safeName = rawName.replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'workflow';
                  a.download = `${safeName}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                  toast.success(`Exported as "${safeName}.json"`);
                });
              }}
              onUpload={() => {
                fileInputRef.current?.click();
              }}
              onExportCode={() => {
                const code = exportCanvasAsCode();
                const blob = new Blob([code], { type: 'text/javascript' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `${(draftName || projectName || 'workflow').replace(/[^a-zA-Z0-9_\- ]/g, '').trim() || 'workflow'}.js`;
                a.click();
                URL.revokeObjectURL(url);
                toast.success('Workflow exported as code');
              }}
              onExportImage={() => {
                /*
                 * Export the canvas as a PNG image. Delegates to the shared
                 * renderCanvasPngDataUrl() helper (also used by the Composio
                 * GitHub export dialog for workflow.png) and downloads the
                 * resulting PNG.
                 */
                const dataUrl = renderCanvasPngDataUrl();

                if (!dataUrl) {
                  if (canvasNodes.get().length === 0) {
                    toast.info('Canvas is empty — add nodes first');
                  } else {
                    toast.error('Canvas export failed');
                  }

                  return;
                }

                const a = document.createElement('a');
                a.href = dataUrl;
                a.download = `canvas-${Date.now()}.png`;
                a.click();
                toast.success('Canvas exported as image');
              }}
              onClose={() => setExportMenuOpen(false)}
              onExportGitHub={() => {
                /*
                 * Open the Composio-powered "Export to GitHub" panel — a
                 * centered card over the blurred canvas, exactly like the
                 * share panel (it is mounted inside the canvas EditorPane by
                 * CodeView). The canvas PNG renderer travels with the open
                 * call so the export can commit workflow.png.
                 */
                openExportGitHubPanel(renderCanvasPngDataUrl);
              }}
              onShare={() => {
                /*
                 * Open the share panel (centered card over a blurred canvas)
                 * and pass the current project name along — it is stored with
                 * the share as its label.
                 */
                openSharePanel(draftName || projectName || '');
              }}
            />
          )}
        </div>
        <button
          type="button"
          className={styles.HeaderIconButton}
          onClick={() => toast.info('Search')}
          title="Search"
          aria-label="Search"
        >
          <span className="i-ph:magnifying-glass text-base" />
        </button>
        <button
          type="button"
          className={classNames(styles.HeaderIconButton, keyboardShortcutsOpen && styles.active)}
          onClick={() => {
            if (keyboardShortcutsOpen) {
              closeKeyboardShortcutsPanel();
            } else {
              openKeyboardShortcutsPanel();
            }
          }}
          title="Keyboard shortcuts"
          aria-label="Keyboard shortcuts"
          aria-expanded={keyboardShortcutsOpen}
        >
          <span className="i-ph:keyboard text-base" />
        </button>
        <button
          type="button"
          className={classNames(styles.RunButton, isRunning && styles.running)}
          onClick={run}
          disabled={isRunning}
          title={isRunning ? 'Running…' : 'Run the app'}
          aria-label={isRunning ? 'Running…' : 'Run the app'}
        >
          <span className={classNames(isRunning ? 'i-ph:spinner-gap' : 'i-ph:play-fill', styles.RunButtonIcon)} />
          {isRunning ? 'Running' : 'Run'}
        </button>
        {/*
          * Hidden file input for the Upload (import) menu item. Kept outside
          * the visible button group — it's triggered programmatically by the
          * MoreMenu's onUpload callback.
          */}
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];

            if (!file) {
              return;
            }

            const reader = new FileReader();
            reader.onload = () => {
              const text = reader.result as string;
              const ok = importCanvas(text);

              if (ok) {
                toast.success('Workflow imported');
              } else {
                toast.error('Invalid workflow file');
              }
            };
            reader.readAsText(file);
            // Reset the input so the same file can be re-imported.
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
}

/*
 * MoreMenu — the dropdown panel that opens from the three-dot button.
 *
 * Grouped layout matching the reference design:
 *   HISTORY      → Undo (⌘Z), Redo (⇧⌘Z)
 *   CANVAS VIEW  → Fit view, Hide/Show grid (toggle), Auto-layout
 *
 * The download/export actions (Download/Upload workflow JSON + Export as
 * image/code) used to live here at the bottom — they MOVED to the dedicated
 * DownloadExportMenu (the second header dropdown) when it was added.
 *
 * Toggle items keep the menu open; action items fire their callback then close.
 */
function MoreMenu({
  showGrid,
  onToggleGrid,
  onUndo,
  onRedo,
  onFitView,
  onAutoLayout,
  onClose,
}: {
  showGrid: boolean;
  onToggleGrid: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onFitView: () => void;
  onAutoLayout: () => void;
  onClose: () => void;
}) {
  // Action items: run the callback, then close the menu.
  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };

  return (
    <div className={styles.MoreMenu} role="menu">
      <div className={styles.MenuGroup}>
        <div className={styles.MenuGroupLabel}>History</div>
        <MenuItem
          icon="i-ph:arrow-counter-clockwise"
          label="Undo"
          shortcut={isMac ? '⌘Z' : 'Ctrl+Z'}
          onClick={act(onUndo)}
        />
        <MenuItem
          icon="i-ph:arrow-clockwise"
          label="Redo"
          shortcut={isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z'}
          onClick={act(onRedo)}
        />
      </div>
      <div className={styles.MenuDivider} />
      <div className={styles.MenuGroup}>
        <div className={styles.MenuGroupLabel}>Canvas view</div>
        <MenuItem icon="i-ph:frame-corners" label="Fit view" onClick={act(onFitView)} />
        <MenuItem
          icon="i-ph:squares-four"
          label={showGrid ? 'Hide grid' : 'Show grid'}
          active={showGrid}
          onClick={onToggleGrid}
        />
        <MenuItem icon="i-ph:layout" label="Auto-layout" onClick={act(onAutoLayout)} />
      </div>
    </div>
  );
}

/*
 * DownloadExportMenu — the dropdown panel that opens from the download/export
 * header button (the SECOND header dropdown, next to the three-dot button).
 * COMPLETELY inspired by the three-dot button + its MoreMenu panel: same
 * styles.MoreMenu container (dark elevated card, rounded corners, soft
 * shadow, entrance animation), same MenuGroup / MenuGroupLabel / MenuItem /
 * MenuDivider building blocks, same grouped layout with dividers, same
 * action-fires-then-closes behaviour. It holds the download + export actions
 * that were MOVED out of the More-menu:
 *
 *   WORKFLOW → Download (export JSON), Upload (import JSON)
 *   EXPORT   → Export as image (PNG), Export as code (JS),
 *              Export to GitHub (workflow export via Composio — opens the
 *              ComposioGitHubDialog, a centered card over a blurred canvas
 *              exactly like the share panel; fully separate from the
 *              bottom-right whole-project export button)
 *   SHARE    → Share via link (workable): opens the ShareWorkflowPanel — a
 *              centered card over a BLURRED canvas backdrop — that saves the
 *              workflow to the server and shows a shareable /workflow/<id>
 *              link (copy / open actions) with the automation on a clean
 *              standalone page.
 */
function DownloadExportMenu({
  onDownload,
  onUpload,
  onExportImage,
  onExportCode,
  onExportGitHub,
  onShare,
  onClose,
}: {
  onDownload: () => void;
  onUpload: () => void;
  onExportImage: () => void;
  onExportCode: () => void;
  onExportGitHub: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  // Action items: run the callback, then close the menu (same as MoreMenu).
  const act = (fn: () => void) => () => {
    fn();
    onClose();
  };

  return (
    <div className={styles.MoreMenu} role="menu">
      <div className={styles.MenuGroup}>
        <div className={styles.MenuGroupLabel}>Workflow</div>
        <MenuItem icon="i-ph:download-simple" label="Download (export JSON)" onClick={act(onDownload)} />
        <MenuItem icon="i-ph:upload-simple" label="Upload (import JSON)" onClick={act(onUpload)} />
      </div>
      <div className={styles.MenuDivider} />
      <div className={styles.MenuGroup}>
        <div className={styles.MenuGroupLabel}>Export</div>
        <MenuItem icon="i-ph:camera" label="Export as image (PNG)" onClick={act(onExportImage)} />
        <MenuItem icon="i-ph:file-code" label="Export as code (JS)" onClick={act(onExportCode)} />
        {/*
         * Export to GitHub — exports the current canvas workflow to a new
         * GitHub repository via the user's Composio connection (opens the
         * ComposioGitHubDialog: API key → one-click authorize → repo form —
         * a centered panel over the blurred canvas, like the share panel).
         * Fully separate from the floating bottom-right project export.
         */}
        <MenuItem icon="i-ph:github-logo" label="Export to GitHub" onClick={act(onExportGitHub)} />
      </div>
      <div className={styles.MenuDivider} />
      <div className={styles.MenuGroup}>
        <div className={styles.MenuGroupLabel}>Share</div>
        {/*
         * Share via link — sits at the BOTTOM of all the dropdown's buttons.
         * Opens the ShareWorkflowPanel: a centered card over a blurred canvas
         * backdrop that saves the workflow server-side and produces a
         * /workflow/<id> link. Clicking runs the callback then closes the menu
         * (same action-fires-then-closes behaviour as every other item).
         */}
        <MenuItem icon="i-ph:share-network" label="Share via link" onClick={act(onShare)} />
      </div>
    </div>
  );
}

/*
 * MenuItem — a single row in the MoreMenu.
 *
 * `active` marks a toggle as ON: icon + label turn the accent color and a
 * solid accent dot is shown on the right (instead of a keyboard shortcut).
 */
function MenuItem({
  icon,
  label,
  shortcut,
  active = false,
  onClick,
}: {
  icon: string;
  label: string;
  shortcut?: string;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={classNames(styles.MenuItem, active && styles.MenuItemActive)}
      role="menuitem"
      onClick={onClick}
    >
      <span className={classNames(icon, styles.MenuItemIcon)} />
      <span className={styles.MenuItemLabel}>{label}</span>
      {shortcut && <span className={styles.MenuItemShortcut}>{shortcut}</span>}
      {active && <span className={styles.MenuItemDot} aria-hidden />}
    </button>
  );
}

/* ── Code view: movable canvas ───────────────────────────────────────────── */

function CodeView({ selectedPath: _selectedPath }: { selectedPath: string | undefined }) {
  return (
    <div className={styles.CodeView}>
      <div className={styles.EditorPane}>
        <MovableCanvas />
        {/*
          * NodePropertiesPanel: modal overlay for configuring utility nodes.
          * Mounted INSIDE the EditorPane so the overlay is scoped to the canvas
          * area only (not the nodes library panel below).
          */}
        <NodePropertiesPanel />
        {/*
          * AgentNodePropertiesPanel: the AGENT node's dedicated properties
          * modal (double-click an agent card from the "Agent node" library
          * section). Same centered + blurred-overlay treatment as
          * NodePropertiesPanel, scoped to the canvas area.
          */}
        <AgentNodePropertiesPanel />
        {/*
         * ShareWorkflowPanel: the share-via-link overlay (opened from the
         * download/export dropdown's bottom-most item). Mounted INSIDE the
         * EditorPane, like NodePropertiesPanel, so its blurred backdrop +
         * centered card are scoped to the canvas area only.
         */}
        <ShareWorkflowPanel />
        {/*
         * ComposioGitHubDialog: the "Export to GitHub" panel (opened from
         * the download/export dropdown's "Export to GitHub" item via
         * openExportGitHubPanel). Mounted INSIDE the EditorPane, like
         * ShareWorkflowPanel above, so its blurred backdrop + centered
         * card are scoped to the canvas area only — never the whole app.
         */}
        <ComposioGitHubDialog />
        {/*
          * LlmNodePropertiesPanel: the LLM node's dedicated properties modal
          * (double-click an LLM card from the "Agent node" library section).
          */}
        <LlmNodePropertiesPanel />
      </div>
    </div>
  );
}

/*
 * Canvas zoom tuning (MovableCanvas):
 *  - ZOOM_MIN / ZOOM_MAX: hard clamp on the zoom scale (25% … 150%).
 *  - ZOOM_STEP: multiplicative step for the +/- zoom-control buttons.
 *  - ZOOM_WHEEL_SENSITIVITY: wheel zoom is PROPORTIONAL to the scroll delta
 *    (factor = exp(-deltaY * S)) — a touchpad's rapid tiny events and a
 *    free-spinning wheel now creep gradually instead of every single event
 *    leaping the old fixed ×1.2, which is what made zooming feel far too
 *    fast. 0.0017 ≈ ×1.19 per standard mouse notch (lightly raised twice
 *    from the original 0.0012 ×1.13 per user request).
 *  - ZOOM_EASE: fraction of the remaining distance to the zoom target covered
 *    per animation frame — the visible zoom eases towards its target for a
 *    light, smooth (~100ms) settle instead of snapping hard per event.
 */
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 1.5;
const ZOOM_STEP = 1.2;
const ZOOM_WHEEL_SENSITIVITY = 0.0017;
const ZOOM_EASE = 0.3;

const clampZoomValue = (z: number) => Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));

/*
 * MovableCanvas — a pannable, zoomable canvas surface.
 *
 * Drag on the canvas background → pans the whole canvas (the dot-grid
 * background moves with it). The canvas is intentionally empty.
 *
 * Zoom:
 *  - Ctrl/Cmd + mouse wheel zooms in/out (the dot grid scales).
 *  - The vertical ZoomControls group in the bottom-left corner exposes
 *    zoom-in, fit-to-canvas (reset), and zoom-out buttons plus a live
 *    percentage readout.
 *
 * Shared state (via workbenchStore):
 *  - canvasGridVisible: whether the dot grid is drawn. Toggled from the
 *    header's More-menu "Hide grid" / "Show grid" item.
 *  - canvasCommand: a signal atom the More-menu writes to (fit / export /
 *    undo / redo). This component subscribes and executes the action.
 *
 * Undo/redo:
 *  - A debounced effect snapshots {pan, zoom} into a history stack whenever
 *    the user stops panning/zooming (400ms of inactivity). Undo moves the
 *    pointer back; redo moves it forward. Restoring from history sets a
 *    suppress flag so the restore itself doesn't create a new entry.
 *
 * Export as image:
 *  - Renders the current canvas (background colour + dot grid, respecting
 *    pan/zoom/grid visibility) to an offscreen <canvas> at 2× resolution and
 *    triggers a PNG download. Does NOT capture the ZoomControls overlay —
 *    only the canvas surface itself.
 */
function MovableCanvas() {
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1); // 1 = 100%

  // Shared canvas state from the store.
  const gridVisible = useStore(workbenchStore.canvasGridVisible);
  const command = useStore(workbenchStore.canvasCommand);

  // Live drag state — drives the drop-target highlight + the drop preview that
  // follows the cursor while a library node is dragged over the canvas.
  const dragP = useStore(dragPointer);
  const dragSrc = useStore(dragSource);

  /*
   * Smooth zoom engine. Wheel events and the zoom-control buttons only move
   * a TARGET value (zoomTargetRef); a requestAnimationFrame loop eases the
   * visible zoom towards it (ZOOM_EASE of the remaining distance per frame).
   * The refs are the animation's source of truth — React's `zoom` state is
   * just the rendered output — so the loop never depends on effect timing.
   * The external setZoom sites (fit / undo / redo) sync both refs to stay in
   * step with the animator.
   */
  const zoomTargetRef = useRef(1); // target the animation eases towards
  const zoomStateRef = useRef(1); // mirrors the rendered zoom (source of truth)
  const zoomRafRef = useRef<number | null>(null);

  const startZoomAnimation = useCallback(() => {
    if (zoomRafRef.current !== null) {
      return; // a tick is already scheduled — only the target needed updating
    }

    const tick = () => {
      zoomRafRef.current = null;

      const target = clampZoomValue(zoomTargetRef.current);
      const current = zoomStateRef.current;
      const diff = target - current;

      if (Math.abs(diff) < 0.001) {
        if (target !== current) {
          zoomStateRef.current = target;
          setZoom(target); // settle exactly on the clamped target
        }

        return; // settled — stop the loop
      }

      const next = current + diff * ZOOM_EASE;
      zoomStateRef.current = next;
      setZoom(next);
      zoomRafRef.current = requestAnimationFrame(tick);
    };

    zoomRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Never leave a pending animation frame behind on unmount.
  useEffect(() => {
    return () => {
      if (zoomRafRef.current !== null) {
        cancelAnimationFrame(zoomRafRef.current);
        zoomRafRef.current = null;
      }
    };
  }, []);

  /*
   * Undo/redo history. Each entry is a {pan, zoom} snapshot. The index points
   * at the currently-active entry. New actions truncate any redo tail.
   */
  const historyRef = useRef<{ pan: { x: number; y: number }; zoom: number }[]>([{ pan: { x: 0, y: 0 }, zoom: 1 }]);
  const historyIndexRef = useRef(0);
  const suppressHistoryRef = useRef(false);

  const commitHistory = useCallback((state: { pan: { x: number; y: number }; zoom: number }) => {
    const hist = historyRef.current;
    const idx = historyIndexRef.current;

    // Truncate any redo entries that come after the current position.
    hist.splice(idx + 1);

    // Don't push a duplicate of the current entry.
    const last = hist[idx];

    if (last && last.pan.x === state.pan.x && last.pan.y === state.pan.y && last.zoom === state.zoom) {
      return;
    }

    hist.push(state);
    historyIndexRef.current = hist.length - 1;
  }, []);

  /*
   * Debounced history commit: whenever pan or zoom changes, wait 400ms for
   * the interaction to settle, then snapshot. During a drag this means only
   * one entry is created per drag (not one per mousemove). The suppress flag
   * is set by undo/redo so their restore doesn't create a spurious entry.
   */
  useEffect(() => {
    if (suppressHistoryRef.current) {
      suppressHistoryRef.current = false;

      return undefined;
    }

    const t = window.setTimeout(() => {
      commitHistory({ pan, zoom });
    }, 400);

    return () => window.clearTimeout(t);
  }, [pan, zoom, commitHistory]);

  const zoomIn = useCallback(() => {
    zoomTargetRef.current = clampZoomValue(zoomTargetRef.current * ZOOM_STEP);
    startZoomAnimation();
  }, [startZoomAnimation]);

  const zoomOut = useCallback(() => {
    zoomTargetRef.current = clampZoomValue(zoomTargetRef.current / ZOOM_STEP);
    startZoomAnimation();
  }, [startZoomAnimation]);

  const fitToCanvas = useCallback(() => {
    /*
     * Snap (no animation) and sync the animator refs so the next wheel tick
     * eases away from 100%, not from a stale pre-fit target.
     */
    zoomTargetRef.current = 1;
    zoomStateRef.current = 1;
    setZoom(1);
    setPan({ x: 0, y: 0 });
    toast.success('Fit to canvas');
  }, []);

  /*
   * Combined undo/redo: the canvas CONTENT history (nodes + edges — real
   * user edits: add/remove/move/resize/rename/connect/config/…) takes
   * priority; when there is no content change to revert the command falls
   * back to the VIEW history (pan/zoom) below, so the old behaviour keeps
   * working too.
   */
  const undo = useCallback(() => {
    if (undoCanvasMutation()) {
      toast.info('Undo');

      return;
    }

    const idx = historyIndexRef.current;

    if (idx <= 0) {
      toast.info('Nothing to undo');

      return;
    }

    const prev = historyRef.current[idx - 1];
    historyIndexRef.current = idx - 1;
    suppressHistoryRef.current = true;
    setPan(prev.pan);
    zoomTargetRef.current = prev.zoom; // keep the animator in step with the restore
    zoomStateRef.current = prev.zoom;
    setZoom(prev.zoom);
    toast.info('Undo');
  }, []);

  const redo = useCallback(() => {
    if (redoCanvasMutation()) {
      toast.info('Redo');

      return;
    }

    const idx = historyIndexRef.current;

    if (idx >= historyRef.current.length - 1) {
      toast.info('Nothing to redo');

      return;
    }

    const next = historyRef.current[idx + 1];
    historyIndexRef.current = idx + 1;
    suppressHistoryRef.current = true;
    setPan(next.pan);
    zoomTargetRef.current = next.zoom; // keep the animator in step with the restore
    zoomStateRef.current = next.zoom;
    setZoom(next.zoom);
    toast.info('Redo');
  }, []);

  /*
   * Export the canvas surface as a PNG. Draws the background colour (read from
   * the DOM's computed style) and, if the grid is visible, the dot pattern
   * (same colour/size as the CSS radial-gradient) at 2× resolution for
   * sharpness. Then triggers a download — the ZoomControls overlay is excluded
   * because we render to a fresh offscreen <canvas>, not a DOM snapshot.
   */
  const exportAsImage = useCallback(() => {
    const el = canvasRef.current;

    if (!el) {
      return;
    }

    const rect = el.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    const dpr = 2; // render at 2× for retina sharpness

    const out = document.createElement('canvas');
    out.width = w * dpr;
    out.height = h * dpr;

    const ctx = out.getContext('2d');

    if (!ctx) {
      toast.error('Could not export canvas');

      return;
    }

    ctx.scale(dpr, dpr);

    // Background: read the computed background-color so it matches the theme.
    const computedBg = getComputedStyle(el).backgroundColor;
    ctx.fillStyle = computedBg || '#1e1e2e';
    ctx.fillRect(0, 0, w, h);

    // Dot grid — only if the grid is currently visible.
    if (gridVisible) {
      const tileSize = 24 * zoom;

      // Matches the SCSS: rgba(40, 20, 55, 0.92), ~1.2px radius.
      ctx.fillStyle = 'rgba(40, 20, 55, 0.92)';

      const dotRadius = Math.max(0.6, 1.2 * Math.max(zoom, 0.5));

      /*
       * Normalise the pan offset into [0, tileSize) so the pattern tiles from
       * the correct origin regardless of how far the canvas has been panned.
       */
      const startX = ((pan.x % tileSize) + tileSize) % tileSize;
      const startY = ((pan.y % tileSize) + tileSize) % tileSize;

      for (let x = startX; x < w; x += tileSize) {
        for (let y = startY; y < h; y += tileSize) {
          ctx.beginPath();
          ctx.arc(x, y, dotRadius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    out.toBlob((blob) => {
      if (!blob) {
        toast.error('Could not export canvas');

        return;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `canvas-${Date.now()}.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast.success('Canvas exported as PNG');
    }, 'image/png');
  }, [gridVisible, pan, zoom]);

  /*
   * Keep the latest action handlers in a ref so the command-signal effect
   * below can call them without them appearing in its dependency array (which
   * would cause the effect to re-fire whenever pan/zoom change — we only want
   * it to fire when a NEW command is dispatched).
   */
  const handlersRef = useRef({ fitToCanvas, exportAsImage, undo, redo });
  handlersRef.current = { fitToCanvas, exportAsImage, undo, redo };

  /*
   * Command signal: when workbenchStore.canvasCommand changes (the More-menu
   * dispatched fit/export/undo/redo), run the matching handler. Depends only
   * on `command` so it fires once per dispatch, not on every pan/zoom change.
   */
  useEffect(() => {
    if (!command) {
      return;
    }

    const { action } = command;

    if (action === 'fit') {
      handlersRef.current.fitToCanvas();
    } else if (action === 'export') {
      handlersRef.current.exportAsImage();
    } else if (action === 'undo') {
      handlersRef.current.undo();
    } else if (action === 'redo') {
      handlersRef.current.redo();
    }
  }, [command]);

  // Pan interaction state.
  const panningRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const canvasRef = useRef<HTMLDivElement>(null);

  /*
   * Attach a non-passive wheel listener so Ctrl/Cmd+wheel can zoom the canvas
   * without the browser also zooming the whole page. React's synthetic onWheel
   * is passive by default, which would make preventDefault() a no-op.
   */
  useEffect(() => {
    const el = canvasRef.current;

    if (!el) {
      return undefined;
    }

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        return;
      }

      e.preventDefault();

      /*
       * Light, proportional wheel zoom. The delta is normalised across
       * browser units (Firefox reports LINES, rarely PAGES), clamped per
       * event so one huge delta can't leap the whole range, then converted
       * to a small multiplicative factor on the TARGET — the animation loop
       * above then eases the visible zoom towards it smoothly.
       */
      let dy = e.deltaY;

      if (e.deltaMode === 1) {
        dy *= 33; // lines → approximate pixels
      } else if (e.deltaMode === 2) {
        dy *= 100; // pages → approximate pixels
      }

      dy = Math.max(-250, Math.min(250, dy));

      const factor = Math.exp(-dy * ZOOM_WHEEL_SENSITIVITY);

      zoomTargetRef.current = clampZoomValue(zoomTargetRef.current * factor);
      startZoomAnimation();
    };

    el.addEventListener('wheel', handleWheel, { passive: false });

    return () => el.removeEventListener('wheel', handleWheel);
  }, [startZoomAnimation]);

  /*
   * Publish the canvas DOM node so the global DragController can hit-test
   * "pointer over canvas" during a library→canvas drag. Cleared on unmount so a
   * stale reference is never used.
   */
  useEffect(() => {
    canvasSurfaceEl.set(canvasRef.current);

    return () => canvasSurfaceEl.set(null);
  }, []);

  /*
   * Mirror pan + zoom into the canvasTransform store so OUTSIDE components
   * (notably ConnectionDragController) can read the live transform inside their
   * document-level event handlers via `.get()` — without subscribing (which
   * would re-render them on every pan/zoom tick). Re-runs whenever pan or zoom
   * changes; the .set is a cheap nanostores write.
   */
  useEffect(() => {
    canvasTransform.set({ panX: pan.x, panY: pan.y, zoom });
  }, [pan, zoom]);

  const onCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    panningRef.current = true;
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.currentTarget.classList.add(styles.Panning);

    // A plain click (no Shift) on the empty canvas clears the node selection —
    // the standard "click away to deselect" affordance. Shift+click on empty
    // canvas leaves the selection alone (Shift is for ADDING to a selection,
    // and clicking empty space with Shift does nothing in most editors).
    if (!e.shiftKey) {
      clearCanvasSelection();
    }
  };

  const onCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panningRef.current) {
      return;
    }

    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;
    setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
  };

  const endInteraction = (e: React.PointerEvent<HTMLDivElement>) => {
    /*
     * Library→canvas drop. If a drag is active, this pointerup landed on the
     * canvas (otherwise the global DragController's pointerup handles cleanup).
     * Convert the release point from screen space to canvas space by undoing
     * the pan and zoom, then place a node instance there.
     *
     * React's onPointerUp fires before the document-level pointerup listener,
     * so dragSource is still set when we get here — we read it via .get() (not
     * the reactive subscription) so this handler is self-contained.
     */
    const src = dragSource.get();

    if (src) {
      const el = canvasRef.current;

      if (el) {
        const r = el.getBoundingClientRect();
        const cx = (e.clientX - r.left - pan.x) / zoom;
        const cy = (e.clientY - r.top - pan.y) / zoom;

        /*
         * Sub Agent System special drop: when the "Sub Agent System" node is
         * dropped, create TWO agent nodes stacked vertically (one UP, one DOWN)
         * + connect them with an edge (top agent → bottom agent). This gives the
         * user a pre-wired two-agent system they can immediately build on.
         */
        if (src.step.title === 'Sub Agent System') {
          const VERTICAL_GAP = 120;
          const topStep = { ...src.step, title: 'Sub Agent (Top)', mainLabel: 'Sub Agent', subLabel: 'top agent' };
          const bottomStep = { ...src.step, title: 'Sub Agent (Bottom)', mainLabel: 'Sub Agent', subLabel: 'bottom agent' };
          addCanvasNode(topStep, cx, cy - VERTICAL_GAP);
          addCanvasNode(bottomStep, cx, cy + VERTICAL_GAP);

          // Connect the top agent's output to the bottom agent's input. The
          // two node ids are the last two in the canvasNodes store.
          const allNodes = canvasNodes.get();

          if (allNodes.length >= 2) {
            const topId = allNodes[allNodes.length - 2].id;
            const bottomId = allNodes[allNodes.length - 1].id;
            addCanvasEdge(topId, bottomId);
          }

          toast.success('Added “Sub Agent System” — 2 agents created');
        } else {
          addCanvasNode(src.step, cx, cy);
          toast.success(`Added “${src.step.title}” to canvas`);
        }
      }

      endDrag();
      panningRef.current = false;
      e.currentTarget.classList.remove(styles.Panning);

      return;
    }

    panningRef.current = false;
    e.currentTarget.classList.remove(styles.Panning);
  };

  // Scale the dot-grid tile size with zoom so the pattern visibly grows/shrinks.
  const tileSize = 24 * zoom;

  /*
   * Whether a trigger→agent connection drag is currently in progress. Drives
   * the [data-connection-drag-active] attribute on the canvas root, which CSS
   * uses to add a glow to every agent card (signalling valid drop targets).
   * Subscribes to connectionSource (NOT connectionPointer) so this component
   * only re-renders at drag start/end, NOT on every pointermove.
   */
  const connActive = useStore(connectionSource) !== null;

  /*
   * Live drop preview — the REAL node card rendered INSIDE the transformed
   * layer at the exact canvas coordinates where releasing the pointer will
   * place the node (the same top-left-at-cursor anchor the floating
   * DragGhost and the drop in endInteraction use, so the card never jumps).
   * Computed by undoing pan + zoom on the live pointer position; the whole
   * library step is carried so CanvasNodesLayer can render the actual node
   * UI via DragNodeCard (+ .CanvasNodeDropLive for the halo/pointer-events).
   */
  const surfaceRect = canvasRef.current?.getBoundingClientRect();
  const dropPreview =
    dragP && dragSrc && dragP.overCanvas && surfaceRect
      ? {
          x: (dragP.x - surfaceRect.left - pan.x) / zoom,
          y: (dragP.y - surfaceRect.top - pan.y) / zoom,
          step: dragSrc.step,
        }
      : null;

  return (
    <div
      ref={canvasRef}
      className={classNames(
        styles.MovableCanvas,
        !gridVisible && styles.MovableCanvasNoGrid,
        dragP?.overCanvas && styles.MovableCanvasDropTarget,
      )}
      style={{
        backgroundPosition: `${pan.x}px ${pan.y}px`,
        backgroundSize: `${tileSize}px ${tileSize}px`,
      }}
      onPointerDown={onCanvasPointerDown}
      onPointerMove={onCanvasPointerMove}
      onPointerUp={endInteraction}
      onPointerCancel={endInteraction}
      /*
       * DOUBLE-CLICK on the empty canvas → close the chat panel and bring the
       * nodes library panel back. (Double-clicking a NODE stops propagation so
       * this handler only fires for genuine empty-canvas double-clicks.) This
       * is the "dismiss" affordance the user asked for: "when i double click
       * any where in the canvas the chat panel will goes and again shows the
       * nodes library panel."
       */
      onDoubleClick={() => {
        closeCanvasChat();
      }}
      data-connection-drag-active={connActive ? 'true' : 'false'}
    >
      <CanvasNodesLayer pan={pan} zoom={zoom} dropPreview={dropPreview} />
      <CanvasEmptyHint />
      <ZoomControls
        zoom={zoom}
        min={ZOOM_MIN}
        max={ZOOM_MAX}
        onZoomIn={zoomIn}
        onZoomOut={zoomOut}
        onFit={fitToCanvas}
      />
    </div>
  );
}

/*
 * RobotAgentIcon — the custom robot SVG used as the AI agent node's icon. A
 * dedicated inline SVG (not a UnoCSS/Phosphor icon-class glyph) so the exact
 * provided artwork renders. Sized in em units (width/height 1em) and uses
 * fill="currentColor", so it inherits font-size + color from its container —
 * the same sizing model as the Phosphor `i-ph:*` icon spans, meaning it drops
 * into the same slots without any layout changes.
 *
 * `className` is forwarded so callers can override size/color via CSS.
 */
function RobotAgentIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 191 178"
      fill="currentColor"
      aria-label="robot for ai"
      role="img"
      width="1em"
      height="1em"
      className={className}
    >
      <path d="M88.2 9.7A16 16 0 0 0 81 29c1.6 3.7 7.4 9 10 9 1.8 0 2 .7 2 5.9v5.8l-4.6.7c-2.6.3-13.1.6-23.4.6H46.3l-6.1 3.1A28 28 0 0 0 24 78.7c0 5.2 0 5.3-3 5.3-4.6 0-8.5 2.5-10.4 6.5-1.5 3-1.7 6.2-1.4 20.1l.3 16.6 3.7 3.4c2.8 2.5 4.7 3.4 7.3 3.4H24v6.8c0 11.2 6.5 21.3 16.9 26.4 4.6 2.3 4.6 2.3 55.1 2.3 57.7 0 54 .5 63.2-9.3a29 29 0 0 0 7.8-20.7v-5.2l4.1-.6c4.7-.6 8.4-3.7 9.8-8.1.6-1.7.9-10.2.7-18.9l-.3-15.9-3-3a13 13 0 0 0-7-3.5l-4-.5-.5-6.2A29 29 0 0 0 150 53.3c-2.9-1.5-7.3-1.9-27.4-2.3l-24-.5-.4-5.7-.4-5.6 4.6-2.1q8.7-3.6 8.6-13.6c0-12-11.9-19.2-22.8-13.8m12.9 4.8c5.6 2.9 6.6 10.9 2 15.5-3.7 3.8-7 4.5-11.5 2.6a10 10 0 0 1-2.4-17.1q5.2-4.3 11.9-1m44.2 42.6a28 28 0 0 1 14 12.3c2.1 3.9 2.2 5.4 2.5 37.6q.3 33.5-.8 38.7a25 25 0 0 1-11.7 16l-4.8 2.8-45.5.3c-31.3.2-47.1 0-50.7-.8a25 25 0 0 1-16-11.7l-2.8-4.8v-37c0-36.3 0-37.1 2.2-41.1 2.8-5.3 9.4-11 14.1-12.2 5.2-1.4 94.6-1.5 99.5-.1M23.5 109v19.5l-2.9-.2c-5.7-.4-6.1-1.7-6.1-19.4 0-15.8.1-16.1 2.4-18.1 1.4-1 3.4-1.8 4.5-1.6 2 .3 2.1.8 2.1 19.8m150.3-18.4c2.1 1.5 2.2 2.1 2.2 17.7 0 8.9-.4 16.7-.8 17.3-1.2 1.8-5.2 3.6-6.8 3-1.1-.4-1.4-4.1-1.4-20.1V89h2.3c1.2 0 3.3.7 4.5 1.6" />
      <path d="M58.4 86.4a11 11 0 0 0-1.9 13.5c1.4 2.8 6.8 6.1 10 6.1 3.1 0 8.1-3 9.8-5.9 2.8-4.8 2.2-9.8-1.7-13.7-2.9-2.9-4.1-3.4-8.1-3.4s-5.2.5-8.1 3.4m61 0c-2.7 2.7-3.4 4.2-3.4 7.2 0 11.9 12.9 16.3 20.6 7.1 2.2-2.6 2.5-3.8 2.1-7.6-.7-6.3-4.9-10.1-11.3-10.1-3.9 0-5.1.5-8 3.4m-45.1 42.3c-2.4.9-1.3 4.2 2.1 6.8a33 33 0 0 0 30.6 4.6c6.4-2.5 12-6.6 12-9 0-3.1-2.7-3.1-6.6 0-3.8 3-11.8 5.9-16.4 5.9s-12.6-2.9-16.5-6c-2.1-1.6-3.8-3-3.9-2.9z" />
    </svg>
  );
}

/*
 * NodeIcon — the single renderer for a node's `icon` string. The string is
 * EITHER a UnoCSS/Phosphor icon class (e.g. 'i-ph:chat-circle') OR a sentinel
 * of the form 'svg:<name>' that maps to an inline SVG component. This lets the
 * agent node use its bespoke robot SVG while every other node keeps using the
 * Phosphor icon font — through one uniform call site.
 *
 * The SVG inherits size (1em) + color (currentColor) from its container, so it
 * drop-in matches the Phosphor span's sizing model.
 */
function NodeIcon({ icon, className }: { icon: string; className?: string }) {
  if (icon === 'svg:robot-agent') {
    return <RobotAgentIcon className={className} />;
  }
  return <span className={classNames(icon, className)} />;
}

/* ──────────────────────────────────────────────────────────────────────────
 *  Connections (edges) between placed nodes
 * ──────────────────────────────────────────────────────────────────────────
 *
 *  Trigger nodes have an OUTPUT port on their right edge; agent nodes have an
 *  INPUT port on their left edge. Dragging from a trigger's output port toward
 *  an agent draws a dashed orthogonal "pending" line that follows the cursor; if
 *  the user releases over an agent node, the connection is committed as an edge
 *  (a solid orthogonal line drawn between the two ports). Edges persist until the
 *  user clicks them (to delete) or removes one of the endpoint nodes.
 *
 *  Coordinate spaces: ports + edges live in CANVAS space (the same space as
 *  node {x, y}). The CanvasEdgesLayer is rendered INSIDE CanvasNodesLayer, so
 *  it inherits the pan/zoom transform and the lines stay glued to the nodes as
 *  the canvas pans/zooms.
 * ──────────────────────────────────────────────────────────────────────────
 */

/*
 * Card body dimensions — kept here as constants so the port-position helpers +
 * the edges layer agree on exactly where each port sits. These MUST match the
 * SCSS widths/heights for .CanvasNodeTrigger / .CanvasNodeAgent / .TriggerIconArea
 * / .AgentBody (the visual card body, NOT the outer .CanvasNode wrapper which
 * has its own padding for the default 'action' card).
 */
const TRIGGER_CARD_WIDTH = 64;
const TRIGGER_CARD_HEIGHT = 64;
const AGENT_CARD_WIDTH = 168;
const AGENT_CARD_HEIGHT = 64;
/* Action / utility card is a 64×64 SQUARE (same footprint as the trigger
 * node) — used by getOutputPortPosition / getInputPortPosition to place the
 * connector ports on the card's right + left edges. */
const ACTION_CARD_SIZE = 64;
/*
 * Memory nodes render as a CIRCLE inscribed in a 64×64 bounding box (same
 * footprint as the trigger's square). The output port sits at the circle's
 * rightmost point (node.x + 64, vertically centred) — identical geometry to
 * the trigger, just visualised against a round silhouette.
 */
const MEMORY_CARD_SIZE = 64;
/*
 * AI Agent TOOL nodes render as a SMALLER circle inscribed in a 52×52 bounding
 * box — a light reduction from the 64×64 memory / llm disc so the tool nodes
 * read as a touch smaller than the memory / llm nodes they sit beside in the
 * same agent's tool cluster. The output port sits at the circle's topmost
 * point (horizontally centred), same as memory / llm — just on the smaller
 * disc. Used by getOutputPortPosition to anchor the aitool's top port.
 */
const AITOOL_CARD_SIZE = 52;

/*
 * describeNodeExecution + runCanvasAutomation + RunAutomationOptions live in
 * the canvasNodes STORE now (imported below), not in this file. They were
 * moved to the store so there's a single canonical instance reading the same
 * canvasNodes / canvasEdges atoms the React components subscribe to (avoids the
 * Vite-HMR double-module-instance gotcha where the chat's run could see a
 * stale atom while the canvas rendered the live one).
 */

/** Canvas-space position of a node's OUTPUT port center. */
function getOutputPortPosition(node: CanvasNode, sourcePort?: 'right' | 'bottom'): { x: number; y: number } {
  /*
   * The bottom-port (plus square) is a SEPARATE connector. It must NOT affect
   * or change any other connector — each edge anchors at ITS OWN source port.
   *
   * - For COMMITTED edges: the edge's `sourcePort` field is passed as the
   *   `sourcePort` parameter. Use ONLY that (don't read the global atom — a
   *   pending drag from the bottom port must NOT re-route existing right-port
   *   edges).
   * - For the PENDING DRAG: `sourcePort` is undefined, so fall back to the
   *   global `connectionSource.get()?.portRole` (which reflects the current
   *   drag's port).
   */
  let port: 'right' | 'bottom' | undefined = sourcePort;

  if (!port) {
    // Pending drag — read from the global connection source.
    const connSrc = connectionSource.get();
    port = connSrc?.portRole;
  }

  if (node.kind === 'agent' && port === 'bottom') {
    // The plus square hangs below the THIRD diamond. Its centre is at:
    //   x: 149px from the agent's left edge.
    //   y: 90px below the agent's top edge.
    // Measured empirically from the rendered DOM for pixel-perfect anchoring.
    return { x: node.x + 149, y: node.y + 90 };
  }

  if (node.kind === 'trigger' || node.kind === 'input') {
    // Right edge, vertically centred. INPUT nodes share the trigger's bullet
    // silhouette (Task 6), so their output port sits on the same right-edge
    // geometry — a wire leaves an input node flush against its right edge.
    return { x: node.x + TRIGGER_CARD_WIDTH, y: node.y + TRIGGER_CARD_HEIGHT / 2 };
  }

  if (node.kind === 'agent') {
    // Right edge, vertically centred.
    return { x: node.x + AGENT_CARD_WIDTH, y: node.y + AGENT_CARD_HEIGHT / 2 };
  }

  if (node.kind === 'memory' || node.kind === 'llm') {
    // TOP edge, horizontally centred — the memory / llm node's output port
    // sits at the topmost point of the 64×64 circle (not the right edge like
    // trigger/agent), so a node placed below an agent connects UPWARD into one
    // of the agent's bottom diamonds.
    return { x: node.x + MEMORY_CARD_SIZE / 2, y: node.y };
  }

  if (node.kind === 'aitool') {
    // Same as memory / llm (top edge, horizontally centred) but on the SMALLER
    // 52×52 disc, so the port sits at the topmost point of the smaller circle.
    // Distinct connection TARGET is handled by getInputPortPosition (the edge
    // lands on the agent's bottom PLUS connector, not a diamond).
    return { x: node.x + AITOOL_CARD_SIZE / 2, y: node.y };
  }

  // Sticky notes don't have an output port — they're decorative annotations,
  // not part of the node graph. Fall back to the right edge midpoint anyway so
  // any accidental connection drag from a sticky resolves to a sane point
  // rather than (0,0).
  if (node.kind === 'sticky') {
    return { x: node.x + (node.width ?? STICKY_DEFAULT_WIDTH), y: node.y + (node.height ?? STICKY_DEFAULT_HEIGHT) / 2 };
  }

  // Action / utility nodes ARE 64×64 SQUARES with connector ports on both
  // edges. The output port sits centred on the card's RIGHT edge (mirrors the
  // trigger's output port geometry) so an edge leaving a utility node leaves
  // flush against its right edge.
  return { x: node.x + ACTION_CARD_SIZE, y: node.y + ACTION_CARD_SIZE / 2 };
}

/**
 * Canvas-space position of a node's INPUT port center — the point where an
 * incoming edge's arrowhead lands.
 *
 * Defaults to the left edge, vertically centred (the trigger→agent attachment
 * point). But when the SOURCE is a memory, llm, or aitool node connecting INTO
 * an agent, the edge lands on one of the agent's BOTTOM connectors instead:
 *   - llm    → BOTTOM-LEFT (FIRST) diamond, at left:14px (centre +4px = 18px
 *     from the card's left edge).
 *   - memory → BOTTOM-SECOND (MIDDLE) diamond — the "right inner" diamond,
 *     shifted slightly left to right:36px (centre = 168 - 36 - 4 = 128px from
 *     the card's left edge). The second of three when counted left-to-right.
 *   - aitool → BOTTOM-THIRD PLUS connector — the AgentPlusSquare ("+" chip)
 *     dangling below the third (rightmost) diamond (centre = 149px from the
 *     card's left edge, 90px below the top edge). Distinct from both diamonds
 *     so a tool, a memory node, AND an llm node can all hang off one agent.
 * (Previously memory hit the FIRST diamond and llm hit the SECOND — the two
 * were SWAPPED so the memory node's wire now lands on the middle diamond.)
 * Both diamonds straddle the bottom edge, so their vertical centre is exactly
 * at the card's bottom edge (y = AGENT_CARD_HEIGHT).
 */
function getInputPortPosition(node: CanvasNode, source?: CanvasNode): { x: number; y: number } {
  if (source?.kind === 'aitool' && node.kind === 'agent') {
    // THIRD bottom connector — the AgentPlusSquare (the "+"-shaped interactive
    // chip) that hangs BELOW the third (rightmost) diamond. AI Agent TOOL nodes
    // connect UPWARD into this plus connector (distinct from memory → 2nd
    // diamond and llm → 1st diamond), so all three can hang off the same agent.
    // The plus-square's centre sits 149px from the agent's left edge and 90px
    // below its top edge (measured empirically — it dangles below the card's
    // 64px-tall body via the AgentDiamondTail). Matches the source port used by
    // getOutputPortPosition for an agent's 'bottom' (plus) port.
    return { x: node.x + 149, y: node.y + 90 };
  }

  if (source?.kind === 'input' && node.kind === 'agent') {
    /*
     * INPUT nodes (Image / Video / Audio / Document) land on the agent's
     * BOTTOM-RIGHT-OUTER DIAMOND (Diamond 3, previously decorative-only —
     * repurposed as the media-input port). This keeps the four tool-style
     * attachments on distinct landing points so an llm (→ Diamond 1), a memory
     * (→ Diamond 2), an aitool (→ plus square) AND an input can all hang off
     * the SAME agent simultaneously without colliding.
     *
     * Diamond 3 sits at right:14px on the 168px-wide card → centre at
     * 168 - 18 = w - 18 px from the card's left edge, straddling the bottom
     * edge (y = AGENT_CARD_HEIGHT).
     */
    return { x: node.x + (node.width ?? AGENT_CARD_WIDTH) - 18, y: node.y + AGENT_CARD_HEIGHT };
  }

  if (source?.kind === 'memory' && node.kind === 'agent') {
    // Second (middle) bottom diamond — AgentDiamondRightInner, now at right:36px
    // (shifted slightly left of its original right:28px spot). Card width 168px
    // → diamond centre at 168 - 36 - 4 = 128px from the card's left edge.
    return { x: node.x + 128, y: node.y + AGENT_CARD_HEIGHT };
  }

  if (source?.kind === 'llm' && node.kind === 'agent') {
    // First (leftmost) bottom diamond — AgentDiamondLeft at left:14px.
    // Diamond centre = 14 + 4 = 18px from the card's left edge.
    return { x: node.x + 18, y: node.y + AGENT_CARD_HEIGHT };
  }

  // Agent + action/utility nodes have an input port on their left edge today.
  // The geometry (left edge, vertical midpoint) is the same for every kind — the
  // input port always sits on the card's left edge regardless of card width.
  // Memory nodes use the same 64px height as triggers (the circle's bounding
  // box); action nodes use the same 64px height (the square's bounding box).
  const height = node.kind === 'agent' ? AGENT_CARD_HEIGHT : TRIGGER_CARD_HEIGHT;

  return { x: node.x, y: node.y + height / 2 };
}

/*
 * ─── Obstacle-aware orthogonal routing ─────────────────────────────────
 *
 * The connector lines DETECT everything laid over the canvas — node cards AND
 * other connector lines — and refuse to run over/behind ANY of it:
 *
 *   • NODE obstacles: nodes paint on top of the edges layer, so a line
 *     crossing a card's bounding box would visually vanish under it. The
 *     router steps the wire AROUND the card — just clear above/below
 *     (vertical-dominant connections) or left/right (horizontal-dominant
 *     connections) of the blocking box, with EDGE_ROUTE_PAD px of clearance.
 *     The wire's OWN endpoint cards count too (as UNINFLATED boxes — see
 *     ownSourceObstacleBoxes / ownTargetObstacleBoxes): a feedback-style edge
 *     whose target sits left of its source leaves the port, runs over/under
 *     its own card and comes back down instead of cutting straight across
 *     the card's face. "Never behind ANY node", own cards included.
 *
 *   • LINE obstacles: a connector line running ACROSS another connector line
 *     is visual clutter, so every ALREADY-ROUTED edge's polyline is fed back
 *     into the router as a set of thin inflated boxes (one per segment — see
 *     polylineToObstacleBoxes) and later wires step around earlier ones with
 *     the same EDGE_ROUTE_PAD clearance. Edges route ONE AT A TIME in
 *     creation order (oldest first — see routeEdgesSequentially), so each new
 *     wire avoids the wires already on the canvas: a deterministic one-pass
 *     scheme with no circular re-routing and no oscillation while dragging.
 *     While edge i routes, every LATER edge's ports also get a small PORT
 *     KEEPOUT box (see PORT_KEEPOUT) — without it an older wire could park on
 *     a younger wire's port, boxing that wire in at its own departure point
 *     and forcing a wire-over-wire overlap.
 *
 * This is the "corridor" approach used by n8n / Node-RED:
 *   1. Compute the ideal corridor (the Y/X midpoint step).
 *   2. Test the resulting 3-segment polyline against every obstacle box
 *      (foreign node cards + own endpoint cards + earlier lines' segment
 *      boxes — axis-aligned segment-vs-box overlap tests, no geometry
 *      libraries).
 *   3. On collision, try alternative corridors — the edges of each obstacle
 *      box (a lane just clear of a card, or one running parallel to another
 *      wire EDGE_ROUTE_PAD away) — ordered by distance from the ideal
 *      corridor, so the least-detour collision-free route wins.
 *   4. If EVERY corridor is blocked (a dense cluster), ESCALATE to an A*
 *      track-grid search (aStarRoutePoints) that is complete for rectilinear
 *      obstacle avoidance — if any multi-bend collision-free route exists,
 *      it is found. Only when the endpoints are geometrically boxed in (a
 *      port buried under another card's clearance zone) does the LEAST-DIRTY
 *      route win (fewest box collisions — node hits weighted above line hits,
 *      since a line behind a card disappears entirely while a line-over-line
 *      crossing is merely clutter) rather than failing.
 *
 * Cost stays microseconds for canvas-sized graphs (first-clean early-exit,
 * candidate lanes capped per family, A* grid capped at MAX_ROUTE_GRID_NODES)
 * and the layer re-renders on every canvasNodes/canvasEdges change, so lines
 * visibly snap around a node or a wire the moment anything is dragged into
 * their path (and snap back to the shortest route when it's dragged away).
 */

/* Visual clearance kept between a routed connector line and a node card (and
 * between two parallel connector lines). */
const EDGE_ROUTE_PAD = 10;

/* Cap on candidate corridors per route family — keeps dense-cluster fallbacks
 * bounded and stops wrap-around-the-canvas detours. */
const MAX_ROUTE_LANES = 24;

/* Cap on the tier-2 A* escalation grid (grid-node count = tracks-x × tracks-y).
 * Astronomically dense graphs skip the escalation and use the least-dirty
 * fallback instead of paying an unbounded search cost per render. */
const MAX_ROUTE_GRID_NODES = 20000;

/* Cost charged per right-angle bend in the tier-2 A* search — trades wire
 * length for fewer corners so escalated routes still read as tidy step wires. */
const ROUTE_BEND_PENALTY = 30;

/* Half-size of the PORT KEEPOUT squares — while edge i routes, every LATER
 * edge's ports get a 2×PORT_KEEPOUT keepout box so edge i's wire never parks
 * on top of a future wire's departure/arrival point (which would box that wire
 * in at its own port and force a wire-over-wire overlap). */
const PORT_KEEPOUT = 13;

/** Axis-aligned bounding box of an obstacle, in canvas space. */
interface RouteObstacle {
  x: number;
  y: number;
  w: number;
  h: number;
}

/*
 * Bounding box of a node card — the region a connector line must not cross.
 * Agents use their full 168px width and a 100px height so the box also covers
 * the dangling bottom connectors (the three diamonds at y+64 and the plus
 * square reaching ~y+97); aitools use the smaller 52×52 disc; stickies use
 * their free-form stored size; everything else (trigger / memory / llm /
 * action) uses the common 64×64 footprint.
 */
function nodeObstacleBounds(node: CanvasNode): RouteObstacle {
  if (node.kind === 'agent') {
    return { x: node.x, y: node.y, w: node.width ?? AGENT_CARD_WIDTH, h: 100 };
  }

  if (node.kind === 'aitool') {
    const s = node.width ?? AITOOL_CARD_SIZE;

    return { x: node.x, y: node.y, w: s, h: node.height ?? AITOOL_CARD_SIZE };
  }

  if (node.kind === 'sticky') {
    return {
      x: node.x,
      y: node.y,
      w: node.width ?? STICKY_DEFAULT_WIDTH,
      h: node.height ?? STICKY_DEFAULT_HEIGHT,
    };
  }

  // trigger / memory / llm / action — 64×64 footprints.
  const s = node.width ?? TRIGGER_CARD_WIDTH;

  return { x: node.x, y: node.y, w: s, h: node.height ?? TRIGGER_CARD_HEIGHT };
}

/*
 * EXACT (uninflated) boxes of an agent card's dangling bottom connectors —
 * the three diamonds straddling the card's bottom edge, the thin tail
 * dropping from the third diamond, and the plus square at its end. Geometry
 * mirrors the SCSS (.AgentDiamondLeft / -RightInner / -RightOuter,
 * .AgentDiamondTail, .AgentPlusSquare) so a wire can never slip BEHIND any of
 * them either. Used (minus the connector the wire itself plugs into) as the
 * own-endpoint obstacle set — see ownSourceObstacleBoxes /
 * ownTargetObstacleBoxes.
 */
function agentDanglingBoxes(node: CanvasNode): RouteObstacle[] {
  const x = node.x;
  const y = node.y;
  const w = node.width ?? AGENT_CARD_WIDTH;
  const bottom = y + AGENT_CARD_HEIGHT;

  return [
    // Diamond 1 (leftmost — the llm wire's arrival): left:14, 8×8, centre (x+18, bottom).
    { x: x + 14, y: bottom - 4, w: 8, h: 8 },
    // Diamond 2 (right-inner — the memory wire's arrival): right:36, centre (x+w-40, bottom).
    { x: x + w - 44, y: bottom - 4, w: 8, h: 8 },
    // Diamond 3 (right-outer): right:14, centre (x+w-18, bottom).
    { x: x + w - 22, y: bottom - 4, w: 8, h: 8 },
    // Tail below diamond 3: right:17, bottom:-18, 2×14 → [x+w-19, x+w-17] × [bottom+4, bottom+18].
    { x: x + w - 19, y: bottom + 4, w: 2, h: 14 },
    // Plus square at the tail's end: right:11, bottom:-32, 14×14 → centre ≈ (x+149, y+90).
    { x: x + w - 25, y: bottom + 18, w: 14, h: 14 },
  ];
}

/*
 * OWN-endpoint obstacle boxes for the edge's SOURCE card — UNINFLATED (0px
 * clearance), unlike the foreign-node obstacles. The wire must not cross
 * behind its own card any more than a foreign one ("never behind ANY node"),
 * and the uninflated box is what makes that possible: every source port sits
 * ON a border of its card, so the strict-interior overlap test lets the first
 * segment escape outward or run along the border while a segment diving INTO
 * the card counts as a collision.
 *
 * The one exception is the agent's BOTTOM (plus-square) source port at
 * (x+149, y+90) — it sits strictly INSIDE the agent's full obstacle box, so a
 * full box would trap the wire at its own port. Instead: block the card body
 * + the three diamonds + the tail and leave the plus square itself free.
 */
function ownSourceObstacleBoxes(node: CanvasNode, port?: 'right' | 'bottom'): RouteObstacle[] {
  if (node.kind === 'agent' && port === 'bottom') {
    const w = node.width ?? AGENT_CARD_WIDTH;

    return [{ x: node.x, y: node.y, w, h: AGENT_CARD_HEIGHT }, ...agentDanglingBoxes(node).slice(0, 4)];
  }

  return [nodeObstacleBounds(node)];
}

/*
 * OWN-endpoint obstacle boxes for the edge's TARGET card — same uninflated
 * rule as ownSourceObstacleBoxes. The default left-edge input port sits ON
 * the card's left border, so the plain full box works. But the agent's BOTTOM
 * connectors (llm → diamond 1, memory → diamond 2, aitool → the plus square)
 * sit ON or BELOW the card body's bottom edge, inside the full obstacle box —
 * so for those arrivals the box set is the card BODY plus every dangling
 * connector EXCEPT the one this wire plugs into (its approach corridor must
 * stay open, everything else stays blocked).
 */
function ownTargetObstacleBoxes(target: CanvasNode, source?: CanvasNode): RouteObstacle[] {
  if (target.kind === 'agent' && source) {
    const w = target.width ?? AGENT_CARD_WIDTH;
    const body: RouteObstacle = { x: target.x, y: target.y, w, h: AGENT_CARD_HEIGHT };
    const dangles = agentDanglingBoxes(target); // [d1, d2, d3, tail, plus]

    if (source.kind === 'llm') {
      // Arrival: diamond 1 — block the body + everything EXCEPT diamond 1.
      return [body, dangles[1], dangles[2], dangles[3], dangles[4]];
    }

    if (source.kind === 'memory') {
      // Arrival: diamond 2 — block the body + everything EXCEPT diamond 2.
      return [body, dangles[0], dangles[2], dangles[3], dangles[4]];
    }

    if (source.kind === 'aitool') {
      // Arrival: the plus square — block the body + diamonds + tail, not the plus.
      return [body, dangles[0], dangles[1], dangles[2], dangles[3]];
    }

    if (source.kind === 'input') {
      /*
       * Arrival: Diamond 3 (right-outer) — the media-input port. Block the
       * body + Diamond 1 + Diamond 2 + the tail + the plus square, leaving
       * ONLY Diamond 3's approach corridor open (dangles[2]).
       */
      return [body, dangles[0], dangles[1], dangles[3], dangles[4]];
    }
  }

  return [nodeObstacleBounds(target)];
}

/* Inflate an obstacle box by EDGE_ROUTE_PAD on every side — the routed line
 * keeps this much visual clearance from the card's border. */
function inflateObstacle(b: RouteObstacle): RouteObstacle {
  return {
    x: b.x - EDGE_ROUTE_PAD,
    y: b.y - EDGE_ROUTE_PAD,
    w: b.w + EDGE_ROUTE_PAD * 2,
    h: b.h + EDGE_ROUTE_PAD * 2,
  };
}

/*
 * Axis-aligned segment vs box overlap test. Strict interior overlap: a line
 * running exactly ALONG a box edge (e.g. a corridor placed exactly on the
 * inflated top edge) does NOT count as a hit — that's the "just clear of the
 * card" corridor, not a collision.
 */
function segmentHitsObstacle(x1: number, y1: number, x2: number, y2: number, b: RouteObstacle): boolean {
  const minX = Math.min(x1, x2);
  const maxX = Math.max(x1, x2);
  const minY = Math.min(y1, y2);
  const maxY = Math.max(y1, y2);

  return maxX > b.x && minX < b.x + b.w && maxY > b.y && minY < b.y + b.h;
}

/* Whether ANY segment of the polyline crosses ANY obstacle box. */
function polylineHitsObstacles(pts: Array<{ x: number; y: number }>, obstacles: RouteObstacle[]): boolean {
  for (let i = 0; i + 1 < pts.length; i++) {
    for (const o of obstacles) {
      if (segmentHitsObstacle(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, o)) {
        return true;
      }
    }
  }

  return false;
}

/*
 * How many (segment, box) pairs of the polyline collide — the router's
 * "dirt" score for a candidate route when NO collision-free lane exists (a
 * dense cluster): the least-dirty route wins, so a fully boxed-in line still
 * degrades gracefully (crossing as little as possible) instead of snapping
 * back behind a node.
 */
function polylineHitCount(pts: Array<{ x: number; y: number }>, obstacles: RouteObstacle[]): number {
  let hits = 0;

  for (let i = 0; i + 1 < pts.length; i++) {
    for (const o of obstacles) {
      if (segmentHitsObstacle(pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y, o)) {
        hits++;
      }
    }
  }

  return hits;
}

/*
 * Feed a ROUTED polyline back into the router as LINE obstacles: one thin box
 * per segment, inflated by EDGE_ROUTE_PAD on every side. A later edge testing
 * its candidate corridors against these boxes will cross NONE of them on a
 * clean route — and a clean route can still run PARALLEL to the earlier wire
 * exactly EDGE_ROUTE_PAD away (strict-interior semantics: a corridor placed
 * exactly on a box edge is "just clear", not a collision). Zero-length
 * segments (aligned-port routes produce them) are skipped.
 */
function polylineToObstacleBoxes(pts: Array<{ x: number; y: number }>): RouteObstacle[] {
  const boxes: RouteObstacle[] = [];

  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i];
    const b = pts[i + 1];

    if (a.x === b.x && a.y === b.y) {
      continue;
    }

    boxes.push({
      x: Math.min(a.x, b.x) - EDGE_ROUTE_PAD,
      y: Math.min(a.y, b.y) - EDGE_ROUTE_PAD,
      w: Math.abs(b.x - a.x) + EDGE_ROUTE_PAD * 2,
      h: Math.abs(b.y - a.y) + EDGE_ROUTE_PAD * 2,
    });
  }

  return boxes;
}

/* Lexicographic dirtiness compare for the dense-cluster fallback: fewer NODE
 * hits first (a line behind a card disappears entirely), then fewer LINE hits
 * (a crossing is clutter but still visible), then the preferred route family,
 * then the shorter wire. */
function compareRouteScores(
  a: [number, number, number, number],
  b: [number, number, number, number],
): number {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return a[i] - b[i];
    }
  }

  return 0;
}

/*
 * TIER-2 ESCALATION — A* grid search, used when no single-corridor route of
 * either family is collision-free (a dense cluster). The lane families above
 * can only produce 3-segment Z-shapes; when the free path through a cluster
 * needs more bends, this search finds it.
 *
 * The search runs over a Hanan-style TRACK GRID: the x tracks are the two
 * endpoints plus every obstacle box's left/right edges (same for y tracks,
 * with top/bottom edges). An obstacle-avoiding rectilinear path only ever
 * needs to bend on these tracks, so searching their intersections is
 * COMPLETE — if any collision-free orthogonal route exists, one exists on
 * this grid, and A* (Manhattan heuristic + a bend penalty so escalated
 * routes still read as tidy step wires, not staircases) finds the cheapest.
 * Collinear points are collapsed afterwards, so the returned polyline is the
 * usual corner-points-only list.
 *
 * Collision semantics match segmentHitsObstacle exactly (strict interior): a
 * move running exactly ALONG a box edge — the "just clear" lane — is legal,
 * which is what lets tracks borrowed from obstacle edges work at all.
 *
 * Returns null when no clean route exists on the grid (the endpoints are
 * boxed in — e.g. a port buried under another card's clearance zone) or when
 * the grid exceeds MAX_ROUTE_GRID_NODES; the caller then falls back to the
 * least-dirty tier-1 route.
 */
function aStarRoutePoints(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  boxes: Array<RouteObstacle>,
): Array<{ x: number; y: number }> | null {
  // ── Track grid ─────────────────────────────────────────────────────────
  const xsRaw: number[] = [sx, tx];
  const ysRaw: number[] = [sy, ty];

  for (const b of boxes) {
    xsRaw.push(b.x, b.x + b.w);
    ysRaw.push(b.y, b.y + b.h);
  }

  const ux = Array.from(new Set(xsRaw)).sort((a, b) => a - b);
  const uy = Array.from(new Set(ysRaw)).sort((a, b) => a - b);
  const W = ux.length;
  const H = uy.length;

  if (W < 2 || H < 2 || W * H > MAX_ROUTE_GRID_NODES) {
    return null;
  }

  const si = ux.indexOf(sx);
  const sj = uy.indexOf(sy);
  const ti = ux.indexOf(tx);
  const tj = uy.indexOf(ty);

  if (si < 0 || sj < 0 || ti < 0 || tj < 0 || (si === ti && sj === tj)) {
    return null;
  }

  /*
   * ── Legal moves ────────────────────────────────────────────────────────
   * A horizontal move on row j between x tracks i and i+1 is legal iff no box
   * strictly straddles the row AND strictly overlaps the open x gap — the same
   * strict-interior rule as segmentHitsObstacle. Per row, the blocking boxes
   * collapse into MERGED x intervals, so each move test is a short scan.
   */
  const hFree = new Uint8Array(W * H); // move (i, j) → (i+1, j)
  const vFree = new Uint8Array(W * H); // move (i, j) → (i, j+1)

  const mergeIntervals = (ivs: Array<[number, number]>): Array<[number, number]> => {
    if (ivs.length === 0) {
      return ivs;
    }

    ivs.sort((a, b) => a[0] - b[0]);

    const merged: Array<[number, number]> = [[ivs[0][0], ivs[0][1]]];

    for (let k = 1; k < ivs.length; k++) {
      const last = merged[merged.length - 1];

      if (ivs[k][0] <= last[1]) {
        last[1] = Math.max(last[1], ivs[k][1]);
      } else {
        merged.push([ivs[k][0], ivs[k][1]]);
      }
    }

    return merged;
  };

  for (let j = 0; j < H; j++) {
    const y = uy[j];
    const ivs: Array<[number, number]> = [];

    for (const b of boxes) {
      if (y > b.y && y < b.y + b.h) {
        ivs.push([b.x, b.x + b.w]);
      }
    }

    const merged = mergeIntervals(ivs);

    for (let i = 0; i + 1 < W; i++) {
      let free = 1;

      for (const [lo, hi] of merged) {
        if (ux[i + 1] > lo && ux[i] < hi) {
          free = 0;
          break;
        }
      }

      hFree[j * W + i] = free;
    }
  }

  for (let i = 0; i < W; i++) {
    const x = ux[i];
    const ivs: Array<[number, number]> = [];

    for (const b of boxes) {
      if (x > b.x && x < b.x + b.w) {
        ivs.push([b.y, b.y + b.h]);
      }
    }

    const merged = mergeIntervals(ivs);

    for (let j = 0; j + 1 < H; j++) {
      let free = 1;

      for (const [lo, hi] of merged) {
        if (uy[j + 1] > lo && uy[j] < hi) {
          free = 0;
          break;
        }
      }

      vFree[j * W + i] = free;
    }
  }

  /*
   * ── A* over (grid node, arrival axis) ──────────────────────────────────
   * The axis in the state lets the cost function charge ROUTE_BEND_PENALTY
   * for every right-angle turn. The start seeds BOTH axis states at g = 0 so
   * the first move never pays a bend penalty whichever way it leaves.
   */
  const stateOf = (i: number, j: number, axis: number) => (j * W + i) * 2 + axis;
  const dist = new Float64Array(W * H * 2).fill(Infinity);
  const prev = new Int32Array(W * H * 2).fill(-1);
  const done = new Uint8Array(W * H * 2);

  // Binary min-heap of (f, state), keyed by f.
  const heapF: number[] = [];
  const heapS: number[] = [];

  const push = (f: number, state: number) => {
    heapF.push(f);
    heapS.push(state);

    let c = heapF.length - 1;

    while (c > 0) {
      const p = (c - 1) >> 1;

      if (heapF[p] <= heapF[c]) {
        break;
      }

      const tf = heapF[p];
      heapF[p] = heapF[c];
      heapF[c] = tf;

      const ts = heapS[p];
      heapS[p] = heapS[c];
      heapS[c] = ts;

      c = p;
    }
  };

  const pop = (): number => {
    const topState = heapS[0];
    const lastF = heapF.pop() as number;
    const lastS = heapS.pop() as number;

    if (heapF.length > 0) {
      heapF[0] = lastF;
      heapS[0] = lastS;

      let p = 0;

      for (;;) {
        const l = p * 2 + 1;
        const r = l + 1;
        let m = p;

        if (l < heapF.length && heapF[l] < heapF[m]) {
          m = l;
        }

        if (r < heapF.length && heapF[r] < heapF[m]) {
          m = r;
        }

        if (m === p) {
          break;
        }

        const tf = heapF[p];
        heapF[p] = heapF[m];
        heapF[m] = tf;

        const ts = heapS[p];
        heapS[p] = heapS[m];
        heapS[m] = ts;

        p = m;
      }
    }

    return topState;
  };

  const heuristic = (i: number, j: number) => Math.abs(ux[i] - tx) + Math.abs(uy[j] - ty);

  dist[stateOf(si, sj, 0)] = 0;
  dist[stateOf(si, sj, 1)] = 0;
  push(heuristic(si, sj), stateOf(si, sj, 0));
  push(heuristic(si, sj), stateOf(si, sj, 1));

  let goalState = -1;

  while (heapF.length > 0) {
    const state = pop();

    if (done[state]) {
      continue;
    }

    done[state] = 1;

    const axis = state & 1;
    const node = state >> 1;
    const j = Math.floor(node / W);
    const i = node - j * W;
    const g = dist[state];

    if (i === ti && j === tj) {
      goalState = state;
      break;
    }

    const relax = (ni: number, nj: number, nAxis: number, moveLen: number) => {
      const nState = stateOf(ni, nj, nAxis);
      const ng = g + moveLen + (axis === nAxis ? 0 : ROUTE_BEND_PENALTY);

      if (ng < dist[nState] - 1e-9) {
        dist[nState] = ng;
        prev[nState] = state;
        push(ng + heuristic(ni, nj), nState);
      }
    };

    // Right / left (arrival axis 0 = horizontal).
    if (i + 1 < W && hFree[j * W + i]) {
      relax(i + 1, j, 0, ux[i + 1] - ux[i]);
    }

    if (i > 0 && hFree[j * W + (i - 1)]) {
      relax(i - 1, j, 0, ux[i] - ux[i - 1]);
    }

    // Down / up (arrival axis 1 = vertical).
    if (j + 1 < H && vFree[j * W + i]) {
      relax(i, j + 1, 1, uy[j + 1] - uy[j]);
    }

    if (j > 0 && vFree[(j - 1) * W + i]) {
      relax(i, j - 1, 1, uy[j] - uy[j - 1]);
    }
  }

  if (goalState < 0) {
    return null;
  }

  /*
   * ── Reconstruct + collapse ─────────────────────────────────────────────
   * Walk the prev chain back to the start, then drop every point that isn't
   * an actual corner (consecutive same-direction moves merge into one long
   * segment) so the polyline is corner-points-only, exactly like the
   * tier-1 routes.
   */
  const raw: Array<{ x: number; y: number }> = [];

  for (let s = goalState; s >= 0; s = prev[s]) {
    const node = s >> 1;
    const j = Math.floor(node / W);
    const i = node - j * W;

    raw.push({ x: ux[i], y: uy[j] });
  }

  raw.reverse();

  const pts: Array<{ x: number; y: number }> = [raw[0]];
  let lastHorizontal = false;
  let lastVertical = false;

  for (let k = 1; k < raw.length; k++) {
    const dx = raw[k].x - raw[k - 1].x;
    const dy = raw[k].y - raw[k - 1].y;

    if (dx === 0 && dy === 0) {
      continue;
    }

    const horizontal = dx !== 0;
    const vertical = dy !== 0;

    if ((horizontal && lastHorizontal) || (vertical && lastVertical)) {
      // Same direction as the previous kept segment — extend it.
      pts[pts.length - 1] = raw[k];
    } else {
      pts.push(raw[k]);
      lastHorizontal = horizontal;
      lastVertical = vertical;
    }
  }

  return pts.length >= 2 ? pts : null;
}

/*
 * Route an OBSTACLE-AWARE orthogonal (vertical + horizontal) path between two
 * canvas-space points. Returns the polyline's corner points (start → corridor
 * bends → end); the SVG `d` string and the canvas-2d export both consume these
 * so the on-screen wire and the exported PNG always match.
 *
 * `obstacles` are the FOREIGN node boxes (every card except the edge's own
 * endpoints, inflated by EDGE_ROUTE_PAD); `lineObstacles` are the segment
 * boxes of every ALREADY-ROUTED edge; `ownObstacles` are the edge's OWN
 * endpoint cards as UNINFLATED boxes (see ownSourceObstacleBoxes /
 * ownTargetObstacleBoxes) so the wire never dives behind its own source or
 * target card either — "never behind ANY node", own cards included.
 *
 * The router tries THREE tiers, cheapest first:
 *
 *   TIER 1 — single-corridor lane search. Two route FAMILIES are tried,
 *   preferred first:
 *     • The PRIMARY family leaves the source port along the connection's
 *       dominant axis (vertical-dominant → a Y-lane corridor; horizontal-
 *       dominant → an X-lane corridor) — the classic adaptive step wire.
 *     • The CROSS family detours on the OTHER axis. This is what saves the
 *       most common blocked case: an obstacle sitting dead-centre on a
 *       STRAIGHT connector line. No same-axis corridor can avoid it (every
 *       route collapses onto the blocked straight line), so the wire instead
 *       steps OVER/UNDER (or left/right of) the blocking obstacle, then comes
 *       back — like n8n wires hop around nodes. It also produces the feedback
 *       loop route: a target sitting LEFT of its source makes the wire leave
 *       the port, run over/under its own card and come back down.
 *   For each family the candidate lanes are: the ideal midpoint lane PLUS both
 *   edges of every obstacle box on that axis — foreign node cards, earlier
 *   wires' segment boxes AND the wire's own endpoint cards — so a lane can run
 *   just clear of a card, parallel to another wire EDGE_ROUTE_PAD away, or
 *   flush along its own card's border. Lanes are deduped, deviation-sorted
 *   (least detour first) and capped at MAX_ROUTE_LANES. The FIRST
 *   collision-free candidate is returned immediately.
 *
 *   TIER 2 — A* escalation (see aStarRoutePoints). When EVERY lane of both
 *   families is dirty (a dense cluster), the free path may simply need more
 *   bends than a 3-segment Z-shape allows. The A* track-grid search is
 *   COMPLETE: if any collision-free orthogonal route exists, it finds one.
 *
 *   TIER 3 — least-dirty fallback (see compareRouteScores), only when even A*
 *   finds no clean route (the endpoints are geometrically boxed in — e.g. a
 *   port buried under another card's clearance zone): fewest node hits first
 *   (a line behind a card disappears), then fewest line hits (a crossing is
 *   clutter), then the preferred family, then the shorter wire.
 */
function orthogonalRoutePoints(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  obstacles?: Array<RouteObstacle>,
  lineObstacles?: Array<RouteObstacle>,
  ownObstacles?: Array<RouteObstacle>,
): Array<{ x: number; y: number }> {
  const dx = tx - sx;
  const dy = ty - sy;
  const vertical = Math.abs(dy) > Math.abs(dx);

  // Y-lane route: leave vertically, run along the horizontal lane y=L, arrive
  // vertically. X-lane route: leave horizontally, run along the vertical lane
  // x=L, arrive horizontally.
  const buildY = (L: number): Array<{ x: number; y: number }> => [
    { x: sx, y: sy },
    { x: sx, y: L },
    { x: tx, y: L },
    { x: tx, y: ty },
  ];

  const buildX = (L: number): Array<{ x: number; y: number }> => [
    { x: sx, y: sy },
    { x: L, y: sy },
    { x: L, y: ty },
    { x: tx, y: ty },
  ];

  const idealY = sy + dy / 2;
  const idealX = sx + dx / 2;
  const nodeBoxes = obstacles ?? [];
  const lineBoxes = lineObstacles ?? [];
  const ownBoxes = ownObstacles ?? [];

  // Fast path: nothing to avoid (or empty lists) → straight ideal-corridor route.
  if (nodeBoxes.length === 0 && lineBoxes.length === 0 && ownBoxes.length === 0) {
    return vertical ? buildY(idealY) : buildX(idealX);
  }

  // Own-endpoint cards count as NODE obstacles everywhere below: a wire hiding
  // behind its own source/target card is exactly as bad as one hiding behind a
  // foreign card.
  const nodeTest = ownBoxes.length ? nodeBoxes.concat(ownBoxes) : nodeBoxes;

  /*
   * Candidate lanes for one axis: the ideal lane + both edges of every
   * obstacle box (foreign node cards, earlier lines' segment boxes AND the
   * wire's own endpoint cards) — i.e. a lane just clear of a card, one running
   * parallel to another wire EDGE_ROUTE_PAD away, or flush along the wire's
   * own card border. Deduped, ordered by distance from the ideal lane (least
   * detour first) and capped so a dense cluster can neither explode the
   * candidate set nor send the wire on a wrap-around-the-canvas detour.
   */
  const lanesFor = (axis: 'y' | 'x', ideal: number): number[] => {
    const seen = new Set<number>();
    const out: number[] = [];

    const addLane = (v: number) => {
      if (!Number.isNaN(v) && !seen.has(v)) {
        seen.add(v);
        out.push(v);
      }
    };

    addLane(ideal);

    for (const o of nodeBoxes) {
      addLane(axis === 'y' ? o.y : o.x);
      addLane(axis === 'y' ? o.y + o.h : o.x + o.w);
    }

    for (const o of lineBoxes) {
      addLane(axis === 'y' ? o.y : o.x);
      addLane(axis === 'y' ? o.y + o.h : o.x + o.w);
    }

    for (const o of ownBoxes) {
      addLane(axis === 'y' ? o.y : o.x);
      addLane(axis === 'y' ? o.y + o.h : o.x + o.w);
    }

    out.sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal));

    return out.slice(0, MAX_ROUTE_LANES);
  };

  const yLanes = lanesFor('y', idealY);
  const xLanes = lanesFor('x', idealX);

  // Preferred family first (leaves the source along the dominant axis), then
  // the cross-axis family (the over/under detour for blocked straight lines).
  const families: Array<{
    build: (L: number) => Array<{ x: number; y: number }>;
    lanes: number[];
    rank: number;
  }> = vertical
    ? [
        { build: buildY, lanes: yLanes, rank: 0 },
        { build: buildX, lanes: xLanes, rank: 1 },
      ]
    : [
        { build: buildX, lanes: xLanes, rank: 0 },
        { build: buildY, lanes: yLanes, rank: 1 },
      ];

  // Least-dirty fallback tracker — used only when no lane of either family is
  // fully collision-free AND the tier-2 A* escalation also finds no clean
  // route (the endpoints are geometrically boxed in).
  let bestPts: Array<{ x: number; y: number }> | null = null;
  let bestScore: [number, number, number, number] | null = null; // [nodeHits, lineHits, familyRank, length]

  for (const fam of families) {
    for (const L of fam.lanes) {
      const pts = fam.build(L);

      /*
       * First collision-free candidate wins — lanes are deviation-sorted
       * within the preferred family first, so this is the least-detour clean
       * route (identical to the classic first-clean corridor search: it steps
       * around node cards, around every earlier wire, and never crosses its
       * own endpoint cards).
       */
      if (!polylineHitsObstacles(pts, nodeTest) && !polylineHitsObstacles(pts, lineBoxes)) {
        return pts;
      }

      // Dirty candidate — score it for the boxed-in fallback.
      const nodeHits = polylineHitCount(pts, nodeTest);
      const lineHits = polylineHitCount(pts, lineBoxes);
      let length = 0;

      for (let i = 0; i + 1 < pts.length; i++) {
        length += Math.abs(pts[i + 1].x - pts[i].x) + Math.abs(pts[i + 1].y - pts[i].y);
      }

      const score: [number, number, number, number] = [nodeHits, lineHits, fam.rank, length];

      if (!bestScore || compareRouteScores(score, bestScore) < 0) {
        bestScore = score;
        bestPts = pts;
      }
    }
  }

  /*
   * TIER 2 — A* escalation: no single-corridor Z-route is clean, but a
   * multi-bend staircase threading between the obstacles may still exist.
   * Only when even the grid search finds no collision-free route do we fall
   * through to the least-dirty tier-1 candidate.
   */
  const escalated = aStarRoutePoints(sx, sy, tx, ty, nodeTest.concat(lineBoxes));

  if (escalated) {
    return escalated;
  }

  // Every route is blocked (the endpoints are boxed in) — return the
  // least-dirty route instead of failing.
  return bestPts ?? (vertical ? buildY(idealY) : buildX(idealX));
}

/*
 * Build the SVG path `d` for a routed orthogonal polyline. Zero-length
 * segments are skipped so aligned ports render a single clean straight
 * segment. The arrowhead marker (orient="auto-start-reverse") aligns with the
 * FINAL segment's direction, so it always points straight into the target
 * port along the correct axis.
 */
function pointsToEdgeD(pts: Array<{ x: number; y: number }>): string {
  let d = `M ${pts[0].x} ${pts[0].y}`;

  for (let i = 1; i < pts.length; i++) {
    if (pts[i].x !== pts[i - 1].x || pts[i].y !== pts[i - 1].y) {
      d += ` L ${pts[i].x} ${pts[i].y}`;
    }
  }

  return d;
}

/*
 * Obstacle-aware orthogonal connector line between two points as an SVG path
 * `d` string (see orthogonalRoutePoints above for the routing strategy). Node
 * boxes via `obstacles`, earlier wires' segment boxes via `lineObstacles`, and
 * the wire's OWN endpoint cards (uninflated) via `ownObstacles`.
 */
function edgePath(
  sx: number,
  sy: number,
  tx: number,
  ty: number,
  obstacles?: Array<RouteObstacle>,
  lineObstacles?: Array<RouteObstacle>,
  ownObstacles?: Array<RouteObstacle>,
): string {
  return pointsToEdgeD(orthogonalRoutePoints(sx, sy, tx, ty, obstacles, lineObstacles, ownObstacles));
}

/*
 * OutputPort — the interactive connector on a node's right edge. Pressing on
 * it (pointerdown) starts a connection drag: stopPropagation so the node's own
 * pointerdown (which would start a node move) doesn't fire, read the port's
 * rendered screen position via getBoundingClientRect, convert to canvas space
 * using the live canvasTransform, and call startConnection.
 *
 * The ConnectionDragController (rendered at the workbench root) takes over from
 * here — it attaches global pointermove/pointerup listeners that update the
 * live pointer position + hit-test the target, then complete or cancel the
 * connection on pointerup.
 *
 * Reads the port's ACTUAL rendered position at pointerdown time (not the node's
 * stored {x, y}) so it stays correct even if the node was just dragged and the
 * store hasn't been read yet — getBoundingClientRect is always live.
 */
function OutputPort({ nodeId }: { nodeId: string }) {
  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    // Critical: prevent the node's own pointerdown handler (which starts a node
    // move) from also firing. Without this, pressing the port would both start
    // a connection drag AND start dragging the node — chaos.
    e.stopPropagation();

    const surface = canvasSurfaceEl.get();
    const { panX, panY, zoom } = canvasTransform.get();

    if (!surface) {
      return;
    }

    // Port center in screen space → canvas space (undo pan + zoom).
    const portRect = e.currentTarget.getBoundingClientRect();
    const canvasRect = surface.getBoundingClientRect();
    const portScreenX = portRect.left + portRect.width / 2;
    const portScreenY = portRect.top + portRect.height / 2;
    const canvasX = (portScreenX - canvasRect.left - panX) / zoom;
    const canvasY = (portScreenY - canvasRect.top - panY) / zoom;

    startConnection(nodeId, canvasX, canvasY);
  };

  return (
    <span
      className={classNames(styles.TriggerPort, styles.OutputPort)}
      onPointerDown={onPointerDown}
      data-port-role="output"
      aria-label="Output port — drag to connect"
      title="Drag to connect"
    />
  );
}

/*
 * InputPort — the passive connector on a utility/action node's LEFT edge. A
 * light vertical RECTANGULAR BAR (6px × 19px) that straddles the left edge,
 * matching the agent node's .AgentLeftBar exactly — the user asked for the
 * utility nodes' left connector to be a rectangle, not a circle dot.
 *
 * Purely a visual anchor marking where incoming connections land; it has no
 * pointer handlers (the whole card is the drop target, so the user doesn't have
 * to be precise). The ConnectionDragController hit-tests by walking up to the
 * nearest [data-canvas-node-id] ancestor, so this element just needs to exist
 * visually. Reuses the agent's .AgentLeftBar class so the two stay visually
 * identical automatically.
 */
function InputPort() {
  return (
    <span
      className={styles.AgentLeftBar}
      data-port-role="input"
      aria-hidden
    />
  );
}

/*
 * CanvasEdgesLayer — an SVG layer that renders every committed edge as a solid
 * OBSTACLE-AWARE orthogonal (vertical + horizontal) line between the source's
 * output port and the target's input port, plus (while a connection drag is in
 * progress) a dashed "pending" orthogonal line from the source port to the live
 * cursor position. Lines DETECT the other nodes AND the other connector lines
 * on the canvas and route AROUND them (never behind ANY card — each wire's own
 * endpoint cards included — and never over another wire) — see the routing
 * section above edgePath.
 *
 * WIRE-TO-WIRE AVOIDANCE: edges are routed SEQUENTIALLY inside this component
 * (oldest first — see the SEQUENTIAL EDGE ROUTING block below) — each wire
 * avoids the node boxes plus the segment boxes of every wire routed before
 * it, so lines never cross each other when a collision-free corridor exists
 * (and the A* escalation finds multi-bend corridors in dense clusters).
 *
 * Rendered INSIDE CanvasNodesLayer (which applies the pan/zoom transform), so
 * all path coordinates are in canvas space and the lines stay glued to the
 * nodes as the canvas pans/zooms. The SVG itself has overflow:visible + a 1×1
 * viewport anchored at (0,0); paths render outside that box freely.
 *
 * Each committed edge renders TWO paths:
 *   - a wide transparent "hit area" (stroke-width ~16, pointer-events:stroke)
 *     so the edge is easy to click for deletion,
 *   - a thin visible stroke (stroke-width 2) drawn on top.
 *
 * Clicking the hit area removes the edge (with a toast). The hit area is
 * disabled (pointer-events:none) while a connection drag is in progress so it
 * never interferes with hit-testing the node beneath.
 *
 * Performance: subscribes to canvasEdges (re-renders on edge add/remove),
 * canvasNodes (re-renders on node move — necessary so wires track moved
 * endpoints), connectionSource (re-renders at drag start/end), and
 * connectionPointer (re-renders every pointermove — but this is the ONLY
 * component that subscribes to connectionPointer, so per-frame work stays
 * confined to this lightweight SVG).
 */
function CanvasEdgesLayer() {
  const nodes = useStore(canvasNodes);
  const edges = useStore(canvasEdges);
  const connSrc = useStore(connectionSource);
  const connPtr = useStore(connectionPointer);

  // Build a id→node lookup so each edge can resolve its endpoints in O(1).
  const nodeById = new Map<string, CanvasNode>();

  for (const n of nodes) {
    nodeById.set(n.id, n);
  }

  /*
   * Obstacle boxes for the obstacle-aware routing: every node's bounding box
   * inflated by EDGE_ROUTE_PAD, so routed lines keep a visual clearance from
   * card borders. Connector lines must not pass BEHIND other nodes (nodes
   * paint over the edges layer), so the router steps them around these boxes.
   * Computed once per render; each edge excludes its OWN endpoint nodes from
   * its obstacle set (the line must touch those) via obstaclesFor().
   */
  const obstacleById = new Map<string, RouteObstacle>();

  for (const n of nodes) {
    obstacleById.set(n.id, inflateObstacle(nodeObstacleBounds(n)));
  }

  const obstaclesFor = (...excludeIds: string[]): RouteObstacle[] => {
    const exclude = new Set(excludeIds);
    const out: RouteObstacle[] = [];

    for (const n of nodes) {
      if (!exclude.has(n.id)) {
        const o = obstacleById.get(n.id);

        if (o) {
          out.push(o);
        }
      }
    }

    return out;
  };

  /*
   * IDEAL-ROUTE RESERVATIONS: before the sequential pass, every edge is
   * pre-routed ONCE against the node obstacles only (no wire knowledge) — its
   * "ideal" shape, the route the wire would take on an empty canvas. Those
   * shapes are then reserved: while edge i routes, every YOUNGER edge's ideal
   * boxes count as wire obstacles (see the sequential loop below).
   *
   * Why: a purely sequential pass lets an older wire cut right through a
   * younger wire's escape corridor — the younger wire's port stays free (the
   * port keepouts below guard the point itself) but its only corridor out is
   * sealed, every route turns dirty, and the least-dirty fallback produces a
   * wire-over-wire crossing. Reserving the younger wires' ideal shapes makes
   * the older wire detour around where the younger wires WANT to go, so the
   * whole sequence settles into crossing-free routes in one deterministic
   * pass (the ideal shapes are fixed, so there is still no circular
   * re-routing and no oscillation while nodes are dragged).
   */
  const idealBoxesByEdge: RouteObstacle[][] = edges.map((edge) => {
    const src = nodeById.get(edge.sourceId);
    const tgt = nodeById.get(edge.targetId);

    if (!src || !tgt) {
      return [];
    }

    const sp = getOutputPortPosition(src, edge.sourcePort);
    const tp = getInputPortPosition(tgt, src);

    return polylineToObstacleBoxes(
      orthogonalRoutePoints(
        sp.x,
        sp.y,
        tp.x,
        tp.y,
        obstaclesFor(edge.sourceId, edge.targetId),
        [],
        ownSourceObstacleBoxes(src, edge.sourcePort).concat(ownTargetObstacleBoxes(tgt, src)),
      ),
    );
  });

  /*
   * SEQUENTIAL EDGE ROUTING (wire-to-wire avoidance): edges route ONE AT A
   * TIME, oldest first (creation order). Each edge avoids the node boxes AND
   * the segment boxes of every edge routed BEFORE it — so a new wire steps
   * around the wires already on the canvas and never crosses over them, while
   * earlier wires keep their established routes. A deterministic one-pass
   * scheme: no circular re-routing, no oscillation while nodes are dragged
   * (every render recomputes the whole sequence from scratch, same order).
   *
   * The accumulated line boxes are ALSO used by the dashed pending line below,
   * so a connection drag previews around existing wires too.
   */
  const routedD = new Map<string, string>();
  const committedLineBoxes: RouteObstacle[] = [];

  for (let ei = 0; ei < edges.length; ei++) {
    const edge = edges[ei];
    const src = nodeById.get(edge.sourceId);
    const tgt = nodeById.get(edge.targetId);

    // Skip dangling edges (an endpoint was removed). removeCanvasNode
    // already cleans these up, but this guards against any race.
    if (!src || !tgt) {
      continue;
    }

    const sp = getOutputPortPosition(src, edge.sourcePort);
    // Pass the source so getInputPortPosition can route the edge to the
    // agent's bottom-left diamond when the source is a memory node.
    const tp = getInputPortPosition(tgt, src);

    /*
     * LATER-EDGE PORT KEEPOUTS: the sequential scheme routes older wires
     * first, so an older wire has no idea where younger wires will need to
     * escape. Without this, an older wire can park right on top of a younger
     * wire's port — the younger wire's port then sits INSIDE the older wire's
     * inflated segment box, every route is dirty, and the least-dirty fallback
     * produces a wire-over-wire overlap. So every LATER edge's ports get a
     * small hard keepout box: earlier wires keep the port area clear, and the
     * later wire can always leave its port and find its own corridor.
     * (A keepout that swallows THIS edge's own port — two edges sharing a
     * port — is skipped: the wire must be able to touch its own port.)
     */
    const keepouts: RouteObstacle[] = [];

    for (let k = ei + 1; k < edges.length; k++) {
      const later = edges[k];
      const laterSrc = nodeById.get(later.sourceId);
      const laterTgt = nodeById.get(later.targetId);

      if (!laterSrc || !laterTgt) {
        continue;
      }

      const laterPorts = [
        getOutputPortPosition(laterSrc, later.sourcePort),
        getInputPortPosition(laterTgt, laterSrc),
      ];

      for (const p of laterPorts) {
        const swallowsMyPort =
          (Math.abs(p.x - sp.x) <= PORT_KEEPOUT && Math.abs(p.y - sp.y) <= PORT_KEEPOUT) ||
          (Math.abs(p.x - tp.x) <= PORT_KEEPOUT && Math.abs(p.y - tp.y) <= PORT_KEEPOUT);

        if (!swallowsMyPort) {
          keepouts.push({ x: p.x - PORT_KEEPOUT, y: p.y - PORT_KEEPOUT, w: PORT_KEEPOUT * 2, h: PORT_KEEPOUT * 2 });
        }
      }
    }

    /*
     * Wire obstacles for THIS edge: every wire COMMITTED so far (older wires)
     * plus the IDEAL-ROUTE RESERVATIONS of every younger wire (see
     * idealBoxesByEdge above). A reservation box that swallows this edge's own
     * port is skipped — two wires sharing a port must both be able to touch
     * it (their overlap near the shared port is inherent).
     */
    const lineObs = committedLineBoxes.slice();

    for (let k = ei + 1; k < edges.length; k++) {
      for (const b of idealBoxesByEdge[k]) {
        const swallowsMyPort =
          (sp.x > b.x && sp.x < b.x + b.w && sp.y > b.y && sp.y < b.y + b.h) ||
          (tp.x > b.x && tp.x < b.x + b.w && tp.y > b.y && tp.y < b.y + b.h);

        if (!swallowsMyPort) {
          lineObs.push(b);
        }
      }
    }

    /*
     * Obstacle-aware routing: every node EXCEPT this edge's own endpoints
     * is an obstacle (the line must touch those), plus every wire routed
     * before this one — and the edge's OWN endpoint cards come in as
     * UNINFLATED boxes (ownSourceObstacleBoxes / ownTargetObstacleBoxes) so
     * the line never dives behind its own source/target card either. The line
     * steps around (never behind) ANY node and never crosses over an earlier
     * connector line, re-routing live as nodes move (this layer re-renders on
     * every canvasNodes change).
     */
    const nodeObs = keepouts.length ? obstaclesFor(edge.sourceId, edge.targetId).concat(keepouts) : obstaclesFor(edge.sourceId, edge.targetId);
    const ownBoxes = ownSourceObstacleBoxes(src, edge.sourcePort).concat(ownTargetObstacleBoxes(tgt, src));

    let pts = orthogonalRoutePoints(sp.x, sp.y, tp.x, tp.y, nodeObs, lineObs, ownBoxes);

    /*
     * The ideal-route reservations above are ADVISORY: they steer this wire
     * around where younger wires want to go, but they must never make the
     * route dirtier against the REAL obstacles (nodes + own cards + committed
     * wires). If honoring the reservations leaves no clean route — a younger
     * wire's ideal shape can fence off the whole canvas — re-route WITHOUT
     * them: a clean route crossing a younger wire's ideal is still better than
     * a dirty one, and the younger wire routes afterwards and dodges this
     * wire's committed shape anyway.
     */
    if (polylineHitsObstacles(pts, nodeObs.concat(ownBoxes)) || polylineHitsObstacles(pts, committedLineBoxes)) {
      pts = orthogonalRoutePoints(sp.x, sp.y, tp.x, tp.y, nodeObs, committedLineBoxes, ownBoxes);
    }

    routedD.set(edge.id, pointsToEdgeD(pts));
    committedLineBoxes.push(...polylineToObstacleBoxes(pts));
  }

  // Pending connection: source node + live pointer (canvas space). The pending
  // line routes around every node except the drag's source AND around every
  // committed wire (it previews the route the new connection would take), and
  // avoids its OWN source card too (ownSourceObstacleBoxes) so even the dashed
  // preview never cuts behind the card it leaves from. When the cursor is over
  // a node (a potential drop target), every corridor into the cursor is
  // blocked and the router gracefully degrades to the least-dirty route —
  // which is exactly what you want while aiming at a drop target.
  const pendingSource = connSrc ? nodeById.get(connSrc.sourceId) : null;
  const pendingPath =
    pendingSource && connPtr
      ? (() => {
          const sp = getOutputPortPosition(pendingSource);

          return edgePath(
            sp.x,
            sp.y,
            connPtr.x,
            connPtr.y,
            obstaclesFor(pendingSource.id),
            committedLineBoxes,
            ownSourceObstacleBoxes(pendingSource, connSrc?.portRole),
          );
        })()
      : null;

  return (
    <svg
      className={classNames(styles.CanvasEdgesLayer, connSrc && styles.CanvasEdgesLayerDragging)}
      aria-hidden
    >
      {/*
        Arrowhead marker placed at the END of every committed edge — the target
        end that meets the agent node's input port — so each connection visibly
        "points into" the agent node. The fill is hardcoded to the same gray as
        the .EdgePath stroke (#9ca3af) rather than context-stroke, because
        context-stroke has spotty cross-browser support and would render the
        arrow invisibly (default black on a dark canvas) where unsupported.
        markerUnits="userSpaceOnUse" keeps the head a fixed size in canvas
        space (it scales with zoom like the rest of the graph). refX=10 aligns
        the arrow's TIP with the path endpoint (the agent's input port) so the
        arrowhead sits flush against the port and points into the agent card.
        markerWidth/Height=12 (lightly reduced further from 14) keeps the head
        visible against the dark canvas while feeling a touch lighter — viewBox
        stays 10×10 so the triangle geometry is unchanged, only its rendered
        scale shrinks slightly.
      */}
      <defs>
        <marker
          id="edge-arrow"
          viewBox="0 0 10 10"
          refX="10"
          refY="5"
          markerWidth="12"
          markerHeight="12"
          orient="auto-start-reverse"
          markerUnits="userSpaceOnUse"
        >
          <path d="M 0 0 L 10 5 L 0 10 z" fill="#9ca3af" />
        </marker>
      </defs>
      {edges.map((edge) => {
        // Route computed by the sequential pass above (wire-to-wire aware).
        // Dangling edges (an endpoint was removed) have no entry — skip them.
        // removeCanvasNode already cleans these up; this guards races.
        const d = routedD.get(edge.id);

        if (!d) {
          return null;
        }

        const src = nodeById.get(edge.sourceId);
        const tgt = nodeById.get(edge.targetId);

        if (!src || !tgt) {
          return null;
        }

        const sp = getOutputPortPosition(src, edge.sourcePort);
        // Pass the source so getInputPortPosition can route the edge to the
        // agent's bottom-left diamond when the source is a memory node.
        const tp = getInputPortPosition(tgt, src);

        // Memory + LLM →agent edges connect cleanly to the centre of an agent's
        // bottom diamond with NO arrowhead (per the user's request: the line
        // should just meet the diamond's centre, not carry an arrow).
        // Trigger→agent edges keep the arrowhead that points into the agent.
        const showArrow = src.kind !== 'memory' && src.kind !== 'llm';

        return (
          <g key={edge.id} className={styles.EdgeGroup}>
            {/*
             * Wide transparent hit area — easy to click for deletion.
             *
             * onPointerDown STOPS PROPAGATION (critical): without it, the
             * pointerdown bubbles up to the canvas surface's
             * onCanvasPointerDown (MovableCanvas), which calls
             * setPointerCapture on the canvas div. That capture retargets the
             * subsequent pointerup to the canvas div, so the browser derives
             * the click on the canvas div (the nearest common ancestor of the
             * pointerdown + pointerup targets) instead of on this path — and
             * this path's onClick (removeCanvasEdge) NEVER fires. Stopping
             * propagation here keeps the pointer capture with the edge, so a
             * click while the connector line is hovered/red (the
             * .EdgeGroup:hover .EdgePath rule) completes on the path and
             * removes the connection. It also means pressing an edge never
             * starts a canvas pan (pan from empty canvas or node cards), so
             * drag attempts that begin on a wire can't accidentally delete it.
             */}
            <path
              className={styles.EdgeHitArea}
              d={d}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                removeCanvasEdge(edge.id);
                toast.info('Connection removed');
              }}
              onDoubleClick={(e) => {
                // Feature #9: Double-click to label the connection.
                e.stopPropagation();
                const newLabel = window.prompt('Connection label:', edge.label ?? '');
                if (newLabel !== null) {
                  setEdgeLabel(edge.id, newLabel);
                }
              }}
            >
              <title>Click to remove · Double-click to label</title>
            </path>
            {/* Visible thin stroke drawn on top. */}
            <path className={styles.EdgePath} d={d} markerEnd={showArrow ? 'url(#edge-arrow)' : undefined} />

            {/* Feature #9: Connection label (if set). */}
            {edge.label && (
              <text
                x={(sp.x + tp.x) / 2}
                y={(sp.y + tp.y) / 2 - 8}
                textAnchor="middle"
                className={styles.EdgeLabel}
              >
                {edge.label}
              </text>
            )}
          </g>
        );
      })}
      {pendingPath && <path className={classNames(styles.EdgePath, styles.EdgePathPending)} d={pendingPath} />}
    </svg>
  );
}

/*
 * ConnectionDragController — owns the GLOBAL pointer listeners that track a
 * connection drag (started by pressing a node's OutputPort). It has no visual
 * output.
 *
 * Why global listeners (not setPointerCapture on the port)?
 *  - If the port captured the pointer, pointermove would fire on the PORT, and
 *    document.elementFromPoint (used for hit-testing the drop target) would
 *    still work — but pointerup would also fire on the port, never on the
 *    target node. By NOT capturing, pointermove/pointerup fire on whatever is
 *    under the cursor, and we use document.elementFromPoint for hit-testing
 *    (which is independent of pointer capture anyway).
 *  - This mirrors the DragController pattern for library→canvas drags.
 *
 * Listeners are attached only while a connection drag is active
 * (connectionSource !== null) to avoid overhead when the user is just clicking
 * around. Reads the live canvasTransform + canvasSurfaceEl via .get() (non-
 * reactive) so it always has the current pan/zoom without re-rendering on every
 * pan/zoom tick.
 *
 * Hit-testing: document.elementFromPoint → walk up to the nearest
 * [data-canvas-node-id] ancestor → check [data-canvas-node-kind] === 'agent' →
 * exclude the source node itself (no self-loops). Sets overTargetId on the
 * connectionPointer store; the pointerup handler reads it via endConnection()
 * which completes the edge if a target was hovered, else cancels.
 */
function ConnectionDragController() {
  const source = useStore(connectionSource);

  useEffect(() => {
    if (!source) {
      return undefined;
    }

    // While dragging a connection, prevent text selection + show a crosshair
    // cursor app-wide so the user knows they're in "wire drawing" mode.
    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'crosshair';

    const onMove = (e: PointerEvent) => {
      const surface = canvasSurfaceEl.get();
      const { panX, panY, zoom } = canvasTransform.get();

      if (!surface) {
        return;
      }

      const r = surface.getBoundingClientRect();

      // Screen → canvas space.
      const canvasX = (e.clientX - r.left - panX) / zoom;
      const canvasY = (e.clientY - r.top - panY) / zoom;

      // Hit-test: what canvas node is under the cursor right now?
      let overTargetId: string | null = null;
      const el = document.elementFromPoint(e.clientX, e.clientY);

      if (el) {
        const nodeEl = (el as HTMLElement).closest('[data-canvas-node-id]') as HTMLElement | null;

        if (nodeEl) {
          const id = nodeEl.getAttribute('data-canvas-node-id');
          const kind = nodeEl.getAttribute('data-canvas-node-kind');

          // AGENT + ACTION (utility) nodes are valid drop targets. Originally
          // only agents were connectable (per an earlier request: "make all
          // trigger nodes connectable to the agent node"). The user later asked
          // for connector ports on every utility node too, so utility nodes now
          // participate in the node graph as both a connection SOURCE (their
          // right-edge OutputPort) and a connection TARGET (the whole card).
          // Reject self-loops (can't connect a node to itself).
          //
          // EXCEPTION: an AI Agent TOOL (kind 'aitool') may ONLY connect to an
          // AGENT — its wire routes upward into the agent's bottom PLUS
          // connector (getInputPortPosition handles the routing). Wiring an
          // aitool into a utility/action node is rejected so tools stay
          // semantically attached to the agent they serve. MEDIA INPUT nodes
          // (kind 'input') follow the SAME rule — they connect to AGENTS ONLY,
          // landing on the agent's bottom-right-outer diamond.
          if (id && id !== source.sourceId) {
            const sourceNode = canvasNodes.get().find((n) => n.id === source.sourceId);
            const sourceIsTool = sourceNode?.kind === 'aitool';
            const sourceIsInput = sourceNode?.kind === 'input';

            if (sourceIsTool || sourceIsInput) {
              // Tools + media inputs → agent ONLY.
              if (kind === 'agent') {
                overTargetId = id;
              }
            } else if (kind === 'agent' || kind === 'action') {
              overTargetId = id;
            }
          }
        }
      }

      updateConnectionPointer(canvasX, canvasY, overTargetId);
    };

    const onUp = () => {
      const result = endConnection();

      if (result.completed) {
        // The target may now be an agent OR a utility/action node (both are
        // valid drop targets), and the source may be a trigger, memory, llm,
        // or another utility node, so use a fully source/target-agnostic
        // message rather than hard-coding "Connected to agent".
        toast.success('Nodes connected');
      }
      // else: cancelled (released over empty canvas or a non-agent node) —
      // silently discard; no toast needed for a cancelled drag.
    };

    document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onUp);

    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      document.body.style.userSelect = '';
      document.body.style.cursor = '';
    };
  }, [source !== null]); // re-run only when a connection drag starts or stops

  return null;
}

/*
 * CanvasKeyboardShortcuts — a headless component (renders nothing) that owns
 * the GLOBAL keydown listener for the canvas node clipboard + selection ops:
 *   - Ctrl/Cmd+Z          → undo (canvas CONTENT history first, then view)
 *   - Ctrl/Cmd+Shift+Z    → redo (same combined path)
 *   - Ctrl/Cmd+Y          → redo (Windows/Linux variant)
 *   - Ctrl/Cmd+C  → copy selected nodes
 *   - Ctrl/Cmd+X  → cut selected nodes
 *   - Ctrl/Cmd+V  → paste clipboard nodes
 *   - Ctrl/Cmd+D  → duplicate selected nodes (prevents the browser's bookmark
 *                   dialog via preventDefault)
 *   - Delete / Backspace → remove selected nodes
 *
 * The undo/redo combos dispatch the SAME workbenchStore canvas command the
 * header More-menu's Undo / Redo items (and the keyboard-shortcuts panel's
 * History cards) fire — one shared code path.
 *
 * Mounted once inside the Workbench (next to ConnectionDragController). The
 * listener is gated by `selectedIds.length > 0` for most ops so the canvas
 * doesn't swallow Delete/Backspace while the user is doing nothing with nodes;
 * Paste is always available once the clipboard has something.
 *
 * Ignores keydown COMPLETELY while the user is typing in an
 * input/textarea/contentEditable (the canvas's sticky-note title input +
 * textarea, the chat box, dialog fields such as the Composio API-key input,
 * etc.) so the shortcuts NEVER clobber text entry — including the Ctrl/Cmd
 * combos: native copy/cut/paste/duplicate always win while an editable
 * element has focus (previously Ctrl/Cmd+V was intercepted with
 * preventDefault(), which blocked pasting text into ANY field in the app).
 * Node shortcuts only fire when the canvas/page itself has focus — the same
 * rule the other global canvas handler (CanvasFeatureShortcuts) uses.
 */
function CanvasKeyboardShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      /*
       * Typing in an input/textarea/contentEditable? Then ALL of these
       * shortcuts — including the Ctrl/Cmd combos — are ceded to normal
       * text editing. (The old modifier exception let Ctrl/Cmd+V fall
       * through to the node-paste branch below, whose preventDefault()
       * blocked pasting text into ANY field in the app — e.g. the
       * Composio API-key input in the Export-to-GitHub dialog.)
       */
      const ae = document.activeElement;
      const inEditable =
        ae &&
        (ae.tagName === 'INPUT' ||
          ae.tagName === 'TEXTAREA' ||
          (ae as HTMLElement).isContentEditable);

      if (inEditable) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      /*
       * Undo: Ctrl/Cmd+Z · Redo: Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y.
       * Dispatches the SAME canvas command the More-menu's Undo / Redo items
       * fire, so both entry points share the combined content-history →
       * view-history undo path. Text fields are already excluded above, so
       * native text undo inside inputs/textareas always wins.
       */
      if (mod && key === 'z' && !e.altKey) {
        e.preventDefault();
        workbenchStore.dispatchCanvasCommand(e.shiftKey ? 'redo' : 'undo');

        return;
      }

      if (mod && key === 'y' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        workbenchStore.dispatchCanvasCommand('redo');

        return;
      }

      // Copy: Ctrl/Cmd+C
      if (mod && key === 'c' && !e.shiftKey && !e.altKey) {
        const ids = selectedCanvasIds.get();

        if (ids.length > 0) {
          e.preventDefault();
          copySelectedCanvasNodes();
          toast.success(`Copied ${ids.length} node${ids.length === 1 ? '' : 's'}`);
        }

        return;
      }

      // Cut: Ctrl/Cmd+X
      if (mod && key === 'x' && !e.shiftKey && !e.altKey) {
        const ids = selectedCanvasIds.get();

        if (ids.length > 0) {
          e.preventDefault();
          cutSelectedCanvasNodes();
          toast.success(`Cut ${ids.length} node${ids.length === 1 ? '' : 's'}`);
        }

        return;
      }

      // Paste: Ctrl/Cmd+V
      if (mod && key === 'v' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        pasteCanvasNodes();
        return;
      }

      // Duplicate: Ctrl/Cmd+D (prevent the browser's bookmark-this-page dialog)
      if (mod && key === 'd' && !e.shiftKey && !e.altKey) {
        const ids = selectedCanvasIds.get();

        if (ids.length > 0) {
          e.preventDefault();
          duplicateSelectedCanvasNodes();
          toast.success(`Duplicated ${ids.length} node${ids.length === 1 ? '' : 's'}`);
        }

        return;
      }

      // Delete / Backspace: remove selected nodes
      if ((key === 'delete' || key === 'backspace') && !mod && !e.shiftKey && !e.altKey) {
        const ids = selectedCanvasIds.get();

        if (ids.length > 0) {
          e.preventDefault();
          deleteSelectedCanvasNodes();
          toast.info(`Removed ${ids.length} node${ids.length === 1 ? '' : 's'}`);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return null;
}

/*
 * NodeCommentBadge (Feature #3) — an amber pill in the node's top-right corner
 * showing the UNRESOLVED comment count. Clicking it opens the
 * CommentThreadPanel for this node. Renders null when the node has no
 * comments. Subscribes to canvasNodes so the count updates live as comments
 * are added / resolved / deleted.
 */
function NodeCommentBadge({ nodeId }: { nodeId: string }) {
  const nodes = useStore(canvasNodes);
  const node = nodes.find((n) => n.id === nodeId);
  const unresolved = (node?.comments ?? []).filter((c) => !c.resolved).length;

  if (!node || unresolved === 0) {
    return null;
  }

  return (
    <button
      type="button"
      className={styles.NodeCommentBadge}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        openCommentsPanel(nodeId);
      }}
      title={`${unresolved} unresolved comment${unresolved === 1 ? '' : 's'} — click to open thread`}
      aria-label={`Open comment thread (${unresolved} unresolved)`}
    >
      <span className="i-ph:chat-circle-text" aria-hidden />
      <span className={styles.NodeCommentBadgeCount}>{unresolved}</span>
    </button>
  );
}

/*
 * NodeDelegatingBadge (Feature #4) — a pulsing "delegating…" pill on the
 * bottom edge of agent nodes that are currently delegating to a downstream
 * agent (agent → agent edge) during a run. Renders null when the agent isn't
 * delegating. Subscribes to delegatingAgentIds (set/cleared by
 * runCanvasAutomation).
 */
function NodeDelegatingBadge({ nodeId }: { nodeId: string }) {
  const delegating = useStore(delegatingAgentIds);

  if (!delegating.includes(nodeId)) {
    return null;
  }

  return (
    <div className={styles.NodeDelegatingBadge} aria-hidden>
      <span className="i-ph:arrows-clockwise" />
      delegating…
    </div>
  );
}

/*
 * GroupBreadcrumb (Feature #1) — a top-center breadcrumb bar showing the
 * current drill path (Root / Group A / Group B). Each segment is clickable to
 * drill back up to that level. Hidden at root level. Mounted INSIDE the
 * workbench motion.div so it floats above the canvas.
 */
function GroupBreadcrumb() {
  const stack = useStore(groupDrillStack);
  const nodes = useStore(canvasNodes);

  if (stack.length === 0) {
    return null;
  }

  return (
    <div className={styles.GroupBreadcrumb} role="navigation" aria-label="Group drill path">
      <button type="button" className={styles.GroupBreadcrumbSegment} onClick={() => drillToRoot()}>
        Root
      </button>
      {stack.map((gid, i) => {
        const group = nodes.find((n) => n.id === gid);
        const isCurrent = i === stack.length - 1;

        return (
          <Fragment key={gid}>
            <span className={styles.GroupBreadcrumbSep} aria-hidden>
              /
            </span>
            <button
              type="button"
              className={classNames(
                styles.GroupBreadcrumbSegment,
                isCurrent && styles.GroupBreadcrumbSegmentCurrent,
              )}
              onClick={() => {
                // Drill out until this group is the innermost (or gone).
                while (
                  groupDrillStack.get()[groupDrillStack.get().length - 1] !== gid &&
                  groupDrillStack.get().length > 0
                ) {
                  drillOutOfGroup();
                }
              }}
            >
              {group?.title ?? 'Group'}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

/*
 * CommentThreadPanel (Feature #3) — a centered overlay with the node's comment
 * thread: each comment shows author + timestamp + text with Resolve / Reopen +
 * Delete actions; a composer at the bottom adds new comments (Cmd/Ctrl+Enter
 * submits, Esc closes). Mounted as a sibling of MemoryTreePanel so the overlay
 * covers the COMPLETE canvas with a blurred backdrop.
 */
function CommentThreadPanel() {
  const panelNodeId = useStore(commentsPanelNodeId);
  const nodes = useStore(canvasNodes);
  const [draft, setDraft] = useState('');

  // Esc-to-close.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeCommentsPanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node) {
    return null;
  }

  const comments = [...(node.comments ?? [])].sort((a, b) => b.ts - a.ts);

  return (
    <div
      className={styles.AdvancedPanelOverlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          closeCommentsPanel();
        }
      }}
    >
      <div className={styles.AdvancedPanel}>
        <div className={styles.AdvancedPanelHeader}>
          <span className={styles.AdvancedPanelTitleIcon} aria-hidden>
            <span className="i-ph:chat-circle-text" />
          </span>
          <div className={styles.AdvancedPanelTitleGroup}>
            <div className={styles.AdvancedPanelTitle}>Comments — {node.title}</div>
            <div className={styles.AdvancedPanelSubtitle}>
              {comments.length} comment{comments.length === 1 ? '' : 's'} on this node
            </div>
          </div>
          <button
            type="button"
            className={styles.AdvancedPanelClose}
            onClick={() => closeCommentsPanel()}
            aria-label="Close comments"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>
        <div className={styles.AdvancedPanelBody}>
          <div className={styles.CommentThreadList}>
            {comments.length === 0 ? (
              <div className={styles.CommentThreadEmpty}>No comments yet — add the first one below.</div>
            ) : (
              comments.map((c) => (
                <div key={c.id} className={classNames(styles.CommentItem, c.resolved && styles.CommentItemResolved)}>
                  <div className={styles.CommentItemHeader}>
                    <span className={styles.CommentAuthor}>{c.author}</span>
                    <span className={styles.CommentMeta}>{new Date(c.ts).toLocaleString()}</span>
                    <div className={styles.CommentActions}>
                      <button
                        type="button"
                        className={styles.CommentAction}
                        onClick={() => toggleCommentResolved(node.id, c.id)}
                      >
                        {c.resolved ? 'Reopen' : 'Resolve'}
                      </button>
                      <button
                        type="button"
                        className={styles.CommentAction}
                        onClick={() => deleteNodeComment(node.id, c.id)}
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                  <div className={styles.CommentText}>{c.text}</div>
                </div>
              ))
            )}
          </div>
          <div className={styles.CommentComposer}>
            <input
              className={styles.CommentInput}
              value={draft}
              placeholder="Write a comment… (⌘/Ctrl+Enter to post)"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && draft.trim()) {
                  addNodeComment(node.id, draft.trim());
                  setDraft('');
                }
              }}
            />
            <button
              type="button"
              className={styles.CommentSend}
              disabled={!draft.trim()}
              onClick={() => {
                if (draft.trim()) {
                  addNodeComment(node.id, draft.trim());
                  setDraft('');
                }
              }}
            >
              Post
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/*
 * KnowledgeBasePanel (Feature #7) — a centered overlay for managing a knowledge
 * node's documents: upload .txt/.md/.json/.csv files, paste text with a name,
 * a live FTS search box that PREVIEWS what the agent will retrieve for a query
 * (top-3 chunks with relevance scores), and the document list with sizes +
 * remove buttons.
 */
function KnowledgeBasePanel() {
  const panelNodeId = useStore(knowledgePanelNodeId);
  const nodes = useStore(canvasNodes);
  const [query, setQuery] = useState('');
  const [pasteName, setPasteName] = useState('');
  const [pasteText, setPasteText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Esc-to-close.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeKnowledgePanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node) {
    return null;
  }

  const docs = node.documents ?? [];
  const results = query.trim() ? searchKnowledgeBase(node.id, query, 3) : [];

  return (
    <div
      className={styles.AdvancedPanelOverlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          closeKnowledgePanel();
        }
      }}
    >
      <div className={styles.AdvancedPanel}>
        <div className={styles.AdvancedPanelHeader}>
          <span className={styles.AdvancedPanelTitleIcon} aria-hidden>
            <span className="i-ph:books" />
          </span>
          <div className={styles.AdvancedPanelTitleGroup}>
            <div className={styles.AdvancedPanelTitle}>Knowledge Base — {node.title}</div>
            <div className={styles.AdvancedPanelSubtitle}>
              {docs.length} document{docs.length === 1 ? '' : 's'} indexed — the agent retrieves the top chunks for
              each message
            </div>
          </div>
          <button
            type="button"
            className={styles.AdvancedPanelClose}
            onClick={() => closeKnowledgePanel()}
            aria-label="Close knowledge base"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>
        <div className={styles.AdvancedPanelBody}>
          {/* Live FTS search — previews exactly what the agent retrieves. */}
          <div className={styles.KbSearchBox}>
            <input
              className={styles.KbInput}
              value={query}
              placeholder="Search the knowledge base… (previews the agent's retrieval)"
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {query.trim() && (
            <div className={styles.KbChunkPreview}>
              {results.length === 0 ? (
                <div className={styles.CommentThreadEmpty}>No matching chunks for this query.</div>
              ) : (
                results.map((r, i) => (
                  <div key={i} className={styles.CommentItem}>
                    <div className={styles.CommentItemHeader}>
                      <span className={styles.CommentAuthor}>{r.docName}</span>
                      <span className={styles.KbScore}>relevance {r.score}</span>
                    </div>
                    <div className={styles.CommentText}>{r.preview}…</div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* Upload + paste forms. */}
          <div className={styles.KbUploadRow}>
            <button type="button" className={styles.KbButton} onClick={() => fileInputRef.current?.click()}>
              <span className="i-ph:upload-simple" /> Upload file
            </button>
            <span className={styles.KbHint}>.txt / .md / .json / .csv</span>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.json,.csv,text/plain,text/markdown,application/json,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];

                if (!file) {
                  return;
                }

                const reader = new FileReader();
                reader.onload = () => {
                  addKnowledgeDocument(node.id, { name: file.name, text: String(reader.result ?? '') });
                  toast.success(`Indexed “${file.name}”`);
                };
                reader.readAsText(file);
                e.target.value = '';
              }}
            />
          </div>
          <div className={styles.McpForm}>
            <div className={styles.McpField}>
              <label className={styles.McpLabel} htmlFor="kb-paste-name">
                Paste a document
              </label>
              <input
                id="kb-paste-name"
                className={styles.KbInput}
                value={pasteName}
                placeholder="Document name (e.g. product-faq)"
                onChange={(e) => setPasteName(e.target.value)}
              />
              <textarea
                className={styles.NodePropertiesTextarea}
                value={pasteText}
                placeholder="Paste the document text here…"
                rows={4}
                onChange={(e) => setPasteText(e.target.value)}
              />
              <button
                type="button"
                className={styles.McpSaveButton}
                disabled={!pasteName.trim() || !pasteText.trim()}
                onClick={() => {
                  addKnowledgeDocument(node.id, { name: pasteName.trim(), text: pasteText });
                  setPasteName('');
                  setPasteText('');
                  toast.success(`Indexed “${pasteName.trim()}”`);
                }}
              >
                Index document
              </button>
            </div>
          </div>

          {/* Document list. */}
          <div className={styles.KbDocList}>
            {docs.length === 0 ? (
              <div className={styles.CommentThreadEmpty}>No documents yet — upload or paste one above.</div>
            ) : (
              docs.map((d) => (
                <div key={d.name} className={styles.KbItem}>
                  <span className={styles.KbName}>
                    {d.name} <span className={styles.KbMeta}>{d.text.length.toLocaleString()} chars</span>
                  </span>
                  <button
                    type="button"
                    className={styles.KbRemove}
                    onClick={() => removeKnowledgeDocument(node.id, d.name)}
                    aria-label={`Remove ${d.name}`}
                  >
                    <span className="i-ph:trash" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/*
 * McpConfigPanel (Feature #6) — a centered overlay for configuring an MCP
 * node's server: URL input, transport select (http / stdio), comma-separated
 * tools input + Save button. Reads the existing config when the panel opens.
 */
function McpConfigPanel() {
  const panelNodeId = useStore(mcpPanelNodeId);
  const nodes = useStore(canvasNodes);

  // Form state, re-seeded whenever the panel opens for a (different) node.
  const [serverUrl, setServerUrl] = useState('');
  const [transport, setTransport] = useState('http');
  const [tools, setTools] = useState('');

  useEffect(() => {
    if (!panelNodeId) {
      return;
    }

    const node = canvasNodes.get().find((n) => n.id === panelNodeId);

    if (node) {
      const cfg = getMcpServerConfig(node);
      setServerUrl(cfg.serverUrl);
      setTransport(cfg.transport);
      setTools(cfg.tools);
    }
  }, [panelNodeId]);

  // Esc-to-close.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMcpPanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node) {
    return null;
  }

  return (
    <div
      className={styles.AdvancedPanelOverlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          closeMcpPanel();
        }
      }}
    >
      <div className={styles.AdvancedPanel}>
        <div className={styles.AdvancedPanelHeader}>
          <span className={styles.AdvancedPanelTitleIcon} aria-hidden>
            <span className="i-ph:plugs" />
          </span>
          <div className={styles.AdvancedPanelTitleGroup}>
            <div className={styles.AdvancedPanelTitle}>MCP Server — {node.title}</div>
            <div className={styles.AdvancedPanelSubtitle}>
              Configure the Model Context Protocol server this node connects to
            </div>
          </div>
          <button
            type="button"
            className={styles.AdvancedPanelClose}
            onClick={() => closeMcpPanel()}
            aria-label="Close MCP config"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>
        <div className={styles.AdvancedPanelBody}>
          <div className={styles.McpForm}>
            <div className={styles.McpField}>
              <label className={styles.McpLabel} htmlFor="mcp-url">
                Server URL
              </label>
              <input
                id="mcp-url"
                className={styles.KbInput}
                value={serverUrl}
                placeholder="https://mcp.example.com/sse"
                onChange={(e) => setServerUrl(e.target.value)}
              />
            </div>
            <div className={styles.McpField}>
              <label className={styles.McpLabel} htmlFor="mcp-transport">
                Transport
              </label>
              <select
                id="mcp-transport"
                className={styles.KbInput}
                value={transport}
                onChange={(e) => setTransport(e.target.value)}
              >
                <option value="http">http</option>
                <option value="stdio">stdio</option>
              </select>
            </div>
            <div className={styles.McpField}>
              <label className={styles.McpLabel} htmlFor="mcp-tools">
                Tools (comma-separated)
              </label>
              <input
                id="mcp-tools"
                className={styles.KbInput}
                value={tools}
                placeholder="search, fetch, summarize"
                onChange={(e) => setTools(e.target.value)}
              />
              <span className={styles.McpHint}>The agent acknowledges these tools in its system prompt.</span>
            </div>
            <button
              type="button"
              className={styles.McpSaveButton}
              onClick={() => {
                setMcpServerConfig(node.id, { serverUrl: serverUrl.trim(), transport, tools: tools.trim() });
                toast.success('MCP server configuration saved');
                closeMcpPanel();
              }}
            >
              Save configuration
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/*
 * TriggerNodeBody — the inner visual of a trigger/agent node card, shared
 * between the placed node (CanvasNodeItem) and the drop preview so both render
 * the exact same distinctive design.
 *
 * Design: a single-colour DARK rounded card. The whole card is one solid dark
 * background with a single uniform border colour (no two-tone split). The icon
 * is centred inside the card body. The title text sits OUTSIDE the card, below
 * it, so the card itself is a pure icon "chip" and the label is a separate
 * caption beneath. A circular output port sits centred on the right edge.
 *
 * The `kind` prop controls ONE thing: whether the red lightning-bolt badge
 * straddles the left edge. Only 'trigger' nodes get the bolt (the bolt means
 * "instant trigger"); 'agent' nodes skip it but otherwise share the exact same
 * dark square + outline + port + caption layout, so agents have the same height
 * and outline as triggers.
 *
 * Purely presentational — no pointer handlers. The parent wraps it (placed
 * nodes get drag handlers + a delete button; the preview gets a dashed ring).
 */
function TriggerNodeBody({
  kind,
  icon,
  title,
  nodeId,
}: {
  /** 'trigger' | 'agent' | 'input' — input nodes share the trigger chrome (Task 6). */
  kind: 'trigger' | 'agent' | 'input';
  icon: string;
  title: string;
  /**
   * The placed canvas-node id — passed through to OutputPort so it can call
   * startConnection(nodeId, ...) on pointerdown. Required when this body
   * represents a PLACED node (CanvasNodeItem); omitted (undefined) for the
   * drop preview, which renders the port decoratively (no pointer handlers).
   */
  nodeId?: string;
}) {
  return (
    <>
      {/* Red "instant trigger" bolt badge — on TRIGGER nodes and on INPUT
           nodes (which share the full trigger chrome per the user's "make all
           input nodes look like the trigger nodes" request). Agent nodes
           share the card chrome but don't carry the trigger badge. */}
      {(kind === 'trigger' || kind === 'input') && (
        <span className={styles.TriggerBolt} aria-hidden>
          <span className="i-ph:lightning-fill" />
        </span>
      )}

      {/* Dark icon-only card body — single colour, single border. */}
      <div className={styles.TriggerIconArea}>
        <span className={icon} />
      </div>

      {/*
        * Output connector port, centred on the card's right edge. On a PLACED
        * node (nodeId provided) this is the interactive OutputPort — press +
        * drag to start a connection. On the drop preview (no nodeId) it renders
        * as a plain decorative span (no pointer handlers, so the preview never
        * starts a connection drag).
        */}
      {nodeId ? (
        <OutputPort nodeId={nodeId} />
      ) : (
        <span className={styles.TriggerPort} aria-hidden />
      )}

      {/* Title caption — OUTSIDE the card, below it. */}
      <div className={styles.TriggerTitle}>{title}</div>
    </>
  );
}

/*
 * AgentNodeBody — the inner visual of an AGENT node card. DISTINCT from the
 * trigger body: instead of a centred icon chip with a caption below, the agent
 * card is a HORIZONTAL layout — icon on the LEFT, a two-line text block on the
 * RIGHT (main label "AI Agent" + subtitle "tool agent"). The text lives INSIDE
 * the card (not below it as a caption).
 *
 * Shares with the trigger: the same dark #171717 body, the same permanent
 * accent outline, and the output connector port on the right edge. Does NOT
 * carry the red lightning-bolt badge (that's trigger-only).
 *
 * The output port is INTERACTIVE when placed (nodeId provided) — press + drag
 * to start a connection to another node (agent → agent or agent → utility).
 * The drop preview (no nodeId) renders the port decoratively.
 */
function AgentNodeBody({
  icon,
  nodeId,
  mainLabel,
  subLabel,
}: {
  icon: string;
  nodeId?: string;
  /**
   * Optional override for the card's primary label. Defaults to "AI Agent" so
   * the Autonomous Agent card keeps its established appearance. Agent-section
   * nodes that represent a distinct concept (e.g. the LLM node) pass their own
   * label so each agent-variant card reads as its own thing.
   */
  mainLabel?: string;
  /** Optional subtitle override (defaults to "tool agent"). */
  subLabel?: string;
}) {
  return (
    <>
      {/* Light vertical bar straddling the LEFT edge, vertically centred —
           the agent node's left-side accent marker (analogous to the trigger's
           red bolt, but a light vertical rectangle instead of a red circle).
           Positioned absolutely relative to the .CanvasNodeAgent wrapper, so it
           sits half-inside / half-outside the card's left edge. */}
      <span className={styles.AgentLeftBar} aria-hidden />

      {/* Horizontal body: icon on the left, text block on the right.

           NOTE: the agent node no longer renders a circular input-port dot on
           its left edge — only the AgentLeftBar vertical accent remains. The
           connection drop target is still the WHOLE card (the
           ConnectionDragController hit-tests via [data-canvas-node-id], not via
           any port element), and the edge's landing point is still the left
           edge midpoint (computed from the node's {x, y} in getInputPortPosition),
           so removing the dot does not affect connection behaviour — the
           arrowhead still lands flush against the card's left edge. */}
      <div className={styles.AgentBody}>
        <div className={styles.AgentIconArea}>
          <NodeIcon icon={icon} />
        </div>
        <div className={styles.AgentTextBlock}>
          <span className={styles.AgentMainLabel}>{mainLabel?.trim() ? mainLabel : 'AI Agent'}</span>
          <span className={styles.AgentSubLabel}>{subLabel ?? 'tool agent'}</span>
        </div>
      </div>

      {/*
        * Output connector port, centred on the card's right edge. On a PLACED
        * agent node (nodeId provided) this is the INTERACTIVE OutputPort —
        * press + drag to start a connection to another node (an agent's output
        * can wire into another agent or a utility/action node, just like the
        * trigger's output port). On the drop preview (no nodeId) it renders as
        * a plain decorative span (no pointer handlers, so the preview never
        * starts a connection drag). Same conditional pattern the trigger node
        * uses for its output port.
        */}
      {nodeId ? (
        <OutputPort nodeId={nodeId} />
      ) : (
        <span className={styles.TriggerPort} aria-hidden />
      )}

      {/*
        * Three decorative diamonds straddling the card's BOTTOM edge: ONE on
        * the left side, TWO on the right side. Mirrors the AgentLeftBar
        * treatment (light fill + dark ring) so they read as accent markers
        * against the dark card body. Each diamond is a small square rotated
        * 45°, positioned absolutely relative to the .CanvasNodeAgent wrapper
        * so it sits half-inside / half-outside the card's bottom edge.
        */}
      <div className={styles.AgentBottomDiamonds}>
        <span className={classNames(styles.AgentDiamond, styles.AgentDiamondLeft)} aria-hidden />
        <span className={classNames(styles.AgentDiamond, styles.AgentDiamondRightOuter)} aria-hidden />
        <span className={classNames(styles.AgentDiamond, styles.AgentDiamondRightInner)} aria-hidden />
        {/*
          * The tail line + plus-square hanging off the THIRD (rightmost) diamond.
          * On a PLACED agent (nodeId provided), the plus-square is an
          * INTERACTIVE output port — press + drag from it to start a connection
          * to another node (same behaviour as the right-edge OutputPort). On the
          * drop preview (no nodeId), it renders as a plain decorative span.
          * This makes the agent's bottom "+" connector fully workable: the user
          * can wire nodes to/from it like every other port.
          */}
        <span className={styles.AgentDiamondTail} aria-hidden />
        {nodeId ? (
          <span
            className={classNames(styles.AgentPlusSquare, styles.AgentPlusSquareInteractive)}
            onPointerDown={(e) => {
              // Same logic as OutputPort's onPointerDown: stop the node drag,
              // read the port's screen position, convert to canvas space, +
              // start a connection drag.
              e.stopPropagation();
              const surface = canvasSurfaceEl.get();
              const { panX, panY, zoom } = canvasTransform.get();

              if (!surface) {
                return;
              }

              const portRect = e.currentTarget.getBoundingClientRect();
              const canvasRect = surface.getBoundingClientRect();
              const portScreenX = portRect.left + portRect.width / 2;
              const portScreenY = portRect.top + portRect.height / 2;
              const canvasX = (portScreenX - canvasRect.left - panX) / zoom;
              const canvasY = (portScreenY - canvasRect.top - panY) / zoom;
              startConnection(nodeId, canvasX, canvasY, 'bottom');
            }}
            data-port-role="output"
            aria-label="Agent bottom port — drag to connect"
            title="Drag to connect"
          >
            <span className="i-ph:plus" />
          </span>
        ) : (
          <span className={styles.AgentPlusSquare} aria-hidden>
            <span className="i-ph:plus" />
          </span>
        )}
      </div>
    </>
  );
}

/*
 * MemoryNodeBody — the inner visual of a MEMORY node card. DISTINCT from both
 * the trigger and the agent: the card is a perfect CIRCLE (border-radius:50%
 * on a 64×64 box) with the memory/storage icon dead-centre. Shares with the
 * trigger: the dark #171717 body, the permanent accent outline, and the title
 * caption rendered OUTSIDE / below the card. DISTINCT port placement: the
 * output connector sits on the circle's TOP edge (not the right edge like
 * trigger/agent), so a memory node placed below an agent connects UPWARD into
 * the agent's bottom-left diamond. Does NOT carry the red bolt (that's
 * trigger-only) and is NOT a connection drop target (only agents are).
 *
 * Purely presentational — the output port's pointer handler is the only
 * interactive piece, and only when `nodeId` is provided (placed node). On the
 * drop preview (no nodeId) the port renders as a plain decorative span.
 */
function MemoryNodeBody({
  icon,
  title,
  nodeId,
  showMemoryStats,
}: {
  icon: string;
  title: string;
  nodeId?: string;
  /** Memory nodes only — live count badge + capacity ring + activity chip. */
  showMemoryStats?: boolean;
}) {
  const counts = useStore(memoryNodeCounts);
  const activity = useStore(memoryActivity);

  const count = nodeId ? (counts[nodeId] ?? 0) : 0;
  const act = nodeId ? activity[nodeId] : undefined;

  // Capacity ring: circumference of r=30 → 2π·30 ≈ 188.5.
  const capFrac = Math.min(1, count / 200);

  return (
    <>
      {/* Circular dark icon-only card body — the memory icon sits dead-centre. */}
      <div className={styles.MemoryIconArea}>
        <span className={icon} />

        {/* Capacity ring — how full this node's brain is (accent arc). */}
        {showMemoryStats && count > 0 && (
          <svg className={styles.MemoryNodeRing} viewBox="0 0 64 64" aria-hidden>
            <circle cx="32" cy="32" r="30" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="2.5" />
            <circle
              cx="32"
              cy="32"
              r="30"
              fill="none"
              stroke="rgba(var(--scheme-accent-rgb),0.95)"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray={`${(capFrac * 188.5).toFixed(1)} 188.5`}
              transform="rotate(-90 32 32)"
            />
          </svg>
        )}
      </div>

      {/* Live memory count badge (bottom-right of the circle). */}
      {showMemoryStats && count > 0 && (
        <div className={styles.MemoryNodeBadge} title={`${count} memor${count === 1 ? 'y' : 'ies'} stored`}>
          <span className="i-ph:brain text-[9px]" aria-hidden />
          {count}
        </div>
      )}

      {/* Reading / writing activity chip (fires during automation runs). */}
      {showMemoryStats && act && (
        <div className={styles.MemoryNodeActivityChip} data-act={act}>
          {act === 'reading' ? (
            <span className="i-ph:book-open text-[9px]" aria-hidden />
          ) : (
            <span className="i-ph:pencil-simple text-[9px]" aria-hidden />
          )}
          {act}…
        </div>
      )}

      {/*
        * Output connector port, centred on the circle's TOP edge (the topmost
        * point of the 64px circle). The SCSS (.CanvasNodeMemory .TriggerPort)
        * repositions the port from the default right edge to the top, so a
        * memory node placed BELOW an agent connects upward into the agent's
        * bottom-left diamond. On a PLACED node (nodeId provided) this is the
        * interactive OutputPort — press + drag to start a connection. On the
        * drop preview (no nodeId) it renders as a plain decorative span.
        */}
      {nodeId ? <OutputPort nodeId={nodeId} /> : <span className={styles.TriggerPort} aria-hidden />}

      {/* Title caption — OUTSIDE the circle, below it. */}
      <div className={styles.TriggerTitle}>{title}</div>
    </>
  );
}

/*
 * StickyNodeBody — the inner visual of a STICKY NOTE node card. DISTINCT from
 * every other kind: sharp corners (border-radius:0), warm yellow paper colour,
 * dark ink text, and a fully-editable textarea that fills the card body. A
 * small triangular "dog-ear" fold sits in the bottom-right corner as a visual
 * affordance; the resize handle overlays the bottom-right edge so the user can
 * drag it to grow / shrink the note. The header strip across the top carries
 * the note's title (defaulting to "Sticky Note") in a slightly darker band so
 * the user can tell notes apart when several are on the canvas.
 *
 * Props:
 *   - title: rendered in the header strip (not editable today — the body text
 *     is the editable surface). Distinct notes can share the same title.
 *   - width / height: passed through so the textarea + header strip can size
 *     themselves to the card's actual dimensions (the parent motion.div sets
 *     these on its style; the body just fills 100% / 100%).
 *   - nodeId: when provided, the textarea is live and writes back to the store
 *     on every keystroke. When omitted (drop preview), the textarea is
 *     rendered read-only + dimmed so the preview reads as a placeholder.
 *   - initialText: the text payload to seed the textarea with (read from the
 *     placed node's `text` field). Only meaningful when nodeId is set.
 */
function StickyNodeBody({
  title,
  nodeId,
  initialText,
  color,
}: {
  title: string;
  nodeId?: string;
  initialText?: string;
  color?: string;
}) {
  /*
   * Local mirror of the text payload so the textarea stays responsive to
   * typing without round-tripping through the store on every keystroke (the
   * store update fires too, but React batches + the textarea's own state keeps
   * input latency at zero). On store-driven re-renders (e.g. canvas pan) the
   * useEffect syncs local state back to the persisted value when the store
   * value changes from the outside (undo, etc.) — but only when it actually
   * differs, to avoid clobbering the user's in-progress typing.
   */
  const [text, setText] = useState(initialText ?? '');

  /*
   * Local mirror of the editable header title — same pattern as `text` above.
   * Kept in local state so typing is lag-free; commits to the store on each
   * change so the new title survives canvas pan/zoom + parent re-renders.
   */
  const [titleText, setTitleText] = useState(title);

  useEffect(() => {
    if (nodeId && initialText !== undefined && initialText !== text) {
      setText(initialText);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialText, nodeId]);

  useEffect(() => {
    setTitleText(title);
  }, [title]);

  // Resolve the active colour palette once per render (cheap).
  const palette = getStickyColor(color);

  /*
   * Stop pointer-down bubbling into the parent CanvasNodeItem drag handler.
   *
   * The HEADER itself intentionally does NOT stop propagation — pressing on the
   * header bubbles up to CanvasNodeItem.onPointerDown, which starts a node
   * drag so the whole sticky note can be MOVED around the canvas like every
   * other node kind. Only the interactive children of the header (the title
   * input and the colour circles) stop propagation, so interacting with them
   * never kicks off a drag. The textarea also stops propagation so clicking in
   * to type / select text doesn't pan the canvas.
   */
  const stop = (e: React.PointerEvent | React.MouseEvent | React.KeyboardEvent) => e.stopPropagation();

  return (
    <>
      {/*
        * Header strip — DRAG HANDLE for the whole note (does not stop
        * propagation, so pressing + dragging here moves the note). Carries the
        * editable title on the LEFT and the colour picker circles on the RIGHT.
        * The header's background is tinted by the active palette via inline
        * style so changing colour re-tints the strip instantly.
        */}
      <div
        className={styles.StickyHeader}
        style={{ backgroundColor: palette.header, borderBottomColor: palette.border }}
      >
        <span className={styles.StickyHeaderIcon} aria-hidden style={{ color: palette.border }}>
          <span className="i-ph:note" />
        </span>
        {/*
          * Editable title (left side of the header). An inline text input that
          * looks like a label but becomes editable on focus. pointer-down is
          * stopped so clicking into the input to edit never starts a drag.
          */}
        <input
          className={styles.StickyHeaderTitle}
          value={titleText}
          placeholder="Sticky Note"
          spellCheck={false}
          readOnly={!nodeId}
          onPointerDown={stop}
          onPointerMove={stop}
          onKeyDown={stop}
          onChange={(e) => {
            setTitleText(e.target.value);

            if (nodeId) {
              setCanvasNodeTitle(nodeId, e.target.value);
            }
          }}
          aria-label="Sticky note title"
        />
        {/*
          * Colour picker circles (right side of the header). One button per
          * palette entry; clicking sets the note's colour via setCanvasNodeColor.
          * The active colour gets a darker ring so the user can see which colour
          * is selected. pointer-down is stopped so clicking a circle never
          * starts a drag.
          */}
        <div className={styles.StickyColorPicker} onPointerDown={stop} onPointerMove={stop} role="group" aria-label="Sticky note colour">
          {STICKY_COLORS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={classNames(
                styles.StickyColorDot,
                c.key === palette.key ? styles.StickyColorDotActive : null,
              )}
              style={{ backgroundColor: c.paper, borderColor: c.border }}
              onPointerDown={stop}
              onClick={(e) => {
                e.stopPropagation();

                if (nodeId) {
                  setCanvasNodeColor(nodeId, c.key);
                }
              }}
              title={c.label}
              aria-label={`Set colour to ${c.label}`}
              aria-pressed={c.key === palette.key}
            />
          ))}
        </div>
      </div>
      <textarea
        className={styles.StickyTextarea}
        value={text}
        placeholder="Type your note…"
        spellCheck={false}
        readOnly={!nodeId}
        onPointerDown={stop}
        onPointerMove={stop}
        onKeyDown={stop}
        onChange={(e) => {
          setText(e.target.value);

          if (nodeId) {
            setCanvasNodeText(nodeId, e.target.value);
          }
        }}
      />
      {/*
        * Decorative dog-ear fold in the bottom-right corner — a small darker
        * triangle that gives the note its classic "sticky" silhouette. Tinted
        * by the active palette's border shade so it matches the chosen colour.
        * Sits UNDER the resize handle (lower z-index) so the handle is always
        * grabbable. aria-hidden + pointer-events:none so it never intercepts
        * interaction.
        */}
      <span className={styles.StickyDogEar} aria-hidden style={{ borderBottomColor: palette.border }} />
    </>
  );
}

/*
 * DragNodeCard — renders the REAL node card (the exact UI that lands on the
 * canvas when a library→canvas drag is released) from a library step's data.
 * Used in TWO places that together give the drag a single faithful preview:
 *
 *   1. DragGhost — the floating card that follows the cursor while the drag
 *      is outside the canvas.
 *   2. CanvasNodesLayer's live drop preview — the same card rendered INSIDE
 *      the transformed layer at the exact canvas coordinates where releasing
 *      the pointer will place the node (plus the .CanvasNodeDropLive class,
 *      which only turns interaction off + adds an accent halo).
 *
 * It intentionally reuses the PLACED node's own classes (.CanvasNode + the
 * kind variant) and the same body components as CanvasNodeItem, so what the
 * user drags is pixel-identical to what gets dropped. All ports render
 * decoratively (no nodeId is passed to the bodies, so no connection drags can
 * start), and the spinner/badges/resize-handle are omitted. Sticky notes use
 * the default yellow palette + the step's initial dimensions so the preview
 * matches the note that addCanvasNode creates.
 */
function DragNodeCard({
  step,
  className,
  style,
}: {
  step: DraggableNodeData;
  className?: string;
  style?: React.CSSProperties;
}) {
  const kind = (step.kind ?? 'action') as CanvasNodeKind;

  // Same variant mapping as CanvasNodeItem so the dragged card renders with
  // the exact kind silhouette the placed node will have.
  const variantClass =
    kind === 'trigger' || kind === 'input'
      ? styles.CanvasNodeTrigger
      : kind === 'agent'
        ? styles.CanvasNodeAgent
        : kind === 'memory'
          ? styles.CanvasNodeMemory
          : kind === 'llm'
            ? styles.CanvasNodeLlm
            : kind === 'aitool'
              ? styles.CanvasNodeAiTool
              : kind === 'sticky'
                ? styles.CanvasNodeSticky
                : styles.CanvasNodeAction;

  const stickyPalette = kind === 'sticky' ? getStickyColor(STICKY_DEFAULT_COLOR) : null;

  const cardStyle: React.CSSProperties =
    kind === 'sticky' && stickyPalette
      ? {
          width: step.width ?? STICKY_DEFAULT_WIDTH,
          height: step.height ?? STICKY_DEFAULT_HEIGHT,
          backgroundColor: stickyPalette.paper,
          borderColor: stickyPalette.border,
          color: stickyPalette.ink,
          ...style,
        }
      : (style ?? {});

  return (
    <div className={classNames(styles.CanvasNode, variantClass, className)} style={cardStyle}>
      {kind === 'trigger' ? (
        <TriggerNodeBody kind="trigger" icon={step.icon} title={step.title} />
      ) : kind === 'input' ? (
        // INPUT nodes share the FULL trigger chrome (Task 6) — the dragged
        // preview shows that same trigger look, decorative ports only.
        <TriggerNodeBody kind="input" icon={step.icon} title={step.title} />
      ) : kind === 'agent' ? (
        <AgentNodeBody icon={step.icon} mainLabel={step.mainLabel} subLabel={step.subLabel} />
      ) : kind === 'memory' ? (
        <MemoryNodeBody icon={step.icon} title={step.title} showMemoryStats />
      ) : kind === 'llm' ? (
        <MemoryNodeBody icon={step.icon} title={step.title} />
      ) : kind === 'aitool' ? (
        <MemoryNodeBody icon={step.icon} title={step.title} />
      ) : kind === 'sticky' ? (
        <StickyNodeBody title={step.title} color={STICKY_DEFAULT_COLOR} />
      ) : (
        // Default 'action' (utility) card — same square + ports layout as the
        // placed card, but the right port is decorative (no nodeId so no
        // OutputPort drag can start from a preview).
        <>
          <InputPort />
          <div className={styles.ActionIconArea}>
            <span className={step.icon} />
          </div>
          <div className={styles.ActionTitle}>{step.title}</div>
          <span className={styles.TriggerPort} aria-hidden />
        </>
      )}
    </div>
  );
}

/*
 * CanvasNodesLayer — the transformed container that holds every node placed on
 * the canvas. Translated by pan and scaled by zoom (origin 0 0) so the nodes
 * stay glued to the dot-grid as the canvas is panned/zoomed.
 *
 * The layer itself has `pointer-events: none` so clicks on empty canvas pass
 * through to the background (for panning); each node re-enables
 * `pointer-events: auto` so it can be grabbed and moved.
 */
function CanvasNodesLayer({
  pan,
  zoom,
  dropPreview,
}: {
  pan: { x: number; y: number };
  zoom: number;
  dropPreview: {
    x: number;
    y: number;
    step: DraggableNodeData;
  } | null;
}) {
  /*
   * The canvas respects the current GROUP DRILL context: only the nodes
   * visible at the current level render (Feature #1 — sub-flow grouping).
   * We SUBSCRIBE to both canvasNodes + groupDrillStack so the layer
   * re-renders whenever a node moves / a node is added / removed / the drill
   * level changes, then compute the visible set through the store helper.
   */
  useStore(canvasNodes);
  useStore(groupDrillStack);
  const nodes = getVisibleNodes();

  return (
    <div
      className={styles.CanvasNodesLayer}
      style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
    >
      {/*
        * Edges render BEHIND the nodes (drawn first, lower z-order) so the
        * curve endpoints visually tuck under the port circles rather than
        * crossing over them. Lives inside the transformed layer so paths in
        * canvas space stay glued to the nodes during pan/zoom.
        */}
      <CanvasEdgesLayer />
      <AnimatePresence>
        {nodes.map((node) => (
          <CanvasNodeItem key={node.id} node={node} zoom={zoom} />
        ))}
      </AnimatePresence>
      {dropPreview && (
        /*
         * LIVE drop preview — the REAL node card (DragNodeCard: the placed
         * node's own .CanvasNode classes + body components) rendered at the
         * exact canvas coordinates where releasing the pointer will place
         * the node. .CanvasNodeDropLive only neutralizes interaction and
         * adds a soft accent halo — everything else about the card looks
         * exactly like the node that is about to land, which replaces the
         * old dashed placeholder ghost.
         */
        <DragNodeCard
          step={dropPreview.step}
          className={styles.CanvasNodeDropLive}
          style={{ left: dropPreview.x, top: dropPreview.y }}
        />
      )}
    </div>
  );
}

/*
 * CanvasNodeItem — a single node instance on the canvas. Draggable: pointerdown
 * captures the pointer to this node, then pointermove translates the screen
 * delta into canvas space (dividing by zoom) and updates the node's position.
 *
 * `stopPropagation` on pointerdown prevents the canvas background from starting
 * a pan. A small × button in the corner removes the node; its pointerdown is
 * also stopped so it never initiates a drag.
 */
function CanvasNodeItem({ node, zoom }: { node: CanvasNode; zoom: number }) {
  const draggingRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0, nx: 0, ny: 0 });

  /*
   * Selection subscription — re-renders this node card when its membership in
   * the selection set changes, so the selection ring (CanvasNodeSelected
   * class) appears/disappears instantly on Shift+click. Subscribing per-node
   * (rather than in the layer) keeps the per-frame cost minimal: only the
   * nodes whose selection state actually changed re-render.
   */
  const selectedIds = useStore(selectedCanvasIds);
  const isSelected = selectedIds.includes(node.id);

  /*
   * Running subscription — re-renders this node when it enters/leaves the
   * running set (during a Run-button automation walk). While in the set, the
   * node gets a CanvasNodeRunning class that pulses it (an animated accent
   * ring + a bright fill wash) so the user can SEE the automation flowing
   * through the graph in execution order.
   */
  const runningIds = useStore(runningCanvasNodeIds);
  const isRunningNode = runningIds.includes(node.id);

  /*
   * Resize state — only used by 'sticky' nodes (the only resizable kind).
   * resizingRef gates pointermove so a resize drag doesn't also trigger a node
   * move; resizeStartRef holds the pointer's initial screen position + the
   * node's initial canvas-space width/height so the delta computation has a
   * stable baseline to subtract from.
   */
  const resizingRef = useRef(false);
  const resizeStartRef = useRef({ px: 0, py: 0, w: 0, h: 0 });
  /*
   * Multi-selection drag baseline — lazily captured on the first pointermove
   * of a drag when this node is part of a multi-selection. Maps each selected
   * node id → its pre-drag {x, y}. Null when no multi-drag is in progress.
   * Cleared on pointerup so the next drag snapshots fresh positions.
   */
  const multiSelStartRef = useRef<Map<string, { x: number; y: number }> | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();

    /*
     * SELECTION on pointerdown (before dragging).
     *   - Shift+click → TOGGLE this node in the selection (multi-select).
     *     Does NOT start a drag (the user is curating a selection set, not
     *     moving the node). Return early so the move handler stays dormant.
     *   - Plain click (no Shift) → if this node isn't already the sole
     *     selection, make it so (replaces any multi-selection with just this
     *     node). If it IS already the sole selection, leave the selection
     *     alone (so the user can drag a multi-selection by grabbing any one of
     *     them without collapsing the selection first). Then fall through to
     *     start the drag.
     */
    if (e.shiftKey) {
      toggleCanvasNodeSelection(node.id);
      draggingRef.current = false;
      return;
    }

    const cur = selectedCanvasIds.get();

    if (!cur.includes(node.id)) {
      // Not selected → make it the sole selection.
      selectCanvasNode(node.id);
    } else if (cur.length > 1) {
      // Already selected alongside others → keep the multi-selection so the
      // drag moves ALL selected nodes together. (Single-node selection stays as
      // is.)
    }

    draggingRef.current = true;
    startRef.current = { x: e.clientX, y: e.clientY, nx: node.x, ny: node.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }

    // Screen-space delta → canvas-space delta (undo zoom).
    const dx = (e.clientX - startRef.current.x) / zoom;
    const dy = (e.clientY - startRef.current.y) / zoom;

    /*
     * Multi-node drag: if this node is part of a multi-selection, move EVERY
     * selected node by the same canvas-space delta so the selection stays
     * together. Each selected node needs its OWN pre-drag baseline, so we
     * snapshot the selection's starting positions here on the first move (via
     * a ref) and reuse them for the rest of the drag. Single-node drags (no
     * selection OR this node isn't in it) just move this node alone — same as
     * before the selection feature shipped.
     */
    const sel = selectedCanvasIds.get();

    if (sel.length > 1 && sel.includes(node.id)) {
      // Lazily capture the selection's starting positions on the first move of
      // this drag (multiSelStartRef is cleared on pointerup).
      if (!multiSelStartRef.current) {
        const all = canvasNodes.get();
        multiSelStartRef.current = new Map(
          sel.map((id) => {
            const n = all.find((x) => x.id === id);
            return [id, n ? { x: n.x, y: n.y } : { x: 0, y: 0 }];
          }),
        );
      }

      for (const [id, start] of multiSelStartRef.current) {
        moveCanvasNode(id, start.x + dx, start.y + dy);
      }
    } else {
      moveCanvasNode(node.id, startRef.current.nx + dx, startRef.current.ny + dy);
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    // Clear the multi-selection drag baseline so the next drag snapshots fresh.
    multiSelStartRef.current = null;

    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  /*
   * Resize handle pointer handlers (sticky nodes only). The handle lives in
   * the bottom-right corner of the card. pointerdown stops propagation so it
   * does NOT start a node drag (the parent CanvasNodeItem's onPointerDown is
   * never reached) and captures the pointer so subsequent pointermove events
   * keep firing on the handle even when the cursor leaves it. pointermove
   * converts the screen delta into a canvas-space delta, clamps to the
   * minimum size, and pushes the new width/height into the store.
   */
  const onResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) {
      return;
    }

    e.stopPropagation();
    resizingRef.current = true;
    resizeStartRef.current = {
      px: e.clientX,
      py: e.clientY,
      w: node.width ?? STICKY_DEFAULT_WIDTH,
      h: node.height ?? STICKY_DEFAULT_HEIGHT,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizingRef.current) {
      return;
    }

    const dx = (e.clientX - resizeStartRef.current.px) / zoom;
    const dy = (e.clientY - resizeStartRef.current.py) / zoom;
    const nextW = Math.max(STICKY_MIN_WIDTH, resizeStartRef.current.w + dx);
    const nextH = Math.max(STICKY_MIN_HEIGHT, resizeStartRef.current.h + dy);
    resizeCanvasNode(node.id, nextW, nextH);
  };

  const onResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    resizingRef.current = false;

    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  /*
   * Each kind gets its OWN card silhouette + body:
   *   - 'trigger' → .CanvasNodeTrigger + TriggerNodeBody: 64×64 square, LEFT
   *     corners smoothly curved + RIGHT corners lightly curved (asymmetric
   *     "tag"), centred icon, title caption BELOW the card, red bolt badge.
   *   - 'agent'   → .CanvasNodeAgent + AgentNodeBody: wide rectangle (168×64),
   *     ALL FOUR corners lightly curved (4px uniform), HORIZONTAL layout — icon
   *     on the LEFT, "AI Agent" main + "tool agent" subtitle text on the RIGHT
   *     (inside the card). Same dark body + permanent accent outline, NO bolt.
   *   - 'memory'  → .CanvasNodeMemory + MemoryNodeBody: 64×64 CIRCLE
   *     (border-radius:50%), centred memory icon, title caption BELOW the card.
   *     Same dark body + permanent accent outline + output port as the trigger,
   *     but round and bolt-less.
   *   - 'aitool'  → .CanvasNodeAiTool + MemoryNodeBody: visually IDENTICAL to
   *     'memory' (circle, top port, centred icon, title below) but LIGHTLY
   *     REDUCED to 52×52 (vs memory's 64×64) so the tool nodes read as a touch
   *     smaller. Represents an AI Agent TOOL. Distinct connection target:
   *     routes upward into the agent's bottom THIRD connector (the plus-square)
   *     so a tool, a memory node, AND an llm node can all hang off one agent.
   *   - 'input'   → .CanvasNodeTrigger + TriggerNodeBody (kind="input"): the
   *     FULL TRIGGER chrome (64×64 left-rounded bullet, dark body, accent
   *     outline, red bolt badge, RIGHT-edge output port, title caption below)
   *     — visually identical to a trigger node except by icon + title (Task 6).
   *     Distinct landing point on the agent (bottom-right-outer diamond).
   *   - 'group' / 'if' / 'parallel' / 'merge' / 'mcp' / 'knowledge' → compact
   *     action-style cards; their identity is carried by icon + title + the
   *     overlay panel each opens on double-click.
   *   - 'sticky'  → .CanvasNodeSticky + StickyNodeBody: warm-yellow rectangle
   *     with SHARP corners (border-radius:0), editable textarea body, header
   *     strip with title, decorative dog-ear fold, and a bottom-right resize
   *     handle. The only resizable kind — width/height come from the node's
   *     own fields (defaults applied when missing).
   *   - 'action'  → default compact card (.CanvasNode only).
   */
  const variantClass =
    node.kind === 'trigger' || node.kind === 'input'
      ? styles.CanvasNodeTrigger
      : node.kind === 'agent'
        ? styles.CanvasNodeAgent
        : node.kind === 'memory'
          ? styles.CanvasNodeMemory
          : node.kind === 'llm'
            ? styles.CanvasNodeLlm
            : node.kind === 'aitool'
              ? styles.CanvasNodeAiTool
              : node.kind === 'sticky'
                ? styles.CanvasNodeSticky
                : styles.CanvasNodeAction;

  /*
   * Sticky notes carry their own width/height; every other kind is sized by
   * CSS. We merge the dimensions onto the inline style only when sticky so
   * the CSS-defined silhouettes stay authoritative for trigger/agent/memory/llm.
   * Sticky notes ALSO carry their colour palette — the paper (background) and
   * border shades are applied as inline styles so clicking a colour circle
   * re-tints the whole card instantly without a re-render of the SCSS.
   */
  const stickyPalette = node.kind === 'sticky' ? getStickyColor(node.color) : null;

  const nodeStyle: React.CSSProperties =
    node.kind === 'sticky' && stickyPalette
      ? {
          left: node.x,
          top: node.y,
          width: node.width ?? STICKY_DEFAULT_WIDTH,
          height: node.height ?? STICKY_DEFAULT_HEIGHT,
          backgroundColor: stickyPalette.paper,
          borderColor: stickyPalette.border,
          color: stickyPalette.ink,
        }
      : { left: node.x, top: node.y };

  return (
    <motion.div
      className={classNames(styles.CanvasNode, variantClass, isSelected && styles.CanvasNodeSelected, isRunningNode && styles.CanvasNodeRunning)}
      style={nodeStyle}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      initial={{ scale: 0.7, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      exit={{ scale: 0.6, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 420, damping: 26 }}
      /*
       * DOUBLE-CLICK routing (per kind):
       *   - TRIGGER "On Message" (and ONLY that trigger) → opens the chat panel
       *     at the bottom of the canvas. It's the only trigger backed by a real
       *     chat surface (an incoming user message seeds the flow); the other
       *     nine trigger types have nothing to chat with.
       *   - TRIGGER (any other type: Schedule, Webhook, Manual Start, On Reply,
       *     On Mention, On Join, On Upload, On Reaction, RSS Feed) → opens the
       *     NodePropertiesPanel modal (centered + blurred backdrop) so the user
       *     can configure that trigger's fields (Task 4).
       *   - INPUT (Image / Video / Audio / Document) → opens the
       *     NodePropertiesPanel modal (media type / source URL / caption /
       *     use-hint — Task 5).
       *   - ACTION (utility) → opens the NodePropertiesPanel modal (Wait
       *     duration, HTTP url, …).
       *   - MEMORY → opens the MemoryTreePanel (neural memory visualization).
       *   - GROUP → drills INTO the group's sub-flow (Feature #1).
       *   - KNOWLEDGE → opens the KnowledgeBasePanel (documents + FTS preview).
       *   - MCP → opens the McpConfigPanel (server URL / transport / tools).
       *   - AGENT → opens the AgentNodePropertiesPanel (name / persona /
       *     response style / creativity / max tokens — centered + blurred).
       *   - LLM → opens the LlmNodePropertiesPanel (model / system prompt /
       *     temperature / max tokens — centered + blurred).
       *   - IF / PARALLEL / MERGE → opens the NodePropertiesPanel (condition
       *     expression etc.).
       * stopPropagation so the canvas-background double-click handler (which
       * CLOSES the chat) doesn't also fire when double-clicking a node.
       */
      onDoubleClick={(e) => {
        e.stopPropagation();

        if (node.kind === 'trigger' && node.title === 'On Message') {
          // ONLY the "On Message" trigger opens the chat — the other trigger
          // types (Schedule, Webhook, Manual Start, On Reply, On Mention,
          // On Join, On Upload, On Reaction, RSS Feed) have no chat surface.
          openCanvasChat(node.id);
        } else if (node.kind === 'trigger') {
          // Every other trigger type opens its properties panel (Task 4).
          openNodeProperties(node.id);
        } else if (node.kind === 'input') {
          // Media input nodes configure via the properties panel (Task 5).
          openNodeProperties(node.id);
        } else if (node.kind === 'agent') {
          // Agent nodes (Autonomous Agent / Sub Agent cards) open their OWN
          // dedicated properties panel — name, persona, response style,
          // creativity + max tokens.
          openAgentPropertiesPanel(node.id);
        } else if (node.kind === 'llm') {
          // LLM nodes open their OWN dedicated properties panel — model,
          // system prompt, temperature + max tokens.
          openLlmPropertiesPanel(node.id);
        } else if (node.kind === 'action' || node.kind === 'if' || node.kind === 'parallel' || node.kind === 'merge') {
          openNodeProperties(node.id);
        } else if (node.kind === 'memory') {
          openMemoryTreePanel(node.id);
        } else if (node.kind === 'group') {
          drillIntoGroup(node.id);
        } else if (node.kind === 'knowledge') {
          openKnowledgePanel(node.id);
        } else if (node.kind === 'mcp') {
          openMcpPanel(node.id);
        }
      }}
      /*
       * Data attributes consumed by ConnectionDragController's hit-testing:
       * on pointermove during a connection drag, document.elementFromPoint
       * returns whatever element is under the cursor; we walk up to the nearest
       * [data-canvas-node-id] to identify which canvas node (if any) is the
       * drop target, then check [data-canvas-node-kind] to accept only agent
       * nodes. These attributes MUST live on the outermost node element so the
       * hit-test resolves correctly regardless of which child (icon, text, bar,
       * port) the pointer is actually over.
       */
      data-canvas-node-id={node.id}
      data-canvas-node-kind={node.kind}
    >
      {/*
        * NodeSpinner — a circular rotating icon overlaid on the node center
        * when this node is the one currently executing (isRunningNode). The
        * spinner is a light cyan/teal circular rotating loader (two curved
        * arrows in a refresh/sync pattern, like n8n's active-node indicator)
        * positioned dead-centre on the node + rotates continuously via CSS
        * animation. It reads as "this node is actively processing" — the
        * same affordance n8n shows when a node is executing.
        */}
      {isRunningNode && (
        <div className={styles.NodeSpinner} aria-hidden>
          <span className="i-ph:arrows-clockwise" />
        </div>
      )}
      {/*
        * Feature #3 — comment badge: an amber pill in the node's top-right
        * corner showing the UNRESOLVED comment count. Clicking it opens the
        * CommentThreadPanel for this node. Hidden when there are no comments.
        */}
      <NodeCommentBadge nodeId={node.id} />
      {/*
        * Feature #4 — delegation badge: a pulsing "delegating…" pill on the
        * bottom edge of agent nodes that currently have a downstream agent
        * (agent → agent edge) during a run. Set by runCanvasAutomation.
        */}
      <NodeDelegatingBadge nodeId={node.id} />
      {node.kind === 'trigger' ? (
        <TriggerNodeBody kind="trigger" icon={node.icon} title={node.title} nodeId={node.id} />
      ) : node.kind === 'input' ? (
        /* INPUT nodes render with the FULL trigger body (red bolt + centred
         * icon + right-edge output port + outside title caption) — Task 6.
         * Distinct only by icon + title caption. */
        <TriggerNodeBody kind="input" icon={node.icon} title={node.title} nodeId={node.id} />
      ) : node.kind === 'agent' ? (
        <AgentNodeBody
          icon={node.icon}
          nodeId={node.id}
          mainLabel={node.mainLabel}
          subLabel={node.subLabel}
        />
      ) : node.kind === 'memory' ? (
        <MemoryNodeBody icon={node.icon} title={node.title} nodeId={node.id} showMemoryStats />
      ) : node.kind === 'llm' ? (
        <MemoryNodeBody icon={node.icon} title={node.title} nodeId={node.id} />
      ) : node.kind === 'aitool' ? (
        <MemoryNodeBody icon={node.icon} title={node.title} nodeId={node.id} />
      ) : node.kind === 'sticky' ? (
        <>
          <StickyNodeBody
            title={node.title}
            nodeId={node.id}
            initialText={node.text}
            color={node.color}
          />
          {/*
            * Resize handle — bottom-right corner. Sticky notes are the only
            * resizable kind, so this handle renders ONLY for sticky. The
            * handle's pointerdown stops propagation so the parent drag handler
            * never fires; the handle then drives its own pointer capture loop
            * (onResizePointerMove / onResizePointerUp) to grow / shrink the
            * note. The double-headed diagonal arrow cursor (nwse-resize) is the
            * conventional affordance for a corner resize.
            */}
          <div
            className={styles.StickyResizeHandle}
            onPointerDown={onResizePointerDown}
            onPointerMove={onResizePointerMove}
            onPointerUp={onResizePointerUp}
            onPointerCancel={onResizePointerUp}
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize sticky note"
            title="Drag to resize"
          />
        </>
      ) : (
        // Default 'action' (utility) card — a true 64×64 SQUARE with lightly
        // curved (4px) corners, themed to match the agent + trigger node
        // family: dark #171717 body, permanent accent outline. Layout mirrors
        // the trigger node: the icon sits dead-centre in the square, and the
        // title renders as a caption BELOW the card. This makes every utility
        // node (HTTP Request, Delay, Condition, …) read as part of the same
        // dark-squared family as the trigger node.
        //
        // CONNECTOR PORTS — the user asked for connector points on the LEFT
        // and RIGHT edges of every utility node, matching the agent node.
        //   - LEFT  (InputPort):  a passive light vertical RECTANGULAR BAR
        //     (6px × 19px) straddling the left edge — the same .AgentLeftBar
        //     treatment the agent node uses (the user asked for it to be a
        //     rectangle, not a circle dot). Marks where incoming connections
        //     land. The whole card is the drop target (hit-tested via
        //     [data-canvas-node-id] in ConnectionDragController, which now
        //     accepts kind==='action' as well as kind==='agent'), so the port
        //     is purely visual.
        //   - RIGHT (OutputPort): an INTERACTIVE 12px circle straddling the
        //     right edge. Pressing on it starts a connection drag (drag to
        //     another node to wire them up) — same behaviour as the trigger
        //     node's output port. Utility nodes can now be both a connection
        //     SOURCE (right port) and a connection TARGET (whole card).
        <>
          <InputPort />
          <div className={styles.ActionIconArea}>
            <span className={node.icon} />
          </div>
          <div className={styles.ActionTitle}>{node.title}</div>
          <OutputPort nodeId={node.id} />
        </>
      )}
    </motion.div>
  );
}

/*
 * CanvasEmptyHint — a faint centered prompt shown only when the canvas has no
 * placed nodes (and nothing is being dragged). Points the user toward dragging
 * a node up from the library. Disappears the moment the first node lands.
 */
function CanvasEmptyHint() {
  const nodes = useStore(canvasNodes);
  const dragP = useStore(dragPointer);

  if (nodes.length > 0 || dragP) {
    return null;
  }

  return (
    <div className={styles.CanvasEmptyHint} aria-hidden>
      <span className={classNames('i-ph:hand-grabbing', styles.CanvasEmptyHintIcon)} />
      <div className={styles.CanvasEmptyHintText}>
        Drag a node from the library below to place it on the canvas
      </div>
    </div>
  );
}

/*
 * ZoomControls — a vertical button group pinned to the bottom-left corner of
 * the canvas.
 *
 *   ┌────┐
 *   │ +  │  zoom in
 *   ├────┤
 *   │ ⊞  │  fit to canvas (reset zoom + pan) — shows the live zoom %
 *   │100%│
 *   ├────┤
 *   │ −  │  zoom out
 *   └────┘
 *
 * Styled as a single elevated "pill" control group matching the header's
 * squircle-button design language.
 */
function ZoomControls({
  zoom,
  min,
  max,
  onZoomIn,
  onZoomOut,
  onFit,
}: {
  zoom: number;
  min: number;
  max: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
}) {
  const pct = Math.round(zoom * 100);

  /*
   * Stop pointer-down from bubbling to the MovableCanvas pan handler — the
   * canvas calls setPointerCapture() on pointer-down, which would hijack the
   * pointer and prevent these buttons from ever receiving a click. Stopping
   * propagation here keeps clicks on the buttons. Wheel events are also
   * stopped so Ctrl+scroll over the controls zooms the canvas, not the page.
   */
  const stopPropagation = (e: React.PointerEvent | React.WheelEvent) => e.stopPropagation();

  return (
    <div
      className={styles.ZoomControls}
      role="group"
      aria-label="Canvas zoom controls"
      onPointerDown={stopPropagation}
      onWheel={stopPropagation}
    >
      <button
        type="button"
        className={styles.ZoomBtn}
        onClick={onZoomIn}
        disabled={zoom >= max - 0.001}
        title="Zoom in (Ctrl + scroll)"
        aria-label="Zoom in"
      >
        <span className="i-ph:plus-bold" />
      </button>
      <div className={styles.ZoomDivider} aria-hidden />
      <button
        type="button"
        className={classNames(styles.ZoomBtn, styles.ZoomFit)}
        onClick={onFit}
        title="Fit to canvas (reset zoom & pan)"
        aria-label="Fit to canvas"
      >
        <span className="i-ph:frame-corners" />
        <span className={styles.ZoomLabel}>{pct}%</span>
      </button>
      <div className={styles.ZoomDivider} aria-hidden />
      <button
        type="button"
        className={styles.ZoomBtn}
        onClick={onZoomOut}
        disabled={zoom <= min + 0.001}
        title="Zoom out (Ctrl + scroll)"
        aria-label="Zoom out"
      >
        <span className="i-ph:minus-bold" />
      </button>
    </div>
  );
}

/* ── Preview view: toolbar + (running app | placeholder) ─────────────────── */

function PreviewView() {
  const running = useStore(workbenchStore.previewRunning);
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <div className={styles.PreviewView}>
      <div className={styles.PreviewToolbar}>
        <div className={styles.AddressBar}>
          <span className={classNames('i-ph:globe', styles.AddressIcon)} />
          <span>{running ? 'localhost:5173' : 'localhost:5173 — not running'}</span>
        </div>
        <button
          type="button"
          className={styles.PreviewRefreshButton}
          onClick={() => setRefreshKey((k) => k + 1)}
          title={running ? 'Refresh preview' : 'Preview not running'}
          aria-label="Refresh preview"
          disabled={!running}
        >
          <span className="i-ph:arrow-clockwise text-sm" />
        </button>
      </div>
      {running ? (
        <MockAppPreview key={refreshKey} />
      ) : (
        <div className={styles.PreviewBody}>
          <span className={classNames('i-ph:browser', styles.PreviewIcon)} />
          <div className={styles.PreviewTitle}>Preview</div>
          <div className={styles.PreviewText}>
            The live preview will appear here once the dev server is running. Click the
            <span className={styles.PreviewTextAccent}> Run </span>
            button in the header to start the app.
          </div>
        </div>
      )}
    </div>
  );
}

/*
 * MockAppPreview — a realistic-looking running app shown in the Preview view
 * after the user clicks Run. It mirrors the sample `src/App.tsx` from the
 * workbench's static file set (an emerald→teal gradient page with a heading,
 * subtitle, and a working counter button), so what the user sees in the
 * preview matches what they'd see in the "code" they're told is running.
 *
 * This is a pure visual prototype — there's no real WebContainer executing
 * the React app. The counter uses local React state so the button is
 * interactive, reinforcing the illusion that a live app is rendered.
 */
function MockAppPreview() {
  const [count, setCount] = useState(0);

  return (
    <div className={styles.MockAppFrame}>
      <div className={styles.MockAppRoot}>
        <h1 className={styles.MockAppTitle}>AlphaCode App</h1>
        <p className={styles.MockAppSubtitle}>Built with React + Vite + Tailwind</p>
        <button type="button" className={styles.MockAppButton} onClick={() => setCount((c) => c + 1)}>
          Count: {count}
        </button>
      </div>
    </div>
  );
}

/* ── Action steps bar (bottom horizontal scroll) ────────────────────────── */

/*
 * A long horizontal strip pinned to the bottom of the workbench, below the
 * files + code area. It contains a row of "build step" boxes (setup, install,
 * file writes, compile, deploy, …) that overflow horizontally and can be
 * scrolled to the right with the chevron buttons on either edge.
 *
 * The data is a static sample list — the stubbed AI backend never streams real
 * actions, so this is purely visual. The statuses (done / running / queued /
 * failed) are pre-set to make the row look like a real build in progress.
 */
export type ActionStepStatus = 'done' | 'running' | 'queued' | 'failed';

export interface ActionStep {
  id: string;
  title: string;
  status: ActionStepStatus;
  icon: string;
  detail?: string;
  /**
   * Optional override for the placed node's visual kind. When set, this step
   * renders as the given kind on the canvas (e.g. 'memory' → circular card)
   * INSTEAD of the kind inferred from its section. Used by the Memory node in
   * the Utility section, which needs a distinct circular silhouette that the
   * section-based inference (trigger / agent / action) can't express.
   */
  kind?: CanvasNodeKind;
  /**
   * Optional override for the placed AGENT card's main label. When set, the
   * agent card shows this text as its primary label instead of the default
   * "AI Agent". Used by agent-section nodes that represent a distinct concept
   * (e.g. an LLM node labelled "LLM") so each agent-variant card reads as its
   * own thing. Only honoured for kind 'agent'.
   */
  mainLabel?: string;
  /** Optional override for the placed agent card's subtitle (default "tool agent"). */
  subLabel?: string;
  /** Optional initial canvas-space width for resizable kinds (sticky). */
  width?: number;
  /** Optional initial canvas-space height for resizable kinds (sticky). */
  height?: number;
}

/*
 * The nodes library is divided into horizontal sections. Each section has a
 * label (rendered as a vertical divider on the left of its group of cards)
 * and a list of nodes. The three sections are:
 *   1. Trigger node — nodes that start a workflow
 *   2. AI           — language-model / AI nodes
 *   3. Utility node — helper / integration nodes
 *
 * `label` is the full name (used for the tooltip + aria-label). `shortLabel`
 * is the compact text drawn vertically on the divider — it is intentionally
 * short so it fits in a single vertical column without wrapping into the
 * overlapping "line in line" effect that longer text produced.
 */
export interface ActionStepSection {
  id: string;
  label: string;
  shortLabel: string;
  icon: string;
  steps: ActionStep[];
}

const SAMPLE_ACTION_SECTIONS: ActionStepSection[] = [
  {
    id: 'trigger',
    label: 'Trigger node',
    shortLabel: 'Trigger',
    icon: 'i-ph:lightning',
    steps: [
      { id: 't1', title: 'On Message', status: 'done', icon: 'i-ph:chat-circle', detail: 'incoming msg' },
      { id: 't2', title: 'Schedule', status: 'done', icon: 'i-ph:calendar-blank', detail: 'cron 5m' },
      { id: 't3', title: 'Webhook', status: 'done', icon: 'i-ph:link', detail: 'POST /hook' },
      { id: 't4', title: 'Manual Start', status: 'done', icon: 'i-ph:hand-tap', detail: 'on click' },
      { id: 't5', title: 'On Reply', status: 'done', icon: 'i-ph:arrow-bend-up-left', detail: 'reply event' },
      { id: 't6', title: 'On Mention', status: 'done', icon: 'i-ph:at', detail: '@mention' },
      { id: 't7', title: 'On Join', status: 'done', icon: 'i-ph:user-plus', detail: 'member join' },
      { id: 't8', title: 'On Upload', status: 'done', icon: 'i-ph:upload-simple', detail: 'ready' },
      { id: 't9', title: 'On Reaction', status: 'done', icon: 'i-ph:smiley', detail: 'ready' },
      { id: 't10', title: 'RSS Feed', status: 'done', icon: 'i-ph:rss', detail: 'ready' },
    ],
  },
  {
    id: 'agent',
    label: 'Agent node',
    shortLabel: 'Agent',
    icon: 'svg:robot-agent',
    steps: [
      { id: 'g1', title: 'Autonomous Agent', status: 'done', icon: 'svg:robot-agent', detail: 'ready' },
      {
        id: 'g2',
        title: 'LLM',
        status: 'done',
        icon: 'i-ph:brain',
        detail: 'ready',
        // Render as a CIRCULAR node (visually identical to the memory node:
        // 64×64 disc, icon dead-centre, output port on the TOP edge, title
        // caption below) — NOT the wide agent rectangle. The explicit kind
        // override 'llm' bypasses the section-based inference (which would
        // default to 'agent'). The 'llm' kind connects upward into the agent's
        // bottom-LEFT (FIRST) diamond, while 'memory' now hits the bottom-SECOND
        // (middle) diamond — so both can hang off the same agent without
        // colliding on the same port.
        kind: 'llm',
      },
      {
        // Sub Agent System — when dropped on the canvas, creates TWO agent
        // nodes stacked vertically (one up, one down) connected by an edge.
        // The library card renders like a normal agent card (kind:'agent'), but
        // the drop handler in endInteraction detects the title "Sub Agent
        // System" + creates the pair instead of a single node.
        id: 'g3',
        title: 'Sub Agent System',
        status: 'done',
        icon: 'i-ph:stack',
        detail: 'ready',
        kind: 'agent',
      },
    ],
  },
  {
    // ── AI Agent Tools ───────────────────────────────────────────────────
    //  A dedicated section of TOOL nodes that attach to an AI agent. Every
    //  node here renders as a CIRCULAR card (kind:'aitool' — visually identical
    //  to the LLM / memory node: 64×64 disc, icon dead-centre, output port on
    //  the TOP edge, title caption below). Distinct connection target: an
    //  aitool node's wire routes UPWARD into the agent's bottom THIRD
    //  connector — the PLUS SQUARE (AgentPlusSquare) — so a tool, a memory
    //  node (→ 2nd diamond), AND an llm node (→ 1st diamond) can ALL hang off
    //  the same agent without colliding. Tools are "dummy but connectable":
    //  they pulse alongside their agent during a run but don't run their own
    //  logic yet (real backends can be wired in later per node title).
    id: 'aiagenttools',
    label: 'AI Agent Tools',
    shortLabel: 'AI Tools',
    icon: 'i-ph:wrench',
    steps: [
      { id: 'at1', title: 'Image Search', status: 'done', icon: 'i-ph:magnifying-glass', detail: 'ready', kind: 'aitool' },
      { id: 'at2', title: 'Online Search', status: 'done', icon: 'i-ph:globe', detail: 'ready', kind: 'aitool' },
      { id: 'at3', title: 'Web Reader', status: 'done', icon: 'i-ph:book-open', detail: 'ready', kind: 'aitool' },
      { id: 'at4', title: 'Web Scraper', status: 'done', icon: 'i-ph:code', detail: 'ready', kind: 'aitool' },
      { id: 'at5', title: 'Browser', status: 'done', icon: 'i-ph:browser', detail: 'ready', kind: 'aitool' },
      { id: 'at6', title: 'Terminal', status: 'done', icon: 'i-ph:terminal-window', detail: 'ready', kind: 'aitool' },
      { id: 'at7', title: 'Host', status: 'done', icon: 'i-ph:hard-drive', detail: 'ready', kind: 'aitool' },
      { id: 'at8', title: 'Database', status: 'done', icon: 'i-ph:hard-drives', detail: 'ready', kind: 'aitool' },
      { id: 'at9', title: 'Image Editor', status: 'done', icon: 'i-ph:pencil-simple', detail: 'ready', kind: 'aitool' },
      { id: 'at10', title: 'Image Generator', status: 'done', icon: 'i-ph:image', detail: 'ready', kind: 'aitool' },
      { id: 'at11', title: 'Text to Speech', status: 'done', icon: 'i-ph:speaker-high', detail: 'ready', kind: 'aitool' },
      { id: 'at12', title: 'Video Generator', status: 'done', icon: 'i-ph:video', detail: 'ready', kind: 'aitool' },
      { id: 'at13', title: 'Skills', status: 'done', icon: 'i-ph:sparkle', detail: 'ready', kind: 'aitool' },
      { id: 'at14', title: 'MCP', status: 'done', icon: 'i-ph:plugs', detail: 'ready', kind: 'aitool' },
      { id: 'at15', title: 'Memory', status: 'done', icon: 'i-ph:database', detail: 'ready', kind: 'aitool' },
    ],
  },
  {
    // ── Input Nodes ─────────────────────────────────────────────────────
    //  MEDIA INPUT nodes that attach to an AI agent. Every card here drops
    //  with the FULL TRIGGER chrome (kind:'input' — 64×64 left-rounded bullet,
    //  dark body, accent outline, red lightning-bolt badge, output port on
    //  the RIGHT edge, title caption below — visually identical to a trigger
    //  node). Distinct connection target: an input node's wire routes INTO
    //  the agent's bottom-RIGHT-OUTER diamond (Diamond 3 — previously
    //  decorative-only, now the media-input port) so an llm (→ Diamond 1), a
    //  memory (→ Diamond 2), a tool (→ plus square) AND an input can ALL hang
    //  off the same agent simultaneously. Double-click an input node to
    //  configure its media type / source URL / caption / use-hint; at run time
    //  the agent forwards each connected input's descriptor to the LLM as an
    //  `inputAttachment`.
    id: 'input',
    label: 'Input node',
    shortLabel: 'Input',
    icon: 'i-ph:upload-simple',
    steps: [
      { id: 'in1', title: 'Image', status: 'done', icon: 'i-ph:image', detail: 'media', kind: 'input' },
      { id: 'in2', title: 'Video', status: 'done', icon: 'i-ph:video', detail: 'media', kind: 'input' },
      { id: 'in3', title: 'Audio', status: 'done', icon: 'i-ph:waveform', detail: 'media', kind: 'input' },
      { id: 'in4', title: 'Document', status: 'done', icon: 'i-ph:file-text', detail: 'media', kind: 'input' },
    ],
  },
  {
    id: 'ai',
    label: 'AI',
    shortLabel: 'AI',
    icon: 'i-ph:brain',
    steps: [
      { id: 'a1', title: 'LLM Call', status: 'done', icon: 'i-ph:brain', detail: 'ready' },
      { id: 'a2', title: 'Classify Intent', status: 'done', icon: 'i-ph:funnel', detail: 'ready' },
      { id: 'a3', title: 'Generate Text', status: 'done', icon: 'i-ph:pencil-simple-line', detail: 'ready' },
      { id: 'a4', title: 'Summarize', status: 'done', icon: 'i-ph:text-align-left', detail: 'ready' },
      { id: 'a5', title: 'Embed', status: 'done', icon: 'i-ph:vector-two', detail: 'ready' },
      { id: 'a6', title: 'Translate', status: 'done', icon: 'i-ph:translate', detail: 'ready' },
      { id: 'a7', title: 'Sentiment', status: 'done', icon: 'i-ph:smiley-sad', detail: 'ready' },
      { id: 'a8', title: 'Extract Entities', status: 'done', icon: 'i-ph:magnifying-glass', detail: 'ready' },
      { id: 'a9', title: 'Code Review', status: 'done', icon: 'i-ph:code', detail: 'ready' },
      { id: 'a10', title: 'Image Caption', status: 'done', icon: 'i-ph:image', detail: 'ready' },
      { id: 'a11', title: 'Transcribe Audio', status: 'done', icon: 'i-ph:microphone', detail: 'ready' },
      { id: 'a12', title: 'RAG Query', status: 'done', icon: 'i-ph:books', detail: 'ready' },
    ],
  },
  {
    id: 'utility',
    label: 'Utility node',
    shortLabel: 'Utility',
    icon: 'i-ph:wrench',
    steps: [
      { id: 'u1', title: 'Wait', status: 'done', icon: 'i-ph:clock', detail: 'ready' },
      { id: 'u2', title: 'HTML → Image', status: 'done', icon: 'i-ph:image', detail: 'ready' },
      { id: 'u3', title: 'Preview', status: 'done', icon: 'i-ph:eye', detail: 'ready' },
      { id: 'u4', title: 'Image Control', status: 'done', icon: 'i-ph:image-broken', detail: 'ready' },
      { id: 'u5', title: 'HTML → PPTX', status: 'done', icon: 'i-ph:presentation', detail: 'ready' },
      { id: 'u6', title: 'HTML → XLSX', status: 'done', icon: 'i-ph:table', detail: 'ready' },
      { id: 'u7', title: 'HTML → DOCX', status: 'done', icon: 'i-ph:file-doc', detail: 'ready' },
      { id: 'u8', title: 'JSON Filter', status: 'done', icon: 'i-ph:funnel-simple', detail: 'ready' },
      { id: 'u9', title: 'Text → File', status: 'done', icon: 'i-ph:file-text', detail: 'ready' },
      // Memory node — renders as a CIRCULAR card on the canvas (kind:'memory'
      // overrides the section-based 'action' inference). Uses the database icon
      // as the universal "memory / persistent storage" glyph.
      { id: 'u10', title: 'Memory', status: 'done', icon: 'i-ph:database', detail: 'ready', kind: 'memory' },
      { id: 'u11', title: 'Text Merge', status: 'done', icon: 'i-ph:git-merge', detail: 'ready' },
      { id: 'u12', title: 'Text Split', status: 'done', icon: 'i-ph:scissors', detail: 'ready' },
      { id: 'u13', title: 'Regex Extract', status: 'done', icon: 'i-ph:regex', detail: 'ready' },
      { id: 'u14', title: 'Text Case', status: 'done', icon: 'i-ph:text-aa', detail: 'ready' },
      { id: 'u15', title: 'Text Stats', status: 'done', icon: 'i-ph:chart-bar', detail: 'ready' },
      { id: 'u16', title: 'Counter', status: 'done', icon: 'i-ph:hash', detail: 'ready' },
      { id: 'u17', title: 'Base64', status: 'done', icon: 'i-ph:lock-simple', detail: 'ready' },
      { id: 'u18', title: 'URL Encode', status: 'done', icon: 'i-ph:link', detail: 'ready' },
      { id: 'u19', title: 'Hash', status: 'done', icon: 'i-ph:fingerprint', detail: 'ready' },
      { id: 'u20', title: 'Template', status: 'done', icon: 'i-ph:file-code', detail: 'ready' },
      { id: 'u21', title: 'AI If', status: 'done', icon: 'i-ph:brain', detail: 'ready' },
      { id: 'u22', title: 'Database', status: 'done', icon: 'i-ph:hard-drives', detail: 'ready' },
      { id: 'u23', title: 'File Input', status: 'done', icon: 'i-ph:upload-simple', detail: 'ready' },
      { id: 'u24', title: 'Host', status: 'done', icon: 'i-ph:hard-drive', detail: 'ready' },
      { id: 'u25', title: 'Skill', status: 'done', icon: 'i-ph:sparkle', detail: 'ready' },
    ],
  },
  {
    // ── Control Flow ────────────────────────────────────────────────────
    //  Structural nodes for branching + sub-flows: If (conditional branch —
    //  follows the TRUE edge [first] or FALSE edge [second] based on its
    //  condition expression), Parallel (fans the run out over ALL downstream
    //  edges at once), Merge (the fan-in point where parallel branches
    //  rejoin), Group (bundles 2+ selected nodes into a drillable sub-flow).
    id: 'controlflow',
    label: 'Control Flow',
    shortLabel: 'Control',
    icon: 'i-ph:git-branch',
    steps: [
      { id: 'cf1', title: 'If', status: 'done', icon: 'i-ph:git-fork', detail: 'condition', kind: 'if' },
      { id: 'cf2', title: 'Parallel', status: 'done', icon: 'i-ph:git-branch', detail: 'fan-out', kind: 'parallel' },
      { id: 'cf3', title: 'Merge', status: 'done', icon: 'i-ph:git-merge', detail: 'fan-in', kind: 'merge' },
      { id: 'cf4', title: 'Group', status: 'done', icon: 'i-ph:squares-four', detail: 'sub-flow', kind: 'group' },
    ],
  },
  {
    // ── Knowledge Base (SEPARATE SECTION, as the user requested) ────────
    //  RAG node: documents added here are chunked + TF-indexed client-side;
    //  at run time the agent searches the index with the incoming message +
    //  sends the top chunks as knowledgeContext so the LLM grounds its answer
    //  in the user's own documents. Double-click to manage documents (upload
    //  .txt/.md/.json/.csv, paste text, live FTS search preview).
    id: 'knowledge',
    label: 'Knowledge Base',
    shortLabel: 'Knowledge',
    icon: 'i-ph:books',
    steps: [{ id: 'kb1', title: 'Knowledge Base', status: 'done', icon: 'i-ph:books', detail: 'RAG', kind: 'knowledge' }],
  },
  {
    // ── Integrations ────────────────────────────────────────────────────
    //  MCP (Model Context Protocol) server node: configure the server URL /
    //  transport / tool list; at run time the agent acknowledges the
    //  connected servers + tools in the LLM system prompt.
    id: 'integrations',
    label: 'Integration',
    shortLabel: 'Integrations',
    icon: 'i-ph:plugs',
    steps: [{ id: 'ig1', title: 'MCP Server', status: 'done', icon: 'i-ph:plugs', detail: 'tools', kind: 'mcp' }],
  },
  {
    id: 'canvas',
    label: 'Canvas tool node',
    shortLabel: 'Canvas',
    icon: 'i-ph:paint-brush',
    steps: [
      // Sticky Note — the ONLY node in the Canvas section. Renders as a
      // sharp-cornered yellow sticky note on the canvas (kind:'sticky' overrides
      // the section-based 'action' inference). Unlike every other kind, sticky
      // notes are RESIZABLE: the user can drag the bottom-right resize handle
      // to grow / shrink the note, and the body is an editable textarea so they
      // can type notes directly onto it. No output / input port — sticky notes
      // are decorative annotations, not part of the node graph.
      {
        id: 'c2',
        title: 'Sticky Note',
        status: 'done',
        icon: 'i-ph:note',
        detail: 'ready',
        kind: 'sticky',
        width: STICKY_DEFAULT_WIDTH,
        height: STICKY_DEFAULT_HEIGHT,
      },
    ],
  },
  {
    id: 'app',
    label: 'App action node',
    shortLabel: 'App action',
    icon: 'i-ph:app-window',
    steps: [
      // ── Messaging & chat (9) ──────────────────────────────────────────
      //    Brand logos via @iconify-json/simple-icons (i-simple-icons:*).
      //    Apps without an official Simple Icons entry fall back to a
      //    category-appropriate Phosphor icon (i-ph:*).
      { id: 'p1', title: 'Discord', status: 'done', icon: 'i-simple-icons:discord', detail: 'ready' },
      { id: 'p2', title: 'Discord Bot', status: 'done', icon: 'i-simple-icons:discord', detail: 'ready' },
      { id: 'p3', title: 'Slack', status: 'done', icon: 'i-simple-icons:slack', detail: 'ready' },
      { id: 'p4', title: 'Slackbot', status: 'done', icon: 'i-simple-icons:slack', detail: 'ready' },
      { id: 'p5', title: 'Microsoft Teams', status: 'done', icon: 'i-simple-icons:microsoftteams', detail: 'ready' },
      { id: 'p6', title: 'Webex', status: 'done', icon: 'i-simple-icons:cisco', detail: 'ready' },
      { id: 'p7', title: 'WhatsApp Business', status: 'done', icon: 'i-simple-icons:whatsapp', detail: 'ready' },
      { id: 'p8', title: 'Dialpad', status: 'done', icon: 'i-ph:phone', detail: 'ready' },
      { id: 'p9', title: 'Lark / Feishu', status: 'done', icon: 'i-ph:chats-circle', detail: 'ready' },
      // ── Social (7) ────────────────────────────────────────────────────
      { id: 'p10', title: 'Facebook', status: 'done', icon: 'i-simple-icons:facebook', detail: 'ready' },
      { id: 'p11', title: 'Instagram', status: 'done', icon: 'i-simple-icons:instagram', detail: 'ready' },
      { id: 'p12', title: 'LinkedIn', status: 'done', icon: 'i-simple-icons:linkedin', detail: 'ready' },
      { id: 'p13', title: 'Reddit', status: 'done', icon: 'i-simple-icons:reddit', detail: 'ready' },
      { id: 'p14', title: 'Reddit Ads', status: 'done', icon: 'i-simple-icons:reddit', detail: 'ready' },
      { id: 'p15', title: 'YouTube', status: 'done', icon: 'i-simple-icons:youtube', detail: 'ready' },
      { id: 'p16', title: 'Stack Exchange', status: 'done', icon: 'i-simple-icons:stackexchange', detail: 'ready' },
      // ── Google (16) ───────────────────────────────────────────────────
      { id: 'p17', title: 'Gmail', status: 'done', icon: 'i-simple-icons:gmail', detail: 'ready' },
      { id: 'p18', title: 'Google Calendar', status: 'done', icon: 'i-simple-icons:googlecalendar', detail: 'ready' },
      { id: 'p19', title: 'Google Drive', status: 'done', icon: 'i-simple-icons:googledrive', detail: 'ready' },
      { id: 'p20', title: 'Google Docs', status: 'done', icon: 'i-simple-icons:googledocs', detail: 'ready' },
      { id: 'p21', title: 'Google Sheets', status: 'done', icon: 'i-simple-icons:googlesheets', detail: 'ready' },
      { id: 'p22', title: 'Google Slides', status: 'done', icon: 'i-simple-icons:googleslides', detail: 'ready' },
      { id: 'p23', title: 'Google Tasks', status: 'done', icon: 'i-simple-icons:googletasks', detail: 'ready' },
      { id: 'p24', title: 'Google Classroom', status: 'done', icon: 'i-simple-icons:googleclassroom', detail: 'ready' },
      { id: 'p25', title: 'Google Meet', status: 'done', icon: 'i-simple-icons:googlemeet', detail: 'ready' },
      { id: 'p26', title: 'Google Photos', status: 'done', icon: 'i-simple-icons:googlephotos', detail: 'ready' },
      { id: 'p27', title: 'Google Maps', status: 'done', icon: 'i-simple-icons:googlemaps', detail: 'ready' },
      { id: 'p28', title: 'Google Search Console', status: 'done', icon: 'i-simple-icons:googlesearchconsole', detail: 'ready' },
      { id: 'p29', title: 'Google Ads', status: 'done', icon: 'i-simple-icons:googleads', detail: 'ready' },
      { id: 'p30', title: 'Google Analytics', status: 'done', icon: 'i-simple-icons:googleanalytics', detail: 'ready' },
      { id: 'p31', title: 'Google BigQuery', status: 'done', icon: 'i-simple-icons:googlebigquery', detail: 'ready' },
      { id: 'p32', title: 'Google Super', status: 'done', icon: 'i-ph:sparkle', detail: 'ready' },
      // ── Microsoft Office (4) ──────────────────────────────────────────
      { id: 'p33', title: 'Excel', status: 'done', icon: 'i-simple-icons:microsoftexcel', detail: 'ready' },
      { id: 'p34', title: 'Outlook', status: 'done', icon: 'i-simple-icons:microsoftoutlook', detail: 'ready' },
      { id: 'p35', title: 'OneDrive', status: 'done', icon: 'i-simple-icons:microsoftonedrive', detail: 'ready' },
      { id: 'p36', title: 'SharePoint', status: 'done', icon: 'i-simple-icons:microsoftsharepoint', detail: 'ready' },
      // ── Cloud storage (2) ─────────────────────────────────────────────
      { id: 'p37', title: 'Box', status: 'done', icon: 'i-simple-icons:box', detail: 'ready' },
      { id: 'p38', title: 'Dropbox', status: 'done', icon: 'i-simple-icons:dropbox', detail: 'ready' },
      // ── Productivity & project management (12) ────────────────────────
      { id: 'p39', title: 'Notion', status: 'done', icon: 'i-simple-icons:notion', detail: 'ready' },
      { id: 'p40', title: 'Trello', status: 'done', icon: 'i-simple-icons:trello', detail: 'ready' },
      { id: 'p41', title: 'Asana', status: 'done', icon: 'i-simple-icons:asana', detail: 'ready' },
      { id: 'p42', title: 'Basecamp', status: 'done', icon: 'i-simple-icons:basecamp', detail: 'ready' },
      { id: 'p43', title: 'ClickUp', status: 'done', icon: 'i-simple-icons:clickup', detail: 'ready' },
      { id: 'p44', title: 'Linear', status: 'done', icon: 'i-simple-icons:linear', detail: 'ready' },
      { id: 'p45', title: 'Jira', status: 'done', icon: 'i-simple-icons:jira', detail: 'ready' },
      { id: 'p46', title: 'Confluence', status: 'done', icon: 'i-simple-icons:confluence', detail: 'ready' },
      { id: 'p47', title: 'Monday', status: 'done', icon: 'i-ph:calendar-blank', detail: 'ready' },
      { id: 'p48', title: 'Wrike', status: 'done', icon: 'i-ph:target', detail: 'ready' },
      { id: 'p49', title: 'Miro', status: 'done', icon: 'i-simple-icons:miro', detail: 'ready' },
      { id: 'p50', title: 'Mural', status: 'done', icon: 'i-simple-icons:mural', detail: 'ready' },
      // ── Scheduling & design (6) ───────────────────────────────────────
      { id: 'p51', title: 'Cal', status: 'done', icon: 'i-simple-icons:caldotcom', detail: 'ready' },
      { id: 'p52', title: 'Calendly', status: 'done', icon: 'i-simple-icons:calendly', detail: 'ready' },
      { id: 'p53', title: 'Typeform', status: 'done', icon: 'i-simple-icons:typeform', detail: 'ready' },
      { id: 'p54', title: 'Figma', status: 'done', icon: 'i-simple-icons:figma', detail: 'ready' },
      { id: 'p55', title: 'Todoist', status: 'done', icon: 'i-simple-icons:todoist', detail: 'ready' },
      { id: 'p56', title: 'Ticktick', status: 'done', icon: 'i-simple-icons:ticktick', detail: 'ready' },
      // ── Platform / Developer (11) ─────────────────────────────────────
      { id: 'p57', title: 'GitHub', status: 'done', icon: 'i-simple-icons:github', detail: 'ready' },
      { id: 'p58', title: 'GitLab', status: 'done', icon: 'i-simple-icons:gitlab', detail: 'ready' },
      { id: 'p59', title: 'Bitbucket', status: 'done', icon: 'i-simple-icons:bitbucket', detail: 'ready' },
      { id: 'p60', title: 'DigitalOcean', status: 'done', icon: 'i-simple-icons:digitalocean', detail: 'ready' },
      { id: 'p61', title: 'Contentful', status: 'done', icon: 'i-simple-icons:contentful', detail: 'ready' },
      { id: 'p62', title: 'Supabase', status: 'done', icon: 'i-simple-icons:supabase', detail: 'ready' },
      { id: 'p63', title: 'Convex', status: 'done', icon: 'i-simple-icons:convex', detail: 'ready' },
      { id: 'p64', title: 'Prisma', status: 'done', icon: 'i-simple-icons:prisma', detail: 'ready' },
      { id: 'p65', title: 'Sentry', status: 'done', icon: 'i-simple-icons:sentry', detail: 'ready' },
      { id: 'p66', title: 'Hugging Face', status: 'done', icon: 'i-simple-icons:huggingface', detail: 'ready' },
      { id: 'p67', title: 'Crowdin', status: 'done', icon: 'i-simple-icons:crowdin', detail: 'ready' },
      // ── CRM, finance & business (44) ──────────────────────────────────
      { id: 'p68', title: 'Airtable', status: 'done', icon: 'i-simple-icons:airtable', detail: 'ready' },
      { id: 'p69', title: 'Apaleo', status: 'done', icon: 'i-ph:credit-card', detail: 'ready' },
      { id: 'p70', title: 'Attio', status: 'done', icon: 'i-ph:users', detail: 'ready' },
      { id: 'p71', title: 'Blackbaud', status: 'done', icon: 'i-ph:hand-heart', detail: 'ready' },
      { id: 'p72', title: 'Boldsign', status: 'done', icon: 'i-ph:pen-nib', detail: 'ready' },
      { id: 'p73', title: 'Canva', status: 'done', icon: 'i-simple-icons:canva', detail: 'ready' },
      { id: 'p74', title: 'Capsule CRM', status: 'done', icon: 'i-ph:users-three', detail: 'ready' },
      { id: 'p75', title: 'Dart', status: 'done', icon: 'i-ph:target', detail: 'ready' },
      { id: 'p76', title: 'Dub', status: 'done', icon: 'i-ph:link', detail: 'ready' },
      { id: 'p77', title: 'Dynamics 365', status: 'done', icon: 'i-simple-icons:dynamics365', detail: 'ready' },
      { id: 'p78', title: 'Eventbrite', status: 'done', icon: 'i-simple-icons:eventbrite', detail: 'ready' },
      { id: 'p79', title: 'Exist', status: 'done', icon: 'i-ph:chart-bar', detail: 'ready' },
      { id: 'p80', title: 'Fathom', status: 'done', icon: 'i-simple-icons:fathom', detail: 'ready' },
      { id: 'p81', title: 'Freeagent', status: 'done', icon: 'i-ph:briefcase', detail: 'ready' },
      { id: 'p82', title: 'FreshBooks', status: 'done', icon: 'i-ph:book-open', detail: 'ready' },
      { id: 'p83', title: 'Gorgias', status: 'done', icon: 'i-ph:headset', detail: 'ready' },
      { id: 'p84', title: 'Gumroad', status: 'done', icon: 'i-simple-icons:gumroad', detail: 'ready' },
      { id: 'p85', title: 'Harvest', status: 'done', icon: 'i-ph:clock-countdown', detail: 'ready' },
      { id: 'p86', title: 'HubSpot', status: 'done', icon: 'i-simple-icons:hubspot', detail: 'ready' },
      { id: 'p87', title: 'Intercom', status: 'done', icon: 'i-simple-icons:intercom', detail: 'ready' },
      { id: 'p88', title: 'Kit', status: 'done', icon: 'i-ph:toolbox', detail: 'ready' },
      { id: 'p89', title: 'Linkhut', status: 'done', icon: 'i-ph:link', detail: 'ready' },
      { id: 'p90', title: 'Mailchimp', status: 'done', icon: 'i-simple-icons:mailchimp', detail: 'ready' },
      { id: 'p91', title: 'Moneybird', status: 'done', icon: 'i-ph:money', detail: 'ready' },
      { id: 'p92', title: 'Omnisend', status: 'done', icon: 'i-ph:paper-plane-tilt', detail: 'ready' },
      { id: 'p93', title: 'PagerDuty', status: 'done', icon: 'i-simple-icons:pagerduty', detail: 'ready' },
      { id: 'p94', title: 'Productboard', status: 'done', icon: 'i-ph:presentation', detail: 'ready' },
      { id: 'p95', title: 'Pushbullet', status: 'done', icon: 'i-simple-icons:pushbullet', detail: 'ready' },
      { id: 'p96', title: 'QuickBooks', status: 'done', icon: 'i-simple-icons:quickbooks', detail: 'ready' },
      { id: 'p97', title: 'Roam', status: 'done', icon: 'i-simple-icons:roamresearch', detail: 'ready' },
      { id: 'p98', title: 'Salesforce', status: 'done', icon: 'i-simple-icons:salesforce', detail: 'ready' },
      { id: 'p99', title: 'Servicem8', status: 'done', icon: 'i-ph:wrench', detail: 'ready' },
      { id: 'p100', title: 'Shippo', status: 'done', icon: 'i-ph:truck', detail: 'ready' },
      { id: 'p101', title: 'Splitwise', status: 'done', icon: 'i-ph:divide', detail: 'ready' },
      { id: 'p102', title: 'Square', status: 'done', icon: 'i-simple-icons:square', detail: 'ready' },
      { id: 'p103', title: 'Strava', status: 'done', icon: 'i-simple-icons:strava', detail: 'ready' },
      { id: 'p104', title: 'Stripe', status: 'done', icon: 'i-simple-icons:stripe', detail: 'ready' },
      { id: 'p105', title: 'Ticketmaster', status: 'done', icon: 'i-simple-icons:ticketmaster', detail: 'ready' },
      { id: 'p106', title: 'Timely', status: 'done', icon: 'i-ph:clock', detail: 'ready' },
      { id: 'p107', title: 'Toneden', status: 'done', icon: 'i-ph:music-note', detail: 'ready' },
      { id: 'p108', title: 'WakaTime', status: 'done', icon: 'i-simple-icons:wakatime', detail: 'ready' },
      { id: 'p109', title: 'Yandex', status: 'done', icon: 'i-simple-icons:yandexcloud', detail: 'ready' },
      { id: 'p110', title: 'YNAB', status: 'done', icon: 'i-ph:wallet', detail: 'ready' },
      { id: 'p111', title: 'Zendesk', status: 'done', icon: 'i-simple-icons:zendesk', detail: 'ready' },
      // ── Zoho (7) ──────────────────────────────────────────────────────
      { id: 'p112', title: 'Zoho', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      { id: 'p113', title: 'Zoho Bigin', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      { id: 'p114', title: 'Zoho Books', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      { id: 'p115', title: 'Zoho Desk', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      { id: 'p116', title: 'Zoho Inventory', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      { id: 'p117', title: 'Zoho Invoice', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      { id: 'p118', title: 'Zoho Mail', status: 'done', icon: 'i-simple-icons:zoho', detail: 'ready' },
      // ── Video conferencing (1) ────────────────────────────────────────
      { id: 'p119', title: 'Zoom', status: 'done', icon: 'i-simple-icons:zoom', detail: 'ready' },
    ],
  },
];

/*
 * CanvasChatPanel — a chat area that replaces the nodes library at the bottom
 * of the canvas when the user double-clicks the "On Message" TRIGGER node (and
 * ONLY that trigger — other trigger types (Schedule, Webhook, Manual Start,
 * On Reply, On Mention, On Join, On Upload, On Reaction, RSS Feed) open the
 * NodePropertiesPanel instead, since they have no associated chat surface).
 * The chat is scoped to the trigger that opened it (canvasChatTriggerId) so
 * each trigger can carry its own conversation. A header strip shows the trigger
 * name + a back button to return to the nodes library; the body is a scrollable
 * message list; the footer is a text input + send button.
 *
 * The chat is purely client-side for now (no LLM wired up) — sending a message
 * echoes an acknowledgement so the user can see the round-trip work. The
 * messages persist for the panel's lifetime (per trigger id) in a ref so
 * switching away and back keeps the conversation.
 *
 * The panel occupies the SAME height + position as ActionStepsBar (var
 * --nodes-library-height) so the swap reads as one panel sliding/fading out
 * while the other slides in — the AnimatePresence in CanvasBottomPanel drives
 * the smooth cross-fade.
 */
interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  ts: number;
}

/*
 * Per-trigger message history. Keyed by trigger instance id so each trigger's
 * chat is independent. Lives in a module-scoped Map (not React state) so it
 * survives the panel being unmounted/remounted during the library↔chat swap —
 * React state would be lost on unmount.
 */
const canvasChatHistories = new Map<string, ChatMessage[]>();

function CanvasChatPanel() {
  const triggerId = useStore(canvasChatTriggerId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  /*
   * Re-entry guard ref. React state (isRunning) isn't updated synchronously,
   * so a second send() call in the same tick (e.g. a synthetic keydown firing
   * twice, or a double-click on the send button) would pass the isRunning
   * check + kick off a SECOND runCanvasAutomation — doubling every message.
   * The ref flips synchronously on entry, so the second call bails immediately.
   */
  const sendingRef = useRef(false);

  // Load the trigger's history when the trigger id changes.
  useEffect(() => {
    if (triggerId) {
      setMessages(canvasChatHistories.get(triggerId) ?? []);
    }
  }, [triggerId]);

  // Persist messages to the history map + autoscroll to the latest message.
  useEffect(() => {
    if (triggerId) {
      canvasChatHistories.set(triggerId, messages);
    }

    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, triggerId]);

  /*
   * send — runs the automation. The typed text is the trigger's INPUT: it's
   * appended as a user message, then runCanvasAutomation is invoked scoped to
   * the trigger that opened this chat. Each node's execution lights up the
   * node on the canvas (pulse) AND streams an assistant message into the chat
   * describing what that node did — so the user sees the automation's output
   * appear in the chat area as it flows through the graph.
   *
   * If the automation isn't wired (no trigger, or trigger not connected to a
   * downstream node), a single assistant error message is appended instead.
   * The input is cleared after the user message is appended; isRunning gates
   * re-entry so a second send can't start while the walk is still running.
   */
  const send = () => {
    const text = input.trim();

    // Synchronous re-entry guard FIRST. React state (isRunning) isn't updated
    // until React commits, so a same-tick second send() (e.g. a synthetic
    // keydown firing twice, or a button click + a form submit) would pass the
    // state check + kick off a SECOND runCanvasAutomation — doubling every
    // message. The ref flips synchronously here, so the second call bails
    // immediately.
    if (!text || !triggerId || isRunning || sendingRef.current) {
      return;
    }

    sendingRef.current = true;

    /*
     * Accumulate the run's messages in a ref array + replace the WHOLE messages
     * state on each step (not append). This makes the setMessages updater
     * idempotent — React 18 dev double-invokes functional updaters with the same
     * prev, so an append would double every message. Replacing with the full
     * accumulated array is stable across the double-invoke (same input → same
     * output), so React keeps one result + no duplication.
     */
    const accumulated: ChatMessage[] = [
      { id: `m-${Date.now()}-u`, role: 'user', text, ts: Date.now() },
    ];
    setMessages((prev) => [...prev, ...accumulated]);
    setInput('');
    setIsRunning(true);

    runCanvasAutomation({
      triggerNodeId: triggerId,
      input: text,
      onStep: (node, description) => {
        /*
         * Only show messages for AI-powered nodes (agent + llm) — these are
         * the nodes that generate the REAL AI output the user wants to see.
         * Skip the trigger's "fired — received" echo, utility nodes' "executed"
         * line, memory/sticky placeholders — the user asked for ONLY the exact
         * AI output to appear in the chat, not the per-node execution trace.
         */
        if (node.kind !== 'agent' && node.kind !== 'llm') {
          return;
        }

        accumulated.push({ id: `m-${Date.now()}-${accumulated.length}-a`, role: 'assistant', text: description, ts: Date.now() });
        // Replace the whole state with prev + accumulated. Idempotent: the same
        // accumulated array is produced regardless of how many times the updater
        // runs, so React's double-invoke in dev doesn't duplicate messages.
        setMessages((prev) => {
          // Find where the accumulated block starts in prev (right after the
          // last message that's NOT in accumulated). Simpler: drop any prior
          // accumulated messages (by id prefix) + re-append the full accumulated.
          const base = prev.filter((m) => !accumulated.some((a) => a.id === m.id));
          return [...base, ...accumulated];
        });
      },
    }).then((result) => {
      setIsRunning(false);
      sendingRef.current = false;

      /*
       * Only append a message on ERROR (e.g. "trigger not connected"). On
       * success, DON'T append the "✓ Automation complete" status — the user
       * asked for ONLY the AI output to show in the chat, not the per-run
       * execution status. The user sees the AI's response + nothing else.
       */
      if (result.error) {
        accumulated.push({ id: `m-${Date.now()}-${accumulated.length}-err`, role: 'assistant', text: result.error, ts: Date.now() });
        setMessages((prev) => {
          const base = prev.filter((m) => !accumulated.some((a) => a.id === m.id));
          return [...base, ...accumulated];
        });
      }
    });
  };

  return (
    <div className={styles.CanvasChatPanel}>
      <div className={styles.CanvasChatHeader}>
        <span className={styles.CanvasChatHeaderIcon} aria-hidden>
          <span className="i-ph:chats-circle" />
        </span>
        <span className={styles.CanvasChatHeaderTitle}>
          Trigger chat{triggerId ? ` · ${triggerId.slice(-6)}` : ''}
        </span>
        <button
          type="button"
          className={styles.CanvasChatCloseBtn}
          onClick={() => closeCanvasChat()}
          aria-label="Close chat — show nodes library"
          title="Close chat — show nodes library"
        >
          <span className="i-ph:x" />
        </button>
      </div>
      <div ref={scrollRef} className={styles.CanvasChatBody}>
        {messages.length === 0 ? (
          <div className={styles.CanvasChatEmpty}>
            <span className="i-ph:chat-teardrop-dots" aria-hidden />
            <span>Double-click sent messages here. This chat is scoped to the trigger you opened.</span>
          </div>
        ) : (
          messages.map((m) => (
            <div
              key={m.id}
              className={classNames(styles.CanvasChatMessage, m.role === 'user' ? styles.CanvasChatMessageUser : styles.CanvasChatMessageAssistant)}
            >
              <span className={styles.CanvasChatMessageText}>{m.text}</span>
            </div>
          ))
        )}
      </div>
      <div className={styles.CanvasChatFooter}>
        <input
          className={styles.CanvasChatInput}
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
          // Disable input while the automation is running so the user can't
          // queue a second send mid-walk.
          disabled={isRunning}
          placeholder={isRunning ? 'Running automation…' : 'Type a message + Enter to run the automation…'}
          aria-label="Message for this trigger"
        />
        <button
          type="button"
          className={classNames(styles.CanvasChatSendBtn, isRunning && styles.CanvasChatSendBtnRunning)}
          onClick={send}
          disabled={!input.trim() || isRunning}
          aria-label={isRunning ? 'Running…' : 'Send message'}
          title={isRunning ? 'Running…' : 'Send'}
        >
          <span className={isRunning ? 'i-ph:spinner-gap animate-spin' : 'i-ph:paper-plane-tilt'} />
        </button>
      </div>
    </div>
  );
}

/*
 * CanvasBottomPanel — the swap container for the bottom of the canvas. Renders
 * EITHER the nodes library (ActionStepsBar) OR the chat (CanvasChatPanel),
 * cross-fading between them with AnimatePresence so the swap is smooth (the
 * outgoing panel fades/slides out while the incoming one fades/slides in).
 *
 * Both panels occupy the SAME slot (same height via var
 * --nodes-library-height, same position) so there's no layout jump — only the
 * content cross-fades. The canvas above stays put.
 */
function CanvasBottomPanel() {
  const mode = useStore(canvasPanelMode);

  return (
    <div className={styles.CanvasBottomPanel}>
      <AnimatePresence initial={false} mode="popLayout">
        {mode === 'chat' ? (
          <motion.div
            key="chat"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -24 }}
            transition={{ duration: 0.22, ease: cubicEasingFn }}
            className={styles.CanvasBottomPanelLayer}
          >
            <CanvasChatPanel />
          </motion.div>
        ) : (
          <motion.div
            key="library"
            initial={{ opacity: 0, y: -24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.22, ease: cubicEasingFn }}
            className={styles.CanvasBottomPanelLayer}
          >
            <ActionStepsBar />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/*
 * NodePropertiesPanel — a modal overlay that opens when the user double-clicks
 * a UTILITY node (kind==='action') on the canvas. Appears in the CENTER of the
 * canvas as a modal that BLURS the canvas behind it (backdrop-filter: blur).
 * Shows config fields specific to the node's type (e.g. Wait shows a duration
 * field, JSON Filter shows key/value fields, etc.). The user can edit the
 * fields + close the panel (× button, Done button, or Escape) to apply the
 * config. The config is stored on the CanvasNode's `config` field + read by
 * executeNode when the automation runs.
 *
 * Each utility node type has a different set of config fields. The fields are
 * defined inline below — a helper returns the field schema for a given node
 * title, and the panel renders them dynamically.
 */
interface ConfigField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'select';
  default?: string;
  options?: string[];
  placeholder?: string;
}

function getConfigFields(nodeTitle: string): ConfigField[] {
  const t = nodeTitle.toLowerCase();

  /*
   * ── TRIGGER node schemas (Task 4) ────────────────────────────────────────
   * Each non-On-Message trigger type gets its OWN tailored config schema.
   * Matched FIRST (before the action-node schemas) so trigger titles always
   * win. The config is read at runtime by describeTriggerPayload().
   * On Message has no schema — it opens the chat panel instead.
   */
  if (t === 'schedule') {
    return [
      { key: 'intervalUnit', label: 'Interval unit', type: 'select', default: 'minutes', options: ['minutes', 'hours', 'days'] },
      { key: 'intervalValue', label: 'Interval value', type: 'text', default: '5', placeholder: '5' },
      { key: 'cron', label: 'Cron expression (overrides interval)', type: 'text', placeholder: '*/10 * * * *' },
    ];
  }

  if (t === 'webhook') {
    return [
      { key: 'method', label: 'HTTP method', type: 'select', default: 'POST', options: ['GET', 'POST', 'PUT', 'DELETE'] },
      { key: 'path', label: 'URL path', type: 'text', default: '/hook', placeholder: '/hook' },
      { key: 'authToken', label: 'Auth token (optional)', type: 'text', placeholder: 'Bearer …' },
    ];
  }

  if (t === 'manual start') {
    return [
      { key: 'buttonLabel', label: 'Button label', type: 'text', default: 'Start now' },
      { key: 'requireConfirmation', label: 'Require confirmation', type: 'select', default: 'no', options: ['no', 'yes'] },
    ];
  }

  if (t === 'on reply') {
    return [
      { key: 'matchKeyword', label: 'Match keyword (optional)', type: 'text', placeholder: 'yes' },
      { key: 'matchUser', label: 'Match user (optional)', type: 'text', placeholder: '@alice' },
    ];
  }

  if (t === 'on mention') {
    return [
      { key: 'mentionKeyword', label: 'Mention keyword', type: 'text', default: '@bot', placeholder: '@bot' },
      { key: 'channelFilter', label: 'Channel filter (optional)', type: 'text', placeholder: '#general' },
    ];
  }

  if (t === 'on join') {
    return [
      { key: 'channelFilter', label: 'Channel filter (optional)', type: 'text', placeholder: '#general' },
      { key: 'greetNewMembers', label: 'Greet new members', type: 'select', default: 'yes', options: ['no', 'yes'] },
    ];
  }

  if (t === 'on upload') {
    return [
      { key: 'acceptTypes', label: 'Accepted types', type: 'text', default: 'image/*, .pdf, .txt' },
      { key: 'maxSizeMb', label: 'Max size (MB)', type: 'text', default: '10' },
    ];
  }

  if (t === 'on reaction') {
    return [
      { key: 'emojiFilter', label: 'Emoji filter', type: 'text', default: '👍' },
      { key: 'removeAfter', label: 'Remove after', type: 'select', default: 'no', options: ['no', 'yes'] },
    ];
  }

  if (t === 'rss feed') {
    return [
      { key: 'feedUrl', label: 'Feed URL', type: 'text', placeholder: 'https://example.com/rss.xml' },
      { key: 'pollInterval', label: 'Poll interval (minutes)', type: 'text', default: '15' },
      { key: 'maxItems', label: 'Max items per poll', type: 'text', default: '5' },
    ];
  }

  /*
   * ── INPUT node schemas (Task 5) ──────────────────────────────────────────
   * All four media input titles (Image / Video / Audio / Document) share the
   * same 4-field schema; the media-type default + the use-hint options are
   * tailored per title. The config is read at runtime by getInputAttachment().
   */
  if (nodeTitle === 'Image') {
    return [
      { key: 'mediaType', label: 'Media type', type: 'select', default: 'image', options: ['image', 'video', 'audio', 'document'] },
      { key: 'sourceUrl', label: 'Source URL (https:// or data:)', type: 'text', placeholder: 'https://example.com/photo.jpg' },
      { key: 'caption', label: 'Caption / note (optional)', type: 'text', placeholder: 'Product photo for the listing' },
      { key: 'useHint', label: 'How should the agent use this?', type: 'select', default: 'describe', options: ['describe', 'extract-text', 'analyse', 'compare'] },
    ];
  }

  if (nodeTitle === 'Video') {
    return [
      { key: 'mediaType', label: 'Media type', type: 'select', default: 'video', options: ['image', 'video', 'audio', 'document'] },
      { key: 'sourceUrl', label: 'Source URL (https:// or data:)', type: 'text', placeholder: 'https://example.com/clip.mp4' },
      { key: 'caption', label: 'Caption / note (optional)', type: 'text', placeholder: 'Onboarding walkthrough' },
      { key: 'useHint', label: 'How should the agent use this?', type: 'select', default: 'describe', options: ['describe', 'summarise', 'transcribe', 'analyse'] },
    ];
  }

  if (nodeTitle === 'Audio') {
    return [
      { key: 'mediaType', label: 'Media type', type: 'select', default: 'audio', options: ['image', 'video', 'audio', 'document'] },
      { key: 'sourceUrl', label: 'Source URL (https:// or data:)', type: 'text', placeholder: 'https://example.com/note.mp3' },
      { key: 'caption', label: 'Caption / note (optional)', type: 'text', placeholder: 'Voice memo from the client' },
      { key: 'useHint', label: 'How should the agent use this?', type: 'select', default: 'describe', options: ['describe', 'transcribe', 'summarise', 'analyse'] },
    ];
  }

  if (nodeTitle === 'Document') {
    return [
      { key: 'mediaType', label: 'Media type', type: 'select', default: 'document', options: ['image', 'video', 'audio', 'document'] },
      { key: 'sourceUrl', label: 'Source URL (https:// or data:)', type: 'text', placeholder: 'https://example.com/report.pdf' },
      { key: 'caption', label: 'Caption / note (optional)', type: 'text', placeholder: 'Q3 financial report' },
      { key: 'useHint', label: 'How should the agent use this?', type: 'select', default: 'describe', options: ['describe', 'summarise', 'extract-key-points', 'answer-questions'] },
    ];
  }

  /*
   * ── CONTROL FLOW node schemas (7-pack) ───────────────────────────────────
   */
  if (t === 'if') {
    return [
      {
        key: 'expression',
        label: 'Condition expression',
        type: 'select',
        default: 'true',
        options: ['true', 'false', 'contains:hello', 'length>10', 'length<10', 'equals:ok'],
      },
    ];
  }

  if (t === 'parallel' || t === 'merge' || t === 'group') {
    // Structural nodes have no configurable fields.
    return [];
  }

  if (t === 'wait' || t.includes('delay')) {
    return [{ key: 'duration', label: 'Duration (seconds)', type: 'text', default: '2' }];
  }

  if (t.includes('html → image') || t.includes('html to image')) {
    return [{ key: 'html', label: 'HTML content', type: 'textarea', placeholder: '<div>Hello</div>' }];
  }

  if (t.includes('image control')) {
    return [
      { key: 'action', label: 'Action', type: 'text', default: 'resize', placeholder: 'resize / crop / filter' },
      { key: 'width', label: 'Width (px)', type: 'text', default: '100' },
      { key: 'height', label: 'Height (px)', type: 'text', default: '100' },
    ];
  }

  if (t.includes('html → pptx') || t.includes('html to pptx')) {
    return [{ key: 'html', label: 'HTML content', type: 'textarea' }];
  }

  if (t.includes('html → xlsx') || t.includes('html to xlsx')) {
    return [{ key: 'html', label: 'HTML content', type: 'textarea' }];
  }

  if (t.includes('html → docx') || t.includes('html to docx')) {
    return [{ key: 'html', label: 'HTML content', type: 'textarea' }];
  }

  if (t.includes('json filter')) {
    return [
      { key: 'key', label: 'Filter key (optional)', type: 'text', placeholder: 'name' },
      { key: 'value', label: 'Filter value (optional)', type: 'text', placeholder: 'John' },
    ];
  }

  if (t.includes('text → file') || t.includes('text to file')) {
    return [{ key: 'filename', label: 'Filename', type: 'text', default: 'output.txt' }];
  }

  if (t.includes('text merge')) {
    return [{ key: 'separator', label: 'Separator', type: 'text', default: ' ', placeholder: ' ' }];
  }

  if (t.includes('text split')) {
    return [{ key: 'delimiter', label: 'Delimiter (empty = whitespace)', type: 'text', placeholder: ',' }];
  }

  if (t.includes('regex')) {
    return [{ key: 'pattern', label: 'Regex pattern (empty = auto-detect)', type: 'text', placeholder: '\\d+' }];
  }

  if (t.includes('text case')) {
    return [{ key: 'mode', label: 'Case mode', type: 'select', default: 'upper', options: ['upper', 'lower', 'title'] }];
  }

  if (t.includes('counter')) {
    return [{ key: 'varName', label: 'Variable name', type: 'text', default: '__counter' }];
  }

  if (t.includes('base64')) {
    return [{ key: 'mode', label: 'Mode', type: 'select', default: 'auto', options: ['auto', 'encode', 'decode'] }];
  }

  if (t.includes('hash')) {
    return [{ key: 'algorithm', label: 'Algorithm', type: 'select', default: 'djb2', options: ['djb2'] }];
  }

  if (t.includes('template')) {
    return [{ key: 'template', label: 'Template (use {{varName}})', type: 'textarea', placeholder: 'Hello {{name}}!' }];
  }

  if (t.includes('ai if')) {
    return [{ key: 'condition', label: 'Condition prompt', type: 'textarea', placeholder: 'Is the input a question?' }];
  }

  if (t.includes('database')) {
    return [{ key: 'query', label: 'Query', type: 'textarea', placeholder: 'SELECT * FROM users' }];
  }

  if (t.includes('file input')) {
    return [{ key: 'accept', label: 'Accept', type: 'text', default: '*/*' }];
  }

  if (t.includes('host')) {
    return [{ key: 'port', label: 'Port', type: 'text', default: '3000' }];
  }

  if (t.includes('skill')) {
    return [{ key: 'skillName', label: 'Skill name', type: 'text', placeholder: 'web-search' }];
  }

  // Preview, Text Stats, URL Encode — no config needed.
  return [];
}

function NodePropertiesPanel() {
  const panelNodeId = useStore(propertiesPanelNodeId);
  const nodes = useStore(canvasNodes);

  // Close on Escape.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeNodeProperties();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node) {
    return null;
  }

  const fields = getConfigFields(node.title);

  return (
    <div
      className={styles.NodePropertiesOverlay}
      onPointerDown={(e) => {
        // Close when clicking the backdrop (not the panel itself).
        if (e.target === e.currentTarget) {
          closeNodeProperties();
        }
      }}
    >
      <div className={styles.NodePropertiesPanel}>
        {/* Header */}
        <div className={styles.NodePropertiesHeader}>
          <span className={styles.NodePropertiesHeaderIcon} aria-hidden>
            <span className={node.icon} />
          </span>
          <span className={styles.NodePropertiesHeaderTitle}>{node.title}</span>
          <button
            type="button"
            className={styles.NodePropertiesCloseBtn}
            onClick={() => closeNodeProperties()}
            aria-label="Close properties"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>

        {/* Body — config fields */}
        <div className={styles.NodePropertiesBody}>
          {fields.length === 0 ? (
            <div className={styles.NodePropertiesHint}>
              This node has no configuration. It processes its input automatically.
            </div>
          ) : (
            fields.map((field) => (
              <div key={field.key} className={styles.NodePropertiesField}>
                <label className={styles.NodePropertiesLabel} htmlFor={`cfg-${field.key}`}>
                  {field.label}
                </label>
                {field.type === 'textarea' ? (
                  <textarea
                    id={`cfg-${field.key}`}
                    className={styles.NodePropertiesTextarea}
                    value={getNodeConfig(node, field.key, field.default ?? '')}
                    placeholder={field.placeholder ?? ''}
                    onChange={(e) => setNodeConfig(node.id, field.key, e.target.value)}
                  />
                ) : field.type === 'select' ? (
                  <select
                    id={`cfg-${field.key}`}
                    className={styles.NodePropertiesSelect}
                    value={getNodeConfig(node, field.key, field.default ?? '')}
                    onChange={(e) => setNodeConfig(node.id, field.key, e.target.value)}
                  >
                    {field.options?.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`cfg-${field.key}`}
                    type="text"
                    className={styles.NodePropertiesInput}
                    value={getNodeConfig(node, field.key, field.default ?? '')}
                    placeholder={field.placeholder ?? ''}
                    onChange={(e) => setNodeConfig(node.id, field.key, e.target.value)}
                  />
                )}
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div className={styles.NodePropertiesFooter}>
          <button
            type="button"
            className={styles.NodePropertiesDoneBtn}
            onClick={() => closeNodeProperties()}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/*
 * AgentNodePropertiesPanel — the AGENT node's dedicated properties modal.
 * Opens when the user double-clicks an agent node (Autonomous Agent / Sub
 * Agent cards from the "Agent node" section of the nodes library) on the
 * canvas. Rendered in the CENTER of the canvas with a blurred backdrop
 * (same .NodePropertiesOverlay treatment as the utility-node panel).
 *
 * Fields:
 *   - Agent name   → live-renames the card (writes node.mainLabel; the card
 *                    label updates as you type) + becomes the persona name
 *                    in the LLM system prompt at run time.
 *   - Role & persona (system prompt) → REPLACES the default "You are X"
 *     persona line in /api/canvas-agent when set.
 *   - Response style (Concise / Balanced / Detailed) → biases reply length.
 *   - Creativity (Precise / Balanced / Creative) → maps to LLM temperature
 *     (0.2 / 0.7 / 1.0).
 *   - Max response tokens → token cap for the reply (default 200).
 *
 * Esc closes, backdrop click closes, Done closes. All values persist on the
 * node's config and are consumed by runCanvasAutomation → /api/canvas-agent.
 */
function AgentNodePropertiesPanel() {
  const panelNodeId = useStore(agentPropertiesPanelNodeId);
  const nodes = useStore(canvasNodes);

  // Close on Escape.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeAgentPropertiesPanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node || node.kind !== 'agent') {
    return null;
  }

  return (
    <div
      className={styles.NodePropertiesOverlay}
      onPointerDown={(e) => {
        // Close when clicking the backdrop (not the panel itself).
        if (e.target === e.currentTarget) {
          closeAgentPropertiesPanel();
        }
      }}
    >
      <div
        className={styles.NodePropertiesPanel}
        role="dialog"
        aria-modal="true"
        aria-label={`${node.title} properties`}
      >
        {/* Header — robot icon + the node's library title. */}
        <div className={styles.NodePropertiesHeader}>
          <span className={styles.NodePropertiesHeaderIcon} aria-hidden>
            <RobotAgentIcon />
          </span>
          <span className={styles.NodePropertiesHeaderTitle}>{node.title}</span>
          <button
            type="button"
            className={styles.NodePropertiesCloseBtn}
            onClick={() => closeAgentPropertiesPanel()}
            aria-label="Close agent properties"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>

        {/* Body — agent config fields */}
        <div className={styles.NodePropertiesBody}>
          <div className={styles.NodePropertiesField}>
            <label className={styles.NodePropertiesLabel} htmlFor="ag-name">
              Agent name
            </label>
            <input
              id="ag-name"
              type="text"
              className={styles.NodePropertiesInput}
              value={node.mainLabel ?? ''}
              placeholder="AI Agent"
              onChange={(e) => setCanvasNodeMainLabel(node.id, e.target.value)}
            />
            <span className={styles.NodePropertiesHelp}>Shows on the agent card and becomes its persona name.</span>
          </div>

          <div className={styles.NodePropertiesField}>
            <label className={styles.NodePropertiesLabel} htmlFor="ag-prompt">
              Role &amp; persona (system prompt)
            </label>
            <textarea
              id="ag-prompt"
              className={styles.NodePropertiesTextarea}
              value={getNodeConfig(node, 'systemPrompt', '')}
              placeholder={'You are a helpful research assistant. Explain things simply.'}
              onChange={(e) => setNodeConfig(node.id, 'systemPrompt', e.target.value)}
            />
          </div>

          <div className={styles.NodePropertiesRow}>
            <div className={styles.NodePropertiesField}>
              <label className={styles.NodePropertiesLabel} htmlFor="ag-style">
                Response style
              </label>
              <select
                id="ag-style"
                className={styles.NodePropertiesSelect}
                value={getNodeConfig(node, 'responseStyle', 'balanced')}
                onChange={(e) => setNodeConfig(node.id, 'responseStyle', e.target.value)}
              >
                <option value="concise">Concise</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>

            <div className={styles.NodePropertiesField}>
              <label className={styles.NodePropertiesLabel} htmlFor="ag-temp">
                Creativity
              </label>
              <select
                id="ag-temp"
                className={styles.NodePropertiesSelect}
                value={getNodeConfig(node, 'temperature', '0.7')}
                onChange={(e) => setNodeConfig(node.id, 'temperature', e.target.value)}
              >
                <option value="0.2">Precise (0.2)</option>
                <option value="0.7">Balanced (0.7)</option>
                <option value="1.0">Creative (1.0)</option>
              </select>
            </div>
          </div>

          <div className={styles.NodePropertiesField}>
            <label className={styles.NodePropertiesLabel} htmlFor="ag-tokens">
              Max response tokens
            </label>
            <input
              id="ag-tokens"
              type="text"
              inputMode="numeric"
              className={styles.NodePropertiesInput}
              value={getNodeConfig(node, 'maxTokens', '')}
              placeholder="200"
              onChange={(e) => setNodeConfig(node.id, 'maxTokens', e.target.value)}
            />
          </div>
        </div>

        {/* Footer */}
        <div className={styles.NodePropertiesFooter}>
          <button type="button" className={styles.NodePropertiesDoneBtn} onClick={() => closeAgentPropertiesPanel()}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/*
 * LlmNodePropertiesPanel — the LLM node's dedicated properties modal. Opens
 * when the user double-clicks an LLM node (the "LLM" card from the "Agent
 * node" section of the nodes library) on the canvas. Same centered +
 * blurred-backdrop treatment.
 *
 * Fields:
 *   - Model → optional explicit model id forwarded to the SDK (empty = the
 *     account's default model).
 *   - System prompt → replaces the default persona line at run time.
 *   - Temperature → direct LLM temperature (0 / 0.5 / 0.7 / 1.0).
 *   - Max tokens → token cap for the reply (default 200).
 */
function LlmNodePropertiesPanel() {
  const panelNodeId = useStore(llmPropertiesPanelNodeId);
  const nodes = useStore(canvasNodes);

  // Close on Escape.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeLlmPropertiesPanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node || node.kind !== 'llm') {
    return null;
  }

  return (
    <div
      className={styles.NodePropertiesOverlay}
      onPointerDown={(e) => {
        // Close when clicking the backdrop (not the panel itself).
        if (e.target === e.currentTarget) {
          closeLlmPropertiesPanel();
        }
      }}
    >
      <div
        className={styles.NodePropertiesPanel}
        role="dialog"
        aria-modal="true"
        aria-label={`${node.title} properties`}
      >
        {/* Header — brain icon + the node's library title. */}
        <div className={styles.NodePropertiesHeader}>
          <span className={styles.NodePropertiesHeaderIcon} aria-hidden>
            <span className={node.icon} />
          </span>
          <span className={styles.NodePropertiesHeaderTitle}>{node.title}</span>
          <button
            type="button"
            className={styles.NodePropertiesCloseBtn}
            onClick={() => closeLlmPropertiesPanel()}
            aria-label="Close LLM properties"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>

        {/* Body — LLM config fields */}
        <div className={styles.NodePropertiesBody}>
          <div className={styles.NodePropertiesField}>
            <label className={styles.NodePropertiesLabel} htmlFor="llm-model">
              Model
            </label>
            <input
              id="llm-model"
              type="text"
              className={styles.NodePropertiesInput}
              value={getNodeConfig(node, 'model', '')}
              placeholder="default"
              onChange={(e) => setNodeConfig(node.id, 'model', e.target.value)}
            />
            <span className={styles.NodePropertiesHelp}>Leave empty to use the default model.</span>
          </div>

          <div className={styles.NodePropertiesField}>
            <label className={styles.NodePropertiesLabel} htmlFor="llm-prompt">
              System prompt
            </label>
            <textarea
              id="llm-prompt"
              className={styles.NodePropertiesTextarea}
              value={getNodeConfig(node, 'systemPrompt', '')}
              placeholder="You are a precise assistant. Answer step by step."
              onChange={(e) => setNodeConfig(node.id, 'systemPrompt', e.target.value)}
            />
          </div>

          <div className={styles.NodePropertiesRow}>
            <div className={styles.NodePropertiesField}>
              <label className={styles.NodePropertiesLabel} htmlFor="llm-temp">
                Temperature
              </label>
              <select
                id="llm-temp"
                className={styles.NodePropertiesSelect}
                value={getNodeConfig(node, 'temperature', '0.7')}
                onChange={(e) => setNodeConfig(node.id, 'temperature', e.target.value)}
              >
                <option value="0">0 — deterministic</option>
                <option value="0.5">0.5 — focused</option>
                <option value="0.7">0.7 — balanced</option>
                <option value="1.0">1.0 — creative</option>
              </select>
            </div>

            <div className={styles.NodePropertiesField}>
              <label className={styles.NodePropertiesLabel} htmlFor="llm-tokens">
                Max tokens
              </label>
              <input
                id="llm-tokens"
                type="text"
                inputMode="numeric"
                className={styles.NodePropertiesInput}
                value={getNodeConfig(node, 'maxTokens', '')}
                placeholder="200"
                onChange={(e) => setNodeConfig(node.id, 'maxTokens', e.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className={styles.NodePropertiesFooter}>
          <button type="button" className={styles.NodePropertiesDoneBtn} onClick={() => closeLlmPropertiesPanel()}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

/*
 * MemoryTreePanel — the LIVE neural view + memory manager for a memory node.
 * Opened by double-clicking a MEMORY node on the canvas (or the Memory entry
 * in the keyboard-shortcuts panel). Two modes:
 *
 *   ── NEURAL VIEW (default) — a real-time animated rendering of the node's
 *   brain on an HTML canvas, driven by a requestAnimationFrame loop:
 *     - Neurons = stored exchange pairs, arranged as an evenly-spaced
 *       MARKOV RING (chronological angular slots on one circle, magenta
 *       with a soft glow), size = importance, grow-in + outward bloom for
 *       new memories.
 *     - Synapses = real cosine-similarity connections (width = weight)
 *       crossing the ring's open interior as a dense chord web, plus an
 *       always-on chronological perimeter.
 *     - RETRIEVAL CASCADE: when the automation runs, matched neurons FIRE —
 *       they glow red, pulses travel along their synapses, and activation
 *       spreads outward then decays. Watching the tree during a run shows
 *       the brain "thinking".
 *     - Interactions: hover a neuron for a preview tooltip, click for the
 *       full exchange card (pin / delete), wheel to zoom, drag to pan,
 *       double-click to reset the view.
 *     - Episodes (consolidated summaries) render as diamonds; pinned
 *       memories carry a gold ring.
 *
 *   ── MANAGER — the node's stored memories as a plain numbered list: one
 *     row per memory showing the user input and the AI output, nothing
 *     else.
 *
 * The only chrome is the two mode tabs floating in the panel's top-left
 * corner; close with Esc or a backdrop click. The engine bumps the
 * memoryVersion atom on every mutation so this panel re-renders live.
 */
function MemoryTreePanel() {
  const panelNodeId = useStore(memoryTreePanelNodeId);
  const nodes = useStore(canvasNodes);
  const [mode, setMode] = useState<'neural' | 'manager'>('neural');

  useStore(memoryVersion); // re-render on every engine mutation

  // Close on Escape.
  useEffect(() => {
    if (!panelNodeId) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeMemoryTreePanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panelNodeId]);

  /*
   * On open: make sure the engine (IndexedDB) is loaded so the panel never
   * shows a stale-empty brain.
   */
  useEffect(() => {
    if (panelNodeId) {
      ensureMemoryLoaded();
    }
  }, [panelNodeId]);

  if (!panelNodeId) {
    return null;
  }

  const node = nodes.find((n) => n.id === panelNodeId);

  if (!node) {
    return null;
  }

  return (
    <div
      className={styles.MemoryTreeOverlay}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          closeMemoryTreePanel();
        }
      }}
    >
      <div className={styles.MemoryTreePanelCard} role="dialog" aria-modal="true" aria-label={`${node.title} memory`}>
        {/* ── Mode tabs — the only chrome, floating in the top-left corner.
              Redesigned: frosted-glass pill track + a decorative sliding
              magenta thumb (matches the neural brain's accent) that glides
              between the two equal-width tabs. Same buttons, handlers and
              ARIA roles as before — the thumb is purely visual. ── */}
        <div className={styles.MemoryTreeModeToggle} role="tablist" aria-label="Memory view mode">
          <span className={styles.MemoryTreeModeThumb} data-mode={mode} aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'neural'}
            className={classNames(styles.MemoryTreeModeBtn, mode === 'neural' && styles.MemoryTreeModeBtnActive)}
            onClick={() => setMode('neural')}
          >
            <span className="i-ph:graph text-sm" aria-hidden /> Neural view
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'manager'}
            className={classNames(styles.MemoryTreeModeBtn, mode === 'manager' && styles.MemoryTreeModeBtnActive)}
            onClick={() => setMode('manager')}
          >
            <span className="i-ph:list-dashes text-sm" aria-hidden /> Manager
          </button>
        </div>

        {/* ── Body — the neural canvas / the numbered memory list ── */}
        {mode === 'neural' ? (
          <NeuralMemoryCanvas nodeId={panelNodeId} search="" />
        ) : (
          <MemoryManagerPanel nodeId={panelNodeId} search="" />
        )}
      </div>
    </div>
  );
}

/*
 * NeuralMemoryCanvas — the live neural rendering (rAF loop). Reads the LIVE
 * brain object from the engine every frame and mutates visual state in
 * place, so new memories / retrieval cascades animate WITHOUT React
 * re-renders.
 */
function NeuralMemoryCanvas({ nodeId, search }: { nodeId: string; search: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const hoverRef = useRef<{ pair: MemoryPair | null }>({ pair: null });
  const dragRef = useRef({ active: false, moved: false, lastX: 0, lastY: 0 });
  const screenPosRef = useRef(new Map<string, { x: number; y: number; r: number }>());
  const [hoverInfo, setHoverInfo] = useState<{ pair: MemoryPair; x: number; y: number } | null>(null);
  const [selected, setSelected] = useState<MemoryPair | null>(null);

  /*
   * The render loop — one light force-layout step + a full redraw each frame.
   * Zoom/pan live in viewRef (wheel + drag handlers below).
   */
  useEffect(() => {
    const cnv = canvasRef.current;
    const wrap = wrapRef.current;

    if (!cnv || !wrap) {
      return undefined;
    }

    const ctx = cnv.getContext('2d');

    if (!ctx) {
      return undefined;
    }

    let raf = 0;

    const render = () => {
      raf = requestAnimationFrame(render);
      const brain = getLiveBrain(nodeId);
      stepBrainLayout(brain, 1);

      const rect = wrap.getBoundingClientRect();
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      if (cnv.width !== Math.round(w * dpr) || cnv.height !== Math.round(h * dpr)) {
        cnv.width = Math.round(w * dpr);
        cnv.height = Math.round(h * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Pure white surface (the panel's art style).
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);

      const view = viewRef.current;
      const now = Date.now();
      /*
       * World scale — the neural ring is drawn at this fraction of the
       * panel's smaller dimension. Bumped from 0.78 → 0.86 so the circular
       * network reads noticeably larger while still leaving a light margin
       * (ring diameter ≈ 76% of the panel's short side) so neurons never
       * touch the panel edges.
       */
      const world = Math.min(w, h) * 0.86;

      // Screen-space positions (for hit-testing in the pointer handlers).
      const screenPos = screenPosRef.current;

      screenPos.clear();

      for (const p of brain.pairs) {
        const sx = w / 2 + view.tx + (p.fx - 0.5) * world * view.scale;
        const sy = h / 2 + view.ty + (p.fy - 0.5) * world * view.scale;

        screenPos.set(p.id, { x: sx, y: sy, r: 2.5 + p.importance * 3.5 });
      }

      if (brain.pairs.length === 0) {
        // Empty brain — guidance instead of a blank surface.
        ctx.fillStyle = '#9ca3af';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Neural memory is empty.', w / 2, h / 2 - 8);
        ctx.fillText('Connect this node to an agent and run the automation —', w / 2, h / 2 + 14);
        ctx.fillText('every exchange grows a new neuron.', w / 2, h / 2 + 32);

        return;
      }

      const pairById = new Map<string, MemoryPair>(brain.pairs.map((p) => [p.id, p]));
      const wx = (fx: number) => (fx - 0.5) * world;
      const wy = (fy: number) => (fy - 0.5) * world;

      ctx.save();
      ctx.translate(w / 2 + view.tx, h / 2 + view.ty);
      ctx.scale(view.scale, view.scale);
      ctx.lineCap = 'round';

      /*
       * ── Ring guide — the single circle the neurons live on ──
       * One faint orbit marks the Markov ring so the geometry reads even
       * before the layout settles; the center stays open for the chord web.
       */
      if (brain.pairs.length > 0) {
        ctx.lineWidth = 1 / view.scale;
        ctx.strokeStyle = 'rgba(0,0,0,0.08)';
        ctx.beginPath();
        ctx.arc(0, 0, MEMORY_RING_RADIUS * world, 0, Math.PI * 2);
        ctx.stroke();
      }

      // ── Synapses (real cosine-similarity weights) ──
      for (const syn of brain.synapses) {
        const a = pairById.get(syn.from);
        const b = pairById.get(syn.to);

        if (!a || !b) {
          continue;
        }

        const ax = wx(a.fx);
        const ay = wy(a.fy);
        const bx = wx(b.fx);
        const by = wy(b.fy);
        const fireAge = now - Math.max(a.fireTs, b.fireTs);
        const firing = fireAge >= 0 && fireAge < 1600;

        ctx.strokeStyle = firing ? `rgba(0,0,0,${0.14 + syn.weight * 0.5})` : `rgba(0,0,0,${0.07 + syn.weight * 0.24})`;
        ctx.lineWidth = 0.4 + syn.weight * 1.6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
        ctx.stroke();

        // Traveling pulse along firing synapses — the cascade effect.
        if (firing) {
          const t = fireAge / 1600;
          const pulseX = ax + (bx - ax) * t;
          const pulseY = ay + (by - ay) * t;

          ctx.fillStyle = 'rgba(239,68,68,0.85)';
          ctx.beginPath();
          ctx.arc(pulseX, pulseY, 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // ── Neurons ──
      const q = search.trim().toLowerCase();

      for (const p of brain.pairs) {
        const x = wx(p.fx);
        const y = wy(p.fy);

        // Decay the spreading-activation display value.
        p.visualActivation = Math.max(0, p.visualActivation - 0.011);

        const fireGlow = Math.max(p.visualActivation, Math.max(0, 1 - (now - p.fireTs) / 4000) * p.activation * 0.9);
        const grow = Math.min(1, (now - p.bornTs) / 400);
        const r = (2.5 + p.importance * 3.5) * (0.25 + 0.75 * grow);
        const dim =
          q.length > 0 && !p.userMessage.toLowerCase().includes(q) && !p.assistantResponse.toLowerCase().includes(q);

        /*
         * Markov-ring palette — vibrant magenta neurons, each wearing a soft
         * fuchsia halo (the reference aesthetic); dark chords cross the
         * open center of the circle.
         */
        const core = dim ? 'rgba(217,70,239,0.18)' : '#d946ef';

        if (!dim) {
          ctx.fillStyle = 'rgba(217,70,239,0.16)';
          ctx.beginPath();
          ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
          ctx.fill();
        }

        // Episodes render as rotated squares (diamonds) — visually distinct.
        if (p.isEpisode) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = core;
          ctx.fillRect(-r * 0.9, -r * 0.9, r * 1.8, r * 1.8);
          ctx.restore();
        } else {
          ctx.fillStyle = core;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
        }

        // Activation heat — warm fill + halo ring on firing neurons.
        if (fireGlow > 0.05 && !dim) {
          ctx.fillStyle = `rgba(239,68,68,${fireGlow * 0.8})`;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = `rgba(239,68,68,${fireGlow * 0.55})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x, y, r + 3 + fireGlow * 5, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Pinned memories carry a thin gold ring.
        if (p.pinned && !dim) {
          ctx.strokeStyle = 'rgba(245,158,11,0.85)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.arc(x, y, r + 2.2, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Hover highlight — dashed ring.
        if (hoverRef.current.pair?.id === p.id) {
          ctx.strokeStyle = 'rgba(0,0,0,0.65)';
          ctx.lineWidth = 1.2;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.arc(x, y, r + 5, 0, Math.PI * 2);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      ctx.restore();
    };

    raf = requestAnimationFrame(render);

    // Wheel zoom (native listener — preventDefault needs passive:false).
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();

      const view = viewRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.9;
      const ns = Math.max(0.5, Math.min(3, view.scale * factor));
      const rect = cnv.getBoundingClientRect();
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;
      const wxp = (mx - view.tx) / view.scale;
      const wyp = (my - view.ty) / view.scale;

      view.tx = mx - wxp * ns;
      view.ty = my - wyp * ns;
      view.scale = ns;
    };

    cnv.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(raf);
      cnv.removeEventListener('wheel', onWheel);
    };
  }, [nodeId, search]);

  /** Hit-test: nearest neuron within 12px of a canvas-relative point. */
  const hitTest = (clientX: number, clientY: number): MemoryPair | null => {
    const cnv = canvasRef.current;

    if (!cnv) {
      return null;
    }

    const rect = cnv.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: MemoryPair | null = null;
    let bestDist = 12;

    const brain = getLiveBrain(nodeId);

    for (const p of brain.pairs) {
      const pos = screenPosRef.current.get(p.id);

      if (!pos) {
        continue;
      }

      const d = Math.hypot(pos.x - x, pos.y - y);

      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }

    return best;
  };

  return (
    <div className={styles.MemoryTreeCanvasWrap} ref={wrapRef}>
      <canvas
        ref={canvasRef}
        className={styles.MemoryTreeCanvas}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { active: true, moved: false, lastX: e.clientX, lastY: e.clientY };
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;

          if (drag.active) {
            const dx = e.clientX - drag.lastX;
            const dy = e.clientY - drag.lastY;

            if (Math.abs(dx) + Math.abs(dy) > 2) {
              drag.moved = true;
            }

            viewRef.current.tx += dx;
            viewRef.current.ty += dy;
            drag.lastX = e.clientX;
            drag.lastY = e.clientY;

            return;
          }

          // Hover hit-test → tooltip.
          const pair = hitTest(e.clientX, e.clientY);

          hoverRef.current.pair = pair;

          const rect = e.currentTarget.getBoundingClientRect();

          setHoverInfo(pair ? { pair, x: e.clientX - rect.left, y: e.clientY - rect.top } : null);
        }}
        onPointerUp={(e) => {
          const drag = dragRef.current;

          drag.active = false;

          // A click (no pan) on a neuron opens the detail card.
          if (!drag.moved) {
            setSelected(hitTest(e.clientX, e.clientY));
          }
        }}
        onDoubleClick={() => {
          viewRef.current = { scale: 1, tx: 0, ty: 0 };
        }}
      />

      {/* Hover tooltip — a compact preview of the hovered neuron. */}
      {hoverInfo && !selected && (
        <div className={styles.NeuralTooltip} style={{ left: hoverInfo.x + 14, top: hoverInfo.y + 14 }}>
          <div className={styles.NeuralTooltipUser}>{hoverInfo.pair.userMessage.slice(0, 120)}</div>
          {hoverInfo.pair.assistantResponse && (
            <div className={styles.NeuralTooltipAssistant}>{hoverInfo.pair.assistantResponse.slice(0, 120)}</div>
          )}
          <div className={styles.NeuralTooltipMeta}>
            {hoverInfo.pair.isEpisode ? 'episode' : 'exchange'} · {new Date(hoverInfo.pair.ts).toLocaleString()} · hits{' '}
            {hoverInfo.pair.hitCount}
          </div>
        </div>
      )}

      {/* Detail card — the full exchange + actions. */}
      {selected && (
        <div className={styles.NeuralDetail}>
          <div className={styles.NeuralDetailHeader}>
            <span className={styles.NeuralDetailTitle}>{selected.isEpisode ? 'Consolidated episode' : 'Stored exchange'}</span>
            <button type="button" className={styles.NeuralDetailClose} onClick={() => setSelected(null)} aria-label="Close detail">
              <span className="i-ph:x-bold" aria-hidden />
            </button>
          </div>

          <div className={styles.NeuralDetailBlock}>
            <div className={styles.NeuralDetailLabel}>User</div>
            <div className={styles.NeuralDetailText}>{selected.userMessage}</div>
          </div>

          {selected.assistantResponse && (
            <div className={styles.NeuralDetailBlock}>
              <div className={styles.NeuralDetailLabel}>Assistant</div>
              <div className={styles.NeuralDetailText}>{selected.assistantResponse}</div>
            </div>
          )}

          <div className={styles.NeuralDetailMeta}>
            {new Date(selected.ts).toLocaleString()} · importance {(selected.importance * 100).toFixed(0)}% · hits{' '}
            {selected.hitCount} · {selected.source}
            {selected.isEpisode ? ` · ${selected.absorbedCount} exchanges compressed` : ''}
          </div>

          <div className={styles.NeuralDetailActions}>
            <button
              type="button"
              className={classNames(styles.NeuralDetailAction, selected.pinned && styles.NeuralDetailActionPinned)}
              onClick={() => {
                toggleMemoryPin(selected.id)
                  .then(() => {
                    setSelected({ ...selected, pinned: !selected.pinned });
                    toast.success(selected.pinned ? 'Unpinned' : 'Pinned — protected from consolidation');
                  })
                  .catch(() => toast.error('Could not pin'));
              }}
            >
              <span className={selected.pinned ? 'i-ph:push-pin-slash' : 'i-ph:push-pin'} aria-hidden />
              {selected.pinned ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              className={styles.NeuralDetailActionDanger}
              onClick={() => {
                deleteMemoryPair(selected.id)
                  .then(() => {
                    setSelected(null);
                    toast.success('Memory deleted');
                  })
                  .catch(() => toast.error('Could not delete'));
              }}
            >
              <span className="i-ph:trash" aria-hidden /> Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/*
 * MemoryManagerPanel — the node's stored memories as a plain numbered list:
 * one row per memory showing its number, the user input and the AI output.
 * Nothing else — the list re-renders live on every engine mutation.
 */
function MemoryManagerPanel({ nodeId, search }: { nodeId: string; search: string }) {
  useStore(memoryVersion); // re-render on every engine mutation

  const q = search.trim().toLowerCase();
  const pairs = getMemoryPairs(nodeId).filter(
    (p) => !q || p.userMessage.toLowerCase().includes(q) || p.assistantResponse.toLowerCase().includes(q),
  );

  return (
    <div className={styles.MemoryManager}>
      {/* The numbered memory rows */}
      <div className={styles.MemoryManagerList}>
        {pairs.length === 0 ? (
          <div className={styles.MemoryManagerEmpty}>No memories yet.</div>
        ) : (
          pairs.map((pair, index) => <MemoryManagerRow key={pair.id} pair={pair} index={index} />)
        )}
      </div>
    </div>
  );
}

/** One memory row — the number, the user input and the AI output. */
function MemoryManagerRow({ pair, index }: { pair: MemoryPair; index: number }) {
  return (
    <div className={styles.MemoryManagerRow} data-episode={pair.isEpisode}>
      <div className={styles.MemoryManagerRowHeader}>
        <span className={styles.MemoryManagerRowNumber}>{index + 1}</span>

        <div className={styles.MemoryManagerRowPreview}>
          <div className={styles.MemoryManagerRowUser}>{pair.userMessage}</div>
          {pair.assistantResponse && <div className={styles.MemoryManagerRowAssistant}>{pair.assistantResponse}</div>}
        </div>
      </div>
    </div>
  );
}

/*
 * KeyboardShortcutsPanel — the centered modal panel opened by the header's
 * keyboard icon button. Covers the COMPLETE canvas (header + canvas + nodes
 * library) with a blurred backdrop; the panel itself is centered via flex.
 *
 * Every shortcut entry is a real, clickable BUTTON that dispatches the SAME
 * store action the actual key combination fires — the panel doubles as a
 * control surface, not just a legend. Sections:
 *   - Edit            → Copy / Cut / Paste / Duplicate / Delete (selection-guarded)
 *   - History         → Undo / Redo
 *   - Canvas view     → Fit view / Toggle grid
 *   - Advanced features → Group / Ungroup / Drill into / Drill out / Comments /
 *                         Knowledge / MCP / Long-term memory / Run automation
 *   - Panel           → Close panel (Esc)
 *
 * Three ways to close: the X button, the "Esc — Close panel" card, the real
 * Escape key (capture-phase listener), or clicking the blurred backdrop.
 */
function KeyboardShortcutsPanel() {
  const open = useStore(keyboardShortcutsPanelOpen);
  const drillStack = useStore(groupDrillStack);

  /*
   * Platform-aware modifier labels — ⌘ on macOS, Ctrl elsewhere.
   */
  const mod = isMac ? '⌘' : 'Ctrl';
  const shift = '⇧';

  /*
   * Escape listener (CAPTURE phase so it pre-empts the Header's own menu-close
   * Escape handler). Attached only while the panel is open.
   */
  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeKeyboardShortcutsPanel();
      }
    };

    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  if (!open) {
    return null;
  }

  /*
   * The shortcut catalogue. Each item's run() dispatches the SAME action the
   * real key combination fires. Selection-guarded ops toast an actionable
   * message (and keep the panel open) when their precondition isn't met.
   */
  const sections: Array<{
    label: string;
    items: Array<{ keys: string[]; label: string; hint?: string; run: () => void }>;
  }> = [
    {
      label: 'Edit',
      items: [
        {
          keys: [mod, 'C'],
          label: 'Copy',
          hint: 'Copy selected nodes',
          run: () => {
            if (selectedCanvasIds.get().length === 0) {
              toast.info('Select a node first');
              return;
            }
            copySelectedCanvasNodes();
            toast.success('Copied');
          },
        },
        {
          keys: [mod, 'X'],
          label: 'Cut',
          hint: 'Copy + remove selected nodes',
          run: () => {
            if (selectedCanvasIds.get().length === 0) {
              toast.info('Select a node first');
              return;
            }
            cutSelectedCanvasNodes();
            toast.success('Cut');
          },
        },
        {
          keys: [mod, 'V'],
          label: 'Paste',
          hint: 'Paste clipboard nodes',
          run: () => {
            pasteCanvasNodes();
            toast.success('Pasted');
          },
        },
        {
          keys: [mod, 'D'],
          label: 'Duplicate',
          hint: 'Duplicate selected nodes',
          run: () => {
            if (selectedCanvasIds.get().length === 0) {
              toast.info('Select a node first');
              return;
            }
            duplicateSelectedCanvasNodes();
            toast.success('Duplicated');
          },
        },
        {
          keys: ['Del'],
          label: 'Delete',
          hint: 'Remove selected nodes',
          run: () => {
            if (selectedCanvasIds.get().length === 0) {
              toast.info('Select a node first');
              return;
            }
            deleteSelectedCanvasNodes();
            toast.success('Deleted');
          },
        },
      ],
    },
    {
      label: 'History',
      items: [
        {
          keys: [mod, 'Z'],
          label: 'Undo',
          hint: 'Undo the last canvas action (add, move, connect, delete…)',
          run: () => workbenchStore.dispatchCanvasCommand('undo'),
        },
        {
          keys: [mod, shift, 'Z'],
          label: 'Redo',
          hint: isMac ? 'Redo the last undone action' : 'Redo the last undone action — or Ctrl+Y',
          run: () => workbenchStore.dispatchCanvasCommand('redo'),
        },
      ],
    },
    {
      label: 'Canvas view',
      items: [
        {
          keys: ['F'],
          label: 'Fit view',
          hint: 'Zoom to fit all nodes',
          run: () => workbenchStore.dispatchCanvasCommand('fit'),
        },
        {
          keys: ['G'],
          label: 'Toggle grid',
          hint: 'Show / hide the dot grid',
          run: () => workbenchStore.toggleCanvasGrid(),
        },
      ],
    },
    {
      label: 'Advanced features',
      items: [
        {
          keys: [mod, 'G'],
          label: 'Group selected',
          hint: 'Bundle 2+ selected nodes into a sub-flow',
          run: () => {
            const id = groupSelectedNodes();

            if (!id) {
              toast.info('Select 2+ nodes to group');
              return;
            }
            toast.success('Grouped');
          },
        },
        {
          keys: [mod, shift, 'G'],
          label: 'Ungroup',
          hint: 'Dissolve the selected group',
          run: () => {
            const ids = selectedCanvasIds.get();
            const group = canvasNodes.get().find((n) => ids.includes(n.id) && n.kind === 'group');

            if (!group) {
              toast.info('Select a group node to ungroup');
              return;
            }
            ungroupNode(group.id);
            toast.success('Ungrouped');
          },
        },
        {
          keys: ['Enter'],
          label: 'Drill into group',
          hint: 'Enter the selected group\u2019s sub-flow',
          run: () => {
            const ids = selectedCanvasIds.get();

            if (ids.length !== 1) {
              toast.info('Select a single group node first');
              return;
            }
            const node = canvasNodes.get().find((n) => n.id === ids[0]);

            if (node?.kind !== 'group') {
              toast.info('Select a group node first');
              return;
            }
            drillIntoGroup(node.id);
          },
        },
        {
          keys: ['Esc'],
          label: 'Drill out of group',
          hint: 'Back up one level',
          run: () => {
            if (groupDrillStack.get().length === 0) {
              toast.info('Already at root level');
              return;
            }
            drillOutOfGroup();
          },
        },
        {
          keys: ['C'],
          label: 'Open comments',
          hint: 'Comment thread for the selected node',
          run: () => {
            const ids = selectedCanvasIds.get();

            if (ids.length !== 1) {
              toast.info('Select a single node first');
              return;
            }
            openCommentsPanel(ids[0]);
          },
        },
        {
          keys: ['K'],
          label: 'Open knowledge base',
          hint: 'RAG documents for the selected node',
          run: () => {
            const ids = selectedCanvasIds.get();

            if (ids.length !== 1) {
              toast.info('Select a single node first');
              return;
            }
            openKnowledgePanel(ids[0]);
          },
        },
        {
          keys: ['M'],
          label: 'Open MCP config',
          hint: 'MCP server for the selected node',
          run: () => {
            const ids = selectedCanvasIds.get();

            if (ids.length !== 1) {
              toast.info('Select a single node first');
              return;
            }
            openMcpPanel(ids[0]);
          },
        },
        {
          keys: [mod, shift, 'L'],
          label: 'Open long-term memory',
          hint: 'Persistent memories (needs a Memory node)',
          run: () => {
            const memNode = canvasNodes.get().find((n) => n.kind === 'memory');

            if (!memNode) {
              toast.info('Add a Memory node to view long-term memory');
              return;
            }
            openMemoryTreePanel(memNode.id);
          },
        },
        {
          keys: [mod, 'Enter'],
          label: 'Run automation',
          hint: 'Walk the whole graph',
          run: () => {
            runCanvasAutomation({});
          },
        },
      ],
    },
    {
      label: 'Panel',
      items: [
        {
          keys: ['Esc'],
          label: 'Close panel',
          hint: 'Dismiss this shortcuts panel',
          run: () => closeKeyboardShortcutsPanel(),
        },
      ],
    },
  ];

  return (
    <div
      className={styles.KeyboardShortcutsOverlay}
      onPointerDown={(e) => {
        // Close only when clicking the blurred backdrop itself, not the panel.
        if (e.target === e.currentTarget) {
          closeKeyboardShortcutsPanel();
        }
      }}
    >
      <div className={styles.KeyboardShortcutsPanel} role="dialog" aria-label="Keyboard shortcuts">
        <div className={styles.KeyboardShortcutsHeader}>
          <div className={styles.KeyboardShortcutsTitleGroup}>
            <span className={styles.KeyboardShortcutsTitleIcon} aria-hidden>
              <span className="i-ph:keyboard" />
            </span>
            <div>
              <div className={styles.KeyboardShortcutsTitle}>Keyboard shortcuts</div>
              <div className={styles.KeyboardShortcutsSubtitle}>
                Click any shortcut to run it — {drillStack.length > 0 ? 'inside a group · ' : ''}Esc closes
              </div>
            </div>
          </div>
          <button
            type="button"
            className={styles.KeyboardShortcutsClose}
            onClick={() => closeKeyboardShortcutsPanel()}
            aria-label="Close keyboard shortcuts panel"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>
        <div className={styles.KeyboardShortcutsBody}>
          {sections.map((section) => (
            <div key={section.label} className={styles.KeyboardShortcutsSection}>
              <div className={styles.KeyboardShortcutsSectionLabel}>{section.label}</div>
              <div className={styles.KeyboardShortcutsGrid}>
                {section.items.map((item) => (
                  <button key={item.label} type="button" className={styles.KeyboardShortcutCard} onClick={item.run}>
                    <span className={styles.KeyboardShortcutKeys}>
                      {item.keys.map((k, i) => (
                        <Fragment key={`${item.label}-${k}-${i}`}>
                          {i > 0 && <span className={styles.KeyboardShortcutPlus}>+</span>}
                          <kbd className={styles.KeyboardShortcutKey}>{k}</kbd>
                        </Fragment>
                      ))}
                    </span>
                    <span className={styles.KeyboardShortcutLabelGroup}>
                      <span className={styles.KeyboardShortcutLabel}>{item.label}</span>
                      {item.hint && <span className={styles.KeyboardShortcutHint}>{item.hint}</span>}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/*
 * GroupSelectedShortcuts — headless (renders nothing). Owns the GLOBAL keydown
 * listener for the advanced-feature key bindings:
 *   Feature #1 grouping:
 *     - Cmd/Ctrl+G          → group the selected nodes (needs 2+)
 *     - Cmd/Ctrl+Shift+G    → ungroup the selected group node
 *     - Enter (single group)→ drill into the group
 *     - Esc                 → drill out of the current group (only when a drill
 *                             level is active AND no overlay panel is open)
 *   Feature #3/#6/#7 panels (single node selected):
 *     - C → open the comment thread
 *     - K → open the knowledge base
 *     - M → open the MCP config
 *   Feature #5 long-term memory:
 *     - Cmd/Ctrl+Shift+L    → open the first memory node's panel (the live
 *                             neural view + memory manager)
 *   Run:
 *     - Cmd/Ctrl+Enter     → run the whole automation
 *
 * All bindings bail when the user is typing in an input / textarea /
 * contenteditable so they never clobber text entry.
 */
function GroupSelectedShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      /*
       * Never hijack keystrokes while the user is typing. contentEditable
       * check covers rich-text inputs too.
       */
      const active = document.activeElement as HTMLElement | null;
      const inEditable =
        !!active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable);

      if (inEditable) {
        return;
      }

      const modKey = e.metaKey || e.ctrlKey;

      /*
       * FEATURE #1 — group the selection (Cmd/Ctrl+G, no Shift).
       */
      if (modKey && !e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        const id = groupSelectedNodes();

        if (id) {
          toast.success('Grouped — double-click the group to enter it');
        } else {
          toast.info('Select 2+ nodes to group');
        }
        return;
      }

      /*
       * FEATURE #1 — ungroup (Cmd/Ctrl+Shift+G).
       */
      if (modKey && e.shiftKey && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        const ids = selectedCanvasIds.get();
        const group = canvasNodes.get().find((n) => ids.includes(n.id) && n.kind === 'group');

        if (group) {
          ungroupNode(group.id);
          toast.success('Ungrouped');
        } else {
          toast.info('Select a group node to ungroup');
        }
        return;
      }

      /*
       * FEATURE #1 — drill into a group (Enter with a single group selected).
       * Falls through silently when the selection isn't a single group so other
       * Enter handlers (button activation) still work.
       */
      if (e.key === 'Enter' && !modKey && !e.shiftKey && !e.altKey) {
        const ids = selectedCanvasIds.get();

        if (ids.length === 1) {
          const node = canvasNodes.get().find((n) => n.id === ids[0]);

          if (node?.kind === 'group') {
            e.preventDefault();
            drillIntoGroup(node.id);
            return;
          }
        }
      }

      /*
       * FEATURE #1 — drill out (Esc). Only fires when a drill level is active
       * AND no overlay panel is open (the panels' own Esc handlers run first
       * because they attach on open — this listener must not steal their Esc).
       */
      if (e.key === 'Escape') {
        const anyOverlayOpen =
          propertiesPanelNodeId.get() !== null ||
          memoryTreePanelNodeId.get() !== null ||
          commentsPanelNodeId.get() !== null ||
          knowledgePanelNodeId.get() !== null ||
          mcpPanelNodeId.get() !== null ||
          keyboardShortcutsPanelOpen.get();

        if (!anyOverlayOpen && groupDrillStack.get().length > 0) {
          drillOutOfGroup();
        }
        return;
      }

      /*
       * Single-letter panel shortcuts — only with a single node selected and
       * no modifiers.
       */
      if (!modKey && !e.shiftKey && !e.altKey) {
        const ids = selectedCanvasIds.get();

        if (ids.length === 1) {
          const key = e.key.toLowerCase();

          if (key === 'c') {
            e.preventDefault();
            openCommentsPanel(ids[0]);
            return;
          }

          if (key === 'k') {
            e.preventDefault();
            openKnowledgePanel(ids[0]);
            return;
          }

          if (key === 'm') {
            e.preventDefault();
            openMcpPanel(ids[0]);
            return;
          }
        }
      }

      /*
       * FEATURE #5 — long-term memory viewer (Cmd/Ctrl+Shift+L).
       */
      if (modKey && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        const memNode = canvasNodes.get().find((n) => n.kind === 'memory');

        if (memNode) {
          openMemoryTreePanel(memNode.id);
        } else {
          toast.info('Add a Memory node to view long-term memory');
        }
        return;
      }

      /*
       * RUN — kick off the automation (Cmd/Ctrl+Enter).
       */
      if (modKey && e.key === 'Enter') {
        e.preventDefault();
        runCanvasAutomation({});
        return;
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return null;
}

function ActionStepsBar() {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [canLeft, setCanLeft] = useState(false);
  const [canRight, setCanRight] = useState(true);
  const collapsed = useStore(nodesLibraryCollapsed);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;

    if (!el) {
      return;
    }

    setCanLeft(el.scrollLeft > 4);
    setCanRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;

    if (!el) {
      return;
    }

    el.addEventListener('scroll', updateScrollState, { passive: true });

    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);

    return () => {
      el.removeEventListener('scroll', updateScrollState);
      ro.disconnect();
    };
  }, [updateScrollState]);

  const scrollBy = (dir: 'left' | 'right') => {
    const el = scrollRef.current;

    if (!el) {
      return;
    }

    el.scrollBy({ left: dir === 'right' ? 260 : -260, behavior: 'smooth' });
  };

  return (
    <div className={styles.ActionStepsBar}>
      <div className={styles.ActionStepsHeader}>
        <span className={styles.ActionStepsTitle}>Nodes library</span>
        <div className={styles.ActionStepsHeaderRight}>
          <span className={styles.ActionStepsCount}>
            {SAMPLE_ACTION_SECTIONS.reduce((n, s) => n + s.steps.length, 0)} nodes
          </span>
          {/*
           * Collapse/expand toggle. A simple caret arrow in the top-right of the
           * nodes library header. Clicking collapses the whole library panel
           * downward (hides the scroll area) so the canvas above expands to fill
           * the freed space. Clicking again re-expands it. The caret points down
           * when expanded (click to collapse down) and up when collapsed.
           */}
          <button
            type="button"
            className={styles.LibraryCollapseToggle}
            onClick={toggleNodesLibrary}
            aria-label={collapsed ? 'Expand nodes library' : 'Collapse nodes library'}
            aria-expanded={!collapsed}
            title={collapsed ? 'Expand nodes library' : 'Collapse nodes library'}
          >
            <span className={collapsed ? 'i-ph:caret-up text-base' : 'i-ph:caret-down text-base'} />
          </button>
        </div>
      </div>
      <div className={styles.ActionStepsScrollWrap}>
        <button
          type="button"
          className={classNames(styles.ScrollBtn, styles.ScrollLeft)}
          onClick={() => scrollBy('left')}
          disabled={!canLeft}
          aria-label="Scroll steps left"
          title="Scroll left"
        >
          <span className="i-ph:caret-left text-base" />
        </button>
        <div
          ref={scrollRef}
          className={classNames(styles.ActionStepsScroll, 'modern-scrollbar')}
        >
          {SAMPLE_ACTION_SECTIONS.map((section) => (
            <Fragment key={section.id}>
              <div
                className={styles.SectionDivider}
                role="separator"
                aria-label={section.label}
                title={section.label}
              >
                <span className={styles.SectionDividerIcon}>
                  <NodeIcon icon={section.icon} />
                </span>
                <span className={styles.SectionDividerLabel}>{section.shortLabel}</span>
              </div>
              {section.steps.map((step) => (
                <ActionStepCard key={step.id} step={step} sectionId={section.id} />
              ))}
            </Fragment>
          ))}
        </div>
        <button
          type="button"
          className={classNames(styles.ScrollBtn, styles.ScrollRight)}
          onClick={() => scrollBy('right')}
          disabled={!canRight}
          aria-label="Scroll steps right"
          title="Scroll right"
        >
          <span className="i-ph:caret-right text-base" />
        </button>
      </div>
    </div>
  );
}

const STATUS_LABELS: Record<ActionStepStatus, string> = {
  done: 'Done',
  running: 'Running',
  queued: 'Queued',
  failed: 'Failed',
};

function ActionStepCard({ step, sectionId }: { step: ActionStep; sectionId: string }) {
  const statusClass = (styles as any)[`status_${step.status}`];
  const source = useStore(dragSource);
  const isDragging = source?.step.id === step.id;

  // Trigger-section nodes render as the distinctive bolt + port card once
  // placed on the canvas. Agent-section nodes share the same dark-square icon
  // chip + outline as triggers (minus the red bolt badge). Every other section
  // uses the default compact card.
  const kind = step.kind ?? (sectionId === 'trigger' ? 'trigger' : sectionId === 'agent' ? 'agent' : 'action');

  /*
   * Begin a library→canvas drag. We do NOT call setPointerCapture here: if we
   * did, pointerup would fire on the card instead of the canvas, and the
   * canvas could never receive the drop. Instead the global DragController
   * tracks pointermove, and the canvas's own onPointerUp handles the drop.
   *
   * The offset (pointer position relative to the card's top-left) is recorded
   * so the DragGhost stays anchored to the exact grab point rather than
   * snapping its corner to the cursor. The `kind` is carried on the step so
   * the placed node knows which card variant to render.
   */
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) {
      return; // ignore non-primary buttons
    }

    const rect = e.currentTarget.getBoundingClientRect();
    startDrag(
      { ...step, kind },
      e.clientX,
      e.clientY,
      e.clientX - rect.left,
      e.clientY - rect.top,
    );
    e.preventDefault();
  };

  return (
    <div
      className={classNames(
        styles.ActionStepCard,
        statusClass,
        styles.DraggableCard,
        isDragging && styles.DraggableCardDragging,
      )}
      onPointerDown={onPointerDown}
      title={`Drag "${step.title}" onto the canvas`}
    >
      <div className={styles.ActionStepIcon}>
        <NodeIcon icon={step.icon} />
      </div>
      <div className={styles.ActionStepBody}>
        <div className={styles.ActionStepTitle}>{step.title}</div>
        {step.detail && <div className={styles.ActionStepDetail}>{step.detail}</div>}
      </div>
      <div className={styles.ActionStepStatus}>
        <span className={classNames(styles.ActionStepStatusIcon)}>
          {step.status === 'done' && <span className="i-ph:check" />}
          {step.status === 'running' && (
            <span className={classNames('i-ph:spinner-gap', styles.spin)} />
          )}
          {step.status === 'queued' && <span className="i-ph:clock" />}
          {step.status === 'failed' && <span className="i-ph:x" />}
        </span>
        {STATUS_LABELS[step.status]}
      </div>
    </div>
  );
}
