import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '@nanostores/react';
import { atom } from 'nanostores';
import { toast } from 'react-toastify';
import { workbenchStore } from '~/lib/stores/workbench';
import { canvasNodes, canvasEdges, exportCanvas, exportCanvasAsCode } from '~/lib/stores/canvasNodes';
import { classNames } from '~/utils/classNames';
import styles from './Workbench.module.scss';

/**
 * ComposioGitHubDialog — the panel behind the canvas header's
 * "Export to GitHub" dropdown action.
 *
 * OPEN TREATMENT (matches the Share panel exactly, as requested): the panel
 * mounts INSIDE the canvas area (CodeView → EditorPane, next to
 * ShareWorkflowPanel) and renders a full-size overlay with
 * backdrop-filter: blur — the whole canvas is BLURRED — with the export card
 * centred in the middle of it. Closes on Esc, on backdrop click, or on the
 * header's ✕ button (all three blocked while an export is in flight).
 *
 * COMPLETELY SEPARATE from the floating bottom-right ExportGitHubButton:
 * that one pushes the whole project with a GitHub personal access token,
 * while this one exports the current canvas WORKFLOW through the user's
 * Composio-connected GitHub account (managed OAuth — no PAT needed).
 *
 * Flow ("enter Composio API key → one-click authorize"), mirrored by the
 * 2-step Connect → Export indicator at the top of the panel body:
 *   1. key      — user pastes their Composio API key, clicks "Authorize
 *                 GitHub" (one click). We create a hosted Composio auth link
 *                 and open it in a new tab.
 *   2. waiting  — we poll the connected account until it turns ACTIVE
 *                 (i.e. the user finished authorizing GitHub on Composio's
 *                 hosted page).
 *   3. form     — connected! Repo name / description / visibility, then
 *                 "Export to GitHub".
 *   4. exporting — backend creates the repo + commits the workflow files
 *                 via Composio's GitHub proxy.
 *   5. success  — repo URL + file count, with Copy / Open actions.
 *
 * A Composio API key + account saved by a previous session (localStorage)
 * restores the connection on the next open — a still-ACTIVE connection
 * skips straight to the repo form.
 */

interface GitHubExportPanelState {
  open: boolean;

  /*
   * Canvas → PNG renderer supplied by the workbench header when the panel
   * opens (used for the workflow.png file committed to the repository).
   */
  getPng: (() => string | null) | null;
}

const githubExportPanel = atom<GitHubExportPanelState>({ open: false, getPng: null });

/**
 * Open the "Export to GitHub" panel over the canvas.
 * `getPng` renders the current canvas to a PNG data URL (null when empty).
 */
export function openExportGitHubPanel(getPng: () => string | null) {
  githubExportPanel.set({ open: true, getPng });
}

/** Close the "Export to GitHub" panel (idempotent). */
export function closeExportGitHubPanel() {
  githubExportPanel.set({ ...githubExportPanel.get(), open: false });
}

type Step = 'key' | 'waiting' | 'form' | 'exporting' | 'success';

/** Rotating status messages while the export runs. */
const EXPORT_STAGES = ['Creating GitHub repository…', 'Committing workflow files…', 'Finalising…'] as const;

const POLL_INTERVAL_MS = 2500;
const POLL_TIMEOUT_MS = 5 * 60 * 1000; // auth links expire after a few minutes

interface ComposioApiResponse {
  success: boolean;
  error?: string;
}

interface ConnectResponse extends ComposioApiResponse {
  redirectUrl?: string;
  connectedAccountId?: string;
}

interface StatusResponse extends ComposioApiResponse {
  status?: string;
  statusReason?: string | null;
}

interface MeResponse extends ComposioApiResponse {
  login?: string;
  name?: string | null;
}

interface ExportResponse extends ComposioApiResponse {
  repoUrl?: string;
  fileCount?: number;
  skippedCount?: number;
  owner?: string;
}

interface WorkflowFile {
  path: string;
  content: string;
  encoding: 'utf-8' | 'base64';
}

export function ComposioGitHubDialog() {
  const panel = useStore(githubExportPanel);
  const [step, setStep] = useState<Step>('key');
  const [apiKey, setApiKey] = useState('');
  const [connectedAccountId, setConnectedAccountId] = useState('');
  const [authUrl, setAuthUrl] = useState('');
  const [ghLogin, setGhLogin] = useState('');
  const [repoName, setRepoName] = useState('');
  const [description, setDescription] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [repoUrl, setRepoUrl] = useState('');
  const [fileCount, setFileCount] = useState(0);
  const [skippedCount, setSkippedCount] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [exportStage, setExportStage] = useState(0);
  const [busy, setBusy] = useState(false);

  // Canvas state for the form summary + export guard.
  const nodes = useStore(canvasNodes);
  const edges = useStore(canvasEdges);
  const projectName = useStore(workbenchStore.projectName);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollDeadlineRef = useRef(0);
  const stageTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  /*
   * The canvas PNG renderer travels with the open() call; park it in a ref
   * so the export-time collectWorkflowFiles callback stays dependency-free
   * (the renderer itself reads the canvas stores live at call time).
   */
  const getPngRef = useRef<(() => string | null) | null>(null);

  useEffect(() => {
    if (panel.open && panel.getPng) {
      getPngRef.current = panel.getPng;
    }
  }, [panel.open, panel.getPng]);

  const apiKeyInputRef = useRef<HTMLInputElement>(null);
  const repoInputRef = useRef<HTMLInputElement>(null);
  const repoUrlInputRef = useRef<HTMLInputElement>(null);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const stopStages = useCallback(() => {
    if (stageTimerRef.current) {
      clearInterval(stageTimerRef.current);
      stageTimerRef.current = null;
    }
  }, []);

  /** Reset transient state — keeps localStorage credentials. */
  const resetTransient = useCallback(() => {
    stopPolling();
    stopStages();
    setStep('key');
    setAuthUrl('');
    setGhLogin('');
    setRepoUrl('');
    setFileCount(0);
    setSkippedCount(0);
    setErrorMsg('');
    setExportStage(0);
    setBusy(false);
  }, [stopPolling, stopStages]);

  const handleClose = useCallback(() => {
    if (step === 'exporting') {
      return; // keep the tab open while uploading
    }

    stopPolling();
    stopStages();
    closeExportGitHubPanel();
    window.setTimeout(resetTransient, 250);
  }, [step, stopPolling, stopStages, resetTransient]);

  /*
   * Esc closes — same affordance as the Share panel (blocked while an
   * export is in flight so the upload tab is never lost accidentally).
   */
  useEffect(() => {
    if (!panel.open) {
      return undefined;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && step !== 'exporting') {
        handleClose();
      }
    };

    window.addEventListener('keydown', onKey);

    return () => window.removeEventListener('keydown', onKey);
  }, [panel.open, step, handleClose]);

  /*
   * When the panel opens: restore saved credentials, and if a previously
   * authorized connection is still ACTIVE jump straight to the repo form.
   */
  useEffect(() => {
    if (!panel.open) {
      return;
    }

    const savedKey = localStorage.getItem('composio:apiKey') || '';
    const savedAccount = localStorage.getItem('composio:connectedAccountId') || '';

    setApiKey(savedKey);
    setErrorMsg('');
    setDescription('Workflow exported from AlphaCode');

    if (savedKey && savedAccount) {
      setBusy(true);
      setStep('waiting');

      fetch('/api/composio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'status', apiKey: savedKey, connectedAccountId: savedAccount }),
      })
        .then((res) => res.json() as Promise<StatusResponse>)
        .then((data) => {
          if (data.success && data.status === 'ACTIVE') {
            // Still connected — go straight to the export form.
            setConnectedAccountId(savedAccount);
            setStep('form');
            toast.success('Composio GitHub connection restored');

            // Fetch the GitHub login for the "connected as" badge.
            fetch('/api/composio', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ op: 'me', apiKey: savedKey, connectedAccountId: savedAccount }),
            })
              .then((r) => r.json() as Promise<MeResponse>)
              .then((me) => {
                if (me.success && me.login) {
                  setGhLogin(me.login);
                }
              })
              .catch(() => undefined);
          } else {
            // Stale connection — re-enter (key is prefilled).
            setStep('key');
            setConnectedAccountId('');
          }
        })
        .catch(() => setStep('key'))
        .finally(() => setBusy(false));
    } else {
      setStep('key');
      setConnectedAccountId('');
    }
  }, [panel.open]);

  // Clean up timers on unmount.
  useEffect(
    () => () => {
      stopPolling();
      stopStages();
    },
    [stopPolling, stopStages],
  );

  // Rotate the export progress message.
  useEffect(() => {
    if (step === 'exporting') {
      setExportStage(0);
      stageTimerRef.current = setInterval(() => {
        setExportStage((prev) => (prev + 1) % EXPORT_STAGES.length);
      }, 2500);
    } else {
      stopStages();
    }
  }, [step]);

  /** Poll the pending connected account until it becomes ACTIVE. */
  const startPolling = useCallback(
    (accountId: string) => {
      stopPolling();
      pollDeadlineRef.current = Date.now() + POLL_TIMEOUT_MS;

      pollTimerRef.current = setInterval(async () => {
        if (Date.now() > pollDeadlineRef.current) {
          stopPolling();
          setStep('key');
          setErrorMsg('The authorization window timed out. Click "Authorize GitHub" to try again.');

          return;
        }

        try {
          const res = await fetch('/api/composio', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ op: 'status', apiKey: apiKey.trim(), connectedAccountId: accountId }),
          });
          const data = (await res.json()) as StatusResponse;

          if (data.success && data.status === 'ACTIVE') {
            stopPolling();
            setConnectedAccountId(accountId);
            localStorage.setItem('composio:connectedAccountId', accountId);
            setStep('form');
            toast.success('GitHub connected via Composio!');

            // "Connected as @login" badge.
            fetch('/api/composio', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ op: 'me', apiKey: apiKey.trim(), connectedAccountId: accountId }),
            })
              .then((r) => r.json() as Promise<MeResponse>)
              .then((me) => {
                if (me.success && me.login) {
                  setGhLogin(me.login);
                }
              })
              .catch(() => undefined);
          } else if (data.success && (data.status === 'FAILED' || data.status === 'EXPIRED')) {
            stopPolling();
            setStep('key');
            setErrorMsg(
              `Authorization ${data.status.toLowerCase()}${data.statusReason ? ` — ${data.statusReason}` : ''}. Click "Authorize GitHub" to try again.`,
            );
          }

          // INITIALIZING → keep polling.
        } catch {
          // Transient network error — keep polling until the deadline.
        }
      }, POLL_INTERVAL_MS);
    },
    [apiKey, stopPolling],
  );

  /** ONE-CLICK AUTHORIZE: create the Composio auth link + open it. */
  const handleAuthorize = useCallback(async () => {
    const key = apiKey.trim();

    if (!key) {
      setErrorMsg('Please enter your Composio API key.');
      return;
    }

    setErrorMsg('');
    setBusy(true);

    try {
      /*
       * Stable per-browser id, bumped per authorize attempt so Composio's
       * "one active connection per user+config" rule never blocks a retry.
       */
      let browserId = localStorage.getItem('composio:browserId');

      if (!browserId) {
        browserId = `alphacode-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem('composio:browserId', browserId);
      }

      const attempt = Number(localStorage.getItem('composio:authAttempt') || '0') + 1;
      localStorage.setItem('composio:authAttempt', String(attempt));

      const userId = attempt === 1 ? browserId : `${browserId}-${attempt}`;

      const res = await fetch('/api/composio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          op: 'connect',
          apiKey: key,
          userId,
          callbackUrl: window.location.origin + '/',
        }),
      });
      const data = (await res.json()) as ConnectResponse;

      if (!data.success || !data.redirectUrl || !data.connectedAccountId) {
        setErrorMsg(data.error || 'Could not start the authorization. Check your API key and try again.');
        return;
      }

      // Remember the key for future sessions.
      localStorage.setItem('composio:apiKey', key);

      setAuthUrl(data.redirectUrl);
      setStep('waiting');

      // One-click authorize: open Composio's hosted GitHub consent page.
      window.open(data.redirectUrl, '_blank', 'noopener,noreferrer');

      startPolling(data.connectedAccountId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Network error while contacting Composio.');
    } finally {
      setBusy(false);
    }
  }, [apiKey, startPolling]);

  /** Collect the workflow files for the export (async — exportCanvas awaits the memory snapshot). */
  const collectWorkflowFiles = useCallback(async (): Promise<WorkflowFile[]> => {
    const files: WorkflowFile[] = [];
    const now = new Date();

    // README.md — human-readable summary.
    const readme = [
      `# ${projectName || 'AlphaCode Workflow'}`,
      '',
      'Workflow exported from **AlphaCode** via [Composio](https://composio.dev).',
      '',
      `- **Nodes:** ${nodes.length}`,
      `- **Connections:** ${edges.length}`,
      `- **Exported:** ${now.toISOString().slice(0, 10)}`,
      '',
      '## Files',
      '',
      '- `workflow.json` — the full workflow definition (re-importable via the canvas header Upload action)',
      '- `workflow.js` — the workflow exported as runnable JavaScript code',
      nodes.length > 0 ? '- `workflow.png` — a rendering of the canvas' : '',
      '',
    ]
      .filter((line) => line !== '' || true)
      .join('\n');

    files.push({ path: 'README.md', content: readme, encoding: 'utf-8' });
    files.push({ path: 'workflow.json', content: await exportCanvas(), encoding: 'utf-8' });
    files.push({ path: 'workflow.js', content: exportCanvasAsCode(), encoding: 'utf-8' });

    // Canvas render (skipped when empty).
    const png = getPngRef.current ? getPngRef.current() : null;

    if (png) {
      files.push({ path: 'workflow.png', content: png.replace(/^data:[^,]*,/, ''), encoding: 'base64' });
    }

    return files;
  }, [projectName, nodes.length, edges.length]);

  /** Export: create repo + commit workflow files via Composio. */
  const handleExport = useCallback(async () => {
    if (!repoName.trim()) {
      setErrorMsg('Please enter a repository name.');
      return;
    }

    if (nodes.length === 0) {
      setErrorMsg('The canvas is empty — add nodes to the canvas first.');
      return;
    }

    setErrorMsg('');
    setStep('exporting');

    // Generous timeout — a few round-trips per file through Composio.
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3 * 60 * 1000);

    try {
      const files = await collectWorkflowFiles();

      const res = await fetch('/api/composio-export-github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: apiKey.trim(),
          connectedAccountId,
          repoName: repoName.trim(),
          description: description.trim(),
          isPrivate,
          files,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      /*
       * Defensive parsing (mirrors ExportGitHubButton — gateways can return
       * HTML error pages on long requests).
       */
      const contentType = res.headers.get('content-type') || '';

      if (!contentType.includes('application/json')) {
        const msg =
          'The server returned an unexpected response. The repository may still have been created — check your GitHub account.';
        setErrorMsg(msg);
        setStep('form');
        toast.error(msg);

        return;
      }

      const data = (await res.json()) as ExportResponse;

      if (data.success && data.repoUrl) {
        setRepoUrl(data.repoUrl);
        setFileCount(data.fileCount ?? 0);
        setSkippedCount(data.skippedCount ?? 0);
        setStep('success');
        toast.success(`Exported ${data.fileCount ?? 0} files to GitHub via Composio!`);
      } else {
        setErrorMsg(data.error || 'Export failed. Please try again.');
        setStep('form');
        toast.error(data.error || 'Export failed.');
      }
    } catch (err) {
      clearTimeout(timeoutId);

      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'The export timed out after 3 minutes. Please try again.'
          : err instanceof Error
            ? err.message
            : 'Network error during export.';

      setErrorMsg(msg);
      setStep('form');
      toast.error(msg);
    }
  }, [repoName, description, isPrivate, apiKey, connectedAccountId, nodes.length, collectWorkflowFiles]);

  /** Disconnect the remembered account (back to the key step). */
  const handleUseDifferentAccount = useCallback(() => {
    localStorage.removeItem('composio:connectedAccountId');
    setConnectedAccountId('');
    setGhLogin('');
    setStep('key');
  }, []);

  /** Copy the repository URL (clipboard API + legacy fallback). */
  const copyRepoUrl = async () => {
    try {
      await navigator.clipboard.writeText(repoUrl);
      toast.success('Repository link copied to clipboard');
    } catch {
      /*
       * Clipboard API can be unavailable (non-secure context / permission
       * denied) — fall back to the legacy execCommand copy on the input.
       */
      const el = repoUrlInputRef.current;

      if (el) {
        el.focus();
        el.select();

        try {
          document.execCommand('copy');
          toast.success('Repository link copied to clipboard');
        } catch {
          toast.error('Copy failed — select the link manually');
        }
      }
    }
  };

  if (!panel.open) {
    return null;
  }

  const canClose = step !== 'exporting';

  /*
   * Step-indicator state: 1 "Connect GitHub" is active while entering the
   * key / waiting for the OAuth tab, done once connected; 2 "Export
   * workflow" is active on the repo form + upload, done on success.
   */
  const step1Done = step === 'form' || step === 'exporting' || step === 'success';
  const step1Active = step === 'key' || step === 'waiting';
  const step2Active = step === 'form' || step === 'exporting';

  const step1Cls = step1Done ? styles.done : step1Active ? styles.active : undefined;
  const step2Cls = step === 'success' ? styles.done : step2Active ? styles.active : undefined;

  return (
    <div
      className={styles.GhExportOverlay}
      role="dialog"
      aria-modal="true"
      aria-label="Export to GitHub"
      onPointerDown={(e) => {
        // Close when clicking the blurred backdrop (not the panel itself).
        if (e.target === e.currentTarget && canClose) {
          handleClose();
        }
      }}
    >
      <div className={styles.GhExportPanel}>
        {/* Header */}
        <div className={styles.GhExportHeader}>
          <span className={styles.GhExportHeaderIcon} aria-hidden>
            <span className="i-ph:github-logo" />
          </span>
          <span className={styles.GhExportHeaderTitle}>Export to GitHub</span>
          <span className={styles.GhExportHeaderChip}>via Composio</span>
          <span className={styles.GhExportHeaderSpacer} />
          <button
            type="button"
            className={styles.GhExportCloseBtn}
            onClick={canClose ? handleClose : undefined}
            disabled={!canClose}
            aria-label="Close Export to GitHub panel"
            title={canClose ? 'Close (Esc)' : 'Export in progress…'}
          >
            <span className="i-ph:x" />
          </button>
        </div>

        {/* Body — step indicator + one block per step */}
        <div className={styles.GhExportBody}>
          <div className={styles.GhExportSteps} aria-hidden>
            <div className={classNames(styles.GhExportStep, step1Cls)}>
              <span className={styles.GhExportStepIndex}>{step1Done ? <span className="i-ph:check-bold" /> : '1'}</span>
              <span>Connect GitHub</span>
            </div>
            <span className={styles.GhExportStepDivider} />
            <div className={classNames(styles.GhExportStep, step2Cls)}>
              <span className={styles.GhExportStepIndex}>
                {step === 'success' ? <span className="i-ph:check-bold" /> : '2'}
              </span>
              <span>Export workflow</span>
            </div>
          </div>

          {/* ── Step: enter Composio API key ── */}
          {step === 'key' && (
            <>
              <div className={styles.GhExportField}>
                <label className={styles.GhExportLabel} htmlFor="gh-export-key">
                  Composio API key
                </label>
                <input
                  id="gh-export-key"
                  ref={apiKeyInputRef}
                  className={styles.GhExportInput}
                  type="password"
                  placeholder="Paste your Composio API key"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus
                />
                <p className={styles.GhExportHint}>
                  Get a free key at{' '}
                  <a
                    className={styles.GhExportHintLink}
                    href="https://platform.composio.dev/settings/api-keys"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    platform.composio.dev
                  </a>{' '}
                  — it stays in your browser and is only sent to this app's export endpoint.
                </p>
              </div>

              {errorMsg && (
                <div className={styles.GhExportError} role="alert">
                  <span className={classNames('i-ph:warning-circle', styles.GhExportErrorIcon)} aria-hidden />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className={styles.GhExportBtnRow}>
                <button type="button" className={styles.GhExportGhostBtn} onClick={handleClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.GhExportPrimaryBtn}
                  onClick={() => void handleAuthorize()}
                  disabled={busy || !apiKey.trim()}
                >
                  <span className="i-ph:github-logo-bold" aria-hidden />
                  {busy ? 'Starting…' : 'Authorize GitHub'}
                </button>
              </div>
            </>
          )}

          {/* ── Step: waiting for authorization ── */}
          {step === 'waiting' && (
            <div className={styles.GhExportCenter}>
              <span className={classNames('i-ph:spinner-gap', styles.spin, styles.GhExportSpinner)} aria-hidden />
              <p className={styles.GhExportCenterTitle}>Waiting for authorization…</p>
              <p className={styles.GhExportCenterText}>
                Complete the GitHub authorization in the tab that just opened. This panel updates automatically the
                moment you approve.
              </p>
              {authUrl && (
                <a className={styles.GhExportAuthLink} href={authUrl} target="_blank" rel="noopener noreferrer">
                  <span className="i-ph:arrow-square-out" aria-hidden />
                  Open the authorization page again
                </a>
              )}
              <button
                type="button"
                className={styles.GhExportGhostBtn}
                onClick={() => {
                  stopPolling();
                  setStep('key');
                  setErrorMsg('');
                }}
              >
                Cancel
              </button>
            </div>
          )}

          {/* ── Step: repo details (connected) ── */}
          {step === 'form' && (
            <>
              <div className={styles.GhExportBadge}>
                <span className="i-ph:plugs-connected" aria-hidden />
                <span className={styles.GhExportBadgeText}>
                  GitHub connected{ghLogin ? ` as @${ghLogin}` : ''} — canvas has{' '}
                  <b>
                    {nodes.length} node{nodes.length === 1 ? '' : 's'}, {edges.length} connection
                    {edges.length === 1 ? '' : 's'}
                  </b>
                  .
                </span>
                <button type="button" className={styles.GhExportBadgeSwitch} onClick={handleUseDifferentAccount}>
                  Switch
                </button>
              </div>

              <div className={styles.GhExportField}>
                <label className={styles.GhExportLabel} htmlFor="gh-export-repo">
                  Repository name
                </label>
                <input
                  id="gh-export-repo"
                  ref={repoInputRef}
                  className={styles.GhExportInput}
                  type="text"
                  placeholder="my-workflow"
                  value={repoName}
                  onChange={(e) => setRepoName(e.target.value)}
                  spellCheck={false}
                  autoFocus
                />
              </div>

              <div className={styles.GhExportField}>
                <label className={styles.GhExportLabel} htmlFor="gh-export-desc">
                  Description (optional)
                </label>
                <input
                  id="gh-export-desc"
                  className={styles.GhExportInput}
                  type="text"
                  placeholder="Workflow exported from AlphaCode"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              <div className={styles.GhExportSwitchRow}>
                <div className={styles.GhExportSwitchInfo}>
                  <span className={styles.GhExportSwitchLabel}>Private repository</span>
                  <span className={styles.GhExportSwitchHint}>Only you can see this repository.</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isPrivate}
                  aria-label="Toggle private repository"
                  className={classNames(styles.GhExportSwitch, isPrivate && styles.on)}
                  onClick={() => setIsPrivate((v) => !v)}
                >
                  <span className={styles.GhExportSwitchKnob} />
                </button>
              </div>

              <div className={styles.GhExportFiles}>
                <span className={styles.GhExportFilesLabel}>Files committed to the new repository</span>
                <div className={styles.GhExportFileChips}>
                  <span className={styles.GhExportFileChip}>
                    <span className={classNames('i-ph:file-text', styles.GhExportFileChipIcon)} aria-hidden />
                    README.md
                  </span>
                  <span className={styles.GhExportFileChip}>
                    <span className={classNames('i-ph:brackets-curly', styles.GhExportFileChipIcon)} aria-hidden />
                    workflow.json
                  </span>
                  <span className={styles.GhExportFileChip}>
                    <span className={classNames('i-ph:file-code', styles.GhExportFileChipIcon)} aria-hidden />
                    workflow.js
                  </span>
                  {nodes.length > 0 && (
                    <span className={styles.GhExportFileChip}>
                      <span className={classNames('i-ph:image-square', styles.GhExportFileChipIcon)} aria-hidden />
                      workflow.png
                    </span>
                  )}
                </div>
              </div>

              {nodes.length === 0 && (
                <div className={styles.GhExportWarn} role="alert">
                  <span className={classNames('i-ph:warning-circle', styles.GhExportWarnIcon)} aria-hidden />
                  <span>The canvas is empty — add nodes to the canvas before exporting.</span>
                </div>
              )}

              {errorMsg && (
                <div className={styles.GhExportError} role="alert">
                  <span className={classNames('i-ph:warning-circle', styles.GhExportErrorIcon)} aria-hidden />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div className={styles.GhExportBtnRow}>
                <button type="button" className={styles.GhExportGhostBtn} onClick={handleClose}>
                  Cancel
                </button>
                <button
                  type="button"
                  className={styles.GhExportPrimaryBtn}
                  onClick={() => void handleExport()}
                  disabled={!repoName.trim() || nodes.length === 0}
                >
                  <span className="i-ph:upload-simple" aria-hidden />
                  Export to GitHub
                </button>
              </div>
            </>
          )}

          {/* ── Step: exporting ── */}
          {step === 'exporting' && (
            <div className={styles.GhExportCenter}>
              <span className={classNames('i-ph:spinner-gap', styles.spin, styles.GhExportSpinner)} aria-hidden />
              <p className={styles.GhExportCenterTitle}>Exporting workflow…</p>
              <p className={styles.GhExportStageText}>{EXPORT_STAGES[exportStage]}</p>
              <p className={styles.GhExportCenterText}>
                Creating the repository and committing files through Composio — this usually takes 10–30 seconds. Please
                keep this tab open.
              </p>
            </div>
          )}

          {/* ── Step: success ── */}
          {step === 'success' && (
            <>
              <div className={styles.GhExportSuccess}>
                <span className={classNames('i-ph:check-circle', styles.GhExportSuccessIcon)} aria-hidden />
                <p className={styles.GhExportSuccessTitle}>
                  Exported {fileCount} file{fileCount === 1 ? '' : 's'} to GitHub!
                </p>
              </div>

              <div className={styles.GhExportRepoRow}>
                <input
                  ref={repoUrlInputRef}
                  className={styles.GhExportRepoInput}
                  type="text"
                  value={repoUrl}
                  readOnly
                  aria-label="Repository URL"
                  onFocus={(e) => e.currentTarget.select()}
                />
                <button type="button" className={styles.GhExportPrimaryBtn} onClick={() => void copyRepoUrl()}>
                  <span className="i-ph:copy" aria-hidden />
                  Copy
                </button>
              </div>

              <div className={styles.GhExportBtnRow}>
                <button type="button" className={styles.GhExportGhostBtn} onClick={handleClose}>
                  Close
                </button>
                <a className={styles.GhExportPrimaryBtn} href={repoUrl} target="_blank" rel="noopener noreferrer">
                  <span className="i-ph:arrow-square-out" aria-hidden />
                  Open repository
                </a>
              </div>

              {skippedCount > 0 && (
                <p className={styles.GhExportSkipped}>
                  {skippedCount} file{skippedCount === 1 ? '' : 's'} skipped — the repository was created with the
                  remaining files.
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default ComposioGitHubDialog;
