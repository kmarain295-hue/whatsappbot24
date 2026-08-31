/**
 * Composio platform API mock (port 3021).
 *
 * Emulates the exact subset of the real Composio v3.1 REST API used by
 * AlphaCode's "Export to GitHub via Composio" flow, so the whole UI flow
 * can be E2E-tested locally (dev server runs with
 * COMPOSIO_BASE_URL=http://localhost:3021).
 *
 * Emulated endpoints (all require a valid x-api-key; any key EXCEPT ones
 * starting with "invalid" is accepted):
 *   GET  /api/v3.1/auth_configs                    — list auth configs
 *   POST /api/v3.1/auth_configs                    — create auth config
 *   POST /api/v3.1/connected_accounts/link         — create auth link; the
 *        connected account becomes ACTIVE ~3s later (simulates the user
 *        finishing GitHub OAuth on Composio's hosted page)
 *   GET  /api/v3.1/connected_accounts/:id          — connection status
 *   POST /api/v3.1/tools/execute/proxy             — GitHub REST proxy
 *        (GET /user, POST /user/repos, PUT /repos/:o/:r/contents/:path)
 *
 * GitHub state (repos + files) is kept in memory.
 */

const PORT = 3021;

/** In-memory auth configs (created via POST /auth_configs). */
const authConfigs: any[] = [];

/** In-memory connected accounts keyed by id. */
const connectedAccounts = new Map<
  string,
  { id: string; status: string; statusReason: string | null; userId: string; createdAt: number; activateAt: number }
>();

/** In-memory "GitHub": repos by full_name, files by repo full_name. */
const githubRepos = new Map<string, any>();
const githubFiles = new Map<string, Map<string, string>>(); // repo -> path -> base64 content

const server = Bun.serve({
  port: PORT,
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method;

    // ── Health check ──
    if (path === '/' && method === 'GET') {
      return new Response('composio-mock OK', { status: 200 });
    }

    // ── Simulated hosted authorization page (what the user's browser would
    //    see after window.open(redirect_url)). Just informational HTML. ──
    if (path.startsWith('/auth/') && method === 'GET') {
      return new Response(
        '<html><body style="font-family:sans-serif;padding:40px"><h1>Composio Mock</h1><p>This is a simulated Composio hosted authorization page. In production this is where you would click "Authorize GitHub".</p></body></html>',
        { status: 200, headers: { 'Content-Type': 'text/html' } },
      );
    }

    // ── Auth check for every /api route ──
    const apiKey = req.headers.get('x-api-key') || '';

    if (!apiKey || apiKey.startsWith('invalid')) {
      return new Response(
        JSON.stringify({
          error: {
            message: `Invalid API key: ${apiKey.slice(0, 3)}***`,
            code: 801,
            slug: 'APIKey_InvalidAPIKey',
            status: 401,
            suggested_fix: 'Please check you are using a valid API key.',
          },
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // ── Auth configs ──
    if (path === '/api/v3.1/auth_configs' && method === 'GET') {
      return new Response(JSON.stringify({ items: authConfigs }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (path === '/api/v3.1/auth_configs' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const slug = body?.toolkit?.slug || 'github';
      const config = {
        toolkit: { slug },
        auth_config: {
          id: `ac_mock_${Math.random().toString(36).slice(2, 10)}`,
          auth_scheme: 'OAUTH2',
          is_composio_managed: true,
          is_disabled: false,
        },
      };

      authConfigs.push(config);

      return new Response(JSON.stringify(config), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }

    // ── Connected accounts: create auth link ──
    if (path === '/api/v3.1/connected_accounts/link' && method === 'POST') {
      const body = await req.json().catch(() => ({}));

      if (!body?.auth_config_id || !body?.user_id) {
        return new Response(
          JSON.stringify({ error: { message: 'auth_config_id and user_id are required', status: 400 } }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const id = `ca_mock_${Math.random().toString(36).slice(2, 10)}`;
      const now = Date.now();

      // The account turns ACTIVE 3s after the link is created — enough time
      // for the dialog's polling UI to visibly show "Waiting…".
      connectedAccounts.set(id, {
        id,
        status: 'INITIALIZING',
        statusReason: null,
        userId: body.user_id,
        createdAt: now,
        activateAt: now + 3000,
      });

      return new Response(
        JSON.stringify({
          link_token: `lt_mock_${Math.random().toString(36).slice(2, 10)}`,
          redirect_url: `http://localhost:${PORT}/auth/github?connection=${id}`,
          connected_account_id: id,
          expires_at: new Date(now + 10 * 60 * 1000).toISOString(),
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // ── Connected accounts: status ──
    const caMatch = path.match(/^\/api\/v3\.1\/connected_accounts\/([^/]+)$/);

    if (caMatch && method === 'GET') {
      const id = caMatch[1];
      const account = connectedAccounts.get(id);

      if (!account) {
        return new Response(
          JSON.stringify({ error: { message: `Connected account ${id} not found`, status: 404, slug: 'NotFound' } }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        );
      }

      // Lazy activation: once activateAt passes, flip to ACTIVE.
      if (account.status === 'INITIALIZING' && Date.now() >= account.activateAt) {
        account.status = 'ACTIVE';
      }

      return new Response(
        JSON.stringify({
          id: account.id,
          status: account.status,
          status_reason: account.statusReason,
          user_id: account.userId,
          toolkit: { slug: 'github' },
          created_at: new Date(account.createdAt).toISOString(),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // ── GitHub REST proxy ──
    if (path === '/api/v3.1/tools/execute/proxy' && method === 'POST') {
      const body = await req.json().catch(() => ({}));
      const accountId = body?.connected_account_id;
      const account = accountId ? connectedAccounts.get(accountId) : undefined;

      // Lazy activation applies here too (status check via proxy usage).
      if (account && account.status === 'INITIALIZING' && Date.now() >= account.activateAt) {
        account.status = 'ACTIVE';
      }

      if (!account || account.status !== 'ACTIVE') {
        return new Response(
          JSON.stringify({
            error: {
              message: `Connected account ${accountId || 'null'} is not active`,
              status: 400,
              slug: 'ConnectedAccountNotActive',
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }

      const endpoint = String(body?.endpoint || '');
      const proxyMethod = String(body?.method || 'GET');
      const proxyBody = body?.body || {};
      const GH_OWNER = 'mock-octocat';

      // GitHub-style JSON response via the proxy envelope.
      const gh = (status: number, data: unknown) =>
        new Response(JSON.stringify({ data, status, headers: { 'content-type': 'application/json' } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });

      // GET /user — the authenticated GitHub user.
      if (proxyMethod === 'GET' && endpoint === '/user') {
        return gh(200, { login: GH_OWNER, name: 'Mock Octocat', id: 1 });
      }

      // POST /user/repos — create a repository.
      if (proxyMethod === 'POST' && endpoint === '/user/repos') {
        const name = String(proxyBody?.name || '');

        if (!name) {
          return gh(422, { message: 'Validation Failed', errors: [{ field: 'name', code: 'missing_field' }] });
        }

        const fullName = `${GH_OWNER}/${name}`;

        if (githubRepos.has(fullName)) {
          return gh(422, { message: 'Repository creation failed.', errors: [{ message: `name already exists on this account` }] });
        }

        const repo = {
          id: githubRepos.size + 1000,
          name,
          full_name: fullName,
          private: !!proxyBody?.private,
          html_url: `https://github.com/${fullName}`,
          description: proxyBody?.description || '',
          default_branch: 'main',
          owner: { login: GH_OWNER, id: 1 },
          created_at: new Date().toISOString(),
        };

        githubRepos.set(fullName, repo);
        githubFiles.set(fullName, new Map());

        // auto_init → initial commit.
        githubFiles.get(fullName)!.set('README.md', Buffer.from(`# ${name}\n`).toString('base64'));

        return gh(201, repo);
      }

      // PUT /repos/:owner/:repo/contents/:path — commit a file.
      const contentsMatch = endpoint.match(/^\/repos\/([^/]+)\/([^/]+)\/contents\/(.+)$/);

      if (proxyMethod === 'PUT' && contentsMatch) {
        const [, owner, repoName, filePath] = contentsMatch;
        const fullName = `${owner}/${repoName}`;
        const repo = githubRepos.get(fullName);

        if (!repo) {
          return gh(404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' });
        }

        const content = String(proxyBody?.content || '');

        githubFiles.get(fullName)!.set(decodeURIComponent(filePath), content);

        return gh(201, {
          content: { path: filePath, sha: Math.random().toString(36).slice(2, 42) },
          commit: {
            sha: Math.random().toString(36).slice(2, 42),
            message: proxyBody?.message || 'commit',
            html_url: `https://github.com/${fullName}/commit/abc`,
          },
        });
      }

      // Anything else → GitHub-style 404.
      return gh(404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' });
    }

    // ── Unknown API route ──
    return new Response(
      JSON.stringify({ error: { message: `Mock has no handler for ${method} ${path}`, status: 404, slug: 'NotFound' } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    );
  },
});

console.log(`[composio-mock] listening on http://localhost:${PORT}`);
console.log('[composio-mock] accepted: any x-api-key NOT starting with "invalid"');

// Keep process alive under bun --hot (server already does, but be explicit).
export {};
