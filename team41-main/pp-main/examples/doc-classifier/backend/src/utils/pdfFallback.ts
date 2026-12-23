import fs from 'fs/promises';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pdfParseMod = require('pdf-parse');

/**
 * Extract plain-text from a PDF file. Compatible with both pdf-parse v1 and v2 APIs.
 * Returns an empty string on any error so callers can decide how to fallback.
 */
export async function extractPdfText(filePath: string): Promise<string> {
  try {
    const data = await fs.readFile(filePath);
    if (typeof pdfParseMod === 'function') {
      const result = await pdfParseMod(data);
      return result?.text ?? '';
    }
    if (typeof pdfParseMod?.PDFParse === 'function') {
      const parser = new pdfParseMod.PDFParse({ data });
      const result = await parser.getText();
      if (typeof parser.destroy === 'function') await parser.destroy();
      return result?.text ?? '';
    }
    return '';
  } catch (e) {
    console.warn('PDF fallback parsing failed:', e);
    return '';
  }
}
