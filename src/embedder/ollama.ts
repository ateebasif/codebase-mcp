import { config } from "@/config";
import type { EmbedderProvider } from "@/embedder/types";
import { EmbedderError } from "@/utils/errors";

export class OllamaEmbedder implements EmbedderProvider {
  readonly dimensions = config.embedDims;
  readonly modelName: string;
  readonly providerName = "ollama";

  constructor(model = config.embedModel) {
    this.modelName = model;
  }

  async embed(texts: string[]): Promise<number[][]> {
    const response = await fetch(`${config.ollamaUrl}/api/embed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: this.modelName, input: texts })
    });

    if (!response.ok) {
      throw new EmbedderError(`Ollama embed failed: ${response.status} ${response.statusText}`);
    }

    const data = (await response.json()) as { embeddings?: number[][] };
    if (!data.embeddings || !Array.isArray(data.embeddings)) {
      throw new EmbedderError("Ollama embed returned invalid response");
    }

    return data.embeddings;
  }
}
