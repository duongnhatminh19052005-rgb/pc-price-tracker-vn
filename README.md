# PCGiá.vn — Tự Động Cập Nhật Giá Linh Kiện PC & Tin Phần Cứng (Zero-LLM)

Hệ thống tự động thu thập tin tức phần cứng PC (24h qua) và so sánh giá linh kiện bán lẻ hằng ngày tại Việt Nam từ cấu hình phổ thông giá rẻ (`i3-12100F`, `Ryzen 5 5500`, `GTX 1650`, `RTX 2060/3050`, `DDR4`) đến thế hệ mới cao cấp (`Core Ultra Series 2`, `Ryzen 9000`, `RTX 50 Series`, `RX 9070 XT`). Toàn bộ pipeline chạy bằng **Python thuần + GitHub Actions** — **0 token LLM** cho vận hành hằng ngày, hoạt động 24/7 ngay cả khi máy tính cá nhân tắt, và tự động kích hoạt Vercel rebuild mỗi sáng lúc **07:00 giờ Việt Nam**.

## Kiến trúc hệ thống

- **Backend Scraper (`scripts/update_pc_data.py`)**:
  - Đọc RSS từ **VideoCardz** và **TechPowerUp**, lấy tối đa 15 tin tức phần cứng mới nhất trong 24h.
  - Quét giá thực tế (HTTP + `BeautifulSoup` nhẹ và nhanh, không cài Playwright/trình duyệt nặng) từ 10 hệ thống bán lẻ PC mở tìm kiếm công khai tại Việt Nam: **MemoryZone**, **GearVN**, **Tin Học Ngôi Sao**, **An Phát PC**, **TITEK**, **Hoàng Hà PC**, **KCCShop**, **Phong Vũ**, **TNC Store**, **Minh An Computer**.
  - Siết chặt bộ lọc thông số kỹ thuật (`GTX 1650` vs `RTX 3050 6GB/8GB` vs `3060/4060/5060 Ti 8GB/16GB`, `RX 9070` vs `XT`/`GRE`, `DDR4` vs `DDR5`, `500GB/1TB/2TB`, `550W–1000W`), loại bỏ hàng *"Liên hệ"*, *"Hết hàng"*, hàng cũ 99%/QSD, phụ kiện (riser, giá đỡ VGA, box ổ cứng, dây nối dài), ngưỡng giá sàn/trần (`[min_price_vnd, max_price_vnd]`), và lọc đồng thuận giá tối đa chênh lệch `<= 20%` giữa các shop.
  - Tự động tính biến động giá (`price_diff`) so với phiên trước đó và lưu ra `data/latest.json` cùng `data/history/YYYY-MM-DD.json`.
- **Đồng bộ cục bộ Nguyễn Công PC & HACOM (`scripts/sync_cf_shops.py` + `sync_prices.bat`)**:
  - Hỗ trợ người dùng trên máy Windows cá nhân chạy `sync_prices.bat` để cào giá thực tế khi IP nhà mở trực tiếp không bị tường Cloudflare, hoặc dùng chế độ mở tab trình duyệt cục bộ (`--open-browser`) + nhập HTML đã lưu (`--import-html-dir`) / JSON (`--import-file`) để gộp vào `data/latest.json` và tự động `git push` (tuyệt đối không dùng kỹ thuật vượt Cloudflare/CAPTCHA).
- **Frontend (`src/` — Next.js App Router + Tailwind CSS + Lucide Icons)**:
  - **Trang chủ (`/`)**: Đọc trực tiếp `data/latest.json` cho toàn bộ danh mục 96 linh kiện thuộc 8 nhóm (`CPU`, `VGA`, `Mainboard`, `RAM`, `SSD`, `PSU`, `Cooler`, `Case`), hỗ trợ lọc, tìm kiếm, sắp xếp, xem bảng giá từng shop, và hiển thị chế độ kết hợp cho **Nguyễn Công PC** & **HACOM** (hiện giá thật nếu đã đồng bộ local vào `data/latest.json`, hoặc hiện nút mở link tìm kiếm trực tiếp trên trình duyệt).
  - **PC Builder & Hiệu Năng (`/builder`)**: Tự động ghép cấu hình 8 món từ ngân sách phổ thông **8–12 Triệu** đến **55+ Triệu**, kiểm tra tương thích đầy đủ các socket (`AM4`, `AM5`, `LGA1700`, `LGA1851`) + chuẩn RAM (`DDR4` vs `DDR5`), tính công suất nguồn, kích thước tản nhiệt/VGA/Case, và ước tính hiệu năng Gaming, Blender 3D, Local AI (VRAM 4GB–32GB), Lập trình/Docker (`0` LLM).
  - **Lưu trữ theo ngày (`/archive/[date]`)**: Đọc từ `data/history/[YYYY-MM-DD].json` kèm dropdown chuyển ngày trên thanh điều hướng.
- **Tự động hóa 24/7 (`.github/workflows/daily_update.yml`)**:
  - Chạy định kỳ lúc `00:00 UTC` (**07:00 sáng GMT+7**) và hỗ trợ `workflow_dispatch` để chạy tay bất cứ lúc nào.

---

## Hướng dẫn thêm linh kiện mới vào `scripts/watchlist.json`

Mở file `scripts/watchlist.json` và thêm một object mới vào mảng JSON theo mẫu:

```json
{
  "id": "vga-rtx-5070-ti-16gb",
  "name": "NVIDIA GeForce RTX 5070 Ti 16GB",
  "category": "VGA",
  "spec_note": "16GB GDDR7 · Blackwell · 4K Gaming",
  "query": "rtx 5070 ti",
  "specs": {
    "gpu_model": "5070",
    "suffix": "ti",
    "vram_gb": 16
  },
  "must_include": ["5070", "ti"],
  "must_exclude": ["12gb", "12g"],
  "min_price_vnd": 28000000,
  "max_price_vnd": 50000000
}
```

### Ý nghĩa các trường:
| Trường | Mô tả |
| :--- | :--- |
| `id` | Mã định danh duy nhất (viết thường, nối bằng dấu `-`) để so sánh giá giữa các ngày. |
| `name` | Tên hiển thị trên bảng giá. |
| `category` | Một trong 8 nhóm: `CPU`, `VGA`, `Mainboard`, `RAM`, `SSD`, `PSU`, `Cooler`, `Case`. |
| `spec_note` | Mô tả thông số ngắn hiển thị phụ dưới tên linh kiện. |
| `query` | Từ khóa tìm kiếm gửi tới trang tìm kiếm của các shop (nên ngắn gọn theo mã sản phẩm, ví dụ `"7500f"`, `"rtx 5060"`). |
| `specs` | Thông số kỹ thuật bắt buộc cho RAM (`ram_type`, `capacity_gb`), Mainboard (`ram_type`, `require_ram_type_explicit`), SSD (`capacity_gb`/`capacity_tb`, `interface`, `pcie_gen`), VGA (`gpu_model`, `suffix`, `vram_gb`) và PSU (`watts`, `efficiency`). |
| `must_include` | Danh sách từ khóa bắt buộc có trong tên sản phẩm trả về. |
| `must_exclude` | Danh sách từ khóa loại trừ để tránh khớp nhầm phiên bản khác (ví dụ loại `"ti"` khi tìm bản thường). |
| `min_price_vnd` / `max_price_vnd` | Ngưỡng giá sàn/trần (VNĐ) giúp loại bỏ giá ảo, hàng thanh lý, phụ kiện giá rẻ hoặc nguyên bộ PC lắp sẵn. |

Sau khi sửa `scripts/watchlist.json`, bạn có thể chạy thử tại máy:

```bash
python3 scripts/update_pc_data.py
```

---

## Đồng bộ giá Nguyễn Công PC & HACOM trên máy Windows cá nhân

Trên GitHub Actions (IP datacenter), Nguyễn Công PC và HACOM có thể bị Cloudflare chặn bot. Trên máy Windows của bạn tại Việt Nam, bạn có thể đồng bộ trực tiếp bằng:

```bat
sync_prices.bat
```

Hoặc dùng CLI thủ công (chỉ đồng bộ 2 shop CF hoặc nhập trang HTML đã lưu từ trình duyệt):

```bash
# Chạy đồng bộ trực tiếp nếu IP nhà mở bình thường
python3 scripts/sync_cf_shops.py --push

# Nếu gặp trang kiểm tra Cloudflare, mở sẵn tab tìm kiếm trên trình duyệt rồi lưu HTML vào ./cf_html/
python3 scripts/sync_cf_shops.py --open-browser --limit 10
python3 scripts/sync_cf_shops.py --import-html-dir ./cf_html --push
```

---

## Bật quyền Read and write permissions cho GitHub Actions

Để workflow `.github/workflows/daily_update.yml` có thể tự động `git commit` và `git push` file dữ liệu JSON mới lên nhánh `main`:

1. Mở repository của bạn trên GitHub → chọn tab **Settings**.
2. Ở thanh menu bên trái, mở **Actions** → chọn **General**.
3. Kéo xuống mục **Workflow permissions**.
4. Chọn **Read and write permissions**.
5. Nhấn **Save** để lưu lại.

### Chạy thử thủ công ngay trên GitHub
1. Vào tab **Actions** trên GitHub repository.
2. Chọn workflow **Daily PC News & Price Update**.
3. Nhấn **Run workflow** → chọn nhánh `main` → bấm **Run workflow**.

---

## Chạy và kiểm tra tại máy (Local)

```bash
# 1. Cài đặt thư viện Python và cập nhật dữ liệu mới nhất
pip install -r scripts/requirements.txt
python3 scripts/update_pc_data.py

# 2. Cài đặt thư viện Frontend và chạy web
npm install
npm run dev
```

Kiểm tra lint và build production trước khi deploy lên Vercel:

```bash
npm run lint && npm run build
```

Để triển khai web tự động rebuild mỗi sáng, kết nối GitHub repository này vào **Vercel** (không cần thêm biến môi trường hay cấu hình phức tạp). Mỗi khi GitHub Actions push file JSON mới vào `main`, Vercel sẽ tự động build lại trang web với dữ liệu mới nhất.
