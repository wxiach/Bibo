import { t } from './i18n.ts';
import type { AiConfig } from './types.ts';

export const MODEL_ORIGIN = 'https://api.deepseek.com/*';
const DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions';

export const MODEL_OPTIONS = [
  { id: 'deepseek-flash', labelKey: 'settingsModelFlashLabel' },
  { id: 'deepseek-v4-pro', labelKey: 'settingsModelProLabel' },
] as const;

export interface ChatMessage {
  role: 'system' | 'user';
  content: string;
}

interface ModelChatResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  error?: {
    message?: string;
  };
}

export async function hasModelPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({ origins: [MODEL_ORIGIN] });
  } catch {
    return false;
  }
}

export async function requestModelPermission(): Promise<boolean> {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return true;
  try {
    // Call permissions.request directly without a prior await so the browser user gesture is preserved.
    return await chrome.permissions.request({ origins: [MODEL_ORIGIN] });
  } catch {
    return false;
  }
}

export function isAiReady(ai: AiConfig | undefined): boolean {
  return Boolean(ai && ai.apiKey.trim().length > 0);
}

export function toCleanId(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

export function parseJsonLoose<T>(raw: string): T | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced && fenced[1] ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const objStart = candidate.indexOf('{');
    const objEnd = candidate.lastIndexOf('}');
    if (objStart >= 0 && objEnd > objStart) {
      try {
        return JSON.parse(candidate.slice(objStart, objEnd + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function callModelJson<T>(
  ai: AiConfig,
  messages: ChatMessage[],
  opts: { maxTokens?: number; timeoutMs?: number; thinking?: boolean; signal?: AbortSignal } = {},
): Promise<{ data: T; latencyMs: number }> {
  const apiKey = ai.apiKey.trim();
  if (!apiKey) throw new Error(t('errMissingApiKey'));

  // Enforce optional_host_permissions before every request so no caller can bypass host consent.
  const permitted = await hasModelPermission();
  if (!permitted) throw new Error(t('errPermissionDenied'));

  const enableThinking = Boolean(opts.thinking);
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? (enableThinking ? 120_000 : 8000);
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);

  const onExternalAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    opts.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const model = ai.model || MODEL_OPTIONS[0].id;
  const supportsThinkingToggle = MODEL_OPTIONS.some((m) => m.id === model);
  const payload: Record<string, unknown> = {
    model,
    max_tokens: opts.maxTokens ?? (enableThinking ? 16384 : 200),
    response_format: { type: 'json_object' },
    messages,
  };
  if (supportsThinkingToggle) {
    payload.thinking = { type: enableThinking ? 'enabled' : 'disabled' };
  }
  // DeepSeek ignores temperature when thinking mode is enabled.
  if (!enableThinking) {
    payload.temperature = 0.1;
  }

  const started = performance.now();
  try {
    const res = await fetch(DEEPSEEK_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const latencyMs = Math.round(performance.now() - started);
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as ModelChatResponse;
        if (errBody?.error?.message) msg = errBody.error.message;
      } catch {}
      if (res.status === 401) throw new Error(t('errInvalidApiKey'));
      if (res.status === 402) throw new Error(t('errInsufficientBalance'));
      if (res.status === 429) throw new Error(t('errRateLimited'));
      throw new Error(msg);
    }

    const body = (await res.json()) as ModelChatResponse;
    const content = body.choices?.[0]?.message?.content || '';
    const parsed = parseJsonLoose<T>(content);
    if (!parsed) throw new Error(t('errUnparseableResponse'));
    return { data: parsed, latencyMs };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (controller.signal.aborted) {
      if (opts.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new Error(t('errRequestTimeout'));
    }
    throw err instanceof Error ? err : new Error(t('errNetworkFailed'));
  } finally {
    clearTimeout(timer);
    if (opts.signal) opts.signal.removeEventListener('abort', onExternalAbort);
  }
}

export async function testModelConnection(
  ai: AiConfig,
): Promise<{ ok: true; latencyMs: number } | { ok: false; error: string }> {
  try {
    const { latencyMs } = await callModelJson<{ ok?: boolean }>(
      ai,
      [
        { role: 'system', content: 'Return strictly valid JSON: {"ok":true}' },
        { role: 'user', content: 'ping' },
      ],
      { maxTokens: 16, timeoutMs: 8000 },
    );
    return { ok: true, latencyMs };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : t('errConnectionFailed') };
  }
}
