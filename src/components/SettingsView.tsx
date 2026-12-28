import { useEffect, useState } from 'react';
import { KeyRound, LogOut, ShieldCheck, Volume2, VolumeX } from 'lucide-react';
import { api } from '../api/client';
import type { UserProfile } from '../game/types';
import { soundFx } from '../utils/sound';
import { useToast } from './UiPrimitives';

const USERNAME_PATTERN = /^[a-zA-Z0-9_]+$/;

export function SettingsView({
  user,
  telegramInitData,
  onUserUpdated,
}: {
  user: UserProfile;
  telegramInitData: string;
  onUserUpdated: (user: UserProfile) => void;
}) {
  const { pushToast } = useToast();
  const [username, setUsername] = useState(user.username);
  const [usernameError, setUsernameError] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [soundMuted, setSoundMuted] = useState(soundFx.muted);
  const [busySection, setBusySection] = useState<string | null>(null);

  useEffect(() => {
    setUsername(user.username);
    setDisplayName(user.displayName);
    setEmail(user.email || '');
  }, [user.username, user.displayName, user.email]);

  const validateUsernameInput = (value: string): string | null => {
    const trimmed = value.trim().replace(/^@+/, '');
    if (trimmed.length < 3 || trimmed.length > 20) {
      return 'Username 3–20 ta belgidan iborat bo‘lishi kerak.';
    }
    if (!USERNAME_PATTERN.test(trimmed)) {
      return 'Faqat lotin harflari, raqamlar va pastki chiziq (_) ruxsat etiladi.';
    }
    return null;
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUsername = username.trim().replace(/^@+/, '');
    const localError = validateUsernameInput(cleanUsername);
    if (localError) {
      setUsernameError(localError);
      pushToast(localError, 'error');
      return;
    }
    setUsernameError(null);
    setBusySection('profile');
    try {
      const payload: { username?: string; displayName?: string; email?: string | null } = {
        displayName,
        email: email.trim() || null,
      };
      if (cleanUsername.toLowerCase() !== user.username.toLowerCase()) {
        payload.username = cleanUsername;
      }
      const res = await api.updateProfile(payload);
      onUserUpdated(res.user);
      setUsername(res.user.username);
      pushToast('Profil ma’lumotlari saqlandi.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Saqlashda xatolik.';
      if (msg.toLowerCase().includes('username')) {
        setUsernameError(msg);
      }
      pushToast(msg, 'error');
    } finally {
      setBusySection(null);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      pushToast('Yangi parollar mos kelmadi.', 'error');
      return;
    }
    setBusySection('password');
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      pushToast('Parol muvaffaqiyatli yangilandi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Parolni o‘zgartirib bo‘lmadi.', 'error');
    } finally {
      setBusySection(null);
    }
  };

  const handleToggleSound = () => {
    soundFx.muted = !soundMuted;
    setSoundMuted(soundFx.muted);
    pushToast(
      soundFx.muted ? 'O‘yin tovushlari o‘chirildi.' : 'O‘yin tovushlari yoqildi.',
      'info'
    );
  };

  const handleRevokeSessions = async () => {
    setBusySection('sessions');
    try {
      await api.revokeAllSessions();
      pushToast('Boshqa qurilmalardagi barcha sessiyalar yopildi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sessiyalarni yopib bo‘lmadi.', 'error');
    } finally {
      setBusySection(null);
    }
  };

  const handleLinkTelegram = async () => {
    if (!telegramInitData) return;
    setBusySection('telegram');
    try {
      const res = await api.linkTelegram(telegramInitData);
      onUserUpdated(res.user);
      pushToast('Telegram hisobi muvaffaqiyatli ulandi!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Telegram ulanmadi.', 'error');
    } finally {
      setBusySection(null);
    }
  };

  return (
    <main className="animate-page-enter max-w-5xl mx-auto px-4 sm:px-8 py-8 space-y-6">
      <section className="space-y-1">
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#E2C58D]">
          Sozlamalar
        </h1>
        <p className="text-sm text-[#9A9F96]">
          Hisob xavfsizligi, shaxsiy ma’lumotlar va o‘yin muhiti sozlamalari.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Account Details */}
        <form
          onSubmit={handleSaveProfile}
          style={{ animationDelay: '40ms' }}
          className="luxury-card animate-card-rise rounded-2xl p-6 space-y-4"
        >
          <h2 className="font-display text-2xl font-bold text-[#E2C58D]">
            Shaxsiy ma’lumotlar
          </h2>

          <div>
            <label htmlFor="set-display-name" className="block text-xs text-[#E2C58D] mb-1">
              Ko‘rinadigan ism
            </label>
            <input
              id="set-display-name"
              type="text"
              required
              minLength={2}
              maxLength={36}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
            />
          </div>

          <div>
            <label htmlFor="set-email" className="block text-xs text-[#E2C58D] mb-1">
              Tiklash email manzili (ixtiyoriy)
            </label>
            <input
              id="set-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B100E] border border-[#C7A66A]/35 text-sm text-[#E9E0CE] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[#E2C58D]"
            />
          </div>

          <div>
            <label htmlFor="set-username" className="block text-xs text-[#E2C58D] mb-1">
              O‘yin ichidagi username
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[#9A9F96] font-mono-num">
                @
              </span>
              <input
                id="set-username"
                type="text"
                required
                minLength={3}
                maxLength={20}
                value={username}
                onChange={(e) => {
                  const val = e.target.value;
                  setUsername(val);
                  setUsernameError(val.trim() ? validateUsernameInput(val) : null);
                }}
                placeholder="user_583921"
                autoComplete="username"
                spellCheck={false}
                className="w-full pl-8 pr-3.5 py-2.5 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm font-mono-num text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
              />
            </div>
            <p className={`mt-1 text-[11px] ${usernameError ? 'text-[#FCA5A5]' : 'text-[#B4BAB0]'}`}>
              {usernameError ?? '3–20 belgi: lotin harflari, raqamlar va pastki chiziq (_).'}
            </p>
          </div>

          <button
            type="submit"
            disabled={busySection === 'profile'}
            className="px-5 py-2.5 rounded-lg brass-btn brass-sheen active:scale-95 transition-transform text-xs font-semibold disabled:opacity-55"
          >
            {busySection === 'profile' ? 'Saqlanmoqda...' : 'O‘zgarishlarni saqlash'}
          </button>
        </form>

        {/* Password Change */}
        <form
          onSubmit={handleChangePassword}
          style={{ animationDelay: '100ms' }}
          className="luxury-card animate-card-rise rounded-2xl p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-[#C7A66A]" />
            <h2 className="font-display text-2xl font-bold text-[#E2C58D]">
              Parolni o‘zgartirish
            </h2>
          </div>

          <div>
            <label htmlFor="set-cur-pass" className="block text-xs text-[#E2C58D] mb-1">
              Amaldagi parol
            </label>
            <input
              id="set-cur-pass"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Telegram-only hisob bo‘lsa bo‘sh qoldiring"
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B100E] border border-[#C7A66A]/35 text-sm text-[#E9E0CE] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[#E2C58D]"
            />
          </div>

          <div>
            <label htmlFor="set-new-pass" className="block text-xs text-[#E2C58D] mb-1">
              Yangi parol
            </label>
            <input
              id="set-new-pass"
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
            />
          </div>

          <div>
            <label htmlFor="set-confirm-pass" className="block text-xs text-[#E2C58D] mb-1">
              Yangi parolni tasdiqlang
            </label>
            <input
              id="set-confirm-pass"
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-sm text-[#E9E0CE] focus:outline-none focus:border-[#E2C58D]"
            />
          </div>

          <button
            type="submit"
            disabled={busySection === 'password'}
            className="px-5 py-2.5 rounded-lg border border-[#C7A66A]/55 text-[#E2C58D] hover:bg-[#C7A66A]/15 text-xs font-semibold disabled:opacity-55"
          >
            {busySection === 'password' ? 'Yangilanmoqda...' : 'Parolni yangilash'}
          </button>
        </form>
      </div>

      {/* Sound, Telegram Linking & Security */}
      <section style={{ animationDelay: '150ms' }} className="luxury-card animate-card-rise rounded-2xl p-6 grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="space-y-2">
          <h3 className="font-display text-lg font-bold text-[#E2C58D]">O‘yin tovushlari</h3>
          <p className="text-xs text-[#9A9F96]">
            Tun, tong va ovoz berish signallari holatini boshqarish.
          </p>
          <button
            type="button"
            onClick={handleToggleSound}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#C7A66A]/40 bg-[#0B100E] text-xs font-semibold text-[#E9E0CE] hover:border-[#E2C58D]"
          >
            {soundMuted ? <VolumeX className="w-4 h-4 text-[#9A9F96]" /> : <Volume2 className="w-4 h-4 text-[#E2C58D]" />}
            {soundMuted ? 'Tovushlar o‘chirilgan' : 'Tovushlar yoqilgan'}
          </button>
        </div>

        <div className="space-y-2">
          <h3 className="font-display text-lg font-bold text-[#E2C58D]">Telegram integratsiyasi</h3>
          <p className="text-xs text-[#9A9F96]">
            {user.telegramLinked || user.telegramId
              ? 'Telegram hisobi ulangan (boshqa o‘yinchilarga ko‘rinmaydi).'
              : telegramInitData
                ? 'Hisobingizni hozirgi Telegram Mini App profiliga bog‘lang.'
                : 'Telegram WebApp ichida ochilganda hisobni bog‘lash mumkin.'}
          </p>
          {!(user.telegramLinked || user.telegramId) && telegramInitData && (
            <button
              type="button"
              disabled={busySection === 'telegram'}
              onClick={handleLinkTelegram}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg brass-btn text-xs font-semibold"
            >
              <ShieldCheck className="w-4 h-4" />
              Telegram hisobini ulash
            </button>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="font-display text-lg font-bold text-[#E2C58D]">Faol sessiyalar</h3>
          <p className="text-xs text-[#9A9F96]">
            Boshqa qurilmalardagi barcha ochiq sessiyalarni xavfsiz yakunlash.
          </p>
          <button
            type="button"
            disabled={busySection === 'sessions'}
            onClick={handleRevokeSessions}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#B93838]/50 text-[#F8B4B4] hover:bg-[#8C2424]/25 text-xs font-semibold"
          >
            <LogOut className="w-4 h-4" />
            Boshqa sessiyalarni yopish
          </button>
        </div>
      </section>
    </main>
  );
}
