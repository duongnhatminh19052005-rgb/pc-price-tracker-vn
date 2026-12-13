const vndFormatter = new Intl.NumberFormat("vi-VN");

export function formatVND(price: number | null): string {
  if (price === null || !Number.isFinite(price)) {
    return "Chưa có giá";
  }
  return `${vndFormatter.format(price)} ₫`;
}

export function formatPriceDiff(diff: number | null): string {
  if (diff === null || !Number.isFinite(diff)) {
    return "Mới";
  }
  if (diff === 0) {
    return "0 ₫";
  }
  const prefix = diff > 0 ? "+" : "-";
  return `${prefix}${vndFormatter.format(Math.abs(diff))} ₫`;
}

export function formatVietnameseDate(dateStr: string): string {
  const parts = dateStr.split("-");
  if (parts.length !== 3) return dateStr;
  const [year, month, day] = parts;
  return `${day}/${month}/${year}`;
}

export function formatUpdatedAtVN(isoString: string): string {
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return isoString;
    const formatted = new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour12: false,
    }).format(dt);
    return `${formatted} (GMT+7)`;
  } catch {
    return isoString;
  }
}

export function formatNewsTimeVN(isoString: string): string {
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return isoString;
    return new Intl.DateTimeFormat("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      hour12: false,
    }).format(dt);
  } catch {
    return isoString;
  }
}
