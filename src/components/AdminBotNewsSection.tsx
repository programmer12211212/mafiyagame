import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Megaphone,
  Newspaper,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../api/client';
import type { BotConfigSettings, NewsItem } from '../game/types';
import { ModalDialog, useToast } from './UiPrimitives';

export function AdminBotNewsSection() {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [config, setConfig] = useState<BotConfigSettings | null>(null);
  const [adminIdsInput, setAdminIdsInput] = useState('');
  const [adminTgInput, setAdminTgInput] = useState('');
  const [newsChannelUrlInput, setNewsChannelUrlInput] = useState('');
  const [newsChannelLabelInput, setNewsChannelLabelInput] = useState('📰 Yangiliklar');
  const [welcomeInput, setWelcomeInput] = useState('');
  const [rulesInput, setRulesInput] = useState('');

  const [newsItems, setNewsItems] = useState<NewsItem[]>([]);
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newChannelUrl, setNewChannelUrl] = useState('');
  const [newPublished, setNewPublished] = useState(true);

  const [editItem, setEditItem] = useState<NewsItem | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editChannelUrl, setEditChannelUrl] = useState('');
  const [editPublished, setEditPublished] = useState(true);

  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastBody, setBroadcastBody] = useState('');
  const [broadcastIncludeChannel, setBroadcastIncludeChannel] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [cfgRes, newsRes] = await Promise.all([
        api.getAdminBotConfig(),
        api.getAdminNews(),
      ]);
      const c = cfgRes.config;
      setConfig(c);
      setAdminIdsInput(c.adminTelegramIds.join(', '));
      setAdminTgInput(c.adminTelegramUsername ? `@${c.adminTelegramUsername}` : '');
      setNewsChannelUrlInput(c.newsChannelUrl ?? '');
      setNewsChannelLabelInput(c.newsChannelLabel || '📰 Yangiliklar');
      setWelcomeInput(c.botWelcomeText || '');
      setRulesInput(c.botRulesText || '');
      setNewsItems(newsRes.items);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bot ma’lumotlari yuklanmadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSaveBotConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('bot-cfg');
    try {
      const parsedIds = adminIdsInput
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter((s) => /^\d{4,20}$/.test(s));

      const res = await api.updateAdminBotConfig({
        adminTelegramIds: parsedIds,
        adminTelegramUsername: adminTgInput.trim() || null,
        newsChannelUrl: newsChannelUrlInput.trim() || null,
        newsChannelLabel: newsChannelLabelInput.trim() || '📰 Yangiliklar',
        botWelcomeText: welcomeInput.trim(),
        botRulesText: rulesInput.trim(),
      });
      setConfig(res.config);
      setAdminIdsInput(res.config.adminTelegramIds.join(', '));
      setNewsChannelUrlInput(res.config.newsChannelUrl ?? '');
      pushToast('Telegram bot va kanal sozlamalari saqlandi!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bot sozlamasi saqlanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateNews = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('news-create');
    try {
      const res = await api.adminCreateNews({
        title: newTitle.trim(),
        body: newBody.trim(),
        channelUrl: newChannelUrl.trim() || null,
        isPublished: newPublished,
      });
      setNewsItems((prev) => [res.item, ...prev]);
      setNewTitle('');
      setNewBody('');
      setNewChannelUrl('');
      pushToast('Yangi e’lon qo‘shildi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'E’lon qo‘shilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateNews = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    setBusyId(`news-upd-${editItem.id}`);
    try {
      const res = await api.adminUpdateNews(editItem.id, {
        title: editTitle.trim(),
        body: editBody.trim(),
        channelUrl: editChannelUrl.trim() || null,
        isPublished: editPublished,
      });
      setNewsItems((prev) => prev.map((it) => (it.id === res.item.id ? res.item : it)));
      setEditItem(null);
      pushToast('E’lon yangilandi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Yangilanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteNews = async (newsId: string) => {
    setBusyId(`news-del-${newsId}`);
    try {
      await api.adminDeleteNews(newsId);
      setNewsItems((prev) => prev.filter((it) => it.id !== newsId));
      pushToast('E’lon o‘chirildi.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'O‘chirib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyId('bot-broadcast');
    try {
      const res = await api.adminBroadcastBot({
        title: broadcastTitle.trim() || undefined,
        body: broadcastBody.trim(),
        includeNewsChannel: broadcastIncludeChannel,
      });
      setBroadcastTitle('');
      setBroadcastBody('');
      pushToast(
        `Telegram xabarnoma yuborildi: ${res.sent}/${res.total} ta foydalanuvchiga yetdi.`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Xabarnoma yuborilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !config) {
    return (
      <div className="luxury-card rounded-2xl p-6 text-xs text-[#9A9F96]">
        Bot va yangiliklar sozlamalari yuklanmoqda...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Bot status & Config CRUD */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <form onSubmit={handleSaveBotConfig} className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bot className="w-5 h-5 text-[#E2C58D]" />
              <h3 className="font-display text-xl font-bold text-[#E2C58D]">
                Bot tugmalari va Yangiliklar kanali
              </h3>
            </div>
            {config?.botUsername && (
              <span className="px-2.5 py-1 rounded-lg bg-[#1D6B4C]/30 border border-[#1D6B4C]/60 text-emerald-300 font-mono-num text-[11px]">
                @{config.botUsername}
              </span>
            )}
          </div>

          <div className="rounded-xl border border-[#C7A66A]/20 bg-[#0B100E]/80 p-3 space-y-1 text-[11px] text-[#9A9F96]">
            <p className="text-[#E9E0CE] font-semibold">Botda ko‘rinadigan tugmalar:</p>
            <p>• Barcha foydalanuvchilar uchun: <span className="text-[#E2C58D]">🎭 O‘ynash</span> va <span className="text-[#E2C58D]">{newsChannelLabelInput || '📰 Yangiliklar'}</span></p>
            <p>• Faqat Admin Telegram IDlari uchun: <span className="text-emerald-300">🛡 Admin panel</span> (to‘g‘ridan-to‘g‘ri WebApp ichida ochiladi)</p>
          </div>

          <div>
            <label htmlFor="bot-news-url" className="block text-[#E2C58D] mb-1">
              Yangiliklar kanali havolasi (@kanal yoki https://t.me/kanal)
            </label>
            <input
              id="bot-news-url"
              type="text"
              value={newsChannelUrlInput}
              onChange={(e) => setNewsChannelUrlInput(e.target.value)}
              placeholder="@MafiamizNews yoki https://t.me/MafiamizNews"
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="bot-news-label" className="block text-[#E2C58D] mb-1">
                Yangiliklar tugmasi matni
              </label>
              <input
                id="bot-news-label"
                type="text"
                maxLength={40}
                value={newsChannelLabelInput}
                onChange={(e) => setNewsChannelLabelInput(e.target.value)}
                placeholder="📰 Yangiliklar"
                className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
              />
            </div>

            <div>
              <label htmlFor="bot-admin-username" className="block text-[#E2C58D] mb-1">
                Yurak sotish uchun Admin @username
              </label>
              <input
                id="bot-admin-username"
                type="text"
                maxLength={64}
                value={adminTgInput}
                onChange={(e) => setAdminTgInput(e.target.value)}
                placeholder="@admin_username"
                className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="bot-admin-ids" className="block text-[#E2C58D] mb-1 flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
              Admin Telegram IDlari (vergul bilan ajrating)
            </label>
            <input
              id="bot-admin-ids"
              type="text"
              value={adminIdsInput}
              onChange={(e) => setAdminIdsInput(e.target.value)}
              placeholder="Masalan: 123456789, 987654321"
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 font-mono-num text-[#E9E0CE]"
            />
            {config && config.envAdminTelegramIds.length > 0 && (
              <p className="text-[11px] text-[#9A9F96] mt-1">
                Server muhitidan (.env) adminlar: <span className="font-mono-num text-[#E2C58D]">{config.envAdminTelegramIds.join(', ')}</span>
              </p>
            )}
          </div>

          <div>
            <label htmlFor="bot-welcome-text" className="block text-[#E2C58D] mb-1">
              /start xush kelibsiz matni (bo‘sh qoldirilsa standart matn ishlaydi)
            </label>
            <textarea
              id="bot-welcome-text"
              rows={3}
              maxLength={1500}
              value={welcomeInput}
              onChange={(e) => setWelcomeInput(e.target.value)}
              placeholder="Shaharga xush kelibsiz! O‘yinni boshlash uchun tugmani bosing..."
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
          </div>

          <div>
            <label htmlFor="bot-rules-text" className="block text-[#E2C58D] mb-1">
              Botdagi /rules qoidalar matni (ixtiyoriy maxsus matn)
            </label>
            <textarea
              id="bot-rules-text"
              rows={2}
              maxLength={2500}
              value={rulesInput}
              onChange={(e) => setRulesInput(e.target.value)}
              placeholder="Bo‘sh qoldirilsa, o‘yin rollari va standart qoidalar ko‘rsatiladi..."
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
          </div>

          <button
            type="submit"
            disabled={busyId === 'bot-cfg'}
            className="px-4 py-2.5 rounded-lg brass-btn font-semibold disabled:opacity-50"
          >
            Bot sozlamalarini saqlash
          </button>
        </form>

        {/* 2. Broadcast & Create News */}
        <div className="space-y-5">
          <form onSubmit={handleBroadcast} className="luxury-card rounded-2xl p-5 sm:p-6 space-y-3.5 text-xs">
            <div className="flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-[#E2C58D]" />
              <h3 className="font-display text-xl font-bold text-[#E2C58D]">
                Bot orqali barchaga xabar yuborish
              </h3>
            </div>
            <input
              type="text"
              maxLength={100}
              value={broadcastTitle}
              onChange={(e) => setBroadcastTitle(e.target.value)}
              placeholder="Sarlavha (ixtiyoriy, masalan: Yangi turnir!)"
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
            <textarea
              rows={3}
              required
              minLength={3}
              maxLength={2000}
              value={broadcastBody}
              onChange={(e) => setBroadcastBody(e.target.value)}
              placeholder="Barcha Telegram foydalanuvchilariga boradigan xabar matni..."
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
            <label className="flex items-center gap-2 text-[#E9E0CE] cursor-pointer">
              <input
                type="checkbox"
                checked={broadcastIncludeChannel}
                onChange={(e) => setBroadcastIncludeChannel(e.target.checked)}
                className="accent-[#C7A66A]"
              />
              Xabar ostida yangiliklar kanali tugmasini ham biriktirish
            </label>
            <button
              type="submit"
              disabled={busyId === 'bot-broadcast'}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
              Hammaga yuborish
            </button>
          </form>

          <form onSubmit={handleCreateNews} className="luxury-card rounded-2xl p-5 sm:p-6 space-y-3.5 text-xs">
            <div className="flex items-center gap-2">
              <Plus className="w-5 h-5 text-[#E2C58D]" />
              <h3 className="font-display text-xl font-bold text-[#E2C58D]">
                Yangi yangilik / e’lon qo‘shish
              </h3>
            </div>
            <input
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Yangilik sarlavhasi..."
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
            <textarea
              rows={3}
              required
              minLength={3}
              maxLength={2000}
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              placeholder="Yangilik tafsilotlari..."
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
            <input
              type="text"
              value={newChannelUrl}
              onChange={(e) => setNewChannelUrl(e.target.value)}
              placeholder="Post havolasi (ixtiyoriy: https://t.me/kanal/12)"
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
            />
            <label className="flex items-center gap-2 text-[#E9E0CE] cursor-pointer">
              <input
                type="checkbox"
                checked={newPublished}
                onChange={(e) => setNewPublished(e.target.checked)}
                className="accent-[#C7A66A]"
              />
              Botda (/news) ko‘rinsin
            </label>
            <button
              type="submit"
              disabled={busyId === 'news-create'}
              className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
            >
              Yangilik qo‘shish
            </button>
          </form>
        </div>
      </div>

      {/* 3. News List CRUD */}
      <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-3 text-xs">
        <div className="flex items-center gap-2">
          <Newspaper className="w-5 h-5 text-[#E2C58D]" />
          <h3 className="font-display text-xl font-bold text-[#E2C58D]">
            Yangiliklar ro‘yxati ({newsItems.length})
          </h3>
        </div>
        {newsItems.length === 0 ? (
          <p className="text-[#9A9F96] py-4">Hozircha yangiliklar qo‘shilmagan.</p>
        ) : (
          <div className="divide-y divide-[#C7A66A]/15">
            {newsItems.map((item) => (
              <div
                key={item.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-[#E2C58D]">{item.title}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                        item.isPublished
                          ? 'bg-[#1D6B4C]/35 text-emerald-300'
                          : 'bg-[#8C2424]/35 text-[#FCA5A5]'
                      }`}
                    >
                      {item.isPublished ? 'Faol' : 'Qoralama'}
                    </span>
                  </div>
                  <p className="text-[#E9E0CE]/85 whitespace-pre-line break-words">{item.body}</p>
                  {item.channelUrl && (
                    <p className="text-[11px] font-mono-num text-[#C7A66A] truncate">
                      {item.channelUrl}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    aria-label={`Tahrirlash: ${item.title}`}
                    onClick={() => {
                      setEditItem(item);
                      setEditTitle(item.title);
                      setEditBody(item.body);
                      setEditChannelUrl(item.channelUrl || '');
                      setEditPublished(item.isPublished);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#C7A66A]/40 text-[#E2C58D] hover:bg-[#C7A66A]/15"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Tahrirlash
                  </button>
                  <button
                    type="button"
                    aria-label={`O‘chirish: ${item.title}`}
                    disabled={busyId === `news-del-${item.id}`}
                    onClick={() => void handleDeleteNews(item.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#B93838]/55 text-[#FCA5A5] hover:bg-[#8C2424]/35 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    O‘chirish
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit News Modal */}
      <ModalDialog
        open={Boolean(editItem)}
        title="Yangilikni tahrirlash"
        onClose={() => setEditItem(null)}
      >
        {editItem && (
          <form onSubmit={handleUpdateNews} className="space-y-3 text-xs">
            <div>
              <label className="block text-[#E2C58D] mb-1">Sarlavha</label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
              />
            </div>
            <div>
              <label className="block text-[#E2C58D] mb-1">Matn</label>
              <textarea
                rows={4}
                required
                minLength={3}
                maxLength={2000}
                value={editBody}
                onChange={(e) => setEditBody(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
              />
            </div>
            <div>
              <label className="block text-[#E2C58D] mb-1">Kanal havolasi (ixtiyoriy)</label>
              <input
                type="text"
                value={editChannelUrl}
                onChange={(e) => setEditChannelUrl(e.target.value)}
                placeholder="https://t.me/..."
                className="w-full px-3 py-2 rounded-lg bg-[#0B100E] border border-[#C7A66A]/30 text-[#E9E0CE]"
              />
            </div>
            <label className="flex items-center gap-2 text-[#E9E0CE] cursor-pointer">
              <input
                type="checkbox"
                checked={editPublished}
                onChange={(e) => setEditPublished(e.target.checked)}
                className="accent-[#C7A66A]"
              />
              Botda ko‘rinsin
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditItem(null)}
                className="px-4 py-2 rounded-lg border border-[#C7A66A]/30 text-[#9A9F96]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyId === `news-upd-${editItem.id}`}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
