import "server-only";
import { GoogleGenAI } from "@google/genai";
import type { ModelTransport } from "./service";

/** Real transport backed by the official Google Gen AI SDK. Server-only. */
export class GoogleGenAITransport implements ModelTransport {
  private readonly ai: GoogleGenAI;

  constructor(apiKey: string) {
    this.ai = new GoogleGenAI({ apiKey });
  }

  async generate(args: { model: string; system: string; prompt: string; jsonSchema: unknown; signal: AbortSignal }) {
    const res = await this.ai.models.generateContent({
      model: args.model,
      contents: args.prompt,
      config: {
        systemInstruction: args.system,
        responseMimeType: "application/json",
        responseJsonSchema: args.jsonSchema,
        temperature: 0,
        abortSignal: args.signal,
      },
    });
    const text = res.text;
    if (!text) throw new Error("Empty response from Gemini");
    return text;
  }
}
