import { getGeminiConfig, getGeminiModel, getGeminiModelCandidates } from '../utils/geminiClient.js';

export async function askGlobalQuestion(message: string, context: string) {
  if (!getGeminiConfig().hasKey) {
    throw new Error('GEMINI_API_KEY is missing in .env.');
  }

  const prompt = `You are Aurora, a helpful, professional global AI Legal Assistant. You have access to a library of legal and financial documents that the user has analyzed.
Here is a consolidated summary of the documents currently in the user's library:
---
${context.substring(0, 50000)}
---

The user has asked the following question regarding their entire library of documents:
"${message}"

Please answer the user's question concisely, comparing documents if necessary, based primarily on the provided library context. If the answer is not in the context, politely say so. Format the response cleanly.`;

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
      console.warn(`Global chat model "${modelId}" failed:`, err?.message || err);
    }
  }
  throw new Error(`All configured Gemini models failed (${candidates.join(', ')}): ${lastErr?.message || 'Unknown error'}`);
}
