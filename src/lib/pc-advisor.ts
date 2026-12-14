import type { BuildSelection } from "./pc-builder";
import type { ComponentCategory } from "./types";

export interface AdvisorMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AdvisorExplanation {
  category: ComponentCategory;
  part_id: string;
  text: string;
}

export interface AdvisorResponse {
  ok: true;
  source: "gemini" | "local";
  model: string;
  selected_part_ids: string[];
  selection: BuildSelection;
  summary: string;
  explanations: AdvisorExplanation[];
  total_price: number;
  notice?: string;
}

export interface AdvisorError {
  ok: false;
  error: string;
}
