# Qora Shahar — Real-Time Ovozli Chat Sozlash Yo‘riqnomasi

Loyihada real vaqt rejimidagi **WebRTC + WebSocket signaling** ovozli chat tizimi to‘liq ishlaydi va qo‘shimcha tashqi servislarsiz ham mahalliy / ochiq NAT tarmoqlarida audio uzatishni qo‘llab-quvvatlaydi.

## 1. Hozirgi Ishlaydigan Rejim (`webrtc-mesh`)
- Signaling: mavjud Express WebSocket serveri (`/ws`).
- Audio: brauzerlar o‘rtasida real vaqt WebRTC audio oqimi (server audio yozib olmaydi va saqlamaydi).
- STUN: `stun:stun.l.google.com:19302` (default).
- Xavfsizlik: faqat kunduzgi muhokamada (`discussion`), faqat bir xonadagi tirik o‘yinchilar ulana oladi. Tun, ovoz berish, tasdiqlash, tong, o‘yin yakuni, o‘lgan o‘yinchilar va tomoshabinlar server tomonidan bloklanadi va darhol uziladi.

## 2. Mobil tarmoqlar va qattiq firewall uchun TURN server (Tavsiya etiladi)
Agar o‘yinchilar 4G/LTE/Wi-Fi ortida turlicha NAT’larda o‘ynasa, TURN server (`coturn`, Metered.ca yoki Cloudflare Calls TURN) ma’lumotlarini `.env` fayliga kiriting:

```env
VOICE_STUN_URLS=stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302
VOICE_TURN_URLS=turn:turn.yourdomain.uz:3478,turns:turn.yourdomain.uz:5349
VOICE_TURN_USERNAME=your_turn_user
VOICE_TURN_CREDENTIAL=your_turn_password
```

Eslatma: `VOICE_TURN_URLS` bo‘sh bo‘lsa, `/api/voice/config` `turnConfigured: false` qaytaradi va interfeys sozlanmagan TURN serverni ishlayapti deb ko‘rsatmaydi.

## 3. Ko‘p xonali yuqori yuklama uchun LiveKit SFU (Ixtiyoriy)
12+ o‘yinchili ko‘plab xonalarni bir vaqtda boshqarish uchun LiveKit SFU sozlamalari tayyorlangan:

```env
LIVEKIT_URL=wss://your-project.livekit.cloud
LIVEKIT_API_KEY=your_api_key
LIVEKIT_API_SECRET=your_api_secret
```

Eslatma: Hozirgi kod bazasida LiveKit kalitlari kiritilmagan bo‘lsa, tizim `sfuConfigured: false` qaytaradi va avtomatik tarzda real WebRTC Mesh rejimida ishlaydi.

## 4. Telegram Mini App & HTTPS talabi
- Mikrofon (`getUserMedia`) faqat **HTTPS** (yoki `localhost`) muhitida ishlaydi.
- Telegram Mini App ichida iOS va Android mikrofon ruxsatini foydalanuvchi mikrofon tugmasini bosganda so‘raydi.
- `metadata.json` faylida `"requestFramePermissions": ["microphone"]` yoqilgan.
