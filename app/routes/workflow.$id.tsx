import { json, type LoaderFunctionArgs, type MetaFunction } from '@remix-run/cloudflare';
import { ClientOnly } from 'remix-utils/client-only';
import { SharedWorkflowEditor } from '~/components/workflow/SharedWorkflowEditor.client';
import { getSharedWorkflow } from '~/lib/.server/shared-workflows';

/*
 * /workflow/:id — the standalone shared-workflow page.
 *
 * The SHARE LINK points here. The loader reads the stored workflow from
 * .data/shared-workflows/<id>.json server-side (ids are charset-validated in
 * the storage module so a crafted URL can never traverse the filesystem) and
 * hands the {nodes, edges} + name to the INTERACTIVE client editor, which
 * seeds the real canvas stores and renders the REAL automation: nodes can be
 * dragged (arranged), connected + disconnected by their ports/wires, and run
 * with the Run button (the same automation engine the workbench uses).
 *
 * Unknown/invalid ids render the same clean page with an error card.
 */

export const meta: MetaFunction<typeof loader> = ({ data }) => {
  const name = data?.name;

  return [
    { title: name ? `${name} — shared workflow` : 'Shared workflow' },
    { name: 'description', content: 'A shared automation workflow canvas' },
  ];
};

export async function loader({ params }: LoaderFunctionArgs) {
  const id = params.id ?? '';
  const stored = getSharedWorkflow(id);

  if (!stored) {
    return json({ ok: false as const, name: '', nodes: [], edges: [] });
  }

  const workflow = stored.workflow as { nodes?: unknown[]; edges?: unknown[] };

  return json({
    ok: true as const,
    name: stored.name,
    nodes: Array.isArray(workflow.nodes) ? workflow.nodes : [],
    edges: Array.isArray(workflow.edges) ? workflow.edges : [],
  });
}

export default function SharedWorkflowRoute() {
  /*
   * The interactive canvas lives in the client-only editor below — this route
   * stays a thin server-data shell.
   */
  return <ClientOnly fallback={null}>{() => <SharedWorkflowEditor />}</ClientOnly>;
}
