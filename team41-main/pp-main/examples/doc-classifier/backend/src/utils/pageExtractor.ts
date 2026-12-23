import * as fs from 'fs/promises';
import * as path from 'path';
import { extractPdfText } from './pdfFallback.js';
import { extractDocxText } from './docxFallback.js';

export interface ExtractedPage {
  pageNumber: number;
  text: string;
}

export interface ExtractedDocument {
  pages: ExtractedPage[];
  fullText: string;
  pageCount: number;
  method: string;
}

let cachedLiteParser: any = null;

/**
 * Split plain text into realistic synthetic pages when page boundaries are absent (DOCX/TXT).
 */
function paginateText(rawText: string, charsPerPage = 3200): ExtractedPage[] {
  const cleaned = (rawText || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  // Prefer explicit form-feed page breaks if present
  if (cleaned.includes('\f')) {
    return cleaned
      .split('\f')
      .map((t, i) => ({ pageNumber: i + 1, text: t.trim() }))
      .filter((p) => p.text.length > 0);
  }

  const paragraphs = cleaned.split(/\n{2,}/);
  const pages: ExtractedPage[] = [];
  let current = '';
  let pageNum = 1;

  for (const para of paragraphs) {
    if (current.length > 0 && current.length + para.length + 2 > charsPerPage) {
      pages.push({ pageNumber: pageNum++, text: current.trim() });
      current = para;
    } else {
      current = current ? `${current}\n\n${para}` : para;
    }
  }
  if (current.trim().length > 0) {
    pages.push({ pageNumber: pageNum, text: current.trim() });
  }
  return pages;
}

/**
 * Extract document text while preserving page numbers for PDF, DOCX, DOC, and TXT.
 * Reuses LiteParse first, then existing pdf-parse / mammoth fallbacks.
 */
export async function extractDocumentWithPages(filePath: string): Promise<ExtractedDocument> {
  const ext = path.extname(filePath).toLowerCase();

  // Direct plain text files
  if (ext === '.txt') {
    const raw = await fs.readFile(filePath, 'utf8');
    const pages = paginateText(raw);
    return {
      pages,
      fullText: pages.map((p) => p.text).join('\n\n'),
      pageCount: pages.length,
      method: 'plain-text',
    };
  }

  // Primary extraction via LiteParse (reused from parent repo dist build)
  try {
    if (!cachedLiteParser) {
      const libPath = '../../../../../dist/src/lib.js';
      const mod = await import(libPath);
      if (mod?.LiteParse) {
        cachedLiteParser = new mod.LiteParse();
      }
    }
    if (cachedLiteParser) {
      const parsed = await cachedLiteParser.parse(filePath);
      if (Array.isArray(parsed?.pages) && parsed.pages.length > 0) {
        const pages: ExtractedPage[] = parsed.pages
          .map((p: any, idx: number) => ({
            pageNumber: typeof p.pageNum === 'number' ? p.pageNum : idx + 1,
            text: String(p.text || '').trim(),
          }))
          .filter((p: ExtractedPage) => p.text.length > 0);
        if (pages.length > 0) {
          return {
            pages,
            fullText: pages.map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text}`).join('\n\n'),
            pageCount: pages.length,
            method: 'liteparse',
          };
        }
      }
      if (typeof parsed?.text === 'string' && parsed.text.trim().length > 0) {
        const pages = paginateText(parsed.text);
        return {
          pages,
          fullText: pages.map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text}`).join('\n\n'),
          pageCount: pages.length,
          method: 'liteparse-text',
        };
      }
    }
  } catch (err: any) {
    console.warn('LiteParse extraction failed, using fallback:', err?.message || err);
  }

  // Fallback for DOCX/DOC via existing mammoth helper
  if (ext === '.docx' || ext === '.doc') {
    const docxText = await extractDocxText(filePath);
    if (docxText && docxText.trim().length > 0) {
      const pages = paginateText(docxText);
      return {
        pages,
        fullText: pages.map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text}`).join('\n\n'),
        pageCount: pages.length,
        method: 'mammoth',
      };
    }
  }

  // Fallback for PDF via existing pdf-parse helper
  if (ext === '.pdf') {
    const pdfText = await extractPdfText(filePath);
    if (pdfText && pdfText.trim().length > 0) {
      const pages = paginateText(pdfText);
      return {
        pages,
        fullText: pages.map((p) => `--- PAGE ${p.pageNumber} ---\n${p.text}`).join('\n\n'),
        pageCount: pages.length,
        method: 'pdf-parse',
      };
    }
  }

  return {
    pages: [],
    fullText: '',
    pageCount: 0,
    method: 'none',
  };
}

/**
 * Find the best matching page number for an extracted excerpt by checking normalized substrings
 * and falling back to token overlap. Returns the verified page number or fallbackPage.
 */
export function locateTextPage(excerpt: string, pages: ExtractedPage[], fallbackPage = 1): number {
  if (!excerpt || pages.length === 0) return fallbackPage;

  const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[^a-z0-9 ]/g, '').trim();
  const normExcerpt = normalize(excerpt);
  if (!normExcerpt) return fallbackPage;

  const probe = normExcerpt.slice(0, 80);
  for (const page of pages) {
    if (normalize(page.text).includes(probe)) {
      return page.pageNumber;
    }
  }

  // Token overlap fallback
  const tokens = Array.from(new Set(normExcerpt.split(' ').filter((w) => w.length >= 4))).slice(0, 20);
  if (tokens.length === 0) return fallbackPage;

  let bestPage = fallbackPage;
  let bestScore = 0;
  for (const page of pages) {
    const normPage = normalize(page.text);
    let hits = 0;
    for (const token of tokens) {
      if (normPage.includes(token)) hits++;
    }
    const score = hits / tokens.length;
    if (score > bestScore && score >= 0.35) {
      bestScore = score;
      bestPage = page.pageNumber;
    }
  }
  return bestPage;
}
