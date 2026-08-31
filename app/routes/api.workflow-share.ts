import { json, type ActionFunctionArgs, type LoaderFunctionArgs } from '@remix-run/cloudflare';
import { getSharedWorkflow, normalizeWorkflow, saveSharedWorkflow } from '~/lib/.server/shared-workflows';

/*
 * POST /api/workflow-share        — save the current canvas as a shared workflow
 * GET  /api/workflow-share?id=…   — fetch a shared workflow by id
 *
 * The POST body is `{ workflow: <canvas export object | JSON string>, name? }`.
 * The workflow must carry `nodes` and `edges` arrays (a canvas export does).
 * Responds 201 with `{ success: true, id, createdAt }`.
 *
 * The viewer page (/workflow/:id) reads the workflow SERVER-SIDE via the
 * storage module directly, so the GET endpoint here is a thin debug/API
 * accessor that returns the same payload.
 */

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== 'POST') {
    return json({ success: false, error: 'Method not allowed' }, { status: 405 });
  }

  let body: { workflow?: unknown; name?: unknown };

  try {
    body = (await request.json()) as { workflow?: unknown; name?: unknown };
  } catch {
    return json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const { workflow, name } = body;

  if (normalizeWorkflow(workflow) === null) {
    return json({ success: false, error: 'A workflow with nodes and edges arrays is required.' }, { status: 400 });
  }

  try {
    const { id, createdAt } = saveSharedWorkflow(workflow, typeof name === 'string' ? name : undefined);

    return json({ success: true, id, createdAt }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);

    if (message === 'too-large') {
      return json({ success: false, error: 'This workflow is too large to share (2 MB limit).' }, { status: 413 });
    }

    return json({ success: false, error: 'Could not save the shared workflow.' }, { status: 500 });
  }
}

export async function loader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  const id = url.searchParams.get('id');

  if (!id) {
    return json({ success: false, error: 'Missing ?id= parameter' }, { status: 400 });
  }

  const stored = getSharedWorkflow(id);

  if (!stored) {
    return json({ success: false, error: 'Shared workflow not found' }, { status: 404 });
  }

  return json({
    success: true,
    id: stored.id,
    name: stored.name,
    workflow: stored.workflow,
    createdAt: stored.createdAt,
  });
}
