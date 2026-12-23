import fs from 'fs/promises';
import mammoth from 'mammoth';

/**
 * Extract plain‑text from a DOCX file using mammoth.
 * Returns an empty string on any error, so callers can decide how to fallback.
 */
export async function extractDocxText(filePath: string): Promise<string> {
  try {
    const data = await fs.readFile(filePath);
    const result = await mammoth.extractRawText({ buffer: data });
    return result.value ?? '';
  } catch (e) {
    console.warn('DOCX fallback parsing failed:', e);
    return '';
  }
}
