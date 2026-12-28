import type { TableThemeDefinition, TableThemeId } from './types';

export const DEFAULT_TABLE_THEME_ID: TableThemeId = 'classic-emerald';

export const TABLE_THEMES: TableThemeDefinition[] = [
  {
    id: 'classic-emerald',
    name: 'Klassik Zumrad',
    description: 'An’anaviy yashil movut stol — qulay va ko‘zni charchatmaydigan klassik ko‘rinish.',
    priceHearts: 0,
    cssClass: 'felt-theme-classic-emerald',
    accentColor: '#C7A66A',
    previewGradient: 'radial-gradient(circle at 50% 40%, #246044 0%, #143023 62%, #0a1711 100%)',
    borderColor: '#C7A66A',
  },
  {
    id: 'crimson-velvet',
    name: 'Bordo Baxmal',
    description: 'To‘q yoqut baxmal stol — Don va qirollik ziyofatlariga mos hashamatli muhit.',
    priceHearts: 450,
    cssClass: 'felt-theme-crimson-velvet',
    accentColor: '#E2C58D',
    previewGradient: 'radial-gradient(circle at 50% 40%, #6d1f28 0%, #3d1117 62%, #1d080c 100%)',
    borderColor: '#D6A462',
  },
  {
    id: 'royal-sapphire',
    name: 'Qirollik Sapfiri',
    description: 'Tun osmonidek moviy sapfir stol — sovuqqon strateglar va tergovchilar tanlovi.',
    priceHearts: 550,
    cssClass: 'felt-theme-royal-sapphire',
    accentColor: '#E2C58D',
    previewGradient: 'radial-gradient(circle at 50% 40%, #1f416c 0%, #112541 62%, #091321 100%)',
    borderColor: '#B8C4D9',
  },
  {
    id: 'obsidian-gold',
    name: 'Obsidian va Oltin',
    description: 'Qora marmar-baxmal yuzaga tushgan oltin shu’la — Qora Shahar afsonalari uchun.',
    priceHearts: 750,
    cssClass: 'felt-theme-obsidian-gold',
    accentColor: '#F0D394',
    previewGradient: 'radial-gradient(circle at 50% 38%, #353024 0%, #1c1914 60%, #0b0a08 100%)',
    borderColor: '#E2C58D',
  },
  {
    id: 'mahogany-club',
    name: 'Qirollik Klub',
    description: 'Issiq konyak va qahrabo rangli eksklyuziv klub stoli — oltin chiroq ostidagi o‘yin.',
    priceHearts: 900,
    cssClass: 'felt-theme-mahogany-club',
    accentColor: '#F3D69A',
    previewGradient: 'radial-gradient(circle at 50% 38%, #6c4022 0%, #3d2212 60%, #1c0f08 100%)',
    borderColor: '#E8B86A',
  },
];

const THEME_MAP = new Map<TableThemeId, TableThemeDefinition>(
  TABLE_THEMES.map((t) => [t.id, t])
);

export function isValidTableThemeId(raw: unknown): raw is TableThemeId {
  return typeof raw === 'string' && THEME_MAP.has(raw as TableThemeId);
}

export function getTableTheme(themeId?: string | null): TableThemeDefinition {
  if (themeId && THEME_MAP.has(themeId as TableThemeId)) {
    return THEME_MAP.get(themeId as TableThemeId)!;
  }
  return TABLE_THEMES[0];
}
