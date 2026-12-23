// src/utils/tokenizer.ts
// Use a fast local approximation instead of making a Gemini API call.
// ~4 characters per token is a reliable rough estimate for English text.
export async function countGeminiTokens(text: string): Promise<number> {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}
