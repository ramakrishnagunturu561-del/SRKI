import { getGeminiConfig, getGeminiModel, getGeminiModelCandidates } from '../utils/geminiClient.js';

const { hasKey, primaryModel, fallbackModel } = getGeminiConfig();
console.log(`Chat service configured: primary=${primaryModel}, fallback=${fallbackModel}, keySet=${hasKey}`);

export async function askQuestion(message: string, context: string, isContract = false) {
  console.log(`Asking question (${isContract ? 'contract' : 'document'}): "${message}" with context length: ${context.length}`);

  if (!getGeminiConfig().hasKey) {
    throw new Error('GEMINI_API_KEY is missing in .env.');
  }

  const roleInstruction = isContract
    ? `You are Aurora.ai, an expert AI Contract Analysis Assistant.
- Answer strictly using the contract clauses, risks, and page/section references provided below.
- Always cite exact page numbers and clause/section names whenever available (e.g., "Liability Clause, Page 2, §3").
- Clearly state if a requested provision is missing from the contract. Do NOT invent provisions.
- Briefly note when appropriate that this is informational guidance, not formal legal advice.`
    : `You are Aurora.ai, a helpful, professional AI Legal Assistant analyzing a document.
- Answer concisely based primarily on the provided document context.
- If the answer is not in the document, politely say so. Do not invent information.`;

  const prompt = `${roleInstruction}

Document Context:
---
${context.substring(0, 25000)}
---

User Question:
"${message}"

Format the response cleanly in plain English.`;

  const candidates = getGeminiModelCandidates();
  let lastErr: any = null;
  for (const modelId of candidates) {
    try {
      const model = getGeminiModel(modelId);
      const result = await model.generateContent(prompt);
      const response = await result.response;
      return response.text();
    } catch (err: any) {
      lastErr = err;
      console.warn(`Chat model "${modelId}" failed:`, err?.message || err);
    }
  }

  throw new Error(
    `Gemini models unavailable (${candidates.join(', ')}${lastErr ? ` — ${lastErr.message}` : ''}).`,
  );
}
