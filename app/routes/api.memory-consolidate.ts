import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import ZAI from 'z-ai-web-dev-sdk';

/*
 * /api/memory-consolidate — the LLM half of the memory engine's "sleep"
 * phase. The client groups a memory node's OLDEST exchanges into similarity
 * clusters and POSTs them here; this route compresses each cluster into a
 * single dense "episode" summary (names, facts, preferences, decisions
 * preserved) which the engine stores in place of the cluster.
 *
 * Request:  POST /api/memory-consolidate
 *   { "clusters": string[][] }   — each inner array holds the cluster's
 *                                   formatted "User: …\nAssistant: …" exchanges
 * Response:{ "summaries": string[] } — one summary per cluster (same order);
 *                                   a failing cluster falls back to a short
 *                                   extractive summary instead of erroring.
 *
 * The SDK MUST be used in backend code only.
 */

const MAX_CLUSTERS = 8;
const MAX_MESSAGES_PER_CLUSTER = 14;

export async function action({ request }: ActionFunctionArgs) {
  try {
    const { clusters } = (await request.json().catch(() => ({}))) as { clusters?: string[][] };

    if (!Array.isArray(clusters) || clusters.length === 0) {
      return Response.json({ summaries: [] }, { status: 200 });
    }

    const capped = clusters
      .slice(0, MAX_CLUSTERS)
      .map((c) => (Array.isArray(c) ? c.slice(0, MAX_MESSAGES_PER_CLUSTER) : []));

    const zai = await ZAI.create();

    const summaries = await Promise.all(
      capped.map(async (messages) => {
        // Local extractive fallback if the LLM call fails for this cluster.
        const fallback = `Remembered ${messages.length} related exchanges: ${messages[0]?.replace(/\n/g, ' ').slice(0, 90) ?? ''}…`;

        if (messages.length === 0) {
          return fallback;
        }

        try {
          const transcript = messages.map((m) => `- ${m}`).join('\n');
          const completion = await zai.chat.completions.create({
            messages: [
              {
                role: 'system',
                content:
                  'You compress conversation memories. Reply with ONE dense sentence (max 40 words) that preserves every name, fact, preference, decision and outcome. No preamble, no bullet points, just the sentence.',
              },
              { role: 'user', content: `Compress these exchanges into one memory:\n${transcript}` },
            ],
            thinking: { type: 'disabled' },
            max_tokens: 90,
          } as any);

          const summary = completion.choices[0]?.message?.content?.trim();

          return summary || fallback;
        } catch {
          return fallback;
        }
      }),
    );

    return Response.json({ summaries }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';

    return Response.json({ summaries: [], error: message }, { status: 500 });
  }
}
