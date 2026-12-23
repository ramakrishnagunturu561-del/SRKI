import * as dotenv from 'dotenv';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenerativeAI } from '@google/generative-ai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Explicitly load examples/doc-classifier/.env regardless of process.cwd()
export const ENV_FILE_PATH = path.resolve(__dirname, '../../../.env');
dotenv.config({ path: ENV_FILE_PATH });
dotenv.config();

export const PRIMARY_MODEL = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
export const FALLBACK_MODEL = (process.env.GEMINI_FALLBACK_MODEL || 'gemini-flash-lite-latest').trim();

export function getGeminiConfig() {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  const primaryModel = (process.env.GEMINI_MODEL || PRIMARY_MODEL).trim();
  const fallbackModel = (process.env.GEMINI_FALLBACK_MODEL || FALLBACK_MODEL).trim();
  return {
    apiKey,
    primaryModel,
    fallbackModel,
    envPath: ENV_FILE_PATH,
    hasKey: apiKey.length > 0,
  };
}

/**
 * Returns a Gemini GenerativeModel instance for the specified model ID
 * (defaults to PRIMARY_MODEL = process.env.GEMINI_MODEL || 'gemini-helium').
 */
export function getGeminiModel(modelOverride?: string) {
  const { apiKey, primaryModel } = getGeminiConfig();
  if (!apiKey) {
    console.warn('⚠️ GEMINI_API_KEY not set in .env – Gemini calls will fail');
  }
  const genAI = new GoogleGenerativeAI(apiKey);
  const modelName = (modelOverride || primaryModel).trim();
  return genAI.getGenerativeModel({
    model: modelName,
    generationConfig: {
      maxOutputTokens: 2048,
    },
  });
}

/**
 * Returns an ordered list of distinct Gemini model IDs to try:
 * [PRIMARY_MODEL, FALLBACK_MODEL] (never silently substitutes outdated models).
 */
export function getGeminiModelCandidates(): string[] {
  const { primaryModel, fallbackModel } = getGeminiConfig();
  const list = [primaryModel, fallbackModel].filter((m) => m && m.length > 0);
  return Array.from(new Set(list));
}
