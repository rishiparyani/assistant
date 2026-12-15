// Calls one model (docs/design/universal.md §10). Workers AI models go through the AI
// binding with the gateway of the model's billing route; the answer comes back in the
// chat-completions shape (text, tool calls, token counts). No logic about what people said.
import type { AiSettings, KeyedProvider, ModelEntry } from "./models.ts";
import { fakeModel } from "./fake-model.ts";

export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  /** A maker's opaque blocks from this turn (Anthropic's signed thinking), handed back
   *  unchanged with the tool results of the same turn, as it requires. Never stored. */
  opaque?: unknown[];
}
export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}
export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export interface ModelAnswer {
  content: string | null;
  tool_calls: ToolCall[];
  /** cached: of the input tokens, how many the model reused from its prompt cache;
   *  cacheWrite: how many it stored for next time (priced differently by some makers). */
  usage: { input: number; output: number; cached: number; cacheWrite?: number };
  /** Opaque blocks to hand back with this turn's tool results (see ChatMessage.opaque). */
  opaque?: unknown[];
  /** The answer stopped at the output limit: what it says is cut short. */
  cut?: boolean;
}

export class ModelError extends Error {}

/**
 * Why a stream carried an error, as the maker's own code and type ("insufficient_quota",
 * "invalid_request_error", the parameter it named): never its message, which can quote what
 * was sent. So the scorecard and the admin numbers say why a model failed.
 */
function streamError(ev: unknown): ModelError {
  const pick = (o: unknown): Record<string, unknown> =>
    o && typeof o === "object" ? (o as Record<string, unknown>) : {};
  const e = pick(ev);
  const inner = pick(e.error ?? pick(e.response).error ?? e);
  const words = [inner.code, inner.type, inner.param]
    .filter((x): x is string => typeof x === "string" && x.length > 0 && x.length < 80)
    .join(", ");
  return new ModelError(`the stream carried an error${words ? ` (${words})` : ""}`);
}

/** Words of the answer as the model writes them (decision 2026-10-22 "Replies as they're written"). */
export type OnText = (text: string) => void;

type WorkersAiResult = {
  choices?: {
    message?: { content?: string | null; tool_calls?: ToolCall[] };
    finish_reason?: string | null;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
};

export async function callModel(
  ai: Ai | undefined,
  settings: AiSettings,
  model: ModelEntry,
  messages: ChatMessage[],
  tools: ToolSpec[],
  /** One id per conversation: calls with the same id go to the same model server, which
   *  keeps what it already read of the prompt (prefix caching) and skips reading it again. */
  affinity?: string,
  /** Providers' own keys (never in settings, which the admin panel and tests read). */
  keys: Partial<Record<KeyedProvider | "cerebras", string>> = {},
  /** Given, the answer is streamed and its words come here as they're written (makers with
   *  their own key; Workers AI answers whole). */
  onText?: OnText,
): Promise<ModelAnswer> {
  if (settings.fake) {
    const answer = fakeModel(model, messages, tools);
    // Word by word, as a real stream would, so the plumbing is tested.
    if (onText && answer.content) for (const w of answer.content.split(/(?<= )/)) onText(w);
    return answer;
  }
  if (model.provider === "anthropic") return callAnthropic(keys.anthropic, model, messages, tools, onText);
  if (model.provider === "openai" && model.api === "responses")
    return callResponses(keys.openai, model, messages, tools, onText);
  if (model.provider === "cerebras" || model.provider === "openai" || model.provider === "gemini")
    return callChatCompletions(
      OPENAI_SHAPED[model.provider],
      keys[model.provider],
      model,
      messages,
      tools,
      onText,
    );
  if (model.provider !== "workers-ai" || !ai) throw new ModelError(`${model.label} isn't available`);
  const gateway = model.route === "free" ? "default" : settings.paidGateway;
  if (!gateway) throw new ModelError(`${model.label} needs AI credit`);
  let raw: WorkersAiResult;
  try {
    raw = (await ai.run(
      model.id as keyof AiModels,
      {
        messages,
        tools,
        max_tokens: model.maxOutput,
        temperature: 0.2,
        ...(model.thinking === false ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        ...(model.effort ? { reasoning_effort: model.effort } : {}),
      } as never,
      {
        // Never logged at the gateway: prompts carry people's own data (decision 2026-10-14
        // "We don't read people's data"); our own call log keeps counts only.
        gateway: { id: gateway, skipCache: true, collectLog: false },
        ...(affinity ? { extraHeaders: { "x-session-affinity": affinity } } : {}),
      },
    )) as WorkersAiResult;
  } catch (e) {
    throw new ModelError(e instanceof Error ? e.message : String(e));
  }
  const msg = raw.choices?.[0]?.message;
  if (!msg) throw new ModelError(`${model.label} gave no answer`);
  return {
    content: msg.content ?? null,
    tool_calls: (msg.tool_calls ?? []).filter((t) => t.type === "function"),
    usage: {
      input: raw.usage?.prompt_tokens ?? 0,
      output: raw.usage?.completion_tokens ?? 0,
      cached: raw.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    },
    ...(raw.choices?.[0]?.finish_reason === "length" ? { cut: true } : {}),
  };
}

const CHAT_TIMEOUT_MS = 30_000;

/** Makers that take the OpenAI chat-completions shape straight, with a bearer key. */
const OPENAI_SHAPED = {
  cerebras: {
    url: "https://api.cerebras.ai/v1/chat/completions",
    // GPT-OSS thinks before every answer; low is the least it accepts. Temperature is allowed.
    body: (m: ModelEntry) => ({
      max_completion_tokens: m.maxOutput,
      temperature: 0.2,
      reasoning_effort: m.effort === "high" || m.effort === "max" ? "high" : "low",
    }),
  },
  openai: {
    url: "https://api.openai.com/v1/chat/completions",
    // Reasoning models take no temperature. On chat completions GPT-5.4 refuses function
    // tools together with any reasoning effort but "none" (a 400 naming reasoning_effort;
    // the Responses API would allow it), so these answer without thinking first.
    // GPT-6.1 Sol refuses "none", "low", "high" and nothing at all with tools here (it needs the
    // Responses API, not built yet). Effort "high"/"max" sends "high", "model" sends nothing,
    // anything else "none".
    body: (m: ModelEntry) => ({
      max_completion_tokens: m.maxOutput,
      ...(m.effort === "model"
        ? {}
        : { reasoning_effort: m.effort === "high" || m.effort === "max" ? "high" : "none" }),
    }),
  },
  gemini: {
    // The Gemini API's OpenAI-shaped endpoint: the same conversation, tools and usage fields
    // (its streams carry usage without being asked).
    url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    usageOption: false,
    body: (m: ModelEntry) => ({
      max_tokens: m.maxOutput,
      reasoning_effort: m.effort === "high" || m.effort === "max" ? "high" : "low",
    }),
  },
} as const;

/**
 * An OpenAI-shaped chat completions call straight to a maker with the owner's key (Cerebras:
 * decision 2026-10-15 "Faster answers from Cerebras"; OpenAI and Google: "Try the small
 * frontier models"). Nothing is logged there by us; a refusal (no credit, too many requests)
 * is a ModelError, so the next model answers instead.
 */
async function callChatCompletions(
  at: { url: string; body: (m: ModelEntry) => Record<string, unknown>; usageOption?: boolean },
  key: string | undefined,
  model: ModelEntry,
  messages: ChatMessage[],
  tools: ToolSpec[],
  onText?: OnText,
): Promise<ModelAnswer> {
  if (!key) throw new ModelError(`${model.label} isn't set up`);
  let res: Response;
  try {
    res = await fetch(at.url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: model.id,
        messages,
        ...(tools.length ? { tools } : {}),
        ...at.body(model),
        ...(onText
          ? { stream: true, ...(at.usageOption === false ? {} : { stream_options: { include_usage: true } }) }
          : {}),
      }),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ModelError(`${model.label}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    throw new ModelError(
      res.status === 429
        ? `${model.label} is busy (rate limit)`
        : res.status === 401
          ? `${model.label} refused the key${await errorCode(res)}`
          : res.status === 402 || res.status === 403
            ? `${model.label} has no credit left`
            : `${model.label} answered ${res.status}${await errorCode(res)}`,
    );
  }
  const raw =
    onText && res.body
      ? await readChatCompletionsStream(res.body, onText)
      : ((await res.json()) as WorkersAiResult);
  const msg = raw.choices?.[0]?.message;
  if (!msg) throw new ModelError(`${model.label} gave no answer`);
  return {
    content: msg.content ?? null,
    tool_calls: (msg.tool_calls ?? []).filter((t) => t.type === "function"),
    usage: {
      input: raw.usage?.prompt_tokens ?? 0,
      output: raw.usage?.completion_tokens ?? 0,
      cached: raw.usage?.prompt_tokens_details?.cached_tokens ?? 0,
    },
    ...(raw.choices?.[0]?.finish_reason === "length" ? { cut: true } : {}),
  };
}

/**
 * The data of each event of a server-sent stream, as text, until it ends or says [DONE]
 * (`whole` is set then: an answer whose connection closed first isn't whole).
 */
async function* sseData(body: ReadableStream<Uint8Array>, end: { whole: boolean }): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    buf += done ? decoder.decode() : decoder.decode(value, { stream: true });
    // Events end with a blank line; the last may still be arriving.
    const events = buf.split(/\r?\n\r?\n/);
    buf = done ? "" : (events.pop() ?? "");
    for (const ev of events) {
      const data = ev
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (!data) continue;
      if (data === "[DONE]") {
        end.whole = true;
        return;
      }
      yield data;
    }
    if (done) return;
  }
}

type ChatChunk = {
  choices?: {
    delta?: {
      content?: string | null;
      tool_calls?: {
        index?: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: WorkersAiResult["usage"];
};

/**
 * A chat-completions stream put back together as the whole answer (the words going to onText
 * as they come; a tool call's arguments arrive in pieces, by index). A stream that ends before
 * [DONE], or carries an error, is a ModelError: the half-answer is dropped and the next model
 * answers instead (Codex on PR 176). Exported for tests.
 */
export async function readChatCompletionsStream(
  body: ReadableStream<Uint8Array>,
  onText: OnText,
): Promise<WorkersAiResult> {
  let content = "";
  const calls = new Map<number, ToolCall>();
  let usage: WorkersAiResult["usage"];
  const end = { whole: false };
  for await (const data of sseData(body, end)) {
    let chunk: ChatChunk & { error?: unknown };
    try {
      chunk = JSON.parse(data) as ChatChunk;
    } catch {
      continue;
    }
    if (chunk.error) throw streamError(chunk);
    if (chunk.usage) usage = chunk.usage;
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) continue;
    if (delta.content) {
      content += delta.content;
      onText(delta.content);
    }
    for (const [i, t] of (delta.tool_calls ?? []).entries()) {
      const at = t.index ?? i;
      const call = calls.get(at) ?? {
        id: "",
        type: "function" as const,
        function: { name: "", arguments: "" },
      };
      if (t.id) call.id = t.id;
      if (t.function?.name) call.function.name += t.function.name;
      if (t.function?.arguments) call.function.arguments += t.function.arguments;
      calls.set(at, call);
    }
  }
  if (!end.whole) throw new ModelError("the stream ended early");
  const tool_calls = [...calls.entries()].sort((a, b) => a[0] - b[0]).map(([, c]) => c);
  return {
    choices: [{ message: { content: content || null, ...(tool_calls.length ? { tool_calls } : {}) } }],
    ...(usage ? { usage } : {}),
  };
}

/**
 * What a maker's error names, for the log: its code, type and the parameter it objects to.
 * Never the message (it could echo the prompt; decision 2026-10-14 "We don't read people's
 * data"). Codes and parameter names are the maker's own words, not anyone's.
 */
async function errorCode(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as {
      error?: { code?: unknown; type?: unknown; param?: unknown; message?: unknown };
    };
    const e = body.error ?? {};
    const parts = [e.code, e.type, e.param].filter(
      (x): x is string => typeof x === "string" && x.length < 80,
    );
    // A request-shape refusal says what the maker wants instead ("use /v1/responses or set
    // reasoning_effort to 'none'"; the codes alone hid that for a day). Only that kind, and
    // short: never a message that could carry the person's words.
    if (e.type === "invalid_request_error" && typeof e.message === "string")
      parts.push(e.message.replace(/\s+/g, " ").slice(0, 160));
    return parts.length ? ` (${parts.join(", ")})` : "";
  } catch {
    return "";
  }
}

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const ANTHROPIC_TIMEOUT_MS = 30_000;

type AnthropicBlock =
  | { type: "text"; text: string; cache_control?: { type: "ephemeral" } }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; content: string; cache_control?: { type: "ephemeral" } }
  | { type: "thinking" | "redacted_thinking"; [k: string]: unknown };
type AnthropicMessage = { role: "user" | "assistant"; content: AnthropicBlock[] };
type AnthropicResult = {
  content?: AnthropicBlock[];
  stop_reason?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
};

/**
 * The chat-completions conversation in the Messages API's shape: system lines become the
 * system prompt (cached: it's the stable start of every call), tool calls become tool_use
 * blocks and tool replies tool_result blocks in the user turn that follows. Exported for tests.
 */
export function toAnthropic(messages: ChatMessage[]): {
  system: AnthropicBlock[];
  messages: AnthropicMessage[];
} {
  const system: AnthropicBlock[] = [];
  const out: AnthropicMessage[] = [];
  const push = (role: "user" | "assistant", blocks: AnthropicBlock[]) => {
    if (!blocks.length) return;
    const last = out.at(-1);
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  for (const m of messages) {
    if (m.role === "system") {
      if (m.content) system.push({ type: "text", text: m.content });
    } else if (m.role === "tool") {
      push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id ?? "", content: m.content ?? "" }]);
    } else if (m.role === "assistant") {
      // Its thinking first, exactly as it came, then what it said and asked for. Only
      // Anthropic's own blocks: a turn another maker started (a fallback mid-setup) carries
      // that maker's items, which this API would refuse (Codex on PR 181).
      const blocks: AnthropicBlock[] = (m.opaque ?? []).filter(
        (b): b is AnthropicBlock =>
          !!b &&
          typeof b === "object" &&
          ["thinking", "redacted_thinking"].includes((b as { type?: string }).type ?? ""),
      );
      if (m.content?.trim()) blocks.push({ type: "text", text: m.content });
      for (const t of m.tool_calls ?? []) {
        blocks.push({
          type: "tool_use",
          id: t.id,
          name: t.function.name,
          input: parseArgs(t.function.arguments),
        });
      }
      push("assistant", blocks);
    } else if (m.content) {
      push("user", [{ type: "text", text: m.content }]);
    }
  }
  // Two cache marks (decision 2026-11-04). The tools and instructions are the same for every
  // call: marked at the last system block before the time ("Now: …", which changes every
  // minute). And the conversation so far: marked at its last block, so the next step of the same
  // request reads it back at a tenth of the price instead of again in full.
  const stable = system.filter((b) => b.type === "text" && !b.text.startsWith("Now: ")).at(-1);
  if (stable && stable.type === "text") stable.cache_control = { type: "ephemeral" };
  const tail = out.at(-1)?.content.at(-1);
  if (tail && (tail.type === "text" || tail.type === "tool_result"))
    tail.cache_control = { type: "ephemeral" };
  return { system, messages: out };
}

/** A tool call's arguments as an object (a model's broken JSON becomes no arguments, never a crash). */
function parseArgs(text: string): unknown {
  try {
    return JSON.parse(text || "{}");
  } catch {
    return {};
  }
}

/** The Messages API's answer in the chat-completions shape the router reads. Exported for tests. */
export function fromAnthropic(raw: AnthropicResult): ModelAnswer {
  const text = (raw.content ?? []).flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  const tool_calls: ToolCall[] = (raw.content ?? []).flatMap((b) =>
    b.type === "tool_use"
      ? [
          {
            id: b.id,
            type: "function" as const,
            function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) },
          },
        ]
      : [],
  );
  const cached = raw.usage?.cache_read_input_tokens ?? 0;
  const cacheWrite = raw.usage?.cache_creation_input_tokens ?? 0;
  const opaque = (raw.content ?? []).filter((b) => b.type === "thinking" || b.type === "redacted_thinking");
  return {
    content: text || null,
    tool_calls,
    usage: {
      // Anthropic counts fresh, cached and stored tokens apart; the router wants the total,
      // and the parts for the price.
      input: (raw.usage?.input_tokens ?? 0) + cached + cacheWrite,
      output: raw.usage?.output_tokens ?? 0,
      cached,
      cacheWrite,
    },
    ...(opaque.length ? { opaque } : {}),
    ...(raw.stop_reason === "max_tokens" ? { cut: true } : {}),
  };
}

/**
 * Anthropic (decision 2026-10-15 "Try the small frontier models"): the Messages API, straight
 * to Anthropic with the owner's key and prepaid credit there. Thinking stays on at the lowest
 * effort (it can't be turned off on these models). A refusal, no credit or too many requests is
 * a ModelError, so the next model answers instead. Nothing is logged there by us.
 */
async function callAnthropic(
  key: string | undefined,
  model: ModelEntry,
  messages: ChatMessage[],
  tools: ToolSpec[],
  onText?: OnText,
): Promise<ModelAnswer> {
  if (!key) throw new ModelError(`${model.label} isn't set up`);
  const conv = toAnthropic(messages);
  let res: Response;
  try {
    res = await fetch(ANTHROPIC_URL, {
      method: "POST",
      headers: {
        "x-api-key": key,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: model.id,
        max_tokens: model.maxOutput,
        system: conv.system,
        messages: conv.messages,
        ...(tools.length
          ? {
              tools: tools.map((t) => ({
                name: t.function.name,
                description: t.function.description,
                input_schema: t.function.parameters,
              })),
            }
          : {}),
        output_config: { effort: model.effort === "high" || model.effort === "max" ? model.effort : "low" },
        ...(onText ? { stream: true } : {}),
      }),
      signal: AbortSignal.timeout(ANTHROPIC_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ModelError(`${model.label}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    throw new ModelError(
      res.status === 429
        ? `${model.label} is busy (rate limit)`
        : res.status === 401 || res.status === 403
          ? `${model.label} refused the key${await errorCode(res)}`
          : res.status === 402
            ? `${model.label} has no credit left`
            : `${model.label} answered ${res.status}${await errorCode(res)}`,
    );
  }
  const raw =
    onText && res.body
      ? await readAnthropicStream(res.body, onText)
      : ((await res.json()) as AnthropicResult);
  if (raw.stop_reason === "refusal") throw new ModelError(`${model.label} declined to answer`);
  const answer = fromAnthropic(raw);
  if (answer.content === null && !answer.tool_calls.length)
    throw new ModelError(`${model.label} gave no answer`);
  return answer;
}

type AnthropicEvent =
  | { type: "message_start"; message: { usage?: AnthropicResult["usage"] } }
  | { type: "content_block_start"; index: number; content_block: Record<string, unknown> & { type: string } }
  | {
      type: "content_block_delta";
      index: number;
      delta:
        | { type: "text_delta"; text: string }
        | { type: "input_json_delta"; partial_json: string }
        | { type: "thinking_delta"; thinking: string }
        | { type: "signature_delta"; signature: string };
    }
  | { type: "message_delta"; delta: { stop_reason?: string }; usage?: { output_tokens?: number } }
  | { type: string };

/**
 * A Messages API stream put back together as the whole message: text (going to onText as it
 * comes), tool calls (their input arrives as pieces of JSON) and thinking blocks exactly as
 * sent, so fromAnthropic reads it as it reads a whole answer. Exported for tests.
 */
export async function readAnthropicStream(
  body: ReadableStream<Uint8Array>,
  onText: OnText,
): Promise<AnthropicResult> {
  const blocks: (Record<string, unknown> & { type: string })[] = [];
  const json = new Map<number, string>();
  const raw: AnthropicResult = { content: [] };
  // Whole only at message_stop; an error event or an early close is a ModelError (Codex on PR 176).
  const end = { whole: false };
  for await (const data of sseData(body, end)) {
    let ev: AnthropicEvent;
    try {
      ev = JSON.parse(data) as AnthropicEvent;
    } catch {
      continue;
    }
    if (ev.type === "message_stop") {
      end.whole = true;
      break;
    }
    if (ev.type === "error") throw streamError(ev);
    if (ev.type === "message_start" && "message" in ev) {
      raw.usage = { ...(raw.usage ?? {}), ...(ev.message.usage ?? {}) };
    } else if (ev.type === "content_block_start" && "content_block" in ev) {
      blocks[ev.index] = { ...ev.content_block };
      if (ev.content_block.type === "tool_use") json.set(ev.index, "");
    } else if (ev.type === "content_block_delta" && "delta" in ev) {
      const b = blocks[ev.index];
      if (!b) continue;
      const d = ev.delta;
      if (d.type === "text_delta") {
        b.text = `${(b.text as string) ?? ""}${d.text}`;
        onText(d.text);
      } else if (d.type === "input_json_delta")
        json.set(ev.index, (json.get(ev.index) ?? "") + d.partial_json);
      else if (d.type === "thinking_delta") b.thinking = `${(b.thinking as string) ?? ""}${d.thinking}`;
      else if (d.type === "signature_delta") b.signature = d.signature;
    } else if (ev.type === "message_delta" && "delta" in ev) {
      if (ev.delta.stop_reason) raw.stop_reason = ev.delta.stop_reason;
      if (ev.usage?.output_tokens !== undefined)
        raw.usage = { ...(raw.usage ?? {}), output_tokens: ev.usage.output_tokens };
    }
  }
  if (!end.whole) throw new ModelError("the stream ended early");
  for (const [i, text] of json) {
    const b = blocks[i];
    if (b) b.input = parseArgs(text);
  }
  raw.content = blocks.filter((b): b is AnthropicBlock & Record<string, unknown> => !!b) as AnthropicBlock[];
  return raw;
}

// ---------------------------------------------------------------------------------------------
// OpenAI's Responses API (decision 2026-10-23 "Sol for setups"): GPT-6.1 Sol takes function
// tools and thinking together only here. Nothing is stored at OpenAI (store: false); its
// reasoning items come back encrypted and are handed back with the tool results of the same
// turn (ChatMessage.opaque), as Anthropic's thinking is.

const RESPONSES_URL = "https://api.openai.com/v1/responses";

type ResponsesItem =
  | { type: "message"; role: "user" | "assistant"; content: string | { type: "output_text"; text: string }[] }
  | { type: "function_call"; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string }
  | { type: "reasoning"; [k: string]: unknown };
type ResponsesResult = {
  status?: string;
  output?: (ResponsesItem & { id?: string })[];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    input_tokens_details?: { cached_tokens?: number };
  };
  error?: unknown;
  incomplete_details?: { reason?: string };
};

/**
 * The chat-completions conversation in the Responses API's shape: system lines become the
 * instructions, tool calls function_call items and tool replies function_call_output items,
 * an assistant turn's reasoning items first, exactly as they came. Exported for tests.
 */
export function toResponses(messages: ChatMessage[]): { instructions: string; input: ResponsesItem[] } {
  const instructions: string[] = [];
  const input: ResponsesItem[] = [];
  for (const m of messages) {
    if (m.role === "system") {
      if (m.content) instructions.push(m.content);
    } else if (m.role === "tool") {
      input.push({ type: "function_call_output", call_id: m.tool_call_id ?? "", output: m.content ?? "" });
    } else if (m.role === "assistant") {
      // Only OpenAI's own reasoning items: another maker's thinking (a fallback mid-setup)
      // would be refused here (Codex on PR 181).
      input.push(
        ...(m.opaque ?? []).filter(
          (b): b is ResponsesItem =>
            !!b && typeof b === "object" && (b as { type?: string }).type === "reasoning",
        ),
      );
      if (m.content?.trim())
        input.push({
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: m.content }],
        });
      for (const t of m.tool_calls ?? [])
        input.push({
          type: "function_call",
          call_id: t.id,
          name: t.function.name,
          arguments: t.function.arguments,
        });
    } else if (m.content) {
      input.push({ type: "message", role: "user", content: m.content });
    }
  }
  return { instructions: instructions.join("\n\n"), input };
}

/** A Responses API answer in the chat-completions shape the router reads. Exported for tests. */
export function fromResponses(raw: ResponsesResult): ModelAnswer {
  const out = raw.output ?? [];
  const text = out
    .flatMap((o) =>
      o.type === "message" && o.role === "assistant"
        ? typeof o.content === "string"
          ? [o.content]
          : o.content.flatMap((c) => (c.type === "output_text" ? [c.text] : []))
        : [],
    )
    .join("");
  const tool_calls: ToolCall[] = out.flatMap((o) =>
    o.type === "function_call"
      ? [
          {
            id: o.call_id,
            type: "function" as const,
            function: { name: o.name, arguments: o.arguments || "{}" },
          },
        ]
      : [],
  );
  // The reasoning items as they came (id and encrypted content), minus nothing: the API wants
  // them back whole before this turn's function calls.
  const opaque = out.filter((o) => o.type === "reasoning");
  const cached = raw.usage?.input_tokens_details?.cached_tokens ?? 0;
  return {
    content: text || null,
    tool_calls,
    usage: { input: raw.usage?.input_tokens ?? 0, output: raw.usage?.output_tokens ?? 0, cached },
    ...(opaque.length ? { opaque } : {}),
  };
}

async function callResponses(
  key: string | undefined,
  model: ModelEntry,
  messages: ChatMessage[],
  tools: ToolSpec[],
  onText?: OnText,
): Promise<ModelAnswer> {
  if (!key) throw new ModelError(`${model.label} isn't set up`);
  const conv = toResponses(messages);
  let res: Response;
  try {
    res = await fetch(RESPONSES_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: model.id,
        instructions: conv.instructions,
        input: conv.input,
        ...(tools.length
          ? {
              tools: tools.map((t) => ({
                type: "function",
                name: t.function.name,
                description: t.function.description,
                parameters: t.function.parameters,
                strict: false,
              })),
            }
          : {}),
        max_output_tokens: model.maxOutput,
        // Nothing kept at OpenAI (decision 2026-10-14 "We don't read people's data"); the
        // reasoning comes back encrypted so the next call of the turn can carry it.
        store: false,
        include: ["reasoning.encrypted_content"],
        ...(model.effort === "model"
          ? {}
          : { reasoning: { effort: model.effort === "high" || model.effort === "max" ? "high" : "low" } }),
        ...(onText ? { stream: true } : {}),
      }),
      signal: AbortSignal.timeout(CHAT_TIMEOUT_MS),
    });
  } catch (e) {
    throw new ModelError(`${model.label}: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    throw new ModelError(
      res.status === 429
        ? `${model.label} is busy (rate limit)`
        : res.status === 401
          ? `${model.label} refused the key${await errorCode(res)}`
          : res.status === 402 || res.status === 403
            ? `${model.label} has no credit left`
            : `${model.label} answered ${res.status}${await errorCode(res)}`,
    );
  }
  const raw =
    onText && res.body
      ? await readResponsesStream(res.body, onText)
      : ((await res.json()) as ResponsesResult);
  if (raw.error) throw new ModelError(`${model.label} answered with an error`);
  // Cut off (max_output_tokens, a content filter): a half-answer isn't one; the next model
  // answers instead (Codex on PR 181).
  if (raw.status && raw.status !== "completed")
    throw new ModelError(`${model.label} stopped early (${raw.incomplete_details?.reason ?? raw.status})`);
  const answer = fromResponses(raw);
  if (answer.content === null && !answer.tool_calls.length)
    throw new ModelError(`${model.label} gave no answer`);
  return answer;
}

type ResponsesEvent =
  | { type: "response.output_text.delta"; delta: string }
  | { type: "response.completed"; response: ResponsesResult }
  | { type: "response.incomplete"; response?: ResponsesResult }
  | { type: "response.failed"; response?: ResponsesResult }
  | { type: "error" }
  | { type: string };

/**
 * A Responses API stream: the words go to onText as they come, and the whole answer is the
 * final response object the stream ends with (its items, reasoning included, and usage).
 * A stream that fails, is cut off (response.incomplete), carries an error, or closes before
 * that is a ModelError. Exported for
 * tests.
 */
export async function readResponsesStream(
  body: ReadableStream<Uint8Array>,
  onText: OnText,
): Promise<ResponsesResult> {
  let final: ResponsesResult | null = null;
  const end = { whole: false };
  for await (const data of sseData(body, end)) {
    let ev: ResponsesEvent;
    try {
      ev = JSON.parse(data) as ResponsesEvent;
    } catch {
      continue;
    }
    if (ev.type === "error" || ev.type === "response.failed") throw streamError(ev);
    if (ev.type === "response.incomplete") throw new ModelError("the answer was cut off");
    if (ev.type === "response.output_text.delta" && "delta" in ev && ev.delta) onText(ev.delta);
    else if (ev.type === "response.completed" && "response" in ev) {
      final = ev.response;
      break;
    }
  }
  if (!final) throw new ModelError("the stream ended early");
  return final;
}
