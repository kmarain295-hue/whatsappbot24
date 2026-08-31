import { type ActionFunctionArgs } from '@remix-run/cloudflare';
import ZAI from 'z-ai-web-dev-sdk';

/*
 * /api/canvas-agent — generates the AI Agent node's output for the canvas
 * automation run.
 *
 * When the user double-clicks an "On Message" trigger node, types a message in
 * the chat, and presses Enter, the canvas automation walks the trigger→agent→
 * utility graph. For the AGENT node, runCanvasAutomation (client-side) POSTs
 * the user's message + the agent's label + any MEMORY context to this route,
 * which calls the z-ai-web-dev-sdk LLM to generate a real AI response. That
 * response is then shown in the chat as the agent's output.
 *
 * Request:  POST /api/canvas-agent  { "message": string, "agentLabel": string,
 *   "memory"?: MemoryEntry[],           — conversation history from connected memory nodes
 *   "memoryInstruction"?: string,        — the memory node's "what to remember" instruction
 *   "knowledgeContext"?: KnowledgeChunk[], — RAG chunks from connected knowledge nodes
 *   "mcpServers"?: McpServer[],         — MCP server configs from connected mcp nodes
 *   "longTermMemoryRetrieved"?: boolean, — whether long-term memories were retrieved
 *   "inputAttachments"?: InputAttachment[], — media descriptors from connected input nodes
 *   "systemPrompt"?: string,            — persona/system prompt (Agent + LLM properties panels)
 *   "responseStyle"?: 'concise'|'detailed', — reply length style (Agent properties panel)
 *   "temperature"?: number,              — LLM temperature (0..2; Agent "creativity" + LLM panels)
 *   "maxTokens"?: number,                — output token cap (both panels; default 200)
 *   "model"?: string                     — explicit model id (LLM properties panel)
 * }
 * Response: { "output": string }
 *
 * MEMORY: when memory nodes are connected to the agent, their stored
 * conversation history (previous user/assistant exchanges) is passed as
 * `memory`. The LLM receives it as prior conversation turns so it has context
 * from previous runs (e.g. remembers the user's name). This makes the memory
 * node "completely workable" — the agent properly uses it.
 *
 * RAG (knowledgeContext): when knowledge nodes are connected, the client-side
 * FTS search returns the top chunks for the incoming message. Those chunks are
 * embedded INLINE in the system prompt with relevance scores so the LLM
 * grounds its answer in the user's own documents — real retrieval-augmented
 * generation, end-to-end.
 *
 * MCP (mcpServers): when mcp nodes are connected, each server's config
 * (url, transport, tools) is acknowledged in the system prompt so the LLM
 * knows which MCP tools are attached. (Real MCP JSON-RPC tool calls are a
 * backend stretch-goal; the MVP surfaces the tools in the prompt.)
 *
 * INPUTS (inputAttachments): when media input nodes (Image / Video / Audio /
 * Document) are connected to the agent, each attachment's descriptor (type,
 * source URL, caption, use-hint) is surfaced in the system prompt so the LLM
 * can reference + reason about the supplied media in its response.
 *
 * SPEED: the system prompt is SHORT + max_tokens is capped at 200 so the LLM
 * responds fast (1-3 sentences). The SDK MUST be used in backend code only.
 */

interface MemoryEntry {
  role: 'user' | 'assistant';
  content: string;
  ts: number;
}

/** A retrieved RAG chunk from a connected knowledge node. */
interface KnowledgeChunk {
  docName: string;
  preview: string;
  score: number;
}

/** An MCP server config from a connected mcp node. */
interface McpServer {
  serverUrl: string;
  transport: string;
  tools: string;
}

/** A media attachment descriptor from a connected input node. */
interface InputAttachment {
  type: 'image' | 'video' | 'audio' | 'document';
  source: string;
  caption: string;
  useHint: string;
  label: string;
}

export async function action({ request }: ActionFunctionArgs) {
  try {
    const {
      message,
      agentLabel,
      memory,
      memoryInstruction,
      knowledgeContext,
      mcpServers,
      longTermMemoryRetrieved,
      inputAttachments,
      systemPrompt,
      responseStyle,
      temperature,
      maxTokens,
      model,
    } = (await request.json().catch(() => ({}))) as {
      message?: string;
      agentLabel?: string;
      memory?: MemoryEntry[];
      memoryInstruction?: string;
      knowledgeContext?: KnowledgeChunk[];
      mcpServers?: McpServer[];
      longTermMemoryRetrieved?: boolean;
      inputAttachments?: InputAttachment[];
      systemPrompt?: string;
      responseStyle?: 'concise' | 'balanced' | 'detailed';
      temperature?: number;
      maxTokens?: number;
      model?: string;
    };

    const userMessage = (message ?? '').trim();

    if (!userMessage) {
      return Response.json({ output: 'No message provided to the agent.' }, { status: 200 });
    }

    const label = agentLabel ?? 'AI Agent';
    const zai = await ZAI.create();

    /*
     * Build the messages array. Start with a SHORT system prompt (keeps the LLM
     * fast — long prompts slow down generation). Then append the memory history
     * (previous exchanges from connected memory nodes) as real conversation
     * turns so the LLM has context. Finally the current user message.
     *
     * ── Properties-panel overrides ──
     * The Agent + LLM properties panels can replace the default persona line
     * with a custom system prompt, bias the reply length (response style), and
     * set temperature / max tokens / model. When a custom systemPrompt is set
     * it REPLACES the default "You are {label}" line entirely (the panel's
     * prompt should already describe the persona); the memory / RAG / MCP /
     * input additions below still append after it.
     */
    const customPrompt = systemPrompt?.trim();

    let systemPromptBuilt = customPrompt
      ? customPrompt
      : `You are ${label}. Respond directly and concisely (1-3 sentences). Be conversational.`;

    // Reply length style (Agent panel): concise / detailed bias the length.
    if (responseStyle === 'concise') {
      systemPromptBuilt += ' Keep your answer very short (1-2 sentences).';
    } else if (responseStyle === 'detailed') {
      systemPromptBuilt += ' Give a fuller answer (a short paragraph).';
    }

    // Feature #5 — acknowledge retrieved long-term memories.
    if (longTermMemoryRetrieved) {
      systemPromptBuilt += ' You have access to relevant memories from past conversations.';
    }

    // The memory node's instruction — WHAT the user wants always remembered.
    if (memoryInstruction) {
      systemPromptBuilt += ` Memory instruction from the user: "${memoryInstruction.slice(0, 300)}" — prioritize remembering and using this.`;
    }

    /*
     * Feature #7 — RAG: embed the retrieved knowledge chunks inline with their
     * relevance scores so the LLM grounds its answer in the user's documents.
     */
    if (knowledgeContext && knowledgeContext.length > 0) {
      const chunkLines = knowledgeContext
        .slice(0, 5)
        .map((c, i) => `  [${i + 1}] (relevance ${c.score}) ${c.docName}: ${c.preview}`)
        .join('\n');
      systemPromptBuilt += `\n\nYou have a knowledge base. Ground your answer in these retrieved passages:\n${chunkLines}`;
    }

    // Feature #6 — acknowledge the attached MCP servers + their tools.
    if (mcpServers && mcpServers.length > 0) {
      const serverLines = mcpServers
        .map((s) => `  - ${s.serverUrl} [${s.transport}]: ${s.tools || '(no tools listed)'}`)
        .join('\n');
      systemPromptBuilt += `\n\nYou are connected to MCP servers:\n${serverLines}`;
    }

    // Task 5 — surface each attached media input so the LLM can reference it.
    if (inputAttachments && inputAttachments.length > 0) {
      const attLines = inputAttachments
        .map(
          (a) =>
            `  - ${a.label} (${a.type})${a.source ? ` source: ${a.source.slice(0, 120)}` : ''}${
              a.caption ? ` — ${a.caption}` : ''
            }${a.useHint ? ` (use: ${a.useHint})` : ''}`,
        )
        .join('\n');
      systemPromptBuilt += `\n\nThe user attached these media inputs:\n${attLines}`;
    }

    const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system', content: systemPromptBuilt },
    ];

    // Append memory history (if any) as prior conversation turns.
    if (memory && memory.length > 0) {
      for (const entry of memory) {
        messages.push({ role: entry.role, content: entry.content });
      }
    }

    // The current user message.
    messages.push({ role: 'user', content: userMessage });

    /*
     * Properties-panel generation knobs. Temperature is clamped to the sane
     * 0..2 range; max tokens to 50..2000 (falling back to the fast 200-token
     * default). An explicit model id passes straight through to the SDK
     * (empty → the account's default model).
     */
    const tempNum = typeof temperature === 'number' ? temperature : Number.parseFloat(String(temperature ?? ''));
    const safeTemp = Number.isFinite(tempNum) ? Math.max(0, Math.min(2, tempNum)) : undefined;
    const tokNum = typeof maxTokens === 'number' ? maxTokens : Number.parseInt(String(maxTokens ?? ''), 10);
    const safeTokens = Number.isFinite(tokNum) ? Math.max(50, Math.min(2000, tokNum)) : 200;
    const modelId = model?.trim() || undefined;

    const completion = await zai.chat.completions.create({
      messages,
      thinking: { type: 'disabled' },

      /*
       * Cap the output length so the response is fast — short responses
       * generate in ~1-2 seconds vs 5+ seconds for uncapped.
       */
      max_tokens: safeTokens,
      ...(safeTemp !== undefined ? { temperature: safeTemp } : {}),
      ...(modelId ? { model: modelId } : {}),
    } as any);

    const output =
      completion.choices[0]?.message?.content?.trim() || 'I processed the message but had no specific output.';

    return Response.json({ output }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';

    return Response.json({ output: `Agent error: ${message}`, error: true }, { status: 500 });
  }
}
