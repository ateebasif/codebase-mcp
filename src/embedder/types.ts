export interface EmbedderProvider {
  embed(texts: string[]): Promise<number[][]>;
  readonly dimensions: number;
  readonly modelName: string;
  readonly providerName: string;
}
