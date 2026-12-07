# VEINA

Website bán áo dài VEINA dùng Node.js, Express và SQLite. Khách có thể xem danh mục, chọn size, quản lý giỏ và gửi đơn. Nhân viên theo dõi/cập nhật đơn hàng tại `/admin`; admin có thể thêm sản phẩm, chỉnh sửa danh mục và quản lý tài khoản.

## Chạy lần đầu

Yêu cầu Node.js và npm.

1. Cài thư viện:

   ```powershell
   npm install
   ```

2. Tạo `.env` từ `.env.example` nếu chưa có, rồi thay các giá trị mẫu:

   ```powershell
   if (-not (Test-Path .env)) { Copy-Item .env.example .env }
   ```

   Đặt `BOOTSTRAP_ADMIN_EMAIL` và mật khẩu riêng dài ít nhất 12 ký tự. Tạo khóa AES 256-bit và session secret ngẫu nhiên; không dùng ví dụ hay chia sẻ các khóa này:

   ```powershell
   $bytes = New-Object byte[] 32
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()

   $bytes = New-Object byte[] 48
   [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
   [Convert]::ToBase64String($bytes)
   ```

   Dòng hex đầu tiên dùng làm `DATA_ENCRYPTION_KEY`; chuỗi Base64 thứ hai dùng làm `SESSION_SECRET`. Giữ các khóa ổn định sau khi bắt đầu nhận đơn: mất khóa mã hóa sẽ khiến thông tin khách hàng đã lưu không thể giải mã.

3. Khởi động ứng dụng:

   ```powershell
   npm start
   ```

   Mở cửa hàng tại `http://localhost:3000` và quản trị tại `http://localhost:3000/admin`. Không dùng `file://` hoặc Live Server (thường là cổng `5500`) để đặt đơn; các địa chỉ đó không kết nối API. Admin bootstrap được tạo khi cơ sở dữ liệu chưa có admin đang hoạt động.

## Quản trị và quyền hạn

- **Staff**: xem thông tin liên hệ, sản phẩm trong đơn, lịch sử và cập nhật trạng thái theo luồng hợp lệ.
- **Admin**: tất cả quyền staff, thêm sản phẩm mới, cập nhật tên/giá/ảnh/size/tồn kho/trạng thái hiển thị, tạo và khóa tài khoản.
- Trang quản trị kiểm tra đơn mới mỗi 30 giây khi đang mở; cảnh báo tồn kho hiển thị các size còn tối đa 3 sản phẩm và size chưa nhập tồn. Đây là thông báo trong trang, không phải thông báo đẩy khi trình duyệt đã đóng.
- Tồn kho được khai báo theo size, ví dụ `S: 5, M: 0`. Chỉ các size được nhập mới được theo dõi; size bỏ trống và sản phẩm cũ mặc định là **chưa theo dõi**, vẫn nhận đơn nhưng cần xác nhận thủ công. Số lượng `0` được xem là hết hàng; hệ thống chặn đặt vượt tồn và tự cộng lại khi đơn được hủy.
- Ảnh sản phẩm mới nhận URL HTTPS hoặc đường dẫn ảnh có sẵn trong `img/` (ví dụ `/img/thu-muc/anh.jpg`). Chỉ ảnh trong `img/` với định dạng JPG, PNG hoặc WebP được phục vụ từ máy chủ.
- Không có đăng ký công khai. Chỉ chia sẻ tài khoản qua kênh an toàn; cấp mật khẩu riêng, duy nhất cho từng người và khóa tài khoản khi nhân sự không còn quyền truy cập.
- Khách gửi đơn không thanh toán trực tuyến; cửa hàng cần liên hệ để xác nhận giá, hàng, vận chuyển và thanh toán.

## Triển khai

- Domain dự kiến: `https://thaiai.id.vn`. Trên hosting đặt `NODE_ENV=production` và `APP_ORIGIN=https://thaiai.id.vn` (không có dấu `/` cuối). Cấu hình DNS của domain trỏ đến hosting, bật chứng chỉ HTTPS và chỉ sau đó mới mở domain cho khách. Nếu chạy sau reverse proxy đáng tin cậy, cấu hình `TRUST_PROXY=1`.
- Trang chủ khai báo canonical URL và Open Graph cho `https://thaiai.id.vn/`; khi đổi domain, cập nhật lại các URL metadata này.
- Giữ `.env`, `data/shop.sqlite` và bản sao lưu ngoài thư mục public; không đưa secrets hoặc dữ liệu khách vào Git. Mã hóa tên, điện thoại và địa chỉ bằng `DATA_ENCRYPTION_KEY`.
- SQLite phù hợp cho một tiến trình ứng dụng trên một máy chủ có ổ đĩa bền vững. Không chạy nhiều replica dùng chung tệp SQLite qua ổ mạng. Thiết lập backup định kỳ cho database và lưu riêng khóa mã hóa ở nơi an toàn; kiểm tra khả năng khôi phục.
- VEINA là thương hiệu cửa hàng; ảnh, tên mẫu và giá hiện là dữ liệu tham khảo từ catalogue DingDang Vietnam, còn ảnh gốc được giữ nguyên và có ghi nguồn trên trang. Xác minh quyền sử dụng hình ảnh, giá, size, tồn kho và thông tin sản phẩm trước khi kinh doanh.
- Phần liên hệ hiện dùng vị trí Hà Nội và email `hello@veina.example` làm dữ liệu mẫu; thay bằng địa chỉ/email thật trước khi mở bán.

### Cloudflare Workers + D1 + R2

Ứng dụng local hiện chạy Express/SQLite; Cloudflare chạy phiên bản Worker riêng. D1 lưu tài khoản, sản phẩm, tồn kho và đơn; R2 lưu ảnh. Không đẩy `.env`, `data/`, `img/` hoặc thư mục `cloudflare-migration/` lên Git.

1. Cài Node.js 22, rồi cài và đăng nhập Wrangler trong workspace:

   ```powershell
   npm install
   npx wrangler login
   ```

2. Tạo tài nguyên Cloudflare:

   ```powershell
   npx wrangler r2 bucket create veina-product-images
   ```

   D1 production cho VEINA đã được tạo và `database_id` đã có trong `wrangler.jsonc`; không tạo database thứ hai cho cùng môi trường. Nếu triển khai sang account khác, tạo D1 bằng `npx wrangler d1 create veina-store` rồi thay ID trong cấu hình. Nếu Wrangler báo R2 chưa được bật, kích hoạt R2 trong Cloudflare Dashboard trước khi tạo bucket. Domain cần được thêm và kích hoạt trong Cloudflare; cấu hình Worker đã khai báo custom domain `thaiai.id.vn`.

3. Tạo bản sao lưu local và bộ dữ liệu migration:

   ```powershell
   npm run cf:prepare
   ```

   Lệnh này tạo bản sao SQLite, SQL export gồm dữ liệu tài khoản/đơn hàng hiện tại, và file secret bulk trong `cloudflare-migration/`. PII của khách vẫn ở dạng mã hóa như trong SQLite; giữ toàn bộ thư mục này riêng tư và không commit/chia sẻ.

4. Tạo bảng D1, nạp dữ liệu hiện tại, đưa ảnh lên R2, rồi nạp các secret:

   ```powershell
   npx wrangler d1 migrations apply veina-store --remote
   npm run cf:migrate-data
   npm run cf:upload-images
   npm run cf:secrets
   ```

   Giữ `SESSION_SECRET` và `DATA_ENCRYPTION_KEY` hiện tại để giữ phiên đăng nhập và đọc được thông tin khách hàng đã lưu. Không tạo khóa mới thay cho khóa mã hóa cũ. Nếu database mới chưa có admin, đặt secret `BOOTSTRAP_TOKEN`, rồi gọi endpoint `/api/admin/bootstrap` một lần bằng token đó và xóa secret ngay sau khi tạo admin.

5. Kiểm tra và deploy:

   ```powershell
   npm test
   npm run cf:assets
   npx wrangler deploy --dry-run
   npm run cf:deploy
   ```

   Các lần push lên nhánh `main` có thể deploy tự động sau khi tạo GitHub Actions secrets `CLOUDFLARE_API_TOKEN` và `CLOUDFLARE_ACCOUNT_ID`. Dùng token có quyền tối thiểu cần thiết; không gửi token trong chat. D1 schema migrations được áp dụng trong workflow, còn import dữ liệu và ảnh là bước khởi tạo một lần.

## Kiểm thử

```powershell
npm test
```
