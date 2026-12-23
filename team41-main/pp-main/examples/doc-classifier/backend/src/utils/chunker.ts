// src/utils/chunker.ts

/**
 * Split a large text into smaller chunks that stay under a token budget.
 * Approximation: 4 characters ≈ 1 token for Gemini‑Flash.
 *
 * @param text - Full extracted document text.
 * @param maxTokens - Maximum tokens allowed per chunk.
 * @returns An array of text chunks, each ≤ maxTokens (approx.).
 */
export function splitIntoChunks(text: string, maxTokens: number): string[] {
  const approxCharsPerToken = 4;
  const maxChars = maxTokens * approxCharsPerToken;

  // If the whole text already fits, return a single chunk.
  if (text.length <= maxChars) {
    return [text];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < text.length) {
    // Tentatively take up to maxChars characters.
    let end = Math.min(start + maxChars, text.length);
    const slice = text.slice(start, end);

    // Prefer to break at a newline to keep paragraphs intact.
    const lastNewline = slice.lastIndexOf('\n');
    if (lastNewline > 0 && end < text.length) {
      end = start + lastNewline;
    }

    chunks.push(text.slice(start, end));
    start = end;
  }

  return chunks;
}
