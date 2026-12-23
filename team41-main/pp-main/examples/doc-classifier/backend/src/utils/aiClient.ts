import * as dotenv from 'dotenv';
import { getGeminiConfig, getGeminiModel, getGeminiModelCandidates } from './geminiClient.js';

dotenv.config();

export interface AiGenerationResult {
  text: string;
  modelUsed: string;
  usedFallback: boolean;
  warnings: string[];
}

/**
 * Robustly extract a JSON object or array from an LLM response string.
 */
export function extractJsonFromText<T = any>(raw: string): T | null {
  if (!raw || typeof raw !== 'string') return null;
  const stripped = raw.replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();

  try {
    return JSON.parse(stripped) as T;
  } catch {
    // Fall through to bracket extraction
  }

  const firstBrace = stripped.indexOf('{');
  const firstBracket = stripped.indexOf('[');
  let start = -1;
  let openChar = '{';
  let closeChar = '}';

  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    start = firstBrace;
    openChar = '{';
    closeChar = '}';
  } else if (firstBracket !== -1) {
    start = firstBracket;
    openChar = '[';
    closeChar = ']';
  }

  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escapeNext = false;

  for (let i = start; i < stripped.length; i++) {
    const ch = stripped[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (ch === '\\') {
      escapeNext = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(stripped.slice(start, i + 1)) as T;
        } catch {
          return null;
        }
      }
    }
  }

  const lastClose = stripped.lastIndexOf(closeChar);
  if (lastClose > start) {
    try {
      return JSON.parse(stripped.slice(start, lastClose + 1)) as T;
    } catch {
      return null;
    }
  }
  return null;
}

// Short-lived cache of unavailable Gemini models (404 / auth) so consecutive steps fail fast
const unavailableModels = new Map<string, number>();
const UNAVAILABLE_TTL_MS = 5 * 60 * 1000;

function isModelCachedUnavailable(modelId: string): boolean {
  const ts = unavailableModels.get(modelId);
  if (!ts) return false;
  if (Date.now() - ts > UNAVAILABLE_TTL_MS) {
    unavailableModels.delete(modelId);
    return false;
  }
  return true;
}

/**
 * Generate text using centralized Gemini models (PRIMARY_MODEL -> FALLBACK_MODEL)
 * with 429 retry and fast heuristic-fallback signal if Gemini is unavailable.
 */
export async function generateWithAiFallback(
  prompt: string,
  options: { preferJson?: boolean; timeoutMs?: number } = {},
): Promise<AiGenerationResult> {
  const warnings: string[] = [];
  const { hasKey } = getGeminiConfig();
  const candidates = getGeminiModelCandidates();
  const skipGemini = process.env.SKIP_GEMINI === 'true' || !hasKey;

  if (!hasKey) {
    warnings.push('GEMINI_API_KEY not configured in .env.');
  } else if (process.env.SKIP_GEMINI === 'true') {
    warnings.push('SKIP_GEMINI=true.');
  }

  if (!skipGemini) {
    for (let idx = 0; idx < candidates.length; idx++) {
      const modelId = candidates[idx]!;
      if (isModelCachedUnavailable(modelId)) {
        warnings.push(`Skipped "${modelId}" (recently unavailable).`);
        continue;
      }
      const model = getGeminiModel(modelId);

      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const result = await model.generateContent(prompt);
          const text = result.response.text();
          return {
            text,
            modelUsed: `gemini:${modelId}`,
            usedFallback: idx > 0,
            warnings,
          };
        } catch (err: any) {
          const msg = String(err?.message || '');
          const is429 = msg.includes('429') || msg.includes('Too Many Requests') || msg.toLowerCase().includes('quota');
          const isAuth = msg.includes('401') || msg.includes('403') || msg.toLowerCase().includes('api key');
          const is404 = msg.includes('404') || msg.toLowerCase().includes('not found');

          if (isAuth) {
            unavailableModels.set(modelId, Date.now());
            warnings.push(`Gemini auth error on "${modelId}": ${msg.slice(0, 140)}. Check GEMINI_API_KEY in .env.`);
            idx = candidates.length;
            break;
          }
          if (is404) {
            unavailableModels.set(modelId, Date.now());
            warnings.push(`Gemini model "${modelId}" is unavailable (404).`);
            break;
          }
          if (is429 && attempt === 1) {
            const match = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/);
            const waitSec = match && match[1] ? Math.min(parseInt(match[1], 10), 8) : 3;
            warnings.push(`Rate limit on "${modelId}"; waited ${waitSec}s and retried.`);
            await new Promise((r) => setTimeout(r, waitSec * 1000));
            continue;
          }
          warnings.push(`Gemini "${modelId}" error: ${msg.slice(0, 120)}.`);
          break;
        }
      }
    }
  }

  return {
    text: options.preferJson ? '{}' : '',
    modelUsed: 'heuristic-fallback',
    usedFallback: true,
    warnings,
  };
}
