import type { EmbedderProvider } from "@/embedder/types";

export class OpenAIEmbedder implements EmbedderProvider {
  readonly dimensions = 1536;
  readonly modelName = "text-embedding-3-small";
  readonly providerName = "openai";

  async embed(_texts: string[]): Promise<number[][]> {
    throw new Error("OpenAI embedder not yet implemented");
  }
}
