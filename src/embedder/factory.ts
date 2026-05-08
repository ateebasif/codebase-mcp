import { config } from "@/config";
import { GeminiEmbedder } from "@/embedder/gemini";
import { OllamaEmbedder } from "@/embedder/ollama";
import { OpenAIEmbedder } from "@/embedder/openai";
import type { EmbedderProvider } from "@/embedder/types";

export function getEmbedder(provider?: string): EmbedderProvider {
  switch (provider ?? config.embedProvider) {
    case "openai":
      return new OpenAIEmbedder();
    case "gemini":
      return new GeminiEmbedder();
    case "ollama":
    default:
      return new OllamaEmbedder(config.embedModel);
  }
}
