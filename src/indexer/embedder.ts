import { config } from "@/config";
import type { EmbedderProvider } from "@/embedder/types";

export async function embedInBatches(
  embedder: EmbedderProvider,
  texts: string[],
  batchSize = config.embedBatchSize
): Promise<number[][]> {
  const all: number[][] = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize);
    const vectors = await embedder.embed(batch);
    all.push(...vectors);
  }
  return all;
}
