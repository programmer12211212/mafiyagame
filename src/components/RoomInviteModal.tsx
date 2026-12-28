import { useCallback, useEffect, useState } from 'react';
import { Copy, RefreshCw, Send, Trash2 } from 'lucide-react';
import { api } from '../api/client';
import type { RoomInviteInfo } from '../game/types';
import { buildTelegramShareUrl, tryOpenTelegramLink } from '../utils/telegram';
import { ModalDialog, useToast } from './UiPrimitives';

export function RoomInviteModal({
  open,
  roomId,
  onClose,
}: {
  open: boolean;
  roomId: string;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const [invite, setInvite] = useState<RoomInviteInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadInvite = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getRoomInvite(roomId);
      setInvite(res.invite);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Taklif havolasi yuklanmadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [roomId, pushToast]);

  useEffect(() => {
    if (open) {
      void loadInvite();
    }
  }, [open, loadInvite]);

  const fullUrl = invite?.inviteUrl
    ? invite.inviteUrl.startsWith('http')
      ? invite.inviteUrl
      : `${window.location.origin}${invite.inviteUrl}`
    : '';

  const shareText = invite
    ? `«Qora Shahar»dagi «${invite.roomName}» xonasiga qo‘shiling!`
    : '«Qora Shahar» Mafia xonasiga qo‘shiling!';

  const telegramShareHref = fullUrl ? buildTelegramShareUrl(fullUrl, shareText) : '#';

  const handleCopy = () => {
    if (!fullUrl) return;
    navigator.clipboard?.writeText(fullUrl).catch(() => {});
    pushToast('Xona taklif havolasi nusxalandi.', 'success');
  };

  const handleCopyCode = () => {
    if (!invite?.code) return;
    navigator.clipboard?.writeText(invite.code).catch(() => {});
    pushToast(`Xona kodi (${invite.code}) nusxalandi.`, 'success');
  };

  const handleRegenerate = async () => {
    setBusy(true);
    try {
      const res = await api.regenerateRoomInvite(roomId);
      setInvite(res.invite);
      pushToast('Yangi taklif havolasi yaratildi. Eski havola bekor qilindi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Yangilab bo‘lmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      await api.revokeRoomInvite(roomId);
      setInvite((prev) =>
        prev ? { ...prev, inviteToken: null, invitePath: null, inviteUrl: null } : prev
      );
      pushToast('Taklif havolasi bekor qilindi.', 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bekor qilib bo‘lmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSpectators = async () => {
    if (!invite) return;
    setBusy(true);
    try {
      const res = await api.updateRoomInviteSettings(roomId, !invite.allowSpectators);
      setInvite(res.invite);
      pushToast(
        res.invite.allowSpectators
          ? 'O‘yin davomida tomoshabin sifatida kirish yoqildi.'
          : 'Tomoshabin sifatida kirish o‘chirildi.',
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sozlama yangilanmadi.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalDialog open={open} title="Do‘stni xonaga taklif qilish" onClose={onClose}>
      {loading ? (
        <p className="text-xs text-[#9299A6] py-3">Taklif havolasi tayyorlanmoqda...</p>
      ) : !invite ? (
        <p className="text-xs text-[#9299A6] py-3">Ma’lumot topilmadi.</p>
      ) : (
        <div className="space-y-4 text-xs">
          <div className="space-y-1">
            <p className="text-[#F3F4F6]">
              Xona: <strong className="text-[#E6C785]">{invite.roomName}</strong>
            </p>
            <p className="text-[11px] text-[#9299A6]">
              {invite.isActiveGame
                ? invite.allowSpectators
                  ? 'O‘yin davom etmoqda — havola orqali kirgan do‘stingiz tomoshabin bo‘ladi.'
                  : 'O‘yin davom etmoqda va tomoshabin rejimi o‘chirilgan.'
                : 'Havola orqali do‘stingiz to‘g‘ridan-to‘g‘ri shu xonaga ulanadi.'}
            </p>
          </div>

          {invite.code && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#D5AF65]/30 bg-[#090B10] px-3 py-2">
              <span className="text-[#9299A6]">
                Xona kodi: <strong className="font-mono-num text-[#E6C785]">{invite.code}</strong>
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#E6C785] hover:bg-[#D5AF65]/15"
              >
                <Copy className="w-3 h-3" />
                Nusxalash
              </button>
            </div>
          )}

          {fullUrl ? (
            <div className="space-y-2.5">
              <div className="rounded-xl border border-[#D5AF65]/30 bg-[#090B10] p-2.5 break-all font-mono-num text-[11px] text-[#F3F4F6]">
                {fullUrl}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="py-2 px-3 rounded-lg brass-btn font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Nusxalash
                </button>
                <a
                  href={telegramShareHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (tryOpenTelegramLink(telegramShareHref)) {
                      e.preventDefault();
                    }
                  }}
                  className="py-2 px-3 rounded-lg border border-[#D5AF65]/45 bg-[#101827] text-[#E6C785] hover:bg-[#D5AF65]/15 font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  Telegram
                </a>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-[#D5AF65]/25 bg-[#090B10] p-3 text-[#9299A6]">
              Taklif havolasi bekor qilingan. {invite.canManage ? 'Yangi havola yaratishingiz mumkin.' : ''}
            </div>
          )}

          {invite.canManage && (
            <div className="pt-3 border-t border-[#D5AF65]/15 space-y-2.5">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-[#F3F4F6]/90">O‘yin vaqtida tomoshabinga ruxsat</span>
                <input
                  type="checkbox"
                  checked={invite.allowSpectators}
                  disabled={busy}
                  onChange={handleToggleSpectators}
                  className="accent-[#D5AF65] w-4 h-4"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleRegenerate}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] hover:bg-[#D5AF65]/15 disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  {fullUrl ? 'Havolani yangilash' : 'Havola yaratish'}
                </button>
                {fullUrl && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRevoke}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#B93838]/50 text-[#FCA5A5] hover:bg-[#B52B35]/30 disabled:opacity-50"
                  >
                    <Trash2 className="w-3 h-3" />
                    Bekor qilish
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </ModalDialog>
  );
}
