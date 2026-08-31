import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLoaderData } from '@remix-run/react';
import { useStore } from '@nanostores/react';
import { toast } from 'react-toastify';
import { classNames } from '~/utils/classNames';
import {
  canvasNodes,
  canvasEdges,
  canvasSurfaceEl,
  canvasTransform,
  connectionSource,
  connectionPointer,
  getVisibleNodes,
  moveCanvasNode,
  removeCanvasEdge,
  setCanvasNodeText,
  setCanvasNodeColor,
  setCanvasNodeTitle,
  startConnection,
  updateConnectionPointer,
  endConnection,
  selectedCanvasIds,
  selectCanvasNode,
  clearCanvasSelection,
  runningCanvasNodeIds,
  setRunningCanvasNodes,
  runCanvasAutomation,
  clearNodeStatuses,
  STICKY_COLORS,
  STICKY_DEFAULT_WIDTH,
  STICKY_DEFAULT_HEIGHT,
  getStickyColor,
  type CanvasNode,
  type CanvasEdge,
  type CanvasNodeKind,
} from '~/lib/stores/canvasNodes';
import workbenchStyles from '~/components/workbench/Workbench.module.scss';
import styles from './SharedWorkflowEditor.module.scss';
import type { loader as loaderRoute } from '~/routes/workflow.$id';

/*
 * SharedWorkflowEditor — the INTERACTIVE client view for /workflow/:id (the
 * share link).
 *
 * Renders the REAL automation, not a picture of it: the share page seeds the
 * shared {nodes, edges} into the app's REAL canvas stores
 * (canvasNodes/canvasEdges) and renders them with the EDITOR'S OWN node-card
 * + wire classes (Workbench.module.scss), so every card looks pixel-identical
 * to the workbench canvas. The page is fully workable:
 *
 *   - ARRANGE — drag any node to move it (canvas-space, zoom-aware).
 *   - CONNECT — press a node's output port (right edge, memory top edge, or
 *     the agent's bottom "+" square) and drag onto a target card to wire them.
 *   - DISCONNECT — click any wire to remove that connection.
 *   - RUN — the toolbar's Run button drives the SAME runCanvasAutomation
 *     engine the workbench uses (trigger→agent→utility walk, node pulses in
 *     execution order, real /api/canvas-agent calls for agent/LLM nodes,
 *     conditional + parallel branching), with a live run log panel.
 *
 * Page chrome is deliberately minimal (the user asked for "only the canvas
 * with the automation in the centre"): a slim floating toolbar (name + Run +
 * Reset layout), zoom controls bottom-right, and a run log that only appears
 * when a run starts. No header, no chat, no library, no workbench.
 *
 * Edits are LOCAL to the visitor's browser session (the share is read-only
 * on the server); Reset layout restores the original shared arrangement.
 */

/* ── Card geometry (mirrors Workbench.client.tsx constants) ─────────────── */

const TRIGGER_CARD_WIDTH = 64;
const TRIGGER_CARD_HEIGHT = 64;
const AGENT_CARD_WIDTH = 168;
const AGENT_CARD_HEIGHT = 64;
const MEMORY_CARD_SIZE = 64;
const AITOOL_CARD_SIZE = 52;
const ACTION_CARD_SIZE = 64;

/* ── Zoom tuning (mirrors the editor's module constants) ────────────────── */

const ZOOM_MIN = 0.25;
const ZOOM_MAX = 1.5;
const ZOOM_STEP = 1.2;
const ZOOM_WHEEL_SENSITIVITY = 0.0017;
const ZOOM_EASE = 0.3;

function clampZoomValue(z: number) {
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
}

/* ── Port geometry (mirrors the editor's helpers) ────────────────────────── */

function getOutputPortPosition(node: CanvasNode, sourcePort?: 'right' | 'bottom'): { x: number; y: number } {
  let port: 'right' | 'bottom' | undefined = sourcePort;

  if (!port) {
    const connSrc = connectionSource.get();
    port = connSrc?.portRole;
  }

  if (node.kind === 'agent' && port === 'bottom') {
    return { x: node.x + 149, y: node.y + 90 };
  }

  if (node.kind === 'trigger' || node.kind === 'input') {
    return { x: node.x + TRIGGER_CARD_WIDTH, y: node.y + TRIGGER_CARD_HEIGHT / 2 };
  }

  if (node.kind === 'agent') {
    return { x: node.x + AGENT_CARD_WIDTH, y: node.y + AGENT_CARD_HEIGHT / 2 };
  }

  if (node.kind === 'memory' || node.kind === 'llm') {
    return { x: node.x + MEMORY_CARD_SIZE / 2, y: node.y };
  }

  if (node.kind === 'aitool') {
    return { x: node.x + AITOOL_CARD_SIZE / 2, y: node.y };
  }

  if (node.kind === 'sticky') {
    return { x: node.x + (node.width ?? STICKY_DEFAULT_WIDTH), y: node.y + (node.height ?? STICKY_DEFAULT_HEIGHT) / 2 };
  }

  return { x: node.x + ACTION_CARD_SIZE, y: node.y + ACTION_CARD_SIZE / 2 };
}

function getInputPortPosition(node: CanvasNode, source?: CanvasNode): { x: number; y: number } {
  if (source?.kind === 'aitool' && node.kind === 'agent') {
    return { x: node.x + 149, y: node.y + 90 };
  }

  if (source?.kind === 'input' && node.kind === 'agent') {
    return { x: node.x + (node.width ?? AGENT_CARD_WIDTH) - 18, y: node.y + AGENT_CARD_HEIGHT };
  }

  if (source?.kind === 'memory' && node.kind === 'agent') {
    return { x: node.x + 128, y: node.y + AGENT_CARD_HEIGHT };
  }

  if (source?.kind === 'llm' && node.kind === 'agent') {
    return { x: node.x + 18, y: node.y + AGENT_CARD_HEIGHT };
  }

  const height = node.kind === 'agent' ? AGENT_CARD_HEIGHT : TRIGGER_CARD_HEIGHT;

  return { x: node.x, y: node.y + height / 2 };
}

/* Bounding box of a node's card footprint (captions included by callers). */
function nodeBounds(n: CanvasNode): { x: number; y: number; w: number; h: number } {
  switch (n.kind) {
    case 'agent': {
      return { x: n.x, y: n.y, w: AGENT_CARD_WIDTH, h: 100 };
    }
    case 'memory':
    case 'llm': {
      return { x: n.x, y: n.y, w: MEMORY_CARD_SIZE, h: MEMORY_CARD_SIZE };
    }
    case 'aitool': {
      return { x: n.x, y: n.y, w: AITOOL_CARD_SIZE, h: AITOOL_CARD_SIZE };
    }
    case 'sticky': {
      return { x: n.x, y: n.y, w: n.width ?? STICKY_DEFAULT_WIDTH, h: n.height ?? STICKY_DEFAULT_HEIGHT };
    }
    default: {
      return { x: n.x, y: n.y, w: ACTION_CARD_SIZE, h: ACTION_CARD_SIZE };
    }
  }
}

/* ── Wire routing — orthogonal elbow (same shape language as the editor) ─── */

function elbowPath(s: { x: number; y: number }, t: { x: number; y: number }): string {
  const midX = (s.x + t.x) / 2;

  return `M ${s.x} ${s.y} L ${midX} ${s.y} L ${midX} ${t.y} L ${t.x} ${t.y}`;
}

/* ── The editor's robot icon (svg:robot-agent sentinel) ──────────────────── */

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

function NodeIcon({ icon, className }: { icon: string; className?: string }) {
  if (icon === 'svg:robot-agent') {
    return <RobotAgentIcon className={className} />;
  }

  return <span className={classNames(icon, className)} />;
}

/* ── Output port (interactive — starts a connection drag) ────────────────── */

function OutputPort({ nodeId, bottom }: { nodeId: string; bottom?: boolean }) {
  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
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

    startConnection(nodeId, canvasX, canvasY, bottom ? 'bottom' : undefined);
  };

  if (bottom) {
    return (
      <span
        className={classNames(workbenchStyles.AgentPlusSquare, workbenchStyles.AgentPlusSquareInteractive)}
        onPointerDown={onPointerDown}
        data-port-role="output"
        aria-label="Agent bottom port — drag to connect"
        title="Drag to connect"
      >
        <span className="i-ph:plus" />
      </span>
    );
  }

  return (
    <span
      className={classNames(workbenchStyles.TriggerPort, workbenchStyles.OutputPort)}
      onPointerDown={onPointerDown}
      data-port-role="output"
      aria-label="Output port — drag to connect"
      title="Drag to connect"
    />
  );
}

/* ── Connection drag controller (document-level, mirrors the editor) ─────── */

function SharedConnectionDragController() {
  const source = useStore(connectionSource);

  useEffect(() => {
    if (!source) {
      return undefined;
    }

    document.body.style.userSelect = 'none';
    document.body.style.cursor = 'crosshair';

    const onMove = (e: PointerEvent) => {
      const surface = canvasSurfaceEl.get();
      const { panX, panY, zoom } = canvasTransform.get();

      if (!surface) {
        return;
      }

      const r = surface.getBoundingClientRect();
      const canvasX = (e.clientX - r.left - panX) / zoom;
      const canvasY = (e.clientY - r.top - panY) / zoom;

      let overTargetId: string | null = null;
      const el = document.elementFromPoint(e.clientX, e.clientY);

      if (el) {
        const nodeEl = (el as HTMLElement).closest('[data-canvas-node-id]') as HTMLElement | null;

        if (nodeEl) {
          const id = nodeEl.getAttribute('data-canvas-node-id');
          const kind = nodeEl.getAttribute('data-canvas-node-kind');

          /*
           * Same target rules as the editor: agent + utility cards are valid
           * drop targets; aitool/input SOURCES may only wire into an agent.
           */
          if (id && id !== source.sourceId) {
            const sourceNode = canvasNodes.get().find((n) => n.id === source.sourceId);
            const sourceIsTool = sourceNode?.kind === 'aitool';
            const sourceIsInput = sourceNode?.kind === 'input';

            if (sourceIsTool || sourceIsInput) {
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
        toast.success('Nodes connected');
      }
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
  }, [source !== null]);

  return null;
}

/* ── Wires layer ─────────────────────────────────────────────────────────── */

function SharedEdgesLayer() {
  const nodes = useStore(canvasNodes);
  const edges = useStore(canvasEdges);
  const connSrc = useStore(connectionSource);
  const connPtr = useStore(connectionPointer);

  const nodeById = new Map<string, CanvasNode>();

  for (const n of nodes) {
    nodeById.set(n.id, n);
  }

  const pendingSource = connSrc ? nodeById.get(connSrc.sourceId) : null;
  const pendingPath =
    pendingSource && connPtr ? elbowPath(getOutputPortPosition(pendingSource), { x: connPtr.x, y: connPtr.y }) : null;

  return (
    <svg
      className={classNames(workbenchStyles.CanvasEdgesLayer, connSrc && workbenchStyles.CanvasEdgesLayerDragging)}
      aria-hidden
    >
      <defs>
        <marker
          id="shared-edge-arrow"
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
        const src = nodeById.get(edge.sourceId);
        const tgt = nodeById.get(edge.targetId);

        if (!src || !tgt) {
          return null;
        }

        const sp = getOutputPortPosition(src, edge.sourcePort);
        const tp = getInputPortPosition(tgt, src);
        const d = elbowPath(sp, tp);

        /*
         * Memory/LLM → agent wires meet the diamond with no arrowhead (same
         * rule as the editor).
         */
        const showArrow = src.kind !== 'memory' && src.kind !== 'llm';

        return (
          <g key={edge.id} className={workbenchStyles.EdgeGroup}>
            <path
              className={workbenchStyles.EdgeHitArea}
              d={d}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => {
                removeCanvasEdge(edge.id);
                toast.info('Connection removed');
              }}
            >
              <title>Click to remove connection</title>
            </path>
            <path
              className={workbenchStyles.EdgePath}
              d={d}
              markerEnd={showArrow ? 'url(#shared-edge-arrow)' : undefined}
            />
            {edge.label ? (
              <text
                x={(sp.x + tp.x) / 2}
                y={(sp.y + tp.y) / 2 - 8}
                textAnchor="middle"
                className={workbenchStyles.EdgeLabel}
              >
                {edge.label}
              </text>
            ) : null}
          </g>
        );
      })}
      {pendingPath ? (
        <path className={classNames(workbenchStyles.EdgePath, workbenchStyles.EdgePathPending)} d={pendingPath} />
      ) : null}
    </svg>
  );
}

/* ── Node card (draggable + selectable + running pulse + ports) ──────────── */

function SharedNodeItem({ node, zoom }: { node: CanvasNode; zoom: number }) {
  const draggingRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0, nx: 0, ny: 0 });

  const selectedIds = useStore(selectedCanvasIds);
  const isSelected = selectedIds.includes(node.id);

  const runningIds = useStore(runningCanvasNodeIds);
  const isRunningNode = runningIds.includes(node.id);

  const connPtr = useStore(connectionPointer);
  const isDropTarget = connPtr?.overTargetId === node.id;

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();

    selectCanvasNode(node.id);

    draggingRef.current = true;
    startRef.current = { x: e.clientX, y: e.clientY, nx: node.x, ny: node.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) {
      return;
    }

    const dx = (e.clientX - startRef.current.x) / zoom;
    const dy = (e.clientY - startRef.current.y) / zoom;

    moveCanvasNode(node.id, startRef.current.nx + dx, startRef.current.ny + dy);
  };

  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;

    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
  };

  const variantClass =
    node.kind === 'trigger' || node.kind === 'input'
      ? workbenchStyles.CanvasNodeTrigger
      : node.kind === 'agent'
        ? workbenchStyles.CanvasNodeAgent
        : node.kind === 'memory'
          ? workbenchStyles.CanvasNodeMemory
          : node.kind === 'llm'
            ? workbenchStyles.CanvasNodeLlm
            : node.kind === 'aitool'
              ? workbenchStyles.CanvasNodeAiTool
              : node.kind === 'sticky'
                ? workbenchStyles.CanvasNodeSticky
                : workbenchStyles.CanvasNodeAction;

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
    <div
      className={classNames(
        workbenchStyles.CanvasNode,
        variantClass,
        isSelected && workbenchStyles.CanvasNodeSelected,
        isRunningNode && workbenchStyles.CanvasNodeRunning,
        isDropTarget && styles.DropTarget,
      )}
      style={nodeStyle}
      data-canvas-node-id={node.id}
      data-canvas-node-kind={node.kind}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {node.kind === 'trigger' || node.kind === 'input' ? (
        <TriggerBody kind={node.kind} icon={node.icon} title={node.title} nodeId={node.id} />
      ) : node.kind === 'agent' ? (
        <AgentBody icon={node.icon} nodeId={node.id} mainLabel={node.mainLabel} subLabel={node.subLabel} />
      ) : node.kind === 'memory' || node.kind === 'llm' || node.kind === 'aitool' ? (
        <CircleBody icon={node.icon} title={node.title} nodeId={node.id} />
      ) : node.kind === 'sticky' ? (
        <StickyBody nodeId={node.id} title={node.title} text={node.text} color={node.color} />
      ) : (
        <>
          <span className={workbenchStyles.AgentLeftBar} data-port-role="input" aria-hidden />
          <div className={workbenchStyles.ActionIconArea}>
            <span className={node.icon} />
          </div>
          <div className={workbenchStyles.ActionTitle}>{node.title}</div>
          <OutputPort nodeId={node.id} />
        </>
      )}
    </div>
  );
}

/* ── Node bodies (DOM replicas of the editor's bodies) ───────────────────── */

function TriggerBody({
  kind,
  icon,
  title,
  nodeId,
}: {
  kind: 'trigger' | 'input';
  icon: string;
  title: string;
  nodeId: string;
}) {
  return (
    <>
      {kind === 'trigger' || kind === 'input' ? (
        <span className={workbenchStyles.TriggerBolt} aria-hidden>
          <span className="i-ph:lightning-fill" />
        </span>
      ) : null}
      <div className={workbenchStyles.TriggerIconArea}>
        <span className={icon} />
      </div>
      <OutputPort nodeId={nodeId} />
      <div className={workbenchStyles.TriggerTitle}>{title}</div>
    </>
  );
}

function AgentBody({
  icon,
  nodeId,
  mainLabel,
  subLabel,
}: {
  icon: string;
  nodeId: string;
  mainLabel?: string;
  subLabel?: string;
}) {
  return (
    <>
      <span className={workbenchStyles.AgentLeftBar} aria-hidden />
      <div className={workbenchStyles.AgentBody}>
        <div className={workbenchStyles.AgentIconArea}>
          <NodeIcon icon={icon} />
        </div>
        <div className={workbenchStyles.AgentTextBlock}>
          <span className={workbenchStyles.AgentMainLabel}>{mainLabel?.trim() ? mainLabel : 'AI Agent'}</span>
          <span className={workbenchStyles.AgentSubLabel}>{subLabel ?? 'tool agent'}</span>
        </div>
      </div>
      <OutputPort nodeId={nodeId} />
      <div className={workbenchStyles.AgentBottomDiamonds}>
        <span className={classNames(workbenchStyles.AgentDiamond, workbenchStyles.AgentDiamondLeft)} aria-hidden />
        <span
          className={classNames(workbenchStyles.AgentDiamond, workbenchStyles.AgentDiamondRightOuter)}
          aria-hidden
        />
        <span
          className={classNames(workbenchStyles.AgentDiamond, workbenchStyles.AgentDiamondRightInner)}
          aria-hidden
        />
        <span className={workbenchStyles.AgentDiamondTail} aria-hidden />
        <OutputPort nodeId={nodeId} bottom />
      </div>
    </>
  );
}

function CircleBody({ icon, title, nodeId }: { icon: string; title: string; nodeId: string }) {
  return (
    <>
      <div className={workbenchStyles.MemoryIconArea}>
        <span className={icon} />
      </div>
      <OutputPort nodeId={nodeId} />
      <div className={workbenchStyles.TriggerTitle}>{title}</div>
    </>
  );
}

function StickyBody({ nodeId, title, text, color }: { nodeId: string; title: string; text?: string; color?: string }) {
  const [textValue, setTextValue] = useState(text ?? '');
  const [titleValue, setTitleValue] = useState(title);

  useEffect(() => {
    setTextValue(text ?? '');
  }, [text]);

  useEffect(() => {
    setTitleValue(title);
  }, [title]);

  const palette = getStickyColor(color);

  const stop = (e: React.PointerEvent | React.MouseEvent | React.KeyboardEvent) => e.stopPropagation();

  return (
    <>
      <div
        className={workbenchStyles.StickyHeader}
        style={{ backgroundColor: palette.header, borderBottomColor: palette.border }}
      >
        <span className={workbenchStyles.StickyHeaderIcon} aria-hidden style={{ color: palette.border }}>
          <span className="i-ph:note" />
        </span>
        <input
          className={workbenchStyles.StickyHeaderTitle}
          value={titleValue}
          placeholder="Sticky Note"
          spellCheck={false}
          onPointerDown={stop}
          onPointerMove={stop}
          onKeyDown={stop}
          onChange={(e) => {
            setTitleValue(e.target.value);
            setCanvasNodeTitle(nodeId, e.target.value);
          }}
          aria-label="Sticky note title"
        />
        <div
          className={workbenchStyles.StickyColorPicker}
          onPointerDown={stop}
          onPointerMove={stop}
          role="group"
          aria-label="Sticky note colour"
        >
          {STICKY_COLORS.map((c) => (
            <button
              key={c.key}
              type="button"
              className={classNames(
                workbenchStyles.StickyColorDot,
                c.key === palette.key ? workbenchStyles.StickyColorDotActive : null,
              )}
              style={{ backgroundColor: c.paper, borderColor: c.border }}
              onPointerDown={stop}
              onClick={(e) => {
                e.stopPropagation();
                setCanvasNodeColor(nodeId, c.key);
              }}
              title={c.label}
              aria-label={`Set colour to ${c.label}`}
              aria-pressed={c.key === palette.key}
            />
          ))}
        </div>
      </div>
      <textarea
        className={workbenchStyles.StickyTextarea}
        value={textValue}
        placeholder="Type your note…"
        spellCheck={false}
        onPointerDown={stop}
        onPointerMove={stop}
        onKeyDown={stop}
        onChange={(e) => {
          setTextValue(e.target.value);
          setCanvasNodeText(nodeId, e.target.value);
        }}
      />
      <span className={workbenchStyles.StickyDogEar} aria-hidden style={{ borderBottomColor: palette.border }} />
    </>
  );
}

/* ── Run log entry model ─────────────────────────────────────────────────── */

interface RunLogEntry {
  key: number;
  title: string;
  description: string;
}

/* ── Main editor ─────────────────────────────────────────────────────────── */

export function SharedWorkflowEditor() {
  const data = useLoaderData<typeof loaderRoute>();
  const ok = data.ok;
  const sharedName = data.name;

  const [seeded, setSeeded] = useState(false);
  const originalPosRef = useRef<Array<{ id: string; x: number; y: number }>>([]);

  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);

  const zoomTargetRef = useRef(1);
  const zoomStateRef = useRef(1);
  const zoomRafRef = useRef<number | null>(null);

  const [runState, setRunState] = useState<{ running: boolean; error: string | null; count: number | null }>({
    running: false,
    error: null,
    count: null,
  });
  const [entries, setEntries] = useState<RunLogEntry[]>([]);
  const [logCollapsed, setLogCollapsed] = useState(false);
  const [testMessage, setTestMessage] = useState('');
  const entryKeyRef = useRef(0);
  const logBodyRef = useRef<HTMLDivElement>(null);

  const stageRef = useRef<HTMLDivElement>(null);
  const panningRef = useRef(false);
  const userInteractedRef = useRef(false);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const nodes = useStore(canvasNodes);
  const connActive = useStore(connectionSource) !== null;

  /*
   * Seed the REAL canvas stores from the shared workflow (once). Cleanup
   * clears them so a later navigation never sees stale state.
   */
  useEffect(() => {
    if (!ok) {
      return undefined;
    }

    const rawNodes = (data.nodes ?? []) as CanvasNode[];
    const rawEdges = (data.edges ?? []) as CanvasEdge[];

    const seededNodes: CanvasNode[] = rawNodes.map((n, i) => ({
      ...n,
      id: n.id || `sn-${i}`,
      nodeId: n.nodeId || n.id || `sn-${i}`,
      title: n.title ?? 'Node',
      icon: n.icon || 'i-ph:cube',
      kind: (n.kind ?? 'action') as CanvasNodeKind,
      x: typeof n.x === 'number' ? n.x : 0,
      y: typeof n.y === 'number' ? n.y : 0,
    }));

    const seededEdges: CanvasEdge[] = rawEdges
      .filter((e) => e && typeof e.sourceId === 'string' && typeof e.targetId === 'string')
      .map((e, i) => ({
        id: e.id || `se-${i}`,
        sourceId: e.sourceId,
        targetId: e.targetId,
        sourcePort: e.sourcePort,
        label: e.label,
      }));

    canvasNodes.set(seededNodes);
    canvasEdges.set(seededEdges);
    clearCanvasSelection();
    originalPosRef.current = seededNodes.map((n) => ({ id: n.id, x: n.x, y: n.y }));
    setSeeded(true);

    return () => {
      canvasNodes.set([]);
      canvasEdges.set([]);
      clearCanvasSelection();
      setRunningCanvasNodes([]);
    };
  }, []);

  /*
   * Smooth zoom engine — refs are the animation's source of truth (mirrors
   * the editor's MovableCanvas so wheel/button zoom feels identical).
   */
  const startZoomAnimation = useCallback(() => {
    if (zoomRafRef.current !== null) {
      return;
    }

    const tick = () => {
      zoomRafRef.current = null;

      const target = clampZoomValue(zoomTargetRef.current);
      const current = zoomStateRef.current;
      const diff = target - current;

      if (Math.abs(diff) < 0.001) {
        if (target !== current) {
          zoomStateRef.current = target;
          setZoom(target);
        }

        return;
      }

      const next = current + diff * ZOOM_EASE;
      zoomStateRef.current = next;
      setZoom(next);
      zoomRafRef.current = requestAnimationFrame(tick);
    };

    zoomRafRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    return () => {
      if (zoomRafRef.current !== null) {
        cancelAnimationFrame(zoomRafRef.current);
        zoomRafRef.current = null;
      }
    };
  }, []);

  /* Fit + centre the automation in the stage (initial load + Fit button). */
  const fitView = useCallback(() => {
    const stage = stageRef.current;

    if (!stage) {
      return;
    }

    const all = canvasNodes.get();

    if (all.length === 0) {
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const n of all) {
      const b = nodeBounds(n);

      minX = Math.min(minX, b.x);
      minY = Math.min(minY, b.y);
      maxX = Math.max(maxX, b.x + b.w);
      maxY = Math.max(maxY, b.y + b.h);
    }

    /* Card captions render below each card (~28px) — include the strip. */
    maxY += 28;

    const box = { minX, minY, w: maxX - minX, h: maxY - minY };
    const sw = stage.clientWidth;
    const sh = stage.clientHeight;
    const margin = 90;
    const fit = Math.min(1, Math.min((sw - margin * 2) / box.w, (sh - margin * 2) / box.h));
    const nextZoom = clampZoomValue(Math.max(0.2, fit));

    const panX = sw / 2 - (box.minX + box.w / 2) * nextZoom;
    const panY = sh / 2 - (box.minY + box.h / 2) * nextZoom;

    zoomTargetRef.current = nextZoom;
    zoomStateRef.current = nextZoom;
    setZoom(nextZoom);
    setPan({ x: panX, y: panY });
  }, []);

  /* Initial fit once the stores are seeded and the stage has laid out. */
  useEffect(() => {
    if (!seeded) {
      return undefined;
    }

    const raf = requestAnimationFrame(() => fitView());

    return () => cancelAnimationFrame(raf);
  }, [seeded, fitView]);

  /*
   * Resize-aware refit: while the visitor hasn't interacted yet (no pan, no
   * drag, no zoom), keep the automation fit + centred as the stage resizes
   * (device rotation, browser window resize). The moment they pan/drag/zoom,
   * their view is theirs — later resizes leave it alone.
   */
  useEffect(() => {
    if (!seeded) {
      return undefined;
    }

    const stage = stageRef.current;

    if (!stage) {
      return undefined;
    }

    const ro = new ResizeObserver(() => {
      if (!userInteractedRef.current) {
        fitView();
      }
    });

    ro.observe(stage);

    return () => ro.disconnect();
  }, [seeded, fitView]);

  /* Publish the surface + live transform for the port/controller conversions. */
  useEffect(() => {
    if (!ok) {
      return undefined;
    }

    canvasSurfaceEl.set(stageRef.current);

    return () => canvasSurfaceEl.set(null);
  }, [ok]);

  useEffect(() => {
    canvasTransform.set({ panX: pan.x, panY: pan.y, zoom });
  }, [pan, zoom]);

  /*
   * Proportional, eased Ctrl/Cmd+wheel zoom (non-passive so the page doesn't
   * zoom too). Same normalization + clamp as the editor.
   */
  useEffect(() => {
    const el = stageRef.current;

    if (!el) {
      return undefined;
    }

    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) {
        return;
      }

      e.preventDefault();

      userInteractedRef.current = true;

      let dy = e.deltaY;

      if (e.deltaMode === 1) {
        dy *= 33;
      } else if (e.deltaMode === 2) {
        dy *= 100;
      }

      dy = Math.max(-250, Math.min(250, dy));

      const factor = Math.exp(-dy * ZOOM_WHEEL_SENSITIVITY);

      zoomTargetRef.current = clampZoomValue(zoomTargetRef.current * factor);
      startZoomAnimation();
    };

    el.addEventListener('wheel', handleWheel, { passive: false });

    return () => el.removeEventListener('wheel', handleWheel);
  }, [startZoomAnimation]);

  const zoomIn = useCallback(() => {
    zoomTargetRef.current = clampZoomValue(zoomTargetRef.current * ZOOM_STEP);
    startZoomAnimation();
  }, [startZoomAnimation]);

  const zoomOut = useCallback(() => {
    zoomTargetRef.current = clampZoomValue(zoomTargetRef.current / ZOOM_STEP);
    startZoomAnimation();
  }, [startZoomAnimation]);

  /* Stage pan (drag the empty canvas). */
  const onStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    panningRef.current = true;
    panStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.currentTarget.classList.add(workbenchStyles.Panning);

    if (!e.shiftKey) {
      clearCanvasSelection();
    }
  };

  const onStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panningRef.current) {
      return;
    }

    const dx = e.clientX - panStartRef.current.x;
    const dy = e.clientY - panStartRef.current.y;

    setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
  };

  const onStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    panningRef.current = false;
    e.currentTarget.classList.remove(workbenchStyles.Panning);
  };

  /* Reset layout — restore the original shared node positions. */
  const resetLayout = useCallback(() => {
    const orig = originalPosRef.current;

    if (orig.length === 0) {
      return;
    }

    const all = canvasNodes.get();

    canvasNodes.set(
      all.map((n) => {
        const o = orig.find((p) => p.id === n.id);

        return o ? { ...n, x: o.x, y: o.y } : n;
      }),
    );

    toast.success('Layout restored');
  }, []);

  /*
   * Run — the REAL engine (pulses, branching, /api/canvas-agent calls), with
   * a live per-step log. The optional test message feeds the trigger exactly
   * like a chat message would (so an "On Message" automation can genuinely
   * drive its agent's AI call on the share page).
   */
  const run = useCallback(() => {
    if (runState.running) {
      return;
    }

    const triggers = canvasNodes.get().filter((n) => n.kind === 'trigger');

    if (triggers.length === 0) {
      toast.info('This workflow has no Trigger node to run');
      return;
    }

    clearNodeStatuses();
    setEntries([]);
    entryKeyRef.current = 0;
    setRunState({ running: true, error: null, count: null });
    setLogCollapsed(false);
    toast.info('Running automation…');

    runCanvasAutomation({
      input: testMessage.trim() || undefined,
      onStep: (node, description) => {
        entryKeyRef.current += 1;
        setEntries((prev) => [...prev, { key: entryKeyRef.current, title: node.title, description }]);
      },
    }).then((result) => {
      setRunState({ running: false, error: result.error ?? null, count: result.count ?? null });

      if (result.error) {
        toast.info(result.error);
      } else {
        toast.success(`Automation complete — ${result.count} node${result.count === 1 ? '' : 's'} executed`);
      }
    });
  }, [runState.running, testMessage]);

  /* Auto-scroll the run log to the newest step. */
  useEffect(() => {
    const el = logBodyRef.current;

    if (el && !logCollapsed) {
      el.scrollTop = el.scrollHeight;
    }
  }, [entries, logCollapsed]);

  const visibleNodes = useMemo(() => (seeded ? getVisibleNodes() : []), [nodes, seeded]);

  const tileSize = 24 * zoom;

  if (!ok) {
    return (
      <div className={styles.Page}>
        <div className={styles.NotFound}>
          <span className="i-ph:link-break" />
          <h1 className={styles.NotFoundTitle}>Workflow not found</h1>
          <p className={styles.NotFoundText}>This share link is invalid or the workflow was removed.</p>
        </div>
      </div>
    );
  }

  /*
   * Capture-phase: ANY pointer press on the page (node drag, port drag, pan,
   * buttons) marks the visitor as having taken ownership of the view — after
   * that, stage resizes stop auto-refitting.
   */
  return (
    <div
      className={styles.Page}
      onPointerDownCapture={() => {
        userInteractedRef.current = true;
      }}
    >
      <div
        ref={stageRef}
        className={workbenchStyles.MovableCanvas}
        style={{
          backgroundPosition: `${pan.x}px ${pan.y}px`,
          backgroundSize: `${tileSize}px ${tileSize}px`,
        }}
        onPointerDown={onStagePointerDown}
        onPointerMove={onStagePointerMove}
        onPointerUp={onStagePointerUp}
        onPointerCancel={onStagePointerUp}
        data-connection-drag-active={connActive ? 'true' : 'false'}
      >
        <div
          className={workbenchStyles.CanvasNodesLayer}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
        >
          <SharedEdgesLayer />
          {visibleNodes.map((node) => (
            <SharedNodeItem key={node.id} node={node} zoom={zoom} />
          ))}
        </div>

        {seeded && visibleNodes.length === 0 ? (
          <div className={styles.NotFound}>
            <span className="i-ph:cube-transparent" />
            <h1 className={styles.NotFoundTitle}>This workflow is empty</h1>
            <p className={styles.NotFoundText}>The shared canvas contains no nodes.</p>
          </div>
        ) : null}
      </div>

      {/* Floating toolbar — name + Run + Reset layout (the only controls). */}
      <div className={styles.Toolbar}>
        <div className={styles.ToolbarName}>
          <span className={styles.ToolbarNameIcon}>
            <span className="i-ph:share-network" />
          </span>
          <span className={styles.ToolbarNameText}>{sharedName || 'Shared workflow'}</span>
        </div>
        <input
          type="text"
          className={styles.MessageInput}
          value={testMessage}
          onChange={(e) => setTestMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              run();
            }
          }}
          placeholder="Test message (optional)"
          aria-label="Test message for the automation"
          title="Feeds the trigger like a chat message, so the agents can really respond"
          spellCheck={false}
          disabled={runState.running}
        />
        <button type="button" className={styles.RunButton} onClick={run} disabled={runState.running}>
          {runState.running ? (
            <span className={styles.RunSpinner}>
              <span className="i-ph:circle-notch" />
            </span>
          ) : (
            <span className="i-ph:play-fill" />
          )}
          {runState.running ? 'Running…' : 'Run'}
        </button>
        <button
          type="button"
          className={styles.ResetButton}
          onClick={resetLayout}
          disabled={runState.running}
          title="Restore the original shared arrangement"
        >
          <span className="i-ph:arrows-counter-clockwise" />
          <span className={styles.ResetButtonLabel}>Reset layout</span>
        </button>
      </div>

      {/* Hint bar — the three affordances, small + unobtrusive. */}
      <div className={styles.Hint}>
        <span className={styles.HintItem}>
          <span className={styles.HintIcon}>
            <span className="i-ph:hand-grabbing" />
          </span>
          Drag nodes to arrange
        </span>
        <span className={styles.HintItem}>
          <span className={styles.HintIcon}>
            <span className="i-ph:plug" />
          </span>
          Drag a port to connect
        </span>
        <span className={styles.HintItem}>
          <span className={styles.HintIcon}>
            <span className="i-ph:scissors" />
          </span>
          Click a wire to disconnect
        </span>
      </div>

      {/* Run log — appears once a run starts. */}
      {(runState.running || entries.length > 0) && (
        <div className={styles.RunLog} data-collapsed={logCollapsed}>
          <div
            className={styles.RunLogHeader}
            onClick={() => setLogCollapsed((c) => !c)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setLogCollapsed((c) => !c);
              }
            }}
            aria-expanded={!logCollapsed}
            aria-label="Toggle run log"
          >
            <div className={styles.RunLogTitle}>
              <span
                className={styles.RunLogStatusDot}
                data-state={runState.running ? 'running' : runState.error ? 'error' : 'done'}
              />
              Run log
            </div>
            <span className={classNames('i-ph:caret-down', styles.RunLogChevron)} />
          </div>
          {!logCollapsed ? (
            <>
              <div className={styles.RunLogBody} ref={logBodyRef}>
                {entries.map((entry, i) => (
                  <div key={entry.key} className={styles.RunStep}>
                    <span className={styles.RunStepIndex}>{i + 1}</span>
                    <div className={styles.RunStepContent}>
                      <div className={styles.RunStepTitle}>{entry.title}</div>
                      <div className={styles.RunStepDesc}>{entry.description}</div>
                    </div>
                  </div>
                ))}
                {runState.running ? (
                  <div className={styles.RunStep}>
                    <span className={styles.RunStepIndex}>
                      <span className={styles.RunSpinner}>
                        <span className="i-ph:circle-notch" />
                      </span>
                    </span>
                    <div className={styles.RunStepContent}>
                      <div className={styles.RunStepTitle}>Executing…</div>
                    </div>
                  </div>
                ) : null}
              </div>
              {runState.count !== null ? (
                <div className={styles.RunLogSummary}>
                  {runState.error ? (
                    runState.error
                  ) : (
                    <>
                      Completed —{' '}
                      <span className={styles.RunLogSummaryAccent}>
                        {runState.count} node{runState.count === 1 ? '' : 's'}
                      </span>{' '}
                      executed
                    </>
                  )}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {/* Zoom controls (bottom-right, editor-identical). */}
      <div
        className={workbenchStyles.ZoomControls}
        role="group"
        aria-label="Canvas zoom controls"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className={workbenchStyles.ZoomBtn}
          onClick={zoomIn}
          disabled={zoom >= ZOOM_MAX - 0.001}
          title="Zoom in (Ctrl + scroll)"
          aria-label="Zoom in"
        >
          <span className="i-ph:plus-bold" />
        </button>
        <div className={workbenchStyles.ZoomDivider} aria-hidden />
        <button
          type="button"
          className={classNames(workbenchStyles.ZoomBtn, workbenchStyles.ZoomFit)}
          onClick={fitView}
          title="Fit to canvas (centre the automation)"
          aria-label="Fit to canvas"
        >
          <span className="i-ph:frame-corners" />
          <span className={workbenchStyles.ZoomLabel}>{Math.round(zoom * 100)}%</span>
        </button>
        <div className={workbenchStyles.ZoomDivider} aria-hidden />
        <button
          type="button"
          className={workbenchStyles.ZoomBtn}
          onClick={zoomOut}
          disabled={zoom <= ZOOM_MIN + 0.001}
          title="Zoom out (Ctrl + scroll)"
          aria-label="Zoom out"
        >
          <span className="i-ph:minus-bold" />
        </button>
      </div>

      {/* Headless — the document-level connection drag controller. */}
      <SharedConnectionDragController />
    </div>
  );
}
