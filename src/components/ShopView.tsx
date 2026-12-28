import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, ExternalLink, Package, Palette, Send, Sparkles, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  HeartPackage,
  HeartTopupOrder,
  ShopItemType,
  ShopProduct,
  ShopPurchaseItem,
  TableThemeId,
  TableThemesResponse,
  UserInventoryItem,
  UserProfile,
} from '../game/types';
import { soundFx } from '../utils/sound';
import {
  buildAdminHeartOrderMessage,
  buildAdminHeartOrderTelegramUrl,
  openTelegramInvoice,
  tryOpenTelegramLink,
} from '../utils/telegram';
import { SkeletonBlock, useToast } from './UiPrimitives';

export function formatSpacedNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
  return safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

const SHOP_ITEM_IMAGES: Record<ShopItemType, string> = {
  protection: '/src/assets/images/shop_item_himoya_1798093140695.jpg',
  documents: '/src/assets/images/shop_item_hujjatlar_1798093138771.jpg',
  active_role: '/src/assets/images/shop_item_faol_rol_1798093141855.jpg',
  other: '/src/assets/images/shop_item_yuraklar_1798093141163.jpg',
};

const HEART_PACKAGE_IMAGE = '/src/assets/images/shop_item_yuraklar_1798093141163.jpg';

function resolveProductImage(itemType: ShopItemType): string {
  return SHOP_ITEM_IMAGES[itemType] ?? SHOP_ITEM_IMAGES.other;
}

function makeIdempotencyKey(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function OrderStatusLabel({ status }: { status: HeartTopupOrder['status'] }) {
  if (status === 'paid') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1D6B4C]">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Tasdiqlangan
      </span>
    );
  }
  if (status === 'rejected' || status === 'cancelled') {
    return <span className="text-[11px] font-semibold text-[#8C2424]">Rad etilgan</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8A5A1A]">
      <Clock className="w-3.5 h-3.5" />
      Kutilmoqda
    </span>
  );
}

export function KlubDokoniPanel({
  user,
  onUserUpdated,
  onClose,
  initialTab = 'items',
  showPurchaseHistory = true,
}: {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onClose?: () => void;
  initialTab?: 'items' | 'themes' | 'hearts';
  showPurchaseHistory?: boolean;
}) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'items' | 'themes' | 'hearts'>(initialTab);
  const [products, setProducts] = useState<ShopProduct[]>([]);
  const [inventory, setInventory] = useState<UserInventoryItem[]>([]);
  const [purchases, setPurchases] = useState<ShopPurchaseItem[]>([]);
  const [heartPackages, setHeartPackages] = useState<HeartPackage[]>([]);
  const [heartOrders, setHeartOrders] = useState<HeartTopupOrder[]>([]);
  const [themesData, setThemesData] = useState<TableThemesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [orderNote, setOrderNote] = useState('');
  const [adminTelegramUsername, setAdminTelegramUsername] = useState<string | null>(null);
  const [pendingAdminDm, setPendingAdminDm] = useState<{
    pkgTitle: string;
    heartsAmount: number;
    uzsPrice: number;
    message: string;
    dmUrl: string | null;
    adminUsername: string | null;
  } | null>(null);
  const pendingKeysRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadShopData = useCallback(async () => {
    setLoading(true);
    try {
      const [prodRes, invRes, pkgRes, ordRes, purRes, themeRes] = await Promise.all([
        api.getShopProducts(),
        api.getShopInventory(),
        api.getHeartPackages(),
        api.getHeartOrders(),
        showPurchaseHistory ? api.getShopPurchases() : Promise.resolve({ purchases: [] as ShopPurchaseItem[] }),
        api.getTableThemes(),
      ]);
      setProducts(prodRes.products);
      setInventory(invRes.inventory);
      setHeartPackages(pkgRes.packages);
      setAdminTelegramUsername(pkgRes.adminTelegramUsername ?? null);
      setHeartOrders(ordRes.orders);
      setPurchases(purRes.purchases);
      setThemesData(themeRes);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Do‘kon ma’lumotlari yuklanmadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast, showPurchaseHistory]);

  useEffect(() => {
    void loadShopData();
  }, [loadShopData]);

  const inventoryMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of inventory) {
      map.set(item.productId, item.quantity);
      map.set(item.slug, item.quantity);
    }
    return map;
  }, [inventory]);

  const handleBuyProduct = async (product: ShopProduct) => {
    if (busyId) return;
    if (user.hearts < product.priceHearts) {
      pushToast(`Balans yetarli emas (${formatSpacedNumber(product.priceHearts)} 🚬 kerak).`, 'error');
      setTab('hearts');
      return;
    }

    let idemKey = pendingKeysRef.current.get(product.id);
    if (!idemKey) {
      idemKey = makeIdempotencyKey('buy');
      pendingKeysRef.current.set(product.id, idemKey);
    }

    setBusyId(product.id);
    try {
      const res = await api.purchaseShopProduct({
        productId: product.id,
        quantity: 1,
        idempotencyKey: idemKey,
      });
      pendingKeysRef.current.delete(product.id);
      onUserUpdated(res.user);
      setInventory(res.inventory);
      if (!res.duplicate) {
        soundFx.purchaseSuccess();
        pushToast(`«${product.name}» sumkangizga qo‘shildi!`, 'success');
        if (showPurchaseHistory) {
          setPurchases((prev) => [res.purchase, ...prev].slice(0, 30));
        }
      }
    } catch (err) {
      pendingKeysRef.current.delete(product.id);
      pushToast(err instanceof Error ? err.message : 'Xarid amalga oshmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBuyHeartsStars = async (pkg: HeartPackage) => {
    if (busyId) return;
    setBusyId(`stars-${pkg.id}`);
    try {
      const res = await api.createStarsHeartInvoice(pkg.id);
      const opened = openTelegramInvoice(res.invoiceUrl, (status) => {
        if (status === 'paid') {
          soundFx.purchaseSuccess();
          pushToast(`To‘lov tasdiqlandi! +${formatSpacedNumber(pkg.heartsAmount)} 🚬 qo‘shildi.`, 'success');
          api
            .me()
            .then((me) => {
              if (me.authenticated && me.user) onUserUpdated(me.user);
            })
            .catch(() => {});
          void loadShopData();
        } else if (status === 'cancelled') {
          pushToast('To‘lov bekor qilindi.', 'info');
        } else if (status === 'failed') {
          pushToast('Telegram Stars to‘lovi amalga oshmadi.', 'error');
        }
      });
      if (!opened) {
        pushToast(
          'Telegram Stars to‘lovi Telegram Mini App ichida ochiladi. Hozircha admin orqali buyurtma bering.',
          'info'
        );
      }
      setHeartOrders((prev) => [res.order, ...prev].slice(0, 20));
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Telegram Stars hisob-fakturasi yaratilmadi.',
        'error'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyAdminMessage = async (text: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        pushToast('Xabar nusxalandi!', 'success');
      } else {
        pushToast('Matnni qo‘lda belgilab nusxalang.', 'info');
      }
    } catch {
      pushToast('Xabarni nusxalab bo‘lmadi.', 'error');
    }
  };

  const handleManualHeartOrder = async (pkg: HeartPackage) => {
    if (busyId) return;
    setBusyId(`manual-${pkg.id}`);
    const message = buildAdminHeartOrderMessage(pkg.heartsAmount, pkg.uzsPrice);
    const dmUrl = adminTelegramUsername
      ? buildAdminHeartOrderTelegramUrl(adminTelegramUsername, pkg.heartsAmount, pkg.uzsPrice)
      : null;

    try {
      const res = await api.createManualHeartOrder({
        packageId: pkg.id,
        note: orderNote.trim() || undefined,
      });
      soundFx.actionClick();
      setOrderNote('');
      setHeartOrders((prev) => [res.order, ...prev].slice(0, 20));
      setPendingAdminDm({
        pkgTitle: pkg.title,
        heartsAmount: pkg.heartsAmount,
        uzsPrice: pkg.uzsPrice,
        message,
        dmUrl,
        adminUsername: adminTelegramUsername,
      });

      if (dmUrl) {
        const opened = tryOpenTelegramLink(dmUrl);
        pushToast(
          opened
            ? `Buyurtma saqlandi! Adminga tayyor xabar ochildi (@${adminTelegramUsername}).`
            : `Buyurtma saqlandi! Quyidagi tugma orqali @${adminTelegramUsername} ga yozing.`,
          'success'
        );
      } else {
        pushToast(
          'Buyurtmangiz saqlandi. Admin Telegram username hali sozlanmagan — xabarni nusxalab adminga yuboring.',
          'info'
        );
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Buyurtma yuborilmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBuyTheme = async (themeId: TableThemeId, priceHearts: number, name: string) => {
    if (busyId) return;
    if (user.hearts < priceHearts) {
      pushToast(`Balans yetarli emas (${formatSpacedNumber(priceHearts)} 🚬 kerak).`, 'error');
      setTab('hearts');
      return;
    }
    setBusyId(`theme-${themeId}`);
    try {
      const res = await api.purchaseTableTheme(themeId, true);
      onUserUpdated(res.user);
      setThemesData((prev) =>
        prev
          ? {
              ...prev,
              ownedThemeIds: res.ownedThemeIds,
              equippedThemeId: res.equippedThemeId,
            }
          : prev
      );
      soundFx.purchaseSuccess();
      pushToast(
        res.duplicate
          ? `«${name}» stoli tanlandi!`
          : `«${name}» stoli sotib olindi va o‘rnatildi!`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Stol fonini sotib olib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleEquipTheme = async (themeId: TableThemeId, name: string) => {
    if (busyId) return;
    setBusyId(`equip-${themeId}`);
    try {
      const res = await api.equipTableTheme(themeId);
      onUserUpdated(res.user);
      setThemesData((prev) => (prev ? { ...prev, equippedThemeId: res.equippedThemeId } : prev));
      soundFx.actionClick();
      pushToast(`«${name}» stoli tanlandi!`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Stol fonini almashtirib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="walnut-cabinet relative rounded-[24px] p-4 sm:p-6 space-y-4 overflow-hidden">
      {/* Subtle Top Brass Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 left-1/2 -translate-x-1/2 w-80 h-32 rounded-full bg-[#E2C58D]/12 blur-2xl"
      />

      {/* Close Button for Modal Context */}
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Yopish"
          className="brass-circle-btn absolute top-3.5 right-3.5 z-20 w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2C58D]"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>
      )}

      {/* Riveted Antique Brass Plaque Title */}
      <div className="relative z-10 flex flex-col items-center text-center gap-2 pt-0.5">
        <div className="brass-plaque inline-flex items-center gap-3 px-6 sm:px-8 py-1.5 rounded-md">
          <span className="w-1.5 h-1.5 rounded-full bg-[#5C4524]/80" aria-hidden="true" />
          <h2 className="font-display text-2xl sm:text-[28px] font-bold tracking-wide text-[var(--plaque-ink)] leading-none">
            Klub do‘koni
          </h2>
          <span className="w-1.5 h-1.5 rounded-full bg-[#5C4524]/80" aria-hidden="true" />
        </div>

        <p className="text-xs sm:text-[13px] text-[#EFE5CF]/90 max-w-md leading-relaxed">
          Sizda{' '}
          <strong className="font-mono-num text-[#E2C58D]">
            {formatSpacedNumber(user.hearts)}
          </strong>{' '}
          <span aria-hidden="true">🚬</span>
          {' · '}
          {tab === 'items'
            ? 'Narsalar ishlamaguncha sumkada turadi'
            : tab === 'themes'
              ? '🚬 evaziga yangi o‘yin stoli fonini oching'
              : 'Hisobingizga 🚬 to‘plamlarini qo‘shing'}
        </p>

        {/* Clean Walnut Tab Switcher */}
        <div
          role="tablist"
          aria-label="Do‘kon bo‘limlari"
          className="inline-flex items-center gap-0.5 sm:gap-1 p-1 rounded-xl bg-[#1A0E08]/85 border border-[#C7A66A]/30 mt-1 max-w-full"
        >
          <button
            role="tab"
            type="button"
            aria-selected={tab === 'items'}
            onClick={() => setTab('items')}
            className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap inline-flex items-center gap-1 sm:gap-1.5 ${
              tab === 'items'
                ? 'brass-plaque text-[var(--plaque-ink)]'
                : 'text-[#EFE5CF]/90 hover:text-[#FFFFFF]'
            }`}
          >
            <Package className="w-3.5 h-3.5 shrink-0" />
            Buyumlar
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === 'themes'}
            onClick={() => setTab('themes')}
            className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap inline-flex items-center gap-1 sm:gap-1.5 ${
              tab === 'themes'
                ? 'brass-plaque text-[var(--plaque-ink)]'
                : 'text-[#EFE5CF]/90 hover:text-[#FFFFFF]'
            }`}
          >
            <Palette className="w-3.5 h-3.5 shrink-0" />
            Stol fonlari
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={tab === 'hearts'}
            onClick={() => setTab('hearts')}
            className={`px-2.5 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap inline-flex items-center gap-1 sm:gap-1.5 ${
              tab === 'hearts'
                ? 'brass-plaque text-[var(--plaque-ink)]'
                : 'text-[#EFE5CF]/90 hover:text-[#FFFFFF]'
            }`}
          >
            <span aria-hidden="true">🚬</span>
            Balans (🚬)
          </button>
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="space-y-3 pt-1">
          <SkeletonBlock className="h-28 rounded-2xl bg-[#2B190E]/70" />
          <SkeletonBlock className="h-28 rounded-2xl bg-[#2B190E]/70" />
          <SkeletonBlock className="h-28 rounded-2xl bg-[#2B190E]/70" />
        </div>
      ) : tab === 'items' ? (
        <div key="tab-items" className="animate-tab-panel space-y-3 relative z-10">
          {products.length === 0 ? (
            <div className="parchment-card rounded-2xl p-6 text-center text-sm text-[#5C4524]">
              Hozircha do‘konda faol buyumlar mavjud emas.
            </div>
          ) : (
            products.map((product, index) => {
              const ownedQty =
                inventoryMap.get(product.id) ?? inventoryMap.get(product.slug) ?? 0;
              const isBusy = busyId === product.id;
              const canAfford = user.hearts >= product.priceHearts;
              const imgSrc = resolveProductImage(product.itemType);

              return (
                <article
                  key={product.id}
                  style={{ animationDelay: `${index * 60}ms` }}
                  className="group parchment-card animate-card-rise rounded-2xl p-3.5 sm:p-4 flex items-center gap-3.5 sm:gap-4 transition-transform duration-200 hover:-translate-y-0.5"
                >
                  {/* Item Illustration */}
                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden shrink-0 border border-[#8C6A32]/40 bg-[#EFE5CF] shadow-sm">
                    <img
                      src={imgSrc}
                      alt={product.name}
                      className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                  </div>

                  {/* Description + Stock + Price Action */}
                  <div className="flex-1 min-w-0 flex flex-col gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1C1712] leading-tight">
                        {product.name}
                      </h3>
                      <p className="text-xs sm:text-[13px] text-[#3B2E1E]/90 leading-snug mt-0.5">
                        {product.description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span
                        className={`text-xs font-medium ${
                          ownedQty > 0 ? 'text-[#14533A] font-semibold' : 'text-[var(--parchment-ink-muted)]'
                        }`}
                      >
                        {ownedQty > 0 ? `Sumkada: ${ownedQty} dona` : 'Hali yo‘q'}
                      </span>

                      <button
                        type="button"
                        disabled={Boolean(busyId)}
                        onClick={() => void handleBuyProduct(product)}
                        className={`crimson-pill-btn brass-sheen px-4 sm:px-5 py-2 rounded-xl text-sm font-mono-num font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all active:scale-95 disabled:opacity-55 ${
                          !canAfford ? 'opacity-80' : ''
                        }`}
                      >
                        <span>
                          {isBusy ? 'Kuting...' : formatSpacedNumber(product.priceHearts)}
                        </span>
                        {!isBusy && <span aria-hidden="true">🚬</span>}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      ) : tab === 'themes' ? (
        <div key="tab-themes" className="animate-tab-panel space-y-3 relative z-10">
          {!themesData || themesData.themes.length === 0 ? (
            <div className="parchment-card rounded-2xl p-6 text-center text-sm text-[#5C4524]">
              Stol fonlari topilmadi.
            </div>
          ) : (
            themesData.themes.map((theme, index) => {
              const owned = theme.priceHearts === 0 || themesData.ownedThemeIds.includes(theme.id);
              const equipped = (themesData.equippedThemeId || user.equippedTableTheme || 'classic-emerald') === theme.id;
              const isBusy = busyId === `theme-${theme.id}` || busyId === `equip-${theme.id}`;
              const canAfford = user.hearts >= theme.priceHearts;

              return (
                <article
                  key={theme.id}
                  style={{ animationDelay: `${index * 60}ms` }}
                  className={`group parchment-card animate-card-rise rounded-2xl p-3.5 sm:p-4 flex items-center gap-3.5 sm:gap-4 transition-transform duration-200 hover:-translate-y-0.5 ${
                    equipped ? 'ring-2 ring-[#C7A66A]' : ''
                  }`}
                >
                  {/* Live Mini-Felt Preview Swatch */}
                  <div
                    className={`relative w-20 h-16 sm:w-24 sm:h-[74px] rounded-xl shrink-0 border-2 shadow-inner overflow-hidden ${theme.cssClass}`}
                    style={{
                      background: theme.previewGradient,
                      borderColor: theme.borderColor,
                    }}
                  >
                    <div
                      aria-hidden="true"
                      className="animate-felt-ambient absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(255,232,175,0.22)_0%,transparent_65%)]"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 left-1.5 w-1 h-1 rounded-full bg-[#F5E4BE]/70"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 w-1 h-1 rounded-full bg-[#F5E4BE]/70"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 left-1.5 w-1 h-1 rounded-full bg-[#F5E4BE]/70"
                    />
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 right-1.5 w-1 h-1 rounded-full bg-[#F5E4BE]/70"
                    />
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span
                        className="animate-mini-card-float w-6 h-8 rounded-[3px] bg-[#F5ECD7] border border-[#8C6A32]/60 shadow"
                        aria-hidden="true"
                      />
                    </div>
                  </div>

                  {/* Theme Name, Description, Status & Action */}
                  <div className="flex-1 min-w-0 flex flex-col gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-lg sm:text-2xl font-bold text-[#1C1712] leading-tight truncate">
                        {theme.name}
                      </h3>
                      <p className="text-xs sm:text-[13px] text-[#3B2E1E]/90 leading-snug mt-0.5 line-clamp-2">
                        {theme.description}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <span
                        className={`text-xs font-medium ${
                          equipped
                            ? 'text-[#1D6B4C] font-bold'
                            : owned
                              ? 'text-[#4B371B] font-semibold'
                              : 'text-[var(--parchment-ink-muted)]'
                        }`}
                      >
                        {equipped
                          ? 'Hozir o‘rnatilgan'
                          : owned
                            ? 'Ochilgan'
                            : theme.priceHearts === 0
                              ? 'Bepul'
                              : '🚬 bilan ochiladi'}
                      </span>

                      {equipped ? (
                        <span className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-[#1D6B4C] text-[#F4EFE3] text-xs font-bold whitespace-nowrap shrink-0">
                          <Check className="w-3.5 h-3.5" />
                          Tanlangan
                        </span>
                      ) : owned ? (
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() => void handleEquipTheme(theme.id, theme.name)}
                          className="brass-btn brass-sheen px-4 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition-all active:scale-95 disabled:opacity-55"
                        >
                          {isBusy ? 'Kuting...' : 'Tanlash'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(busyId)}
                          onClick={() => void handleBuyTheme(theme.id, theme.priceHearts, theme.name)}
                          className={`crimson-pill-btn brass-sheen px-3.5 sm:px-5 py-1.5 rounded-xl text-xs sm:text-sm font-mono-num font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all active:scale-95 disabled:opacity-55 ${
                            !canAfford ? 'opacity-80' : ''
                          }`}
                        >
                          <span>{isBusy ? 'Kuting...' : formatSpacedNumber(theme.priceHearts)}</span>
                          {!isBusy && <span aria-hidden="true">🚬</span>}
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      ) : (
        <div key="tab-hearts" className="animate-tab-panel space-y-3 relative z-10">
          {/* Ready-to-send Admin DM Confirmation Card */}
          {pendingAdminDm && (
            <div className="parchment-card animate-card-rise rounded-2xl p-3.5 sm:p-4 border border-[#8C6A32]/55 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="font-display text-base font-bold text-[#1C1712]">
                    Adminga yuborish uchun tayyor xabar
                  </h3>
                  <p className="text-[11px] text-[#5C4524]">
                    {pendingAdminDm.pkgTitle} · +{formatSpacedNumber(pendingAdminDm.heartsAmount)} 🚬 ·{' '}
                    <span className="font-mono-num font-semibold">
                      {formatSpacedNumber(pendingAdminDm.uzsPrice)} so‘m
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingAdminDm(null)}
                  aria-label="Yopish"
                  className="p-1 rounded-lg text-[#5C4524] hover:bg-[#3B2E1E]/10 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="rounded-xl bg-[#EFE5CF] border border-[#8C6A32]/35 p-2.5 text-xs text-[#2B2014] leading-relaxed select-all">
                {pendingAdminDm.message}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {pendingAdminDm.dmUrl ? (
                  <a
                    href={pendingAdminDm.dmUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (pendingAdminDm.dmUrl && tryOpenTelegramLink(pendingAdminDm.dmUrl)) {
                        e.preventDefault();
                      }
                    }}
                    className="crimson-pill-btn brass-sheen px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-95"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Adminga Telegramda yozish
                    {pendingAdminDm.adminUsername ? ` (@${pendingAdminDm.adminUsername})` : ''}
                    <ExternalLink className="w-3 h-3 opacity-85" />
                  </a>
                ) : (
                  <p className="text-[11px] font-medium text-[#8C2424]">
                    Admin Telegram username hali belgilanmagan (Admin panel → Sozlamalar).
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void handleCopyAdminMessage(pendingAdminDm.message)}
                  className="px-3 py-2 rounded-xl border border-[#7C5B2B]/55 bg-[#EFE5CF] text-[#3B2E1E] hover:bg-[#E4D3AF] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors active:scale-95"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Xabarni nusxalash
                </button>
              </div>
            </div>
          )}

          {/* Optional Note for Manual Order */}
          <div className="rounded-xl bg-[#1A0E08]/75 border border-[#C7A66A]/25 p-3">
            <label
              htmlFor="heart-order-note"
              className="block text-[11px] font-medium text-[#E2C58D] mb-1.5"
            >
              Buyurtma izohi (ixtiyoriy — Telegram username yoki chek raqami)
            </label>
            <input
              id="heart-order-note"
              type="text"
              maxLength={180}
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              placeholder="Masalan: @username · karta oxirgi 4 raqami"
              className="w-full px-3 py-2 rounded-lg bg-[#0B100E]/90 border border-[#C7A66A]/35 text-xs text-[#E9E0CE] placeholder:text-[var(--text-placeholder)] focus:outline-none focus:border-[#E2C58D]"
            />
          </div>

          {heartPackages.length === 0 ? (
            <div className="parchment-card rounded-2xl p-6 text-center text-sm text-[#5C4524]">
              Hozircha 🚬 to‘plamlari mavjud emas.
            </div>
          ) : (
            heartPackages.map((pkg, index) => {
              const isStarsBusy = busyId === `stars-${pkg.id}`;
              const isManualBusy = busyId === `manual-${pkg.id}`;
              return (
                <article
                  key={pkg.id}
                  style={{ animationDelay: `${index * 60}ms` }}
                  className="group parchment-card animate-card-rise rounded-2xl p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3.5 transition-transform duration-200 hover:-translate-y-0.5"
                >
                  <div className="flex items-center gap-3.5 flex-1 min-w-0">
                    <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-xl overflow-hidden shrink-0 border border-[#8C6A32]/40 bg-[#EFE5CF] shadow-sm">
                      <img
                        src={HEART_PACKAGE_IMAGE}
                        alt={pkg.title}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        loading="lazy"
                      />
                    </div>

                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1C1712] leading-tight">
                          +{formatSpacedNumber(pkg.heartsAmount)} 🚬
                        </h3>
                        {pkg.bonusLabel && (
                          <span className="text-[11px] font-bold text-[#8C2424]">
                            {pkg.bonusLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#3B2E1E]/85 mt-0.5">
                        {pkg.title} ·{' '}
                        <span className="font-mono-num font-semibold">
                          {formatSpacedNumber(pkg.uzsPrice)} so‘m
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 sm:flex-col sm:items-stretch sm:min-w-[146px]">
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void handleBuyHeartsStars(pkg)}
                      className="flex-1 crimson-pill-btn brass-sheen px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all active:scale-95 disabled:opacity-55"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {isStarsBusy ? 'Yuklanmoqda...' : `${formatSpacedNumber(pkg.starsPrice)} Stars`}
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void handleManualHeartOrder(pkg)}
                      className="flex-1 px-3.5 py-1.5 rounded-xl border border-[#7C5B2B]/55 bg-[#EFE5CF] text-[#3B2E1E] hover:bg-[#E4D3AF] text-xs font-semibold whitespace-nowrap transition-colors active:scale-95 disabled:opacity-55"
                    >
                      {isManualBusy ? 'Yuborilmoqda...' : 'Admin orqali'}
                    </button>
                  </div>
                </article>
              );
            })
          )}

          {/* Recent Heart Orders */}
          {heartOrders.length > 0 && (
            <div className="rounded-xl bg-[#1A0E08]/75 border border-[#C7A66A]/25 p-3.5 space-y-2">
              <h3 className="text-xs font-semibold text-[#E2C58D]">Oxirgi to‘ldirish buyurtmalari</h3>
              <div className="divide-y divide-[#C7A66A]/15 max-h-44 overflow-y-auto noir-scrollbar">
                {heartOrders.map((ord) => (
                  <div key={ord.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="text-[#EFE5CF] font-medium truncate">
                        {ord.packageTitle} (+{formatSpacedNumber(ord.heartsAmount)} 🚬)
                      </p>
                      <p className="text-[10px] text-[#B9A47B]">
                        {new Date(ord.createdAt).toLocaleString('uz-UZ')}
                        {ord.adminNote ? ` · ${ord.adminNote}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0">
                      <OrderStatusLabel status={ord.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Purchase History (shown in full ShopView tab) */}
      {showPurchaseHistory && purchases.length > 0 && tab === 'items' && (
        <div className="relative z-10 rounded-xl bg-[#1A0E08]/75 border border-[#C7A66A]/25 p-3.5 space-y-2">
          <h3 className="text-xs font-semibold text-[#E2C58D]">Xaridlar tarixi</h3>
          <div className="divide-y divide-[#C7A66A]/15 max-h-48 overflow-y-auto noir-scrollbar">
            {purchases.map((p) => (
              <div key={p.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="text-[#EFE5CF] font-medium truncate">
                    {p.productName} ×{p.quantity}
                  </p>
                  <p className="text-[10px] text-[#B9A47B]">
                    {new Date(p.createdAt).toLocaleString('uz-UZ')}
                  </p>
                </div>
                <span className="font-mono-num font-semibold text-[#FCA5A5] shrink-0">
                  -{formatSpacedNumber(p.totalPrice)} 🚬
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function ShopView({
  user,
  onUserUpdated,
}: {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
}) {
  return (
    <main className="animate-page-enter max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
      <KlubDokoniPanel
        user={user}
        onUserUpdated={onUserUpdated}
        initialTab="items"
        showPurchaseHistory
      />
    </main>
  );
}
