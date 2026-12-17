import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/* ------------------------------------------------------------------ *
 * Text normalisation
 * ------------------------------------------------------------------ */

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'j',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'x',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'sh',
  ъ: '',
  ы: 'i',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
  ў: 'o',
  қ: 'q',
  ғ: 'g',
  ҳ: 'h',
  і: 'i',
  ї: 'i',
  є: 'e',
  ґ: 'g',
};

/** Uzbek Cyrillic → Latin, so `акрил` and `akril` produce the same key. */
export function transliterateCyrillic(input: string): string {
  if (!input) return '';
  let out = '';
  for (const char of input) {
    out += CYRILLIC_TO_LATIN[char] ?? char;
  }
  return out;
}

/**
 * Canonical search form: lowercase, Cyrillic transliterated, o'/g' apostrophes
 * dropped, punctuation turned into spaces, whitespace collapsed.
 *
 * `u` (unicode) footer matters: product names contain `oʻ`, `gʻ`, `’` and en/em
 * dashes, all of which must collapse to plain ASCII before comparison.
 */
export function normalizeSearchText(input: string): string {
  if (!input) return '';
  let value = input.normalize('NFKC').toLowerCase();
  value = transliterateCyrillic(value);
  return value
    .replace(/[ʻʼ‘’`´']/g, '')
    .replace(/[–—−]/g, '-')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ------------------------------------------------------------------ *
 * Synonyms
 * ------------------------------------------------------------------ */

/**
 * Material groups. The first item is the canonical form used in the database,
 * the rest are the spellings customers actually type (Latin, Cyrillic and
 * common misspellings). Verified against the real `carpets.material` values:
 *   "Akril", "Paxta", "Paxta + akril", "100% Polyester",
 *   "100% Polypropylene BCF", "50% Acrylic, 50% micro-polyester", "Ipak + akril".
 */
export const MATERIAL_GROUPS: readonly (readonly string[])[] = [
  ['akril', 'akril', 'acril', 'acrylic', 'acryl', 'akrilik', 'akrilic', 'akriyl', 'akriloviy', 'акрил', 'акрилик', 'акриловый'],
  ['paxta', 'paxta', 'pahta', 'pakhta', 'cotton', 'koton', 'cottton', 'хлопок', 'хлопковый', 'пахта', 'xlopok', 'hlopok'],
  ['polyester', 'polyester', 'polister', 'poliester', 'poliestr', 'polistir', 'polyestr', 'micro-polyester', 'micropolyester', 'micro-polister', 'micropolister', 'полиэстер', 'полиэфир'],
  ['polypropylene', 'polypropylene', 'polipropilen', 'polipropilin', 'polipropelin', 'polipropyline', 'polypropilen', 'propilen', 'pp', 'полипропилен', 'полипропиленовый'],
  ['ipak', 'ipak', 'ipek', 'silk', 'shoyi', 'shelk', 'shilk', 'шёлк', 'шелк', 'шёлковый'],
  ['jun', 'jun', 'wool', 'yun', 'шерсть', 'шерстяной'],
  ['viscose', 'viscose', 'viskoz', 'viskoza', 'вискоза'],
  ['jute', 'jute', 'jut', 'джут'],
  ['bambuk', 'bambuk', 'bamboo', 'бамбук'],
  ['heat-set', 'heat-set', 'heatset', 'heat set', 'хетсет', 'хайсет'],
  ['soft', 'soft', 'yumshoq', 'мягкий'],
];

/**
 * Non-material query aliases: origin, style, category and shape words the
 * catalogue uses ("Iran Soft" collection, "Neo Clasica" category, ...).
 */
export const NAME_ALIAS_GROUPS: readonly (readonly string[])[] = [
  ['iran', 'iran', 'eron', 'иран', 'ирон', 'iran-soft'],
  ['turkiya', 'turkiya', 'turk', 'turkish', 'turkey', 'турция', 'турецкий'],
  ['belgiya', 'belgiya', 'belgium', 'бельгия'],
  ['classic', 'classic', 'klassik', 'klassika', 'классика', 'классический'],
  ['modern', 'modern', 'zamonaviy', 'moderncha', 'современный'],
  ['minimal', 'minimal', 'minimalist', 'минимал'],
  ['oriental', 'oriental', 'sharq', 'восточный', 'восток'],
  ['premium', 'premium', 'lyuks', 'luxury', 'vip', 'люкс', 'премиум'],
  ['joynamoz', 'joynamoz', 'prayer', 'namoz', 'намазлык', 'коврик для намаза'],
  ['oval', 'oval', 'dumaloq', 'doira', 'круглый', 'овальный'],
];

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j += 1) prev[j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

export { levenshtein as getLevenshteinDistance };

export type SynonymExpansion = {
  /** Terms used to match name / code / category / description. */
  nameTerms: string[];
  /** Terms used to match the material column. */
  materialTerms: string[];
  matchedGroups: string[];
};

/**
 * Expands the user's query into the vocabulary the database actually stores.
 * `акрил` → `akril` → every acrylic spelling, `хлопок` → `paxta` → `cotton`.
 */
export function expandSynonyms(normalizedQuery: string): SynonymExpansion {
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  const nameTerms = new Set<string>([normalizedQuery, ...tokens]);
  const materialTerms = new Set<string>();
  const matchedGroups: string[] = [];

  for (const token of tokens) {
    for (const group of MATERIAL_GROUPS) {
      const hit = group.some((word) => {
        const norm = normalizeSearchText(word);
        return norm === token || (token.length >= 4 && norm.startsWith(token));
      });
      if (!hit) continue;
      if (!matchedGroups.includes(group[0])) matchedGroups.push(group[0]);
      for (const word of group) {
        const norm = normalizeSearchText(word);
        if (norm) materialTerms.add(norm);
      }
    }
  }

  // Alias tokens are replaced by the catalogue vocabulary: "eron" → "iran"
  // (collection "Iran Soft"), "хлопок" → "paxta". Keeping the typed token would
  // also match every description that mentions it (all of them say "Eron
  // texnologiyasi"), which would turn a specific search into "everything".
  const matchedAliasTokens = new Set<string>();
  for (const token of tokens) {
    for (const group of NAME_ALIAS_GROUPS) {
      const hit = group.some((word) => normalizeSearchText(word) === token);
      if (!hit) continue;
      matchedAliasTokens.add(token);
      for (const word of group) {
        const norm = normalizeSearchText(word);
        if (norm) nameTerms.add(norm);
      }
    }
  }

  // Alias tokens (\"eron\" → \"iran\") are replaced by the catalogue spelling;
  // material tokens are expanded only into `materialTerms` so the original
  // word still matches product names such as \"Iran Soft\" or \"Extra-soft\".
  for (const token of matchedAliasTokens) {
    const isCanonical = NAME_ALIAS_GROUPS.some(
      (group) => normalizeSearchText(group[0]) === token,
    );
    if (!isCanonical) nameTerms.delete(token);
  }

  return {
    nameTerms: [...nameTerms].filter(Boolean),
    materialTerms: [...materialTerms].filter(Boolean),
    matchedGroups,
  };
}

/* ------------------------------------------------------------------ *
 * Dimension parsing
 * ------------------------------------------------------------------ */

export interface ParsedDimension {
  widthCm: number;
  lengthCm: number;
  widthMeters: number;
  lengthMeters: number;
  displayMeters: string;
  displayCm: string;
}

const MAX_DIMENSION_CM = 6000;
const MIN_DIMENSION_CM = 20;
/** `inventory_items` stores `widthMm` / `lengthMm` in millimetres. */
const MM_PER_CM = 10;
const MM_TOLERANCE = 10; // ±1 cm

function dimensionTokenToCm(raw: string): number | null {
  const token = raw.trim().toLowerCase().replace(/\s+/g, '');
  const match = token.match(/^(\d+(?:[.,]\d+)?)(mm|cm|sm|m)?$/);
  if (!match) return null;
  const hasDecimal = /[.,]/.test(match[1]);
  const value = Number(match[1].replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = match[2];
  if (unit === 'mm') return Math.round(value / 10);
  if (unit === 'cm' || unit === 'sm') return Math.round(value);
  if (unit === 'm') return Math.round(value * 100);
  // No unit: decimal values are always metres (2.33 → 233 cm), plain numbers
  // up to 15 are metres (2 → 200 cm), everything else is already centimetres.
  if (hasDecimal) return Math.round(value * 100);
  if (value <= 15) return Math.round(value * 100);
  return Math.round(value);
}

function formatMeters(cm: number): string {
  const meters = cm / 100;
  return Number.isInteger(meters) ? String(meters) : meters.toFixed(2).replace('.', ',');
}

/**
 * Parses every dimension spelling customers use:
 *   "2 3", "2x3", "2 x 3", "2,3", "200x300", "200 300",
 *   "2 metr 3 metr", "2,5x3,5", "2.33x3", "2,33 3", "233x300", "200 sm x 300 sm"
 *
 * Returns `null` when the string is not a pure dimension expression (then it is
 * treated as text search) and `lengthCm = 0` for a single-value query such as
 * "2 metr" (width-only roll search).
 */
export function parseDimensionQuery(raw: string): ParsedDimension | null {
  if (!raw) return null;
  let text = raw.normalize('NFKC').toLowerCase().trim();
  text = transliterateCyrillic(text);
  // "×", "*" and the Uzbek "2 ga 3" / "2 by 3" forms mean multiplication.
  text = text
    .replace(/[×*]/g, 'x')
    .replace(/\bga\b/g, 'x')
    .replace(/\bby\b/g, 'x')
    .replace(/(?<=\d)\s*(?:metrlik|metrli|metrlar|metr|metre|meter|m|метров|метра|м)\b/g, ' ')
    .replace(/(?<=\d)\s*(?:sm|cm|mm|см)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text || !/\d/.test(text)) return null;

  let first: string | null = null;
  let second: string | null = null;

  const pairByX = text.match(/^(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)$/);
  const pairBySpace = text.match(/^(\d+(?:[.,]\d+)?)\s+(\d+(?:[.,]\d+)?)$/);
  // "3,4.8" / "3,4,8" - a comma separates the two sides when the second one
  // itself contains a decimal separator.
  const pairByCommaX = text.match(/^(\d+)[.,](\d+[.,]\d+)$/);
  const pairByComma = text.match(/^(\d+)[.,](\d+)$/);
  const single = text.match(/^(\d+(?:[.,]\d+)?)$/);

  if (pairByX) {
    first = pairByX[1];
    second = pairByX[2];
  } else if (pairBySpace) {
    first = pairBySpace[1];
    second = pairBySpace[2];
  } else if (pairByCommaX) {
    first = pairByCommaX[1];
    second = pairByCommaX[2];
  } else if (pairByComma) {
    // "2,3" is the 2×3 search, while "2,33" / "2.33" is the 2.33 m width.
    if (pairByComma[1].length === 1 && pairByComma[2].length === 1) {
      first = pairByComma[1];
      second = pairByComma[2];
    } else if (text.includes(',')) {
      first = text;
    }
  } else if (single) {
    first = single[1];
  }

  if (!first) return null;

  const a = dimensionTokenToCm(first);
  if (a === null || a < MIN_DIMENSION_CM || a > MAX_DIMENSION_CM) return null;

  let b = 0;
  if (second) {
    const parsedB = dimensionTokenToCm(second);
    if (parsedB === null || parsedB < MIN_DIMENSION_CM || parsedB > MAX_DIMENSION_CM) {
      return null;
    }
    b = parsedB;
  }

  // Width is always the first number, length the second:
  // 3x4.8 = 3 m width × 4.8 m length. Never swap them.
  const widthCm = a;
  const lengthCm = b;

  return {
    widthCm,
    lengthCm,
    widthMeters: Number((widthCm / 100).toFixed(2)),
    lengthMeters: Number((lengthCm / 100).toFixed(2)),
    displayMeters: b
      ? `${formatMeters(widthCm)} × ${formatMeters(lengthCm)} metr`
      : `${formatMeters(widthCm)} metr`,
    displayCm: b ? `${widthCm} × ${lengthCm} sm` : `${widthCm} sm`,
  };
}

/** Parses the values produced by `/carpets/filter/sizes` ("200 sm x 300 sm"). */
export function parseSizeFilter(raw: string): ParsedDimension | null {
  return parseDimensionQuery(raw);
}

/* ------------------------------------------------------------------ *
 * Service
 * ------------------------------------------------------------------ */

export interface UniversalSearchParams {
  search: string;
  page?: number;
  limit?: number;
  kind?: string;
  categoryId?: string;
  material?: string;
  minPrice?: number;
  maxPrice?: number;
  size?: string;
  sortBy?: string;
}

export type SearchGroupKey = 'READY_EXACT' | 'ROLL_WIDTH_W' | 'ROLL_WIDTH_L';

export interface SearchGroupMeta {
  key: SearchGroupKey;
  label: string;
  hint: string;
  priority: number;
  total: number;
  startIndex: number;
}

export interface SizeSuggestionOption {
  kind: 'ROLL_CUT' | 'READY_ALTERNATIVE';
  label: string;
  message: string;
  widthMeters?: number;
  href?: string;
}

export interface SizeSuggestion {
  title: string;
  message: string;
  displayMeters: string;
  options: SizeSuggestionOption[];
}

export interface UniversalSearchMeta {
  mode: 'TEXT' | 'DIMENSION';
  query: string;
  normalizedQuery: string;
  correctedQuery: string | null;
  corrections: { from: string; to: string }[];
  dimension: ParsedDimension | null;
  groups: SearchGroupMeta[];
  suggestion: SizeSuggestion | null;
}

type IdRow = { id: string; createdAt: Date };

type Filters = {
  categoryId?: string;
  kind?: string;
  materialTerms: string[];
  minPrice?: number;
  maxPrice?: number;
  /** Size filter from the filter panel (combined with text queries). */
  dimension?: ParsedDimension | null;
};

const METRAJ_TAG = '[METRAJ]';
const VISIBILITY_FRAGMENT = Prisma.sql`
  AND (
    c.type::text IN ('ROLL', 'RETURN_ROLL')
    OR EXISTS (
      SELECT 1 FROM inventory_items vi
      WHERE vi."carpetId" = c.id AND vi."inventoryStatus"::text = 'ACTIVE'
    )
    OR NOT EXISTS (SELECT 1 FROM inventory_items vi2 WHERE vi2."carpetId" = c.id)
  )
`;

@Injectable()
export class UniversalSearchService {
  private vocabulary:
    | { loadedAt: number; words: string[] }
    | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /* --------------------------- filters --------------------------- */

  private escapeLike(value: string): string {
    return value.replace(/[\\%_]/g, (match) => `\\${match}`);
  }

  private like(term: string): string {
    return `%${this.escapeLike(term)}%`;
  }

  private buildFilterFragment(filters: Filters): Prisma.Sql {
    const parts: Prisma.Sql[] = [];

    if (filters.categoryId) {
      parts.push(Prisma.sql`AND c."categoryId" = ${filters.categoryId}`);
    }

    // Material filter: matches the `material` column with all synonyms of the
    // selected value (\"Akril\" also finds \"Paxta + akril\", \"100% Acrylic\").
    if (filters.materialTerms.length > 0) {
      const patterns = filters.materialTerms.map((term) => this.like(term));
      parts.push(Prisma.sql`AND c.material ILIKE ANY(${patterns}::text[])`);
    }

    // Product type (`kind`) — mirrors the legacy findAll semantics exactly so
    // the category tabs (Gilamlar, Namoz, Oval, Metraj, Qaytarilgan) keep
    // working both alone and combined with text.
    switch (filters.kind) {
      case 'oval':
        parts.push(Prisma.sql`AND COALESCE(cat.name, '') ILIKE ${'%oval%'}`);
        break;
      case 'prayer':
        parts.push(Prisma.sql`AND COALESCE(cat.name, '') ILIKE ${'%joynamoz%'}`);
        break;
      case 'roll':
      case 'normal_roll':
        parts.push(Prisma.sql`AND c.type::text = 'ROLL'`);
        break;
      case 'returned':
        parts.push(Prisma.sql`AND c.type::text IN ('RETURN_ROLL', 'RETURN_READY')`);
        break;
      case 'returned_roll':
        parts.push(Prisma.sql`AND c.type::text = 'RETURN_ROLL'`);
        break;
      case 'returned_ready':
        parts.push(Prisma.sql`AND c.type::text = 'RETURN_READY'`);
        break;
      case 'normal_ready':
        parts.push(Prisma.sql`AND c.type::text = 'READY'`);
        break;
      case 'normal':
        parts.push(Prisma.sql`AND c.type::text IN ('READY', 'ROLL')`);
        break;
      case 'carpet':
        parts.push(
          Prisma.sql`AND COALESCE(cat.name, '') NOT ILIKE ${'%joynamoz%'} AND COALESCE(cat.name, '') NOT ILIKE ${'%oval%'} AND c.type::text <> 'ROLL'`,
        );
        break;
      default:
        break;
    }

    // Size filter combined with a text query: ready items of that exact size
    // or rolls wide enough to cut that size with the remaining length.
    if (filters.dimension && filters.dimension.lengthCm > 0) {
      const { widthCm: w, lengthCm: l } = filters.dimension;
      const wMm = w * MM_PER_CM;
      const lMm = l * MM_PER_CM;
      const tolerance = MM_TOLERANCE;
      parts.push(Prisma.sql`AND (
        EXISTS (
          SELECT 1 FROM inventory_items si
          WHERE si."carpetId" = c.id
            AND si."inventoryStatus"::text = 'ACTIVE'
            AND (
              (si."widthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance} AND si."lengthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance})
              OR
              (si."widthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance} AND si."lengthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance})
            )
        )
        OR EXISTS (
          SELECT 1 FROM roll_inventories sr
          WHERE sr."carpetId" = c.id
            AND (
              (sr."widthCm" = ${w} AND (sr."currentLengthCm" - sr."reservedLengthCm") > ${l})
              OR
              (sr."widthCm" = ${l} AND (sr."currentLengthCm" - sr."reservedLengthCm") > ${w})
            )
        )
      )`);
    }

    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
      // Price ranges in the UI are per square metre. ROLL carpets store that
      // value in `price`; READY carpets store the piece price and the per-m²
      // value on their active inventory items (or `price / area` when the
      // inventory was imported without `pricePerM2`).
      const m2Price = Prisma.sql`(
        CASE
          WHEN c.type::text IN ('ROLL', 'RETURN_ROLL') THEN c.price
          ELSE COALESCE(
            (
              SELECT c.price / GREATEST((mi."widthMm"::numeric / 1000) * (mi."lengthMm"::numeric / 1000), 0.01)
              FROM inventory_items mi
              WHERE mi."carpetId" = c.id
                AND mi."inventoryStatus"::text = 'ACTIVE'
                AND mi."widthMm" > 0
                AND mi."lengthMm" > 0
              ORDER BY mi."createdAt" ASC, mi.id ASC
              LIMIT 1
            ),
            (
              SELECT MIN(mi."pricePerM2")
              FROM inventory_items mi
              WHERE mi."carpetId" = c.id AND mi."pricePerM2" IS NOT NULL AND mi."pricePerM2" > 0
            ),
            c.price
          )
        END
      )`;
      if (filters.minPrice !== undefined) {
        parts.push(Prisma.sql`AND ${m2Price} >= ${filters.minPrice}`);
      }
      if (filters.maxPrice !== undefined) {
        parts.push(Prisma.sql`AND ${m2Price} <= ${filters.maxPrice}`);
      }
    }

    return parts.length > 0 ? Prisma.join(parts, ' ') : Prisma.empty;
  }

  /* --------------------------- ordering --------------------------- */

  /**
   * Manual ordering options of the filter panel. Kept because other callers
   * (admin listings) import this service, but the product search always shows
   * the oldest carpet first, as required by the catalogue rules.
   */
  private orderFragment(): Prisma.Sql {
    return Prisma.sql`ORDER BY c."createdAt" ASC, c.id ASC`;
  }

  /* ------------------------- dimension ids ------------------------- */

  private async readyIds(
    dimension: ParsedDimension,
    filters: Filters,
  ): Promise<string[]> {
    const { widthCm: w, lengthCm: l } = dimension;
    if (!l) return [];
    // `inventory_items` stores millimetres while the parsed query is centimetres,
    // so every readiness comparison happens in mm (±10 mm = ±1 cm).
    const wMm = w * MM_PER_CM;
    const lMm = l * MM_PER_CM;
    const tolerance = MM_TOLERANCE;
    const rows = await this.prisma.$queryRaw<IdRow[]>`
      SELECT c.id, c."createdAt"
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      WHERE c."isArchived" = false
        AND c.type::text IN ('READY', 'RETURN_READY')
        AND (c.description IS NULL OR c.description NOT LIKE ${`%${METRAJ_TAG}%`})
        AND EXISTS (
          SELECT 1 FROM inventory_items i
          WHERE i."carpetId" = c.id
            AND i."inventoryStatus"::text = 'ACTIVE'
            AND (
              (i."widthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance}
               AND i."lengthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance})
              OR
              (i."widthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance}
               AND i."lengthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance})
            )
        )
        ${this.buildFilterFragment(filters)}
        ${this.orderFragment()}
    `;
    return rows.map((row) => row.id).filter((id, index, all) => all.indexOf(id) === index);
  }

  private async rollWidthIds(
    widthCm: number,
    filters: Filters,
  ): Promise<string[]> {
    if (!widthCm) return [];
    const rows = await this.prisma.$queryRaw<IdRow[]>`
      SELECT c.id, c."createdAt"
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      WHERE c."isArchived" = false
        AND c.type::text IN ('ROLL', 'RETURN_ROLL')
        AND (c.description IS NULL OR c.description NOT LIKE ${`%${METRAJ_TAG}%`})
        AND EXISTS (
          SELECT 1 FROM roll_inventories r
          WHERE r."carpetId" = c.id
            AND r."widthCm" = ${widthCm}
            AND (r."currentLengthCm" - r."reservedLengthCm") > 0
        )
        ${this.buildFilterFragment(filters)}
        ${this.orderFragment()}
    `;
    return rows.map((row) => row.id).filter((id, index, all) => all.indexOf(id) === index);
  }

  private async rollIds(
    widthCm: number,
    requiredLengthCm: number,
    filters: Filters,
  ): Promise<string[]> {
    if (!widthCm || !requiredLengthCm) return [];
    const rows = await this.prisma.$queryRaw<IdRow[]>`
      SELECT c.id, c."createdAt"
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      WHERE c."isArchived" = false
        AND c.type::text IN ('ROLL', 'RETURN_ROLL')
        AND (c.description IS NULL OR c.description NOT LIKE ${`%${METRAJ_TAG}%`})
        AND EXISTS (
          SELECT 1 FROM roll_inventories r
          WHERE r."carpetId" = c.id
            AND r."widthCm" = ${widthCm}
            AND (r."currentLengthCm" - r."reservedLengthCm") >= ${requiredLengthCm}
        )
        ${this.buildFilterFragment(filters)}
        ${this.orderFragment()}
    `;
    return rows.map((row) => row.id).filter((id, index, all) => all.indexOf(id) === index);
  }

  /* --------------------------- suggestions --------------------------- */

  private async buildSuggestion(
    dimension: ParsedDimension,
    filters: Filters,
  ): Promise<SizeSuggestion | null> {
    const { widthCm: w, lengthCm: l } = dimension;
    if (!l) return null;

    const wMm = w * MM_PER_CM;
    const lMm = l * MM_PER_CM;
    const tolerance = MM_TOLERANCE;

    const readyAvailability = await this.prisma.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(DISTINCT c.id) AS total
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      JOIN inventory_items i ON i."carpetId" = c.id
      WHERE c."isArchived" = false
        AND c.type::text IN ('READY', 'RETURN_READY')
        AND i."inventoryStatus"::text = 'ACTIVE'
        AND (
          (i."widthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance} AND i."lengthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance})
          OR
          (i."widthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance} AND i."lengthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance})
        )
        ${this.buildFilterFragment(filters)}
    `;
    const readyTotal = Number(readyAvailability[0]?.total ?? 0);
    if (readyTotal > 0) return null;

    const filterFragment = this.buildFilterFragment(filters);

    // 1) Roll of the exact requested width with enough remaining length:
    //    only the length is cut, the sides are never trimmed.
    const exactRollRows = await this.prisma.$queryRaw<{ width: number; max_remaining: number }[]>`
      SELECT r."widthCm" AS width,
             MAX(r."currentLengthCm" - r."reservedLengthCm") AS max_remaining
      FROM roll_inventories r
      JOIN carpets c ON c.id = r."carpetId"
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      WHERE c."isArchived" = false
        AND c.type::text IN ('ROLL', 'RETURN_ROLL')
        AND r."widthCm" = ${w}
        ${filterFragment}
      GROUP BY 1
      HAVING MAX(r."currentLengthCm" - r."reservedLengthCm") >= ${l}
      LIMIT 1
    `;

    // 2) A wider roll is only an extra option when the exact width is not
    //    available; the narrowest roll that can cover the size comes first.
    const widerRollRows =
      exactRollRows.length > 0
        ? []
        : await this.prisma.$queryRaw<{ width: number; max_remaining: number }[]>`
            SELECT r."widthCm" AS width,
                   MAX(r."currentLengthCm" - r."reservedLengthCm") AS max_remaining
            FROM roll_inventories r
            JOIN carpets c ON c.id = r."carpetId"
            LEFT JOIN categories cat ON cat.id = c."categoryId"
            WHERE c."isArchived" = false
              AND c.type::text IN ('ROLL', 'RETURN_ROLL')
              AND r."widthCm" > ${w}
              ${filterFragment}
            GROUP BY 1
            HAVING MAX(r."currentLengthCm" - r."reservedLengthCm") >= ${l}
            ORDER BY 1 ASC
            LIMIT 1
          `;

    // 3) Ready carpets of the same width (stored in either orientation).
    const readyRows = await this.prisma.$queryRaw<{ widthMm: number; lengthMm: number }[]>`
      SELECT i."widthMm", i."lengthMm"
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      JOIN inventory_items i ON i."carpetId" = c.id
      WHERE c."isArchived" = false
        AND c.type::text IN ('READY', 'RETURN_READY')
        AND i."inventoryStatus"::text = 'ACTIVE'
        AND (
          (i."widthMm" BETWEEN ${wMm - tolerance} AND ${wMm + tolerance})
          OR
          (i."widthMm" BETWEEN ${lMm - tolerance} AND ${lMm + tolerance})
        )
        ${filterFragment}
      GROUP BY 1, 2
    `;

    const readySizes = new Map<string, { widthCm: number; lengthCm: number }>();
    for (const row of readyRows) {
      const widthMm = Number(row.widthMm);
      const lengthMm = Number(row.lengthMm);
      if (!widthMm || !lengthMm) continue;
      const widthMatches = Math.abs(widthMm - wMm) <= tolerance;
      const matchedWidth = widthMatches ? widthMm : lengthMm;
      const matchedLength = widthMatches ? lengthMm : widthMm;
      const widthCm = Math.round(matchedWidth / MM_PER_CM);
      const lengthCm = Math.round(matchedLength / MM_PER_CM);
      if (!widthCm || !lengthCm) continue;
      readySizes.set(`${widthCm}x${lengthCm}`, { widthCm, lengthCm });
    }

    // Nearest larger, then nearest smaller - never an unrelated width.
    const sortedSizes = [...readySizes.values()].sort(
      (a, b) => a.lengthCm - b.lengthCm,
    );
    const nearestLarger = sortedSizes.find((size) => size.lengthCm > l);
    const nearestSmaller = [...sortedSizes]
      .reverse()
      .find((size) => size.lengthCm < l);
    const readyAlternatives = [nearestLarger, nearestSmaller].filter(
      Boolean,
    ) as { widthCm: number; lengthCm: number }[];

    const options: SizeSuggestionOption[] = [];

    for (const roll of exactRollRows) {
      const rollWidthCm = Number(roll.width);
      if (!rollWidthCm) continue;
      options.push({
        kind: 'ROLL_CUT',
        label: `${formatMeters(rollWidthCm)} metrlik metrajli gilam`,
        widthMeters: rollWidthCm / 100,
        message: `${formatMeters(rollWidthCm)} metrlik metrajli gilamimizdan ${dimension.displayMeters} o'lchamni kerakli uzunlikda kesib beramiz.`,
      });
    }

    for (const roll of widerRollRows) {
      const rollWidthCm = Number(roll.width);
      if (!rollWidthCm) continue;
      options.push({
        kind: 'ROLL_CUT',
        label: `${formatMeters(rollWidthCm)} metrlik metrajli gilam`,
        widthMeters: rollWidthCm / 100,
        message: `${formatMeters(rollWidthCm)} metrlik metrajli gilamdan ikki yonini kesib, siz xohlagan ${dimension.displayMeters} o'lchamni tayyorlab beramiz.`,
      });
    }

    for (const alt of readyAlternatives) {
      options.push({
        kind: 'READY_ALTERNATIVE',
        label: `${formatMeters(alt.widthCm)} × ${formatMeters(alt.lengthCm)} metr tayyor gilam`,
        message: `${formatMeters(alt.widthCm)} × ${formatMeters(alt.lengthCm)} metr o'lchamdagi tayyor gilamlarimizni ko'rishingiz mumkin.`,
        href: `/carpets?size=${alt.widthCm}x${alt.lengthCm}`,
      });
    }

    if (options.length === 0) {
      return {
        title: `${dimension.displayMeters} o'lchamida gilam topilmadi`,
        message: `${dimension.displayMeters} o'lchamida hozircha mahsulotimiz yo'q. Boshqa o'lcham yoki kolleksiyani tanlab ko'ring.`,
        displayMeters: dimension.displayMeters,
        options: [],
      };
    }

    return {
      title: `${dimension.displayMeters} o'lchamdagi tayyor gilamimiz hozir mavjud emas`,
      message: `Ammo siz uchun quyidagi variantlarimiz bor:`,
      displayMeters: dimension.displayMeters,
      options,
    };
  }

  /* ----------------------------- text ----------------------------- */

  private async loadVocabulary(): Promise<string[]> {
    const ttl = 10 * 60 * 1000;
    if (this.vocabulary && Date.now() - this.vocabulary.loadedAt < ttl) {
      return this.vocabulary.words;
    }
    const [names, codes, materials] = await Promise.all([
      this.prisma.carpet.findMany({
        where: { isArchived: false },
        distinct: ['name'],
        select: { name: true },
      }),
      this.prisma.carpet.findMany({
        where: { isArchived: false, designCode: { not: null } },
        distinct: ['designCode'],
        select: { designCode: true },
      }),
      this.prisma.carpet.findMany({
        where: { isArchived: false },
        distinct: ['material'],
        select: { material: true },
      }),
    ]);

    const words = new Set<string>();
    for (const row of names) {
      const normalized = normalizeSearchText(row.name);
      if (!normalized) continue;
      words.add(normalized);
      normalized.split(' ').forEach((part) => part.length >= 3 && words.add(part));
    }
    for (const row of codes) {
      const normalized = normalizeSearchText(row.designCode ?? '');
      if (normalized) words.add(normalized);
    }
    for (const row of materials) {
      normalizeSearchText(row.material)
        .split(' ')
        .forEach((part) => part.length >= 4 && words.add(part));
    }

    this.vocabulary = { loadedAt: Date.now(), words: [...words] };
    return this.vocabulary.words;
  }

  private async correctTerms(tokens: string[]): Promise<{
    corrected: string[];
    corrections: { from: string; to: string }[];
  }> {
    const vocabulary = await this.loadVocabulary();
    const corrected: string[] = [];
    const corrections: { from: string; to: string }[] = [];

    for (const token of tokens) {
      if (token.length < 4) {
        corrected.push(token);
        continue;
      }
      let best = '';
      let bestDistance = Infinity;
      for (const word of vocabulary) {
        if (Math.abs(word.length - token.length) > 2) continue;
        const distance = levenshtein(token, word);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = word;
        }
        if (bestDistance === 1) break;
      }
      const allowed = token.length >= 7 ? 2 : 1;
      if (best && bestDistance <= allowed && best !== token) {
        corrections.push({ from: token, to: best });
        corrected.push(best);
      } else {
        corrected.push(token);
      }
    }

    return { corrected, corrections };
  }

  private textMatchFragment(expansion: SynonymExpansion): Prisma.Sql {
    const namePatterns = expansion.nameTerms.map((term) => this.like(term));
    const materialPatterns = (
      expansion.materialTerms.length > 0 ? expansion.materialTerms : expansion.nameTerms
    ).map((term) => this.like(term));

    return Prisma.sql`AND (
      c.name ILIKE ANY(${namePatterns}::text[])
      OR c."patternCode" ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(c."designCode", '') ILIKE ANY(${namePatterns}::text[])
      OR c."uniqueCode" ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(c.brand, '') ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(cat.name, '') ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(c."dominantColor", '') ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(c."patternType", '') ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(c.style, '') ILIKE ANY(${namePatterns}::text[])
      OR COALESCE(c."priceSegment", '') ILIKE ANY(${namePatterns}::text[])
      OR c.shape::text ILIKE ANY(${namePatterns}::text[])
      OR c."productType"::text ILIKE ANY(${namePatterns}::text[])
      OR c.material ILIKE ANY(${materialPatterns}::text[])
      OR COALESCE(c.description, '') ILIKE ANY(${materialPatterns}::text[])
      OR EXISTS (
        SELECT 1 FROM inventory_items i
        WHERE i."carpetId" = c.id
          AND (
            i.size ILIKE ANY(${namePatterns}::text[])
            OR i.barcode ILIKE ANY(${namePatterns}::text[])
            OR i.sku ILIKE ANY(${namePatterns}::text[])
          )
      )
    )`;
  }

  private rankExpression(rawQuery: string): Prisma.Sql {
    const q = rawQuery.toLowerCase().trim();
    const startsWith = `${this.escapeLike(q)}%`;
    const contains = this.like(q);
    return Prisma.sql`(
      CASE
        WHEN lower(c.name) = ${q} THEN 100
        WHEN lower(c."patternCode") = ${q}
          OR lower(COALESCE(c."designCode", '')) = ${q}
          OR lower(c."uniqueCode") = ${q} THEN 95
        WHEN lower(c.name) LIKE ${startsWith} THEN 80
        WHEN lower(c."patternCode") LIKE ${startsWith}
          OR lower(COALESCE(c."designCode", '')) LIKE ${startsWith} THEN 75
        WHEN lower(c.name) LIKE ${contains} THEN 60
        WHEN lower(c.material) LIKE ${contains} THEN 40
        ELSE 20
      END
    )`;
  }

  private async textIds(
    rawQuery: string,
    expansion: SynonymExpansion,
    filters: Filters,
    limit: number,
    offset: number,
  ): Promise<{ ids: string[]; total: number }> {
    const match = this.textMatchFragment(expansion);
    const rank = this.rankExpression(rawQuery);
    const kindCarpetOnly = filters.kind === 'carpet';

    const extraKind = kindCarpetOnly
      ? Prisma.sql`AND c.type::text IN ('READY', 'RETURN_READY')
          AND COALESCE(cat.name, '') NOT ILIKE ${'%oval%'}
          AND COALESCE(cat.name, '') NOT ILIKE ${'%joynamoz%'}`
      : Prisma.empty;

    const rows = await this.prisma.$queryRaw<(IdRow & { rank: number })[]>`
      SELECT c.id, c."createdAt", ${rank} AS rank
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      WHERE c."isArchived" = false
        AND (c.description IS NULL OR c.description NOT LIKE ${`%${METRAJ_TAG}%`})
        ${VISIBILITY_FRAGMENT}
        ${match}
        ${this.buildFilterFragment(filters)}
        ${extraKind}
      ORDER BY rank DESC, c."createdAt" ASC, c.id ASC
      LIMIT ${limit} OFFSET ${offset}
    `;

    const countRows = await this.prisma.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(*) AS total
      FROM carpets c
      LEFT JOIN categories cat ON cat.id = c."categoryId"
      WHERE c."isArchived" = false
        AND (c.description IS NULL OR c.description NOT LIKE ${`%${METRAJ_TAG}%`})
        ${VISIBILITY_FRAGMENT}
        ${match}
        ${this.buildFilterFragment(filters)}
        ${extraKind}
    `;

    return {
      ids: rows.map((row) => row.id),
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  /* ----------------------------- public ----------------------------- */

  async search(params: UniversalSearchParams) {
    const rawQuery = (params.search ?? '').trim();
    const page = Math.max(1, params.page ?? 1);
    const limit = Math.min(10000, Math.max(1, params.limit ?? 10));
    const offset = (page - 1) * limit;

    const normalizedQuery = normalizeSearchText(rawQuery);
    const filters: Filters = {
      categoryId: params.categoryId || undefined,
      kind: params.kind,
      materialTerms: [],
      minPrice: params.minPrice,
      maxPrice: params.maxPrice,
    };

    if (params.material) {
      for (const part of params.material.split(',')) {
        const normalized = normalizeSearchText(part);
        if (!normalized) continue;
        const expansion = expandSynonyms(normalized);
        filters.materialTerms.push(
          ...(expansion.materialTerms.length > 0 ? expansion.materialTerms : [normalized]),
        );
      }
      filters.materialTerms = [...new Set(filters.materialTerms)];
    }

    const textDimension = parseDimensionQuery(rawQuery);
    const sizeFilter = params.size ? parseSizeFilter(params.size) : null;
    const displayDimension = sizeFilter ?? textDimension;
    const textIsDimension = !!textDimension && textDimension.lengthCm > 0;

    if (textDimension && textDimension.lengthCm === 0 && !sizeFilter) {
      // Width-only query such as "2 metr" / "2m" / "200 sm": show metraj rolls
      // of that width instead of falling through to a loose text search.
      return this.searchByWidth(
        rawQuery,
        textDimension,
        { ...filters, kind: filters.kind === 'carpet' ? undefined : filters.kind },
        page,
        limit,
      );
    }

    if (
      displayDimension &&
      displayDimension.lengthCm > 0 &&
      (textIsDimension || !sizeFilter)
    ) {
      // The query itself is a size ("2x3", "2 3", "200x300", "2.33x3", ...)
      // or the filter-panel size is the only constraint. Dimension search
      // must always show ready carpets *and* rolls in strict priority order,
      // so the default "Gilamlar" tab no longer hides the metraj groups.
      let kindForGroups = params.kind;
      if (kindForGroups === 'carpet') kindForGroups = undefined;
      return this.searchByDimension(
        rawQuery,
        displayDimension,
        { ...filters, kind: kindForGroups },
        page,
        limit,
      );
    }

    // Free-text query combined with the size filter ("verona" + 2x3): the
    // size restricts the same text query instead of replacing it.
    if (sizeFilter && sizeFilter.lengthCm > 0) {
      filters.dimension = sizeFilter;
    }

    const expansion = expandSynonyms(normalizedQuery);
    let { ids, total } = await this.textIds(
      rawQuery,
      expansion,
      filters,
      limit,
      offset,
    );
    let correctedQuery: string | null = null;
    let corrections: { from: string; to: string }[] = [];

    if (total === 0 && normalizedQuery) {
      const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
      const correctedResult = await this.correctTerms(tokens);
      if (correctedResult.corrections.length > 0) {
        const correctedText = correctedResult.corrected.join(' ');
        const correctedExpansion = expandSynonyms(correctedText);
        const retry = await this.textIds(
          correctedText,
          correctedExpansion,
          filters,
          limit,
          offset,
        );
        if (retry.total > 0) {
          ids = retry.ids;
          total = retry.total;
          correctedQuery = correctedText;
          corrections = correctedResult.corrections;
        }
      }
    }

    const items = await this.loadCarpets(ids);

    const meta: UniversalSearchMeta = {
      mode: 'TEXT',
      query: rawQuery,
      normalizedQuery,
      correctedQuery,
      corrections,
      dimension: null,
      groups:
        total > 0
          ? [
              {
                key: 'READY_EXACT',
                label: 'Qidiruv natijalari',
                hint: `"${rawQuery}" bo'yicha topilgan mahsulotlar`,
                priority: 1,
                total,
                startIndex: 0,
              },
            ]
          : [],
      suggestion: null,
    };

    return {
      items,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      search: meta,
    };
  }

  private async searchByWidth(
    rawQuery: string,
    dimension: ParsedDimension,
    filters: Filters,
    page: number,
    limit: number,
  ) {
    const w = dimension.widthCm;
    const ids = await this.rollWidthIds(w, filters);
    const total = ids.length;
    const pageSlice = ids.slice((page - 1) * limit, (page - 1) * limit + limit);
    const items = await this.loadCarpets(pageSlice);
    const label = {
      label: `${formatMeters(w)} metrlik metrajli gilamlar`,
      hint: `${formatMeters(w)} metr kenglikdagi metrajli gilamlar`,
      priority: 1,
    };
    const decorated = items.map((item: any) => ({
      ...item,
      searchGroup: { key: 'ROLL_WIDTH_W' as SearchGroupKey, ...label },
    }));

    return {
      items: decorated,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      search: {
        mode: 'DIMENSION' as const,
        query: rawQuery,
        normalizedQuery: normalizeSearchText(rawQuery),
        correctedQuery: null,
        corrections: [],
        dimension,
        groups:
          total > 0
            ? [
                {
                  key: 'ROLL_WIDTH_W' as SearchGroupKey,
                  ...label,
                  total,
                  startIndex: 0,
                },
              ]
            : [],
        suggestion: null,
      },
    };
  }

  private async searchByDimension(
    rawQuery: string,
    dimension: ParsedDimension,
    groupFilters: Filters,
    page: number,
    limit: number,
  ) {
    const w = dimension.widthCm;
    const l = dimension.lengthCm;

    const [readyIdList, rollWIdList, rollLIdList, suggestion] = await Promise.all([
      this.readyIds(dimension, groupFilters),
      this.rollIds(w, l, groupFilters),
      l !== w ? this.rollIds(l, w, groupFilters) : Promise.resolve<string[]>([]),
      this.buildSuggestion(dimension, groupFilters),
    ]);

    const seen = new Set<string>();
    const ordered: { id: string; group: SearchGroupKey }[] = [];

    const pushGroup = (ids: string[], key: SearchGroupKey) => {
      for (const id of ids) {
        if (seen.has(id)) continue;
        seen.add(id);
        ordered.push({ id, group: key });
      }
    };

    pushGroup(readyIdList, 'READY_EXACT');
    pushGroup(rollWIdList, 'ROLL_WIDTH_W');
    pushGroup(rollLIdList, 'ROLL_WIDTH_L');

    const total = ordered.length;
    const pageSlice = ordered.slice((page - 1) * limit, (page - 1) * limit + limit);
    const items = await this.loadCarpets(pageSlice.map((row) => row.id));
    const groupByCarpetId = new Map(pageSlice.map((row) => [row.id, row.group]));

    const labels: Record<SearchGroupKey, { label: string; hint: string; priority: number }> = {
      READY_EXACT: {
        label: `${dimension.displayMeters} tayyor gilamlar`,
        hint: `Aynan ${dimension.displayMeters} o'lchamdagi tayyor mahsulotlar`,
        priority: 1,
      },
      ROLL_WIDTH_W: {
        label: `${formatMeters(w)} metrlik metrajli gilamlar`,
        hint: `${formatMeters(w)} metr kenglikdagi rulondan ${formatMeters(l)} metr kesib beriladi`,
        priority: 2,
      },
      ROLL_WIDTH_L: {
        label: `${formatMeters(l)} metrlik metrajli gilamlar`,
        hint: `${formatMeters(l)} metr kenglikdagi rulondan ${formatMeters(w)} metr kesib beriladi`,
        priority: 3,
      },
    };

    const groups: SearchGroupMeta[] = (
      ['READY_EXACT', 'ROLL_WIDTH_W', 'ROLL_WIDTH_L'] as SearchGroupKey[]
    )
      .map((key) => {
        const count = ordered.filter((row) => row.group === key).length;
        const startIndex = ordered.findIndex((row) => row.group === key);
        return {
          key,
          label: labels[key].label,
          hint: labels[key].hint,
          priority: labels[key].priority,
          total: count,
          startIndex,
        } as SearchGroupMeta;
      })
      .filter((group) => group.total > 0);

    const decorated = items.map((item: any) => {
      const groupKey = groupByCarpetId.get(item.id);
      return {
        ...item,
        searchGroup: groupKey
          ? { key: groupKey, ...labels[groupKey] }
          : undefined,
      };
    });

    return {
      items: decorated,
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
      search: {
        mode: 'DIMENSION' as const,
        query: rawQuery,
        normalizedQuery: normalizeSearchText(rawQuery),
        correctedQuery: null,
        corrections: [],
        dimension,
        groups,
        suggestion,
      },
    };
  }

  private async loadCarpets(ids: string[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.carpet.findMany({
      where: { id: { in: ids } },
      include: {
        category: true,
        rollInventories: true,
        inventoryItems: {
          where: { inventoryStatus: 'ACTIVE' },
        },
      },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }
}
