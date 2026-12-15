import type { BuildSelection } from "./pc-builder";
import type { BuilderCategory } from "./types";

export interface AdvisorMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AdvisorExplanation {
  category: BuilderCategory;
  part_id: string;
  text: string;
}

export interface AdvisorRecommendedMonitor {
  id: string;
  name: string;
  spec_note: string;
  price: number;
  shop: string;
  url: string | null;
  size_inch: number;
  resolution: "1080p" | "1440p" | "4K";
  refresh_hz: number;
  panel: "IPS" | "OLED" | "VA";
  role_label: string;
  reason: string;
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
  includes_monitor: boolean;
  recommended_monitors: AdvisorRecommendedMonitor[];
  combined_total_price: number;
  notice?: string;
}

export interface AdvisorQuestionResponse {
  ok: true;
  intent_type: "question_only";
  source: "gemini" | "local";
  model: string;
  summary: string;
  recommended_monitors?: AdvisorRecommendedMonitor[];
  notice?: string;
}

export type AdvisorResponse = AdvisorBuildResponse | AdvisorQuestionResponse;

export interface AdvisorError {
  ok: false;
  error: string;
}
