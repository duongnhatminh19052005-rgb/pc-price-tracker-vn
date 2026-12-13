import { Clock, Cpu } from "lucide-react";

export function Footer() {
  return (
    <footer className="mt-auto border-t border-white/[0.08] bg-[#0A0C10]">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
        <div className="flex items-center gap-2 text-[#9BA3B0]">
          <Cpu className="h-3.5 w-3.5 text-emerald-400" />
          <span>
            <strong className="font-medium text-[#F3F5F8]">PCGiá.vn</strong> —
            Cập nhật hoàn toàn tự động qua GitHub Actions (Zero-LLM)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-500" />
            Lịch quét hằng ngày: 07:00 GMT+7
          </span>
          <span>
            Giá tham khảo trực tiếp từ trang tìm kiếm công khai của shop.
          </span>
        </div>
      </div>
    </footer>
  );
}
