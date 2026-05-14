export interface ParsedDocBlock {
  content: string;
  name: string | null;
  line_start: number;
  line_end: number;
}
