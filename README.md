# Qora Shahar — Mafia WebApp & Telegram Bot

«Qora Shahar» — real vaqt rejimida ishlaydigan multiplayer Noir Mafia platformasi (`Node.js + TypeScript + Express + WebSocket + SQLite`) va integratsiya qilingan **Telegram Bot + Telegram Mini App** (`grammY`).

---

## 1. @BotFather orqali Telegram bot yaratish va sozlash

1. Telegram’da **`@BotFather`** botini oching.
2. `/newbot` buyrug‘ini yuboring.
3. Bot nomini kiriting, masalan: `Qora Shahar Mafia`.
4. Bot username’ini kiriting (`bot` bilan tugashi shart), masalan: `QoraShaharMafiaBot`.
5. BotFather bergan **HTTP API Token**’ni nusxalang va faqat server `.env` faylidagi `TELEGRAM_BOT_TOKEN` ga joylashtiring. (Tokenni hech qachon frontend yoki GitHub’ga qo‘ymang!)
6. Mini App URL sozlash (ixtiyoriy, lekin tavsiya etiladi):
   - `/mybots` -> botingizni tanlang -> **Bot Settings** -> **Menu Button** -> **Configure menu button**.
   - HTTPS manzilni kiriting (masalan: `https://your-domain.uz`).
   - Tugma nomini kiriting: `🎭 O‘ynash`.
7. Server ishga tushganda bot `/start`, `/profile`, `/stats`, `/rules`, `/help` buyruqlari va menyu tugmasini avtomatik ham sinxronlaydi.

---

## 2. `.env` konfiguratsiyasi

`.env.example` faylidan `.env` nusxasini yarating va quyidagilarni to‘ldiring:

```env
PORT=3000
NODE_ENV=development
APP_URL="https://your-domain.uz"

TELEGRAM_BOT_TOKEN="123456:ABC-your-botfather-token"
TELEGRAM_BOT_USERNAME="QoraShaharMafiaBot"
TELEGRAM_WEBAPP_URL="https://your-domain.uz"
TELEGRAM_WEBHOOK_SECRET="kuchli_tasodifiy_maxfiy_satr_32_belgidan_kop"
```

**Xavfsiz webhook secret yaratish:**
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## 3. Ishga tushirish

### Development (Long Polling)
`NODE_ENV=development` bo‘lganda bot avtomatik **polling** rejimida ishlaydi:
```bash
npm install
npm run dev
```

Eslatma: Telegram **WebApp tugmasi** (`🎭 O‘YINNI BOSHLASH`) faqat `https://` URL bilan ochiladi. Lokal sinov uchun `ngrok` yoki `cloudflared` HTTPS tunnelidan foydalanib, `TELEGRAM_WEBAPP_URL` ga o‘sha HTTPS manzilni yozishingiz mumkin.

### Production (Webhook + HTTPS)
`NODE_ENV=production` bo‘lganda bot **Express webhook** (`POST /api/telegram/webhook`) rejimiga o‘tadi va `TELEGRAM_WEBHOOK_SECRET` sarlavhasini (`X-Telegram-Bot-Api-Secret-Token`) qat’iy tekshiradi:
```bash
npm run build
NODE_ENV=production npm start
```

Server ishga tushganida:
- `https://<TELEGRAM_WEBAPP_URL>/api/telegram/webhook` manzilini Telegram API’ga `setWebhook` orqali ro‘yxatdan o‘tkazadi.
- Noto‘g‘ri yoki bo‘sh secret token bilan kelgan so‘rovlar `401` / `503` bilan rad etiladi.

---

## 4. Bot buyruqlari

| Buyruq | Tavsif |
|---|---|
| `/start` | Salomlashuv, «QORA SHAHAR» WebApp tugmasi va profil/statistika tugmalari |
| `/profile` | Platforma profili, Telegram username, yuraklar, reyting va a’zolik sanasi |
| `/stats` | O‘ynalgan partiyalar, g‘alaba/mag‘lubiyat, foiz va umumiy o‘rin |
| `/rules` | Mafia qoidalari va faol rollar ro‘yxati |
| `/help` | Qo‘llanma va yordam |

---

## 5. Xavfsizlik va hisoblar arxitekturasi

- **1 Telegram ID = 1 Qora Shahar account**: `users.telegram_id` ustunida `UNIQUE` index va SQLite `BEGIN IMMEDIATE` tranzaksiyasi ishlatiladi — bir vaqtning o‘zida ko‘p so‘rov kelsa ham takroriy hisob yaratilmaydi.
- **HMAC-SHA-256 tekshiruvi**: WebApp `initData` faqat serverda rasmiy `WebAppData` kaliti va `timingSafeEqual` orqali tekshiriladi; `auth_date` muddati (24 soat) nazorat qilinadi.
- **Token sizib chiqishidan himoya**: Bot orqali olingan profil rasmlari serverda `data/avatars/` ichiga xavfsiz (magic-byte tekshiruvi bilan) yuklanadi va `/api/avatars/...` orqali beriladi — `TELEGRAM_BOT_TOKEN` hech qachon frontend yoki `avatar_url` ga tushmaydi.
- **Sessiya xavfsizligi**: `initData` doimiy login token sifatida saqlanmaydi; har kirishda SHA-256 xeshlangan random sessiya tokeni va `HttpOnly; SameSite=None; Secure; Partitioned` (HTTPS’da) cookie beriladi.
- **Mavjud hisoblarni himoyalash**: Eski parolli hisoblar username/ism mos kelgani uchungina avtomatik birlashtirilmaydi; ulash faqat foydalanuvchi tizimga kirgan holda **Sozlamalar** bo‘limida imzolangan `initData` bilan tasdiqlansa bajariladi.
- **Maxfiy Admin Panel (RBAC)**: Admin huquqi frontend orqali berilmaydi (`/api/admin/claim` yopilgan — `403`). Administrator faqat SQLite `users.role = 'admin'` yoki `.env` dagi `ADMIN_TELEGRAM_IDS` (vergul bilan ajratilgan Telegram ID’lar) orqali serverda tasdiqlanadi.

---

## 6. Testlarni ishga tushirish

```bash
npx --yes tsx --test src/game/engine.test.ts server/security.test.ts server/telegram.test.ts server/admin_and_night.test.ts
npm run lint
npm run build
```
