/**
 * Composio REST client (server-only).
 *
 * Thin helper over the Composio platform API used by the canvas header's
 * "Export to GitHub" dropdown action. This flow is COMPLETELY SEPARATE from
 * the floating bottom-right ExportGitHubButton (which pushes the whole
 * project with a GitHub personal access token via /api/export-github).
 *
 * Flow implemented here ("enter Composio API key → one-click authorize"):
 *   1. findOrCreateGithubAuthConfig — Composio needs an auth config for the
 *      GitHub toolkit before users can connect. We reuse an existing GitHub
 *      OAuth config from the user's Composio project, or create a
 *      Composio-managed one (no OAuth credentials required).
 *   2. createAuthLink — POST /connected_accounts/link returns a hosted
 *      authorization URL (redirect_url) + the id of the connected account
 *      that will be created once the user approves GitHub there.
 *   3. getConnectedAccount — poll the account until status === 'ACTIVE'.
 *   4. executeProxy — once connected, proxy requests straight to the GitHub
 *      REST API using the connected account's OAuth token (Composio injects
 *      the credentials). We use the well-known GitHub REST shapes
 *      (POST /user/repos, PUT /repos/:o/:r/contents/:path) — no Composio
 *      tool-schema guessing involved.
 *
 * API version note: these are the current v3.1 REST paths (the legacy v1
 * initiateConnection endpoint was retired in 2026). The base URL can be
 * overridden with COMPOSIO_BASE_URL (used by the local mock for testing).
 */

const COMPOSIO_BASE_URL = (process.env.COMPOSIO_BASE_URL || 'https://backend.composio.dev').replace(/\/+$/, '');

/** Connected-account statuses we care about. */
export type ComposioConnectionStatus = 'ACTIVE' | 'INITIALIZING' | 'FAILED' | 'EXPIRED' | string;

export interface ComposioAuthLink {
  /** Hosted URL where the user authorizes GitHub. */
  redirectUrl: string;

  /** Id of the connected account that completes when the user authorizes. */
  connectedAccountId: string;

  /** ISO timestamp when the link expires. */
  expiresAt?: string;
}

export interface ComposioConnectedAccount {
  id: string;
  status: ComposioConnectionStatus;
  statusReason?: string;
  userId?: string;
  toolkitSlug?: string;
}

/** Normalized Composio API error with a human-readable message. */
export class ComposioError extends Error {
  status: number;
  slug?: string;

  constructor(message: string, status: number, slug?: string) {
    super(message);
    this.name = 'ComposioError';
    this.status = status;
    this.slug = slug;
  }
}

/**
 * Low-level request helper. Sends the project API key in the x-api-key
 * header and normalizes Composio's error envelope:
 *   { error: { message, code, slug, status, suggested_fix } }
 * into a ComposioError so routes can surface friendly messages.
 */
async function composioFetch<T = any>(apiKey: string, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;

  try {
    res = await fetch(`${COMPOSIO_BASE_URL}${path}`, {
      ...init,
      headers: {
        'x-api-key': apiKey,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    });
  } catch (err) {
    throw new ComposioError(
      `Could not reach Composio (${err instanceof Error ? err.message : 'network error'}). Check your connection and try again.`,
      0,
    );
  }

  const raw = await res.text();
  let body: any = null;

  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      body = null;
    }
  }

  if (!res.ok) {
    const errObj = body?.error;

    throw new ComposioError(
      errObj?.message || `Composio request failed (${res.status})`,
      errObj?.status || res.status,
      errObj?.slug,
    );
  }

  return body as T;
}

/**
 * Find a usable GitHub auth config in the user's Composio project, or create
 * a Composio-managed one. Managed auth means Composio's own GitHub OAuth app
 * handles the consent screen — the user never needs OAuth credentials.
 *
 * Returns the auth config id (e.g. "ac_xxxxxxxx").
 */
export async function findOrCreateGithubAuthConfig(apiKey: string): Promise<string> {
  /*
   * List existing configs and reuse the first GitHub OAuth one (managed or
   * custom — both are fine for user authorization).
   */
  try {
    const listed = await composioFetch<any>(apiKey, '/api/v3.1/auth_configs');

    const items: any[] = Array.isArray(listed)
      ? listed
      : listed?.items || listed?.auth_configs || listed?.data?.items || [];

    for (const item of items) {
      const config = item?.auth_config || item;
      const toolkitSlug = item?.toolkit?.slug || config?.toolkit?.slug || config?.toolkitSlug;

      if (toolkitSlug === 'github' && (config?.id || item?.id)) {
        return (config?.id || item?.id) as string;
      }
    }
  } catch (err) {
    /*
     * Only swallow "not found"-style list failures; auth/network errors
     * should surface to the user.
     */
    if (err instanceof ComposioError && err.status !== 404) {
      throw err;
    }
  }

  // No GitHub config — create a Composio-managed one.
  const created = await composioFetch<any>(apiKey, '/api/v3.1/auth_configs', {
    method: 'POST',
    body: JSON.stringify({
      toolkit: { slug: 'github' },
      auth_config: {
        type: 'use_composio_managed_auth',
      },
    }),
  });

  const id = created?.auth_config?.id || created?.id;

  if (!id) {
    throw new ComposioError('Composio did not return an auth config id.', 500);
  }

  return id as string;
}

/**
 * Create a hosted authorization link (Composio Connect Link) for GitHub.
 * The user opens redirectUrl in their browser, approves GitHub there, and
 * the connected account referenced by the returned id becomes ACTIVE.
 */
export async function createAuthLink(
  apiKey: string,
  authConfigId: string,
  userId: string,
  callbackUrl?: string,
): Promise<ComposioAuthLink> {
  const body: Record<string, string> = {
    auth_config_id: authConfigId,
    user_id: userId,
  };

  if (callbackUrl) {
    body.callback_url = callbackUrl;
  }

  const res = await composioFetch<any>(apiKey, '/api/v3.1/connected_accounts/link', {
    method: 'POST',
    body: JSON.stringify(body),
  });

  const redirectUrl = res?.redirect_url || res?.connectionUrl || res?.redirectUrl;
  const connectedAccountId = res?.connected_account_id || res?.connectedAccountId;

  if (!redirectUrl || !connectedAccountId) {
    throw new ComposioError('Composio did not return an authorization link.', 500);
  }

  return {
    redirectUrl,
    connectedAccountId,
    expiresAt: res?.expires_at || res?.expiresAt,
  };
}

/** Fetch a connected account's current status (poll until ACTIVE). */
export async function getConnectedAccount(
  apiKey: string,
  connectedAccountId: string,
): Promise<ComposioConnectedAccount> {
  const res = await composioFetch<any>(
    apiKey,
    `/api/v3.1/connected_accounts/${encodeURIComponent(connectedAccountId)}`,
  );

  const status = res?.status;

  if (!status) {
    throw new ComposioError('Composio returned a connected account without a status.', 500);
  }

  return {
    id: res?.id || connectedAccountId,
    status,
    statusReason: res?.status_reason || res?.statusReason,
    userId: res?.user_id || res?.userId,
    toolkitSlug: res?.toolkit?.slug,
  };
}

/**
 * Proxy a request to the GitHub REST API using the connected account's
 * OAuth credentials (Composio injects the Authorization header).
 *
 * `endpoint` is relative to api.github.com (e.g. "/user/repos").
 * Returns the parsed GitHub response body plus the HTTP status GitHub sent.
 */
export async function proxyGithubRequest<T = any>(
  apiKey: string,
  connectedAccountId: string,
  endpoint: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  body?: Record<string, unknown>,
): Promise<{ status: number; data: T; raw: any }> {
  const res = await composioFetch<any>(apiKey, '/api/v3.1/tools/execute/proxy', {
    method: 'POST',
    body: JSON.stringify({
      connected_account_id: connectedAccountId,
      endpoint,
      method,
      ...(body !== undefined ? { body } : {}),
    }),
  });

  // Response shape: { data: <provider response>, status: <provider http status>, headers: {...} }
  const status = typeof res?.status === 'number' ? res.status : 200;
  let data = res?.data !== undefined ? res.data : res;

  // Some proxy responses stringify the provider body — parse it back.
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      // Leave as string.
    }
  }

  return { status, data, raw: res };
}
