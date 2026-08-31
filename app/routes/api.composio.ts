import { type ActionFunctionArgs, json } from '@remix-run/cloudflare';
import {
  ComposioError,
  createAuthLink,
  findOrCreateGithubAuthConfig,
  getConnectedAccount,
  proxyGithubRequest,
} from '~/lib/.server/composio';

/**
 * POST /api/composio
 *
 * Backend for the canvas header's "Export to GitHub" dropdown action
 * (Composio-based — completely separate from the floating bottom-right
 * GitHub export button, which uses /api/export-github with a PAT).
 *
 * Body:
 *   { op: 'connect', apiKey, userId, callbackUrl? }
 *       → finds/creates a Composio-managed GitHub auth config and returns a
 *         hosted authorization URL + the pending connected-account id.
 *         The client opens the URL (one-click authorize), then polls 'status'.
 *   { op: 'status', apiKey, connectedAccountId }
 *       → current connection status (ACTIVE once the user authorized).
 *   { op: 'me', apiKey, connectedAccountId }
 *       → proxies GitHub GET /user to confirm the connection works and
 *         returns the GitHub login.
 *
 * The API key travels per-request (like the PAT in /api/export-github) and
 * is never logged or persisted server-side.
 */
export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, { status: 405 });
  }

  let body: { op?: string; apiKey?: string; userId?: string; connectedAccountId?: string; callbackUrl?: string };

  try {
    body = await request.json();
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const { op, apiKey, userId, connectedAccountId, callbackUrl } = body;

  if (!apiKey || typeof apiKey !== 'string') {
    return json({ success: false, error: 'A Composio API key is required.' }, { status: 400 });
  }

  try {
    // ── op: connect — one-click authorize ──
    if (op === 'connect') {
      if (!userId || typeof userId !== 'string') {
        return json({ success: false, error: 'A user id is required to start authorization.' }, { status: 400 });
      }

      console.log('[composio] Starting GitHub authorization…');

      const authConfigId = await findOrCreateGithubAuthConfig(apiKey.trim());
      console.log(`[composio]   ✓ auth config: ${authConfigId}`);

      const link = await createAuthLink(apiKey.trim(), authConfigId, userId, callbackUrl);
      console.log(`[composio]   ✓ auth link created for account ${link.connectedAccountId}`);

      return json({
        success: true,
        redirectUrl: link.redirectUrl,
        connectedAccountId: link.connectedAccountId,
        expiresAt: link.expiresAt,
      });
    }

    // ── op: status — poll connection state ──
    if (op === 'status') {
      if (!connectedAccountId || typeof connectedAccountId !== 'string') {
        return json({ success: false, error: 'A connected account id is required.' }, { status: 400 });
      }

      const account = await getConnectedAccount(apiKey.trim(), connectedAccountId);

      return json({
        success: true,
        status: account.status,
        statusReason: account.statusReason || null,
        connectedAccountId: account.id,
      });
    }

    // ── op: me — verify connection works via GitHub /user ──
    if (op === 'me') {
      if (!connectedAccountId || typeof connectedAccountId !== 'string') {
        return json({ success: false, error: 'A connected account id is required.' }, { status: 400 });
      }

      const { status, data } = await proxyGithubRequest<any>(apiKey.trim(), connectedAccountId, '/user', 'GET');

      if (status >= 400 || !data?.login) {
        return json(
          { success: false, error: 'The GitHub connection did not return a user — try re-authorizing.' },
          { status: 502 },
        );
      }

      return json({ success: true, login: data.login, name: data.name || null });
    }

    return json({ success: false, error: `Unknown op "${op}".` }, { status: 400 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'An unknown error occurred.';
    const composioErr = error instanceof ComposioError ? error : null;

    // Friendly hints for the most common failures.
    let friendly = message;

    if (composioErr?.slug === 'APIKey_InvalidAPIKey' || composioErr?.status === 401) {
      friendly = 'Your Composio API key was rejected. Check the key at platform.composio.dev and try again.';
    } else if (composioErr?.status === 429) {
      friendly = 'Composio rate limit hit — wait a moment and try again.';
    }

    console.error(`[composio] ✗ ${op || '?'} failed: ${message}`);

    return json(
      { success: false, error: friendly },
      { status: composioErr?.status && composioErr.status >= 400 ? 502 : 500 },
    );
  }
}
