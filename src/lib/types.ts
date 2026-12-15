export type ComponentCategory =
  | "CPU"
  | "Mainboard"
  | "RAM"
  | "VGA"
  | "SSD"
  | "PSU"
  | "Cooler"
  | "Case"
  | "Monitor";

export type BuilderCategory = Exclude<ComponentCategory, "Monitor">;

export interface ShopOffer {
  shop: string;
  product_name: string;
  price: number;
  url: string;
}

export interface TrackedComponent {
  id: string;
  name: string;
  category: ComponentCategory;
  spec_note: string;
  cheapest_price: number | null;
  previous_price: number | null;
  price_diff: number | null;
  price_diff_percent: number | null;
  cheapest_shop: string | null;
  cheapest_product_name: string | null;
  cheapest_url: string | null;
  offers: ShopOffer[];
}

export interface HardwareNewsItem {
  id: string;
  title: string;
  summary: string;
  source: string;
  url: string;
  published_at: string;
  within_24h: boolean;
}

export interface ShopStatus {
  name: string;
  ok: boolean;
  matched_items: number;
  error: string | null;
}

export interface NewsSourceStatus {
  name: string;
  ok: boolean;
  count: number;
  error: string | null;
}

export interface SnapshotSummary {
  total_components: number;
  tracked_with_price: number;
  price_drops: number;
  price_increases: number;
  total_news: number;
  shops_checked: number;
  shops_healthy: number;
}

export interface SnapshotData {
  date: string;
  updated_at: string;
  timezone: string;
  summary: SnapshotSummary;
  shops_status: ShopStatus[];
  news_sources_status: NewsSourceStatus[];
  components: TrackedComponent[];
  news: HardwareNewsItem[];
}
