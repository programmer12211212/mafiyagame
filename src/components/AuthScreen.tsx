import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, RefreshCw, Send, ShieldCheck, Sparkles, Users } from 'lucide-react';
import { api, setAuthToken } from '../api/client';
import type { PublicPlatformStats, UserProfile } from '../game/types';

export function AuthScreen({
  telegramInitData,
  initialReferralCode,
  telegramStartParam,
  initialRoomInviteToken,
  authError,
  onAuthenticated,
}: {
  telegramInitData: string;
  initialReferralCode?: string | null;
  telegramStartParam?: string | null;
  initialRoomInviteToken?: string | null;
  authError?: string | null;
  onAuthenticated: (user: UserProfile) => void;
}) {
  const [stats, setStats] = useState<PublicPlatformStats | null>(null);
  const [botUsername, setBotUsername] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(authError || null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setError(authError || null);
  }, [authError]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([api.getPublicStats(), api.getTelegramConfig()]).then(
      ([statsRes, tgRes]) => {
        if (!active) return;
        if (statsRes.status === 'fulfilled') setStats(statsRes.value);
        if (tgRes.status === 'fulfilled' && tgRes.value.botUsername) {
          setBotUsername(tgRes.value.botUsername.replace(/^@/, ''));
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  const botDeepLink = useMemo(() => {
    if (!botUsername) return null;
    const base = `https://t.me/${botUsername}`;
    const startValue =
      telegramStartParam ||
      (initialRoomInviteToken
        ? `room_${initialRoomInviteToken}`
        : initialReferralCode
          ? `ref_${initialReferralCode}`
          : null);
    if (!startValue) return base;
    return `${base}?start=${encodeURIComponent(startValue)}`;
  }, [botUsername, telegramStartParam, initialReferralCode, initialRoomInviteToken]);

  const handleTelegramLogin = async () => {
    if (!telegramInitData) return;
    setError(null);
    setLoading(true);
    try {
      const res = await api.loginTelegram(
        telegramInitData,
        telegramStartParam,
        initialReferralCode
      );
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Telegram orqali kirishda xatolik.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="app-winter-root min-h-screen bg-[#0B100E] text-[#E9E0CE] flex items-center justify-center p-4 sm:p-8">
      <div className="winter-auth-card animate-card-rise w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 rounded-2xl overflow-hidden border border-[#C7A66A]/35 bg-[#121A16] shadow-2xl">
        {/* Left Noir Editorial Landing Overview */}
        <section className="lg:col-span-6 relative min-h-[290px] lg:min-h-[540px] flex flex-col justify-between p-6 sm:p-9 overflow-hidden">
          <img
            src="/src/assets/images/noir_mafia_hero_1798052182317.jpg"
            alt="Qora Shahar Mafia zali"
            referrerPolicy="no-referrer"
            className="animate-hero-kenburns absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0B100E] via-[#0B100E]/82 to-[#0B100E]/40" />

          <div className="relative z-10 flex items-center justify-between gap-2 text-xs text-[#E2C58D]">
            <span className="font-semibold tracking-widest uppercase">Qora Shahar</span>
            <span className="font-mono-num text-[#E9E0CE]/85">6–15 O‘yinchi</span>
          </div>

          <div className="relative z-10 space-y-4">
            <h1 className="font-display text-4xl sm:text-5xl font-bold text-[#E2C58D] leading-tight">
              Qora Shahar
            </h1>
            <p className="text-sm sm:text-base text-[#E9E0CE]/85 leading-relaxed">
              Real vaqt rejimidagi psixologik Mafia platformasi. Rollarni server tasodifiy va adolatli taqsimlaydi — parolsiz, faqat Telegram orqali kiring.
            </p>

            {stats && (
              <div className="grid grid-cols-3 gap-2.5 pt-2">
                <div
                  style={{ animationDelay: '40ms' }}
                  className="animate-card-rise rounded-xl border border-[#C7A66A]/30 bg-[#0B100E]/75 backdrop-blur-sm px-3 py-2"
                >
                  <span className="text-[10px] text-[#9A9F96] block">Ishtirokchilar</span>
                  <span className="font-mono-num text-base font-bold text-[#E2C58D]">
                    {stats.totalPlayers}
                  </span>
                </div>
                <div
                  style={{ animationDelay: '100ms' }}
                  className="animate-card-rise rounded-xl border border-[#C7A66A]/30 bg-[#0B100E]/75 backdrop-blur-sm px-3 py-2"
                >
                  <span className="text-[10px] text-[#9A9F96] block">Partiyalar</span>
                  <span className="font-mono-num text-base font-bold text-[#E9E0CE]">
                    {stats.totalMatches}
                  </span>
                </div>
                <div
                  style={{ animationDelay: '160ms' }}
                  className="animate-card-rise rounded-xl border border-[#C7A66A]/30 bg-[#0B100E]/75 backdrop-blur-sm px-3 py-2"
                >
                  <span className="text-[10px] text-[#9A9F96] block">Faol stollar</span>
                  <span className="font-mono-num text-base font-bold text-[#1D6B4C]">
                    {stats.activeRooms}
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1 text-xs text-[#E9E0CE]/80">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#C7A66A] shrink-0" />
                <span>Xavfsiz Telegram kirish</span>
              </div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#C7A66A] shrink-0" />
                <span>3 ta bepul o‘yin + 50 🚬 bonus</span>
              </div>
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-[#C7A66A] shrink-0" />
                <span>Jonli muhokama va ovoz berish</span>
              </div>
            </div>
          </div>
        </section>

        {/* Right Telegram-Only Gate */}
        <section className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center bg-[#121A16]">
          <div className="max-w-md mx-auto w-full text-center space-y-6">
            <div className="animate-emblem-float mx-auto w-16 h-16 rounded-2xl border border-[#C7A66A]/45 bg-gradient-to-br from-[#1C2A23] to-[#0B100E] shadow-lg flex items-center justify-center">
              <Send className="w-7 h-7 text-[#E2C58D] -translate-x-0.5 translate-y-0.5" />
            </div>

            <div className="space-y-2.5">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#E2C58D]">
                Telegram orqali kirish
              </h2>
              <p className="text-sm text-[#9A9F96] leading-relaxed">
                {telegramInitData
                  ? 'Telegram hisobingiz aniqlandi. O‘yinga darhol kirish uchun quyidagi tugmani bosing.'
                  : 'Ro‘yxatdan o‘tish va parol kerak emas. O‘yinga faqat rasmiy Telegram botimiz orqali kiriladi.'}
              </p>
            </div>

            {initialReferralCode && (
              <p className="text-xs text-[#E2C58D] bg-[#18231D] border border-[#C7A66A]/35 rounded-xl px-4 py-2.5">
                Do‘stingiz taklif havolasi faol ({initialReferralCode}).
              </p>
            )}

            {initialRoomInviteToken && (
              <p className="text-xs text-[#E2C58D] bg-[#18231D] border border-[#C7A66A]/35 rounded-xl px-4 py-2.5">
                Xona taklifi tayyor — Telegram orqali kiring va darhol stolga qo‘shiling.
              </p>
            )}

            {error && (
              <p className="text-xs text-[#F4D5D7] bg-[#5E1A22]/55 border border-[#C95C66]/45 rounded-xl px-4 py-2.5 leading-relaxed">
                {error}
              </p>
            )}

            {telegramInitData ? (
              <button
                type="button"
                disabled={loading}
                onClick={handleTelegramLogin}
                className="brass-btn brass-sheen brass-glint-idle active:scale-[0.985] w-full py-3.5 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition-transform disabled:opacity-60"
              >
                {loading ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    Kirilmoqda...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Telegram orqali o‘yinga kirish
                  </>
                )}
              </button>
            ) : botDeepLink ? (
              <div className="space-y-3">
                <a
                  href={botDeepLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="brass-btn brass-sheen brass-glint-idle active:scale-[0.985] w-full py-3.5 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition-transform"
                >
                  <Send className="w-4 h-4" />
                  Telegram botni ochish
                  <ExternalLink className="w-4 h-4 opacity-80" />
                </a>
                <p className="text-xs font-mono-num text-[#C7A66A]/90">
                  @{botUsername}
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-[#C7A66A]/25 bg-[#0B100E]/75 p-4 text-xs text-[#9A9F96] leading-relaxed">
                Telegram ichida botni oching va <span className="text-[#E2C58D] font-semibold">«🎭 O‘YINNI BOSHLASH»</span> tugmasini bosing.
              </div>
            )}

            <div className="pt-2 border-t border-[#C7A66A]/15 grid grid-cols-3 gap-2 text-[11px] text-[#9A9F96]">
              <div style={{ animationDelay: '120ms' }} className="animate-card-rise space-y-1">
                <span className="block font-mono-num font-bold text-[#E2C58D]">1</span>
                <span>Botni oching</span>
              </div>
              <div style={{ animationDelay: '190ms' }} className="animate-card-rise space-y-1">
                <span className="block font-mono-num font-bold text-[#E2C58D]">2</span>
                <span>«O‘ynash» ni bosing</span>
              </div>
              <div style={{ animationDelay: '260ms' }} className="animate-card-rise space-y-1">
                <span className="block font-mono-num font-bold text-[#E2C58D]">3</span>
                <span>Stolga qo‘shiling</span>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
