import { type ActionFunctionArgs, json } from '@remix-run/cloudflare';
import { ComposioError, getConnectedAccount, proxyGithubRequest } from '~/lib/.server/composio';

/**
 * POST /api/composio-export-github
 *
 * Exports the current canvas WORKFLOW to a brand-new GitHub repository via
 * Composio — the backend half of the canvas header's "Export to GitHub"
 * dropdown action. COMPLETELY SEPARATE from the floating bottom-right
 * ExportGitHubButton / /api/export-github flow (that one pushes the whole
 * project with a personal access token; this one pushes the workflow files
 * through the user's Composio-connected GitHub OAuth account).
 *
 * Body:
 *   {
 *     apiKey,               // Composio project API key
 *     connectedAccountId,   // ACTIVE GitHub connected account (from /api/composio)
 *     repoName,             // repository to create
 *     description?,         // repo description
 *     isPrivate?,           // repo visibility (default false)
 *     files: [              // workflow files to commit
 *       { path, content, encoding: 'utf-8' | 'base64' }
 *     ]
 *   }
 *
 * Steps:
 *   1. Verify the connected account is ACTIVE.
 *   2. Create the repo (GitHub POST /user/repos with auto_init so the
 *      default branch exists).
 *   3. Commit every file via GitHub's contents API (PUT
 *      /repos/:owner/:repo/contents/:path) using the connected account's
 *      credentials injected by Composio's proxy.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, { status: 405 });
  }

  let body: {
    apiKey?: string;
    connectedAccountId?: string;
    repoName?: string;
    description?: string;
    isPrivate?: boolean;
    files?: { path?: string; content?: string; encoding?: string }[];
  };

  try {
    body = await request.json();
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const { apiKey, connectedAccountId, repoName, description, isPrivate, files } = body;

  if (!apiKey || typeof apiKey !== 'string') {
    return json({ success: false, error: 'A Composio API key is required.' }, { status: 400 });
  }

  if (!connectedAccountId || typeof connectedAccountId !== 'string') {
    return json({ success: false, error: 'Connect your GitHub account first.' }, { status: 400 });
  }

  if (!repoName || typeof repoName !== 'string') {
    return json({ success: false, error: 'A repository name is required.' }, { status: 400 });
  }

  // GitHub repo names: alphanumeric, dots, hyphens, underscores; max 100 chars.
  if (!/^[a-zA-Z0-9._-]+$/.test(repoName) || repoName.length > 100) {
    return json(
      { success: false, error: 'Invalid repository name. Use only letters, numbers, dots, hyphens, and underscores.' },
      { status: 400 },
    );
  }

  if (repoName.startsWith('.') || repoName.startsWith('-')) {
    return json({ success: false, error: 'Repository name cannot start with a dot or hyphen.' }, { status: 400 });
  }

  if (!Array.isArray(files) || files.length === 0) {
    return json({ success: false, error: 'No workflow files to export.' }, { status: 400 });
  }

  const trimmedKey = apiKey.trim();

  console.log('');
  console.log('═══════════════════════════════════════════════════════════');
  console.log(`  [composio-export] Starting workflow export → "${repoName}"`);
  console.log('═══════════════════════════════════════════════════════════');

  try {
    // ── Step 1: verify the connection is ACTIVE. ──
    console.log('[composio-export] Step 1/3: Verifying Composio GitHub connection...');

    const account = await getConnectedAccount(trimmedKey, connectedAccountId);

    if (account.status !== 'ACTIVE') {
      return json(
        {
          success: false,
          error: `Your GitHub connection is ${account.status}${account.statusReason ? ` (${account.statusReason})` : ''} — authorize it again before exporting.`,
        },
        { status: 400 },
      );
    }

    console.log('[composio-export]   ✓ connection ACTIVE');

    // ── Step 2: create the repository (GitHub POST /user/repos). ──
    console.log(`[composio-export] Step 2/3: Creating repository "${repoName}"...`);

    const createRes = await proxyGithubRequest<any>(trimmedKey, connectedAccountId, '/user/repos', 'POST', {
      name: repoName,
      description: (description || 'Workflow exported from AlphaCode via Composio').slice(0, 350),
      private: isPrivate ?? false,
      auto_init: true, // initial commit → default branch exists for the contents API
    });

    if (createRes.status >= 400) {
      const ghMessage = createRes.data?.message || `GitHub returned ${createRes.status}`;

      return json({ success: false, error: friendlyGithubError(ghMessage, repoName, createRes.data) }, { status: 502 });
    }

    const repo = createRes.data || {};
    const owner = repo?.owner?.login;
    const repoUrl = repo?.html_url;

    if (!owner || !repoUrl) {
      return json(
        { success: false, error: 'GitHub created the repository but returned no URL — check your account.' },
        { status: 502 },
      );
    }

    console.log(`[composio-export]   ✓ created ${owner}/${repoName} → ${repoUrl}`);

    // ── Step 3: commit every workflow file (GitHub contents API). ──
    console.log(`[composio-export] Step 3/3: Committing ${files.length} files...`);

    let committed = 0;
    const skipped: string[] = [];

    for (const file of files) {
      const path = (file.path || '').replace(/^\/+/, '');

      if (!path) {
        continue;
      }

      // GitHub's contents API always wants base64.
      const content =
        file.encoding === 'base64'
          ? file.content.replace(/^data:[^,]*,/, '').replace(/\s+/g, '')
          : Buffer.from(file.content || '', 'utf-8').toString('base64');

      const putRes = await proxyGithubRequest<any>(
        trimmedKey,
        connectedAccountId,
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repoName)}/contents/${path
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`,
        'PUT',
        {
          message: `Export workflow: add ${path}`,
          content,
        },
      );

      if (putRes.status >= 400) {
        console.error(`[composio-export]   ✗ ${path}: GitHub ${putRes.status} — ${putRes.data?.message || 'failed'}`);
        skipped.push(path);

        continue;
      }

      committed++;
      console.log(`[composio-export]   ✓ ${path}`);
    }

    if (committed === 0) {
      return json(
        {
          success: false,
          error: `The repository ${owner}/${repoName} was created, but no files could be committed (${skipped.join(', ')}). Your connection may lack repo write scope — re-authorize and retry.`,
          repoUrl,
        },
        { status: 502 },
      );
    }

    console.log(`[composio-export] ✓ SUCCESS — ${committed} files → ${repoUrl}`);
    console.log('═══════════════════════════════════════════════════════════\n');

    return json({
      success: true,
      repoUrl,
      fileCount: committed,
      skippedCount: skipped.length,
      owner,
      repoName,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'An unknown error occurred during export.';
    const composioErr = error instanceof ComposioError ? error : null;

    console.error(`[composio-export] ✗ FAILED: ${message}`);
    console.log('═══════════════════════════════════════════════════════════\n');

    let friendly = message;

    if (composioErr?.slug === 'APIKey_InvalidAPIKey' || composioErr?.status === 401) {
      friendly = 'Your Composio API key was rejected. Check the key at platform.composio.dev and try again.';
    } else if (composioErr?.status === 429) {
      friendly = 'Composio rate limit hit — wait a moment and try again.';
    }

    return json({ success: false, error: friendly }, { status: 500 });
  }
}

/** Map common GitHub API errors to friendly copy. */
function friendlyGithubError(message: string, repoName: string, data?: any): string {
  /*
   * GitHub nests the actionable detail in errors[] (e.g. "name already
   * exists on this account" under "Repository creation failed.").
   */
  const details: string[] = Array.isArray(data?.errors)
    ? data.errors.map((e: any) => String(e?.message || '')).filter(Boolean)
    : [];
  const allText = `${message} ${details.join(' ')}`;

  if (/already exists/i.test(allText)) {
    return `A repository named "${repoName}" already exists on your GitHub account. Choose a different name.`;
  }

  if (/Bad credentials|401/i.test(allText)) {
    return 'GitHub rejected the request — your Composio authorization may have expired. Re-authorize and try again.';
  }

  if (/rate limit/i.test(allText)) {
    return 'GitHub rate limit hit while exporting. Wait a minute and try again.';
  }

  return `GitHub rejected the export: ${message}`;
}
