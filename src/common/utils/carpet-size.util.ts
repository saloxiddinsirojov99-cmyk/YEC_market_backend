/**
 * Shared carpet size formatting for the YEC Market backend.
 *
 * Mirrors `front/utils/size.ts` so the API stores and the UI displays the same
 * canonical strings. No API contract changes: only the content of the existing
 * `size` string fields is normalised.
 *
 * - READY carpets: always metres -> "2.5x6", "2x3", "6".
 * - METRAJ rolls:  centimetres for roll widths -> "80 sm", metres for whole
 *   metres / values above 5 m -> "4 m", "25 m".
 */

const trimNumber = (value: number): string => {
  if (!Number.isFinite(value)) return '';
  // Round to 2 decimals and drop trailing zeros: 2.50 -> "2.5", 6.00 -> "6".
  return String(Number(value.toFixed(2)));
};

const extractNumbers = (
  value: string | number | null | undefined,
): number[] => {
  if (value === null || value === undefined) return [];
  const raw = String(value).replace(/,/g, '.');
  const matches = raw.match(/\d+(?:\.\d+)?/g);
  if (!matches) return [];
  return matches
    .map((part) => Number(part))
    .filter((n) => Number.isFinite(n) && n > 0);
};

/**
 * READY carpet size -> canonical metre string.
 *
 * Rule: a dimension >= 50 is centimetres (divide by 100); a dimension < 50 is
 * already metres. Accepts "SM", "CM", "sm", "x", "X", "," decimal separators.
 *   250x600 -> "2.5x6"; "2.50" -> "2.5"; "6.00" -> "6";
 *   "200 SM X 300 SM" -> "2x3"; "2,5x3,5" -> "2.5x3.5".
 */
export function formatDimension(
  value: string | number | null | undefined,
): string {
  if (value === null || value === undefined) return '';
  const numbers = extractNumbers(value);
  if (numbers.length === 0) return String(value).trim();
  return numbers.map((n) => trimNumber(n >= 50 ? n / 100 : n)).join('x');
}

/**
 * METRAJ roll dimension -> display string. Input is centimetres.
 *
 * Documented, consistent rules:
 *  - >= 500 cm (above 5 m) -> metres: 600 -> "6 m"
 *  - exact whole metres (multiple of 100) -> metres: 400 -> "4 m"
 *  - otherwise (roll width) -> centimetres: 80 -> "80 sm", 120 -> "120 sm"
 */
export function formatMeterageDimension(
  value: string | number | null | undefined,
): string {
  const [n] = extractNumbers(value);
  if (n === undefined) return '';
  if (n >= 500 || n % 100 === 0) return `${trimNumber(n / 100)} m`;
  return `${trimNumber(n)} sm`;
}

/** Alias for roll width call sites; same rules as metraj dimensions. */
export const formatRollSize = formatMeterageDimension;

/**
 * Parses a READY carpet size string (any accepted format) into millimetres.
 * Returns zeros when fewer than two dimensions can be found.
 */
export function parseReadySizeToMm(size: string | number | null | undefined): {
  widthMm: number;
  lengthMm: number;
} {
  const parts = formatDimension(size)
    .split('x')
    .map((part) => Number(part))
    .filter((n) => Number.isFinite(n) && n > 0);
  if (parts.length < 2) return { widthMm: 0, lengthMm: 0 };
  return {
    widthMm: Math.round(parts[0] * 1000),
    lengthMm: Math.round(parts[1] * 1000),
  };
}

/**
 * Convenience dispatcher: rolls keep the metraj representation, ready carpets
 * always render in metres.
 */
export function formatCarpetSize(
  value: string | number | null | undefined,
  isRoll = false,
): string {
  const formatted = isRoll ? formatRollSize(value) : formatDimension(value);
  // Keep non-numeric labels such as "ROLL" visible.
  return formatted || (value === null || value === undefined ? '' : String(value).trim());
}
