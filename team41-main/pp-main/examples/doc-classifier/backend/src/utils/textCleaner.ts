// src/utils/textCleaner.ts

/**
 * Remove repeated headers/footers and OCR noise.
 * Looks for lines that appear more than once and are short (≤100 chars).
 */
export function stripBoilerplate(text: string): string {
  const lines = text.split('\n');
  const freq: Record<string, number> = {};
  for (const l of lines) {
    const t = l.trim();
    if (t.length === 0) continue;
    freq[t] = (freq[t] ?? 0) + 1;
  }
  // Keep lines that appear only once or are long enough to be actual content.
  return lines
    .filter(l => {
      const t = l.trim();
      return freq[t] <= 1 || t.length > 100;
    })
    .join('\n');
}

/**
 * Generic verb‑compression using a static dictionary.
 */
const COMPRESSION_MAP: Record<string, string> = {
  'Due to the fact that': 'Because',
  'In order to': '',
  'At this point in time': 'Now',
  'With regard to': 'Regarding',
  'in the event that': 'if',
  'as a result of': 'because',
  'in the near future': 'soon',
  'the fact that': 'that',
  // add more as needed
};

export function compressPhrasing(text: string): string {
  let out = text;
  for (const [long, short] of Object.entries(COMPRESSION_MAP)) {
    const regex = new RegExp(`\\b${long}\\b`, 'gi');
    out = out.replace(regex, short);
  }
  return out;
}

/**
 * Preserve headings/bullets, drop filler paragraphs.
 * Heuristics: keep lines that look like a heading (all caps ending with ':' or Markdown "#"),
 * or start with '-', '*', or a numeric list.
 */
export function keepStructureDropFiller(text: string): string {
  const lines = text.split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (
      /^#+\s/.test(trimmed) || // Markdown headings
      /^[A-Z][A-Z\s]+:$/.test(trimmed) || // ALL CAPS heading ending with ':'
      /^[A-Z][\w\s]+:$/.test(trimmed) || // Title‑case heading ending with ':'
      /^[-*]\s/.test(trimmed) || // bullet list
      /^\d+\.\s/.test(trimmed) // numbered list
    ) {
      kept.push(line);
    } else if (trimmed.length > 0 && trimmed.split(' ').length <= 5) {
      // Very short lines are likely headings already captured, keep them.
      kept.push(line);
    }
  }
  return kept.join('\n');
}

/**
 * Extractive summarisation – keep the first sentence of each section.
 * Sections are supplied as an array (already split on headings).
 */
export function summarizeExtractively(sections: string[]): string {
  const summaries: string[] = [];
  for (const sec of sections) {
    // Find the first period followed by a space (simple sentence delimiter).
    const match = sec.match(/^(.*?\.[\s\n])/);
    if (match && match[1]) {
      summaries.push(match[1].trim());
    } else {
      // Fallback: keep the whole section if no period.
      summaries.push(sec.trim());
    }
  }
  return summaries.join('\n');
}
