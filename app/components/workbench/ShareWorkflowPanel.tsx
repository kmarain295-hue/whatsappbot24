import { useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { atom } from 'nanostores';
import { toast } from 'react-toastify';
import { canvasNodes, exportCanvas } from '~/lib/stores/canvasNodes';
import { classNames } from '~/utils/classNames';
import styles from './Workbench.module.scss';

/*
 * ShareWorkflowPanel — the panel behind the canvas header's download/export
 * dropdown "Share via link" action (the bottom-most item).
 *
 * OPEN TREATMENT (exactly what the user asked for): the panel mounts INSIDE
 * the canvas area (CodeView → EditorPane, next to NodePropertiesPanel) and
 * renders a full-size overlay with backdrop-filter: blur — so the whole
 * canvas area is BLURRED — with the share card centred in the middle of it.
 * Closes on Esc, on backdrop click, or on the header's ✕ button.
 *
 * FLOW: opening the panel immediately serializes the current canvas
 * (exportCanvas) and POSTs the workflow essentials (nodes + edges, memory
 * excluded to keep links light) to /api/workflow-share, which persists it
 * under .data/shared-workflows/<id>.json and returns the id. The share link
 * is  <origin>/workflow/<id>  — a standalone, chrome-free page that renders
 * ONLY the canvas with the automation centred (see routes/workflow.$id.tsx).
 *
 * Phases: 'creating' (spinner while the POST runs) → 'ready' (the link +
 * Copy / Open actions) | 'empty' (nothing on the canvas to share) |
 * 'error' (network/server failure, with a Try again button).
 */

interface SharePanelState {
  open: boolean;
  name: string;
}

const sharePanel = atom<SharePanelState>({ open: false, name: '' });

/** Open the share panel; `name` is an optional label stored with the share. */
export function openSharePanel(name = '') {
  sharePanel.set({ open: true, name: name.trim() });
}

/** Close the share panel (idempotent). */
export function closeSharePanel() {
  sharePanel.set({ ...sharePanel.get(), open: false });
}

type Phase = 'creating' | 'ready' | 'empty' | 'error';

export function ShareWorkflowPanel() {
  const panel = useStore(sharePanel);
  const [phase, setPhase] = useState<Phase>('creating');
  const [link, setLink] = useState('');
  const [attempt, setAttempt] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  /*
   * Esc closes — same affordance as NodePropertiesPanel / MemoryTreePanel.
   */
  useEffect(() => {
    if (!panel.open) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeSharePanel();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panel.open]);

  /*
   * Generate the link whenever the panel opens (or a retry is requested).
   * Every open makes a FRESH share so the link always reflects the current
   * canvas state. `cancelled` guards the async tail against a close/retry
   * racing the fetch.
   */
  useEffect(() => {
    if (!panel.open) {
      return undefined;
    }

    let cancelled = false;
    setPhase('creating');
    setLink('');

    (async () => {
      try {
        if (canvasNodes.get().length === 0) {
          if (!cancelled) {
            setPhase('empty');
          }

          return;
        }

        const json = await exportCanvas();
        const data = JSON.parse(json) as { version?: number; nodes?: unknown[]; edges?: unknown[] };

        const res = await fetch('/api/workflow-share', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workflow: { version: data.version ?? 1, nodes: data.nodes, edges: data.edges },
            name: panel.name,
          }),
        });

        const result = (await res.json()) as { success?: boolean; id?: string };

        if (cancelled) {
          return;
        }

        if (!res.ok || !result.success || !result.id) {
          setPhase('error');

          return;
        }

        setLink(`${window.location.origin}/workflow/${result.id}`);
        setPhase('ready');
      } catch {
        if (!cancelled) {
          setPhase('error');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [panel.open, panel.name, attempt]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success('Link copied to clipboard');
    } catch {
      /*
       * Clipboard API can be unavailable (non-secure context / permission
       * denied) — fall back to the legacy execCommand copy on the input.
       */
      const el = inputRef.current;

      if (el) {
        el.focus();
        el.select();

        try {
          document.execCommand('copy');
          toast.success('Link copied to clipboard');
        } catch {
          toast.error('Copy failed — select the link manually');
        }
      }
    }
  };

  if (!panel.open) {
    return null;
  }

  return (
    <div
      className={styles.ShareOverlay}
      role="dialog"
      aria-modal="true"
      aria-label="Share workflow"
      onPointerDown={(e) => {
        // Close when clicking the blurred backdrop (not the panel itself).
        if (e.target === e.currentTarget) {
          closeSharePanel();
        }
      }}
    >
      <div className={styles.SharePanel}>
        {/* Header */}
        <div className={styles.ShareHeader}>
          <span className={styles.ShareHeaderIcon} aria-hidden>
            <span className="i-ph:share-network" />
          </span>
          <span className={styles.ShareHeaderTitle}>Share workflow</span>
          <button
            type="button"
            className={styles.ShareCloseBtn}
            onClick={() => closeSharePanel()}
            aria-label="Close share panel"
            title="Close (Esc)"
          >
            <span className="i-ph:x" />
          </button>
        </div>

        {/* Body — one block per phase */}
        <div className={styles.ShareBody}>
          {phase === 'creating' && (
            <div className={styles.ShareStatus}>
              <span className={classNames('i-ph:spinner-gap', styles.spin)} aria-hidden />
              <span className={styles.ShareStatusText}>Generating a share link…</span>
            </div>
          )}

          {phase === 'empty' && (
            <div className={styles.ShareStatus}>
              <span className={classNames('i-ph:warning-circle', styles.ShareStatusIcon)} aria-hidden />
              <span className={styles.ShareStatusText}>The canvas is empty — add nodes before sharing a workflow.</span>
            </div>
          )}

          {phase === 'error' && (
            <div className={styles.ShareStatus}>
              <span className={classNames('i-ph:x-circle', styles.ShareStatusIconError)} aria-hidden />
              <span className={styles.ShareStatusText}>
                Could not generate the link. The server may be busy — try again.
              </span>
            </div>
          )}

          {phase === 'ready' && (
            <>
              <p className={styles.ShareHint}>
                Anyone with this link can view the automation on a standalone canvas page:
              </p>
              <div className={styles.ShareLinkRow}>
                <input
                  ref={inputRef}
                  className={styles.ShareLinkInput}
                  type="text"
                  value={link}
                  readOnly
                  aria-label="Share link"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" className={styles.SharePrimaryBtn} onClick={() => void copyLink()}>
                  <span className="i-ph:copy" aria-hidden />
                  Copy link
                </button>
              </div>
              <button
                type="button"
                className={styles.ShareGhostBtn}
                onClick={() => window.open(link, '_blank', 'noopener,noreferrer')}
              >
                <span className="i-ph:arrow-square-out" aria-hidden />
                Open shared page
              </button>
              <p className={styles.ShareNote}>
                The link opens a read-only canvas with the automation centred — no other controls.
              </p>
            </>
          )}

          {phase === 'error' && (
            <button type="button" className={styles.ShareGhostBtn} onClick={() => setAttempt((a) => a + 1)}>
              <span className="i-ph:arrow-clockwise" aria-hidden />
              Try again
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
