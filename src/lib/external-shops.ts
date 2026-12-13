export interface ExternalSearchShop {
  id: "nguyencongpc" | "hacom";
  name: string;
  buttonLabel: string;
  buildSearchUrl: (componentName: string) => string;
}

export const CLOUDFLARE_SEARCH_NOTE =
  "Mở trực tiếp trên trình duyệt (do Cloudflare bảo vệ)";

export function cleanComponentSearchQuery(componentName: string): string {
  const cleaned = componentName
    .replace(/\([^)]*\)/g, " ")
    .replace(/^(?:Vỏ Case|Tản nhiệt nước AIO|Tản nhiệt nước|Tản nhiệt khí)\s+/i, "")
    .replace(/·/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return cleaned.length >= 3 ? cleaned : componentName.trim();
}

export const CLOUDFLARE_PROTECTED_SHOPS: ExternalSearchShop[] = [
  {
    id: "nguyencongpc",
    name: "Nguyễn Công PC",
    buttonLabel: "Tìm trên Nguyễn Công PC",
    buildSearchUrl: (componentName: string) =>
      `https://nguyencongpc.vn/tim?q=${encodeURIComponent(
        cleanComponentSearchQuery(componentName)
      )}`,
  },
  {
    id: "hacom",
    name: "HACOM",
    buttonLabel: "Tìm trên HACOM",
    buildSearchUrl: (componentName: string) =>
      `https://hacom.vn/tim?q=${encodeURIComponent(
        cleanComponentSearchQuery(componentName)
      )}`,
  },
];
