/**
 * Pure helpers for the product-detail recommendation sections.
 *
 * The database stores dimensions in several shapes:
 *  - InventoryItem.size strings: "200 sm x 300 sm", "3x4", "2.5x3.5", ...
 *  - InventoryItem.widthMm / lengthMm (millimetres)
 *  - RollInventory.widthCm (roll width in centimetres)
 *
 * Every helper here normalises to centimetres so the same product family is
 * always compared with one unit.
 */

export type DimensionPair = { widthCm: number; lengthCm: number };

export type ProductDimensionInfo = {
  kind: 'ROLL' | 'READY';
  /** Normalised width x length pairs (width is always the smaller value). */
  pairs: DimensionPair[];
  /** Signature keys usable for set comparisons, e.g. "200x300". */
  keys: string[];
  /** Roll widths for metraj products (empty for ready products). */
  widthsCm: number[];
};

const toPositive = (value: unknown): number | null => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return Math.round(numeric);
};

const normalizePair = (a: number, b: number): DimensionPair => ({
  widthCm: Math.round(Math.min(a, b)),
  lengthCm: Math.round(Math.max(a, b)),
});

export const pairKey = (pair: DimensionPair): string =>
  `${pair.widthCm}x${pair.lengthCm}`;

/**
 * Parses a free-form size string ("200 sm x 300 sm", "3x4", "2.5 × 3.5")
 * into a normalised centimetre pair.
 */
export function parseSizeString(
  raw: string | null | undefined,
): DimensionPair | null {
  const source = String(raw ?? '')
    .toLowerCase()
    .replace(/,/g, '.');
  const matches = source.match(/\d+(?:\.\d+)?/g);
  if (!matches || matches.length < 2) return null;

  const numbers = matches
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (numbers.length < 2) return null;

  const [first, second] = numbers;
  const hasCmUnit =
    source.includes('sm') ||
    source.includes('cm') ||
    source.includes('см') ||
    source.includes('mm') ||
    source.includes('мм');
  // Values above 20 are centimetres in this catalogue; small values are
  // metres ("3x4" -> 300x400 cm). A "400x550" style value is already cm.
  const useCm = hasCmUnit || first > 20 || second > 20;

  const a = useCm ? first : first * 100;
  const b = useCm ? second : second * 100;
  return normalizePair(a, b);
}

type InventoryLike = {
  size?: string | null;
  widthMm?: number | null;
  lengthMm?: number | null;
  inventoryStatus?: string | null;
};

type RollLike = {
  widthCm?: number | null;
  currentLengthCm?: number | null;
  reservedLengthCm?: number | null;
};

type CarpetLike = {
  type?: string | null;
  productType?: string | null;
  size?: string | null;
  inventoryItems?: InventoryLike[] | null;
  rollInventories?: RollLike[] | null;
};

export function isRollLike(carpet: CarpetLike): boolean {
  return (
    carpet.type === 'ROLL' ||
    carpet.type === 'RETURN_ROLL' ||
    carpet.productType === 'METRAJ' ||
    (carpet.rollInventories?.length ?? 0) > 0
  );
}

/**
 * Extracts every real dimension of a product, normalised to centimetres.
 */
export function getProductDimensions(
  carpet: CarpetLike,
): ProductDimensionInfo {
  const kind: 'ROLL' | 'READY' = isRollLike(carpet) ? 'ROLL' : 'READY';
  const pairs: DimensionPair[] = [];

  const pushPair = (pair: DimensionPair | null) => {
    if (!pair) return;
    if (!pairs.some((existing) => pairKey(existing) === pairKey(pair))) {
      pairs.push(pair);
    }
  };

  if (kind === 'ROLL') {
    const rollPairs: DimensionPair[] = [];
    for (const roll of carpet.rollInventories ?? []) {
      const width = toPositive(roll.widthCm);
      if (!width) continue;
      // A roll is at least 1 m long; the width is the meaningful dimension.
      rollPairs.push(normalizePair(width, Math.max(width, 100)));
    }
    rollPairs
      .sort((a, b) => b.widthCm - a.widthCm)
      .forEach((pair) => pushPair(pair));
  }

  for (const item of carpet.inventoryItems ?? []) {
    const widthMm = toPositive(item.widthMm);
    const lengthMm = toPositive(item.lengthMm);
    if (widthMm && lengthMm) {
      pushPair(normalizePair(widthMm / 10, lengthMm / 10));
      continue;
    }
    pushPair(parseSizeString(item.size ?? undefined));
  }

  pushPair(parseSizeString(carpet.size ?? undefined));

  const widthsCm = Array.from(
    new Set(
      (carpet.rollInventories ?? [])
        .map((roll) => toPositive(roll.widthCm))
        .filter((width): width is number => Boolean(width)),
    ),
  ).sort((a, b) => a - b);

  return {
    kind,
    pairs,
    keys: pairs.map(pairKey),
    widthsCm,
  };
}

/**
 * Target roll widths (cm) for the metraj-widths section, derived from the
 * opened product: every side that does not exceed 4 m becomes a target.
 *   4x6 -> [400], 2x3 -> [200, 300], 3x4 -> [300, 400]
 * Roll products keep the fixed 3 m / 4 m groups (they have no piece size).
 * An empty array means no groups at all.
 */
export function resolveMetrajTargets(dims: ProductDimensionInfo): number[] {
  if (dims.kind !== 'READY') return [300, 400];
  const primary = dims.pairs[0];
  if (!primary) return [];
  const sides = [primary.widthCm, primary.lengthCm].filter(
    (value) => value >= 60 && value <= 400,
  );
  return Array.from(new Set(sides)).slice(0, 2);
}

/** Items shown across the section: 4 in total (4 for a single group, 2+2 for two). */
export function metrajItemsPerGroup(targetCount: number): number {
  return targetCount === 1 ? 4 : 2;
}

export function sharesDimension(
  a: ProductDimensionInfo,
  b: ProductDimensionInfo,
): boolean {
  if (a.kind !== b.kind) return false;
  const keys = new Set(a.keys);
  return b.keys.some((key) => keys.has(key));
}

/**
 * Stable visual identity used to avoid showing the same design twice.
 */
export function visualKey(carpet: {
  id: string;
  name?: string | null;
  designCode?: string | null;
  images?: string[] | null;
}): string {
  const code = String(carpet.designCode ?? '').trim().toLowerCase();
  const name = String(carpet.name ?? '').trim().toLowerCase();
  const image = String(carpet.images?.[0] ?? '').trim().toLowerCase();
  return code ? `${name}|${code}` : image ? `${name}|${image}` : carpet.id;
}

/** Fisher-Yates shuffle on a copy of the input. */
export function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(Math.random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/**
 * Picks up to `limit` items, preferring distinct visual identities, then
 * filling the remainder with any still-unused item ids.
 */
export function pickDistinct<T extends { id: string }>(
  items: T[],
  limit: number,
  keyOf: (item: T) => string = (item) => item.id,
): T[] {
  if (limit <= 0) return [];
  const picked: T[] = [];
  const usedIds = new Set<string>();
  const usedKeys = new Set<string>();

  for (const item of items) {
    if (picked.length >= limit) break;
    if (usedIds.has(item.id)) continue;
    const key = keyOf(item);
    if (usedKeys.has(key)) continue;
    usedKeys.add(key);
    usedIds.add(item.id);
    picked.push(item);
  }

  if (picked.length < limit) {
    for (const item of items) {
      if (picked.length >= limit) break;
      if (usedIds.has(item.id)) continue;
      usedIds.add(item.id);
      picked.push(item);
    }
  }

  return picked;
}

/**
 * Chooses the closest available width to `target`, never returning 0.
 * Ties prefer the wider roll (more useful for cutting).
 */
export function closestWidth(
  target: number,
  available: number[],
  exclude: number[] = [],
): number | null {
  const candidates = available
    .filter((width) => width > 0 && !exclude.includes(width))
    .sort((a, b) => a - b);
  if (candidates.length === 0) return null;

  let best = candidates[0];
  let bestDistance = Math.abs(best - target);
  for (const width of candidates) {
    const distance = Math.abs(width - target);
    if (distance < bestDistance || (distance === bestDistance && width > best)) {
      best = width;
      bestDistance = distance;
    }
  }
  return best;
}
