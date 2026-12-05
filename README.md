# Luyện Đề AI (`web_luyen_de`)

Ứng dụng web luyện đề trắc nghiệm đa môn học tạo câu hỏi từ tài liệu cá nhân, tối ưu tối đa lượng token AI sử dụng và hỗ trợ triển khai nhanh trên **Netlify**.

## Tính năng chính

- **Nhận tài liệu đa nguồn (0 token khi trích xuất văn bản trên trình duyệt)**:
  - Word (`.docx`, `.doc`), PDF (tự động tách text + lọc header/footer lặp; trang scan tự động chuyển sang ảnh nén), Ảnh (`.png`, `.jpg`, `.jpeg`, `.webp`, `.svg`...), PowerPoint (`.pptx`), Excel/Bảng tính (`.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`), HTML, RTF, Text/Markdown/JSON/YAML.
  - Hỗ trợ **OCR cục bộ trên trình duyệt (`Tesseract.js`)** nếu muốn 0 token khi đọc ảnh, hoặc **Vision AI + Cache SHA-256** (mỗi ảnh chỉ đọc đúng 1 lần duy nhất).
- **Tạo đề trắc nghiệm 4 đáp án bám sát 100% tài liệu**:
  - Số câu linh hoạt từ **1 đến 100**.
  - 4 mức độ khó: **Dễ**, **Trung bình**, **Khó**, **Hỗn hợp** (gồm đủ cả 3 mức).
  - Tự dừng & cảnh báo nếu tài liệu quá ngắn so với số câu yêu cầu (không bịa kiến thức ngoài tài liệu).
  - Giới hạn thời gian: **10, 20, 30, 40, 50, 60, 70, 80, 90 phút**.
- **Giải thích chi tiết ngay sau khi chọn đáp án**:
  - Chế độ mặc định **Luyện tập tức thì**: chọn xong 1 câu sẽ khóa và hiển thị đúng/sai + giải thích ngắn gọn chi tiết + trích dẫn căn cứ tài liệu ngay bên dưới (dù chọn đúng hay sai).
  - Hỗ trợ công thức Toán/Lý/Hóa (**KaTeX**) và mã nguồn.
- **Kho đề & Ôn lại câu sai (0 token)**:
  - Lưu cục bộ trong `IndexedDB` theo môn học, lịch sử điểm, xuất/nhập JSON, làm lại các câu sai không cần gọi lại AI.
- **Kiến trúc đa nhà cung cấp AI**:
  - Mặc định qua Netlify Function (`/api/ai`) với `claude-haiku-5-5`.
  - Hỗ trợ chuyển sang **OpenAI**, **Google Gemini**, **OpenRouter**, **Anthropic**, hoặc **Endpoint OpenAI-compatible** bất kỳ trong mục **Cài đặt AI**.

## Chạy thử ở máy local

1. Sao chép `.env.example` thành `.env` và điền key của bạn:
   ```bash
   cp .env.example .env
   ```
2. Cài đặt phụ thuộc & chạy dev server:
   ```bash
   npm install
   npm run dev
   ```
3. Chạy kiểm thử & build:
   ```bash
   npm test
   npm run typecheck
   npm run build
   ```

## Triển khai lên Netlify

1. Kết nối repo GitHub này trên Netlify (`Build command: npm run build`, `Publish directory: dist`, `Functions directory: netlify/functions` — đã cấu hình sẵn trong `netlify.toml`).
2. Vào **Site configuration → Environment variables** trên Netlify Dashboard và thêm:
   - `AI_PROVIDER=openai-compatible`
   - `AI_BASE_URL=https://api.xpiki.com/v1`
   - `AI_API_KEY=<api-key-cua-ban>`
   - `AI_MODEL=claude-haiku-5-5`
3. Trigger deploy — key của bạn được bảo vệ hoàn toàn phía serverless function, không bao giờ lộ ra trình duyệt hoặc GitHub.
