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

export type AdvisorIntentType = "build_or_modify" | "question_only";

export interface AdvisorBuildResponse {
  ok: true;
  intent_type: "build_or_modify";
  source: "gemini" | "local";
  model: string;
  selected_part_ids: string[];
  selection: BuildSelection;
  summary: string;
  explanations: AdvisorExplanation[];
  total_price: number;
  notice?: string;
}

export interface AdvisorQuestionResponse {
  ok: true;
  intent_type: "question_only";
  source: "gemini" | "local";
  model: string;
  summary: string;
  notice?: string;
}

export type AdvisorResponse = AdvisorBuildResponse | AdvisorQuestionResponse;

export interface AdvisorError {
  ok: false;
  error: string;
}
