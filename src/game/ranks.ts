export interface RankTier {
  id: string;
  title: string;
  minRating: number;
}

export const RANK_LADDER: RankTier[] = [
  { id: 'yangi_kelgan', title: 'Yangi kelgan', minRating: 0 },
  { id: 'kuzatuvchi', title: 'Kuzatuvchi', minRating: 500 },
  { id: 'oz_odamimiz', title: 'O‘z odamimiz', minRating: 1000 },
  { id: 'ong_qol', title: 'O‘ng qo‘l', minRating: 2000 },
  { id: 'kulrang_kardinal', title: 'Kulrang kardinal', minRating: 5000 },
  { id: 'konsilyeri', title: 'Konsilyeri', minRating: 9000 },
  { id: 'shahar_afsonasi', title: 'Shahar afsonasi', minRating: 15000 },
];

export interface RankProgress {
  rating: number;
  currentRank: RankTier;
  nextRank: RankTier | null;
  minThreshold: number;
  nextThreshold: number;
  pointsRemaining: number;
  progressPercent: number;
}

export function calculateRankProgress(rawRating: number): RankProgress {
  const rating = Number.isFinite(rawRating) ? Math.max(0, Math.round(rawRating)) : 0;
  let currentIndex = 0;
  for (let i = 0; i < RANK_LADDER.length; i++) {
    if (rating >= RANK_LADDER[i].minRating) {
      currentIndex = i;
    }
  }
  const currentRank = RANK_LADDER[currentIndex];
  const nextRank = RANK_LADDER[currentIndex + 1] ?? null;

  if (!nextRank) {
    return {
      rating,
      currentRank,
      nextRank: null,
      minThreshold: currentRank.minRating,
      nextThreshold: currentRank.minRating,
      pointsRemaining: 0,
      progressPercent: 100,
    };
  }

  const nextThreshold = nextRank.minRating;
  const pointsRemaining = Math.max(0, nextThreshold - rating);
  const ratio = nextThreshold > 0 ? rating / nextThreshold : 0;
  const progressPercent = Math.max(0, Math.min(100, Math.round(ratio * 100)));

  return {
    rating,
    currentRank,
    nextRank,
    minThreshold: currentRank.minRating,
    nextThreshold,
    pointsRemaining,
    progressPercent,
  };
}
