# Ngân hàng đề Tiểu học

Ứng dụng responsive để tìm, thử, tạo, lưu và giao đề Toán/Tiếng Việt cho lớp 1–5. Frontend dùng HTML/CSS/JavaScript thuần; backend dùng Node.js/Express; dữ liệu, xác thực và tệp dùng Supabase. Không sử dụng AI hay OCR.

## Yêu cầu

- Node.js 20 trở lên và npm.
- Project Supabase; gói miễn phí đủ để chạy thử quy mô nhỏ, nhưng giới hạn và chính sách có thể thay đổi.

## Cài đặt và chạy local

1. Tạo project Supabase, mở SQL Editor và chạy lần lượt:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_questions_and_assignments.sql`
   - `supabase/migrations/003_public_practice.sql`
2. Trong Supabase Authentication, bật Email/Password. Khi thử local có thể tắt xác nhận email; nếu bật, cần xác nhận bằng liên kết email.
3. Sao chép `.env.example` thành `.env`, điền Project URL và `anon`/publishable key từ phần API của Supabase:

   ```dotenv
   PORT=3000
   SUPABASE_URL=https://your-project.supabase.co
   SUPABASE_ANON_KEY=your-public-anon-key
   ```

   Không đặt service-role key trong `.env` hay frontend. Không commit `.env`.
4. Cài và chạy:

   ```powershell
   npm.cmd install
   npm.cmd run dev
   ```

5. Mở `http://localhost:3000`. Chạy kiểm thử bằng `npm.cmd test`.

## Tạo tài khoản quản trị

Đăng ký tài khoản bình thường, xác nhận email nếu cần, sau đó chạy trong SQL Editor:

```sql
update public.profiles
set role = 'admin'
where user_id = (
  select id from auth.users where email = 'email-cua-ban@example.com'
);
```

Đăng nhập lại để nạp quyền admin. Không cấp vai trò quản trị qua frontend/API.

## Luồng sử dụng chính

- Khách có thể lọc đề đã duyệt, tải đề hoặc làm thử trực tuyến. Bài làm thử không yêu cầu tên và không được lưu; đáp án chuẩn không gửi về trình duyệt.
- Thành viên có thể gửi PDF/DOCX chờ duyệt, tạo đề Toán từ mẫu được cho phép, chỉnh bản nháp và xuất riêng đề/đáp án/ma trận thành PDF hoặc Word.
- Chủ đề chương trình và mẫu câu Toán được khởi tạo trong migration 002. Khi thay đổi danh mục, cần cập nhật dữ liệu trong Supabase; bộ tạo Toán chỉ dùng mẫu đã được cho phép trong mã nguồn.
- Thành viên có thể tạo lớp/nhóm, giao bản nháp bằng mã/link, đặt hạn nộp, xem bài làm và chấm câu tự luận.
- Admin có thể duyệt/từ chối/ẩn/xóa đề, quản lý đề và xử lý báo cáo.

## Chức năng không phụ thuộc AI

Tạo đề Toán dùng mẫu câu được lưu trong database và logic tính đáp án trong mã nguồn. Không cần API key AI, không trích xuất/OCR file từ dịch vụ bên ngoài, không gửi dữ liệu đề sang nhà cung cấp mô hình. Ứng dụng giới hạn 100 lượt tạo đề/người/ngày.

## Triển khai lên Render

Đã có blueprint `render.yaml` cho Node web service trên gói free. Để phát hành:

1. Đưa thư mục dự án lên một repository Git được Render hỗ trợ và tạo Blueprint từ repository đó.
2. Trong Render, nhập `SUPABASE_URL` và `SUPABASE_ANON_KEY` tại phần Environment; không commit `.env` hoặc nhập service-role key.
3. Chạy lần lượt ba migration trong SQL Editor của project Supabase như phần cài đặt local, rồi deploy Blueprint. Health check dùng `/api/v1/health`.
4. Mở URL `.onrender.com` do Render cấp.

Gói free có thể ngủ khi không có truy cập. Hosting, domain và mức dùng Supabase có thể phát sinh phí hoặc đổi quota; kiểm tra giá/giới hạn hiện hành trước khi bật billing.

## Ghi chú bảo mật

- Tệp đề nằm trong bucket riêng tư; quyền truy cập được kiểm tra ở backend/RLS.
- Học sinh không thể đọc trực tiếp đáp án. RPC cho bài giao và làm thử chỉ trả nội dung cần thiết; phần chấm điểm diễn ra trong database.
- Upload chỉ nhận PDF/DOCX hợp lệ, giới hạn 10 MB. Nội dung PDF được xem là dữ liệu không đáng tin cậy; prompt injection trong tệp không được coi là chỉ thị.
- Không thu email, họ tên thật hoặc dữ liệu cá nhân học sinh; trường tên trong bài giao chỉ là tên gọi hoặc mã do giáo viên chọn.
