import type { EmbedderProvider } from "@/embedder/types";

export class GeminiEmbedder implements EmbedderProvider {
  readonly dimensions = 768;
  readonly modelName = "text-embedding-004";
  readonly providerName = "gemini";

  async embed(): Promise<number[][]> {
    throw new Error("Gemini embedder not yet implemented");
  }
}
