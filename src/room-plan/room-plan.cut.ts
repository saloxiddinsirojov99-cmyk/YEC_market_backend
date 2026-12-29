import {
  BuiltPlan,
  CutMode,
  CutVariant,
  OpenGap,
  OpenSide,
  Orientation,
  PatternType,
  PointCm,
  RejectedWidthInfo,
  RollWidthOption,
  RoomPlanError,
} from './room-plan.types';

export const CUT_RESERVE_CM = 2;
export const MAX_OPEN_GAP_CM = 80;
export const CUT_SERVICE_FEE_UZS = 300_000;
export const CUT_SERVICE_FREE_THRESHOLD_UZS = 5_000_000;

interface Slice {
  from: number;
  to: number;
  min: number;
  max: number;
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

/**
 * Cut & sew service fee: free when order exceeds 5 000 000 so'm, else 300 000 so'm.
 * Applied to ordinary straight cuts as well.
 */
export function calculateCutServiceFee(
  orderAmount: number,
  freeThreshold = CUT_SERVICE_FREE_THRESHOLD_UZS,
  fee = CUT_SERVICE_FEE_UZS,
): number {
  return orderAmount > freeThreshold ? 0 : fee;
}

/**
 * For every interval between vertex coordinates, finds the minimum and maximum
 * perpendicular coordinate covered by the polygon (supports axis-aligned + 1 diagonal).
 */
export function buildSlices(plan: BuiltPlan, orientation: Orientation): Slice[] {
  const polygons: PointCm[] = plan.vertices.slice(0, -1);
  const alongX = orientation === 'ALONG_X';
  const bounds = plan.bounds;
  const alongStart = alongX ? bounds.minX : bounds.minY;
  const alongEnd = alongX ? bounds.maxX : bounds.maxY;

  const cuts = Array.from(
    new Set(polygons.map((p) => (alongX ? p.x : p.y))),
  )
    .filter((v) => v > alongStart && v < alongEnd)
    .sort((a, b) => a - b);
  const breakpoints = [alongStart, ...cuts, alongEnd];

  const slices: Slice[] = [];
  for (let i = 0; i < breakpoints.length - 1; i++) {
    const from = breakpoints[i];
    const to = breakpoints[i + 1];
    if (to - from <= 0) continue;
    const mid = (from + to) / 2;
    const crossings: number[] = [];

    for (let e = 0; e < polygons.length; e++) {
      const a = polygons[e];
      const b = polygons[(e + 1) % polygons.length];
      const aAlong = alongX ? a.x : a.y;
      const bAlong = alongX ? b.x : b.y;
      const aCross = alongX ? a.y : a.x;
      const bCross = alongX ? b.y : b.x;

      if ((aAlong <= mid && bAlong > mid) || (bAlong <= mid && aAlong > mid)) {
        const t = (mid - aAlong) / (bAlong - aAlong);
        crossings.push(aCross + t * (bCross - aCross));
      }
    }
    if (crossings.length === 0) continue;
    slices.push({
      from,
      to,
      min: Math.min(...crossings),
      max: Math.max(...crossings),
    });
  }
  return slices;
}

function openGapsForStrip(
  slices: Slice[],
  orientation: Orientation,
  widthCm: number,
  base: number,
): { openGaps: OpenGap[]; coverageAreaCm2: number } {
  const lowSide: OpenSide = orientation === 'ALONG_X' ? 'TOP' : 'LEFT';
  const highSide: OpenSide = orientation === 'ALONG_X' ? 'BOTTOM' : 'RIGHT';

  const gapByKey = new Map<string, OpenGap>();
  let coverageAreaCm2 = 0;

  for (const slice of slices) {
    const lo = Math.max(slice.min, base);
    const hi = Math.min(slice.max, base + widthCm);
    if (hi > lo) {
      coverageAreaCm2 += (hi - lo) * (slice.to - slice.from);
    }
    const lowGap = Math.max(0, Math.round(base - slice.min));
    const highGap = Math.max(0, Math.round(slice.max - (base + widthCm)));
    const span = Math.round(slice.to - slice.from);
    if (lowGap > 0) {
      const key = `${lowSide}:${lowGap}`;
      const existing = gapByKey.get(key);
      if (existing) existing.spanCm += span;
      else gapByKey.set(key, { side: lowSide, cm: lowGap, spanCm: span });
    }
    if (highGap > 0) {
      const key = `${highSide}:${highGap}`;
      const existing = gapByKey.get(key);
      if (existing) existing.spanCm += span;
      else gapByKey.set(key, { side: highSide, cm: highGap, spanCm: span });
    }
  }

  return {
    openGaps: Array.from(gapByKey.values()).sort((a, b) => a.cm - b.cm),
    coverageAreaCm2,
  };
}

export interface CutCalculationOptions {
  reserveCm?: number;
  /** Default UNSURE -> treated like GULLIK (consent required for shaped cuts). */
  patternType?: PatternType | null;
  /** When true, shaped cuts for GULLIK/UNSURE are allowed (customer consent given). */
  patternConsent?: boolean;
}

/**
 * Computes cut variants for every roll width read from the DB, trying both axes.
 * Pure function: no DB, no network, no side effects.
 */
export function calculateCutVariants(
  plan: BuiltPlan,
  rollWidths: RollWidthOption[],
  options: CutCalculationOptions = {},
): CutVariant[] {
  const reserveCm = options.reserveCm ?? CUT_RESERVE_CM;
  const patternType: PatternType = options.patternType ?? 'UNSURE';
  const htech = patternType === 'HTECH';
  const consent = options.patternConsent === true;
  const shapeCutAllowed = htech || consent;

  const byKey = new Map<string, CutVariant>();

  for (const roll of rollWidths) {
    if (!Number.isInteger(roll.widthCm) || roll.widthCm <= 0) continue;
    if (roll.availableLengthCm <= 0) continue;

    for (const orientation of ['ALONG_X', 'ALONG_Y'] as Orientation[]) {
      const alongSpan = orientation === 'ALONG_X'
        ? plan.bounds.widthCm
        : plan.bounds.heightCm;
      const perpSpan = orientation === 'ALONG_X'
        ? plan.bounds.heightCm
        : plan.bounds.widthCm;
      const cutLengthCm = Math.round(alongSpan + reserveCm);
      if (roll.availableLengthCm < cutLengthCm) continue;

      const paidAreaM2 = round4((roll.widthCm * cutLengthCm) / 10000);
      const pricePerM2 = Math.round(Number(roll.minPricePerM2));
      const estimatedPrice = Math.round(pricePerM2 * paidAreaM2);
      const cutServiceFee = calculateCutServiceFee(estimatedPrice);
      const slices = buildSlices(plan, orientation);
      // Along bottom wall for ALONG_X, along left wall for ALONG_Y.
      const base = orientation === 'ALONG_X'
        ? plan.bounds.maxY - roll.widthCm
        : plan.bounds.minX;
      const reserveTight = roll.widthCm >= perpSpan && roll.widthCm <= perpSpan + reserveCm;
      const widthFits = roll.widthCm >= perpSpan;

      const modes: CutMode[] = [];
      if (widthFits) {
        modes.push('FULL');
      } else {
        modes.push('OPEN');
      }
      // Shaped cut may also leave open gaps where the room is deeper than the roll.
      if (shapeCutAllowed) modes.push('SHAPED');

      for (const mode of modes) {
        const shapeCut = mode === 'SHAPED';
        const requiresPatternConsent = shapeCut && !htech;
        const { openGaps, coverageAreaCm2 } = mode === 'FULL'
          ? { openGaps: [] as OpenGap[], coverageAreaCm2: plan.areaCm2 }
          : openGapsForStrip(slices, orientation, roll.widthCm, base);
        const coverageAreaM2 = round4(Math.min(plan.areaM2, coverageAreaCm2 / 10000));
        const openAreaM2 = round4(Math.max(0, plan.areaM2 - coverageAreaM2));
        const scrapAreaM2 = round4(Math.max(0, paidAreaM2 - coverageAreaM2));

        const variant: CutVariant = {
          widthCm: roll.widthCm,
          orientation,
          mode,
          cutLengthCm,
          reserveCm,
          paidAreaM2,
          coverageAreaM2,
          openAreaM2,
          scrapAreaM2,
          openGaps,
          shapeCut,
          requiresPatternConsent,
          reserveTight,
          requiredWidthCm: perpSpan + reserveCm,
          availableLengthCm: roll.availableLengthCm,
          pricePerM2,
          estimatedPrice,
          cutServiceFee,
          recommended: htech && mode === 'SHAPED',
        };
        const key = `${roll.widthCm}|${orientation}|${mode}|${cutLengthCm}`;
        const existing = byKey.get(key);
        if (!existing || variant.pricePerM2 < existing.pricePerM2) {
          byKey.set(key, variant);
        }
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    if (a.recommended !== b.recommended) return a.recommended ? -1 : 1;
    if (a.requiresPatternConsent !== b.requiresPatternConsent) {
      return a.requiresPatternConsent ? 1 : -1;
    }
    if (a.paidAreaM2 !== b.paidAreaM2) return a.paidAreaM2 - b.paidAreaM2;
    if (a.openAreaM2 !== b.openAreaM2) return a.openAreaM2 - b.openAreaM2;
    if (a.scrapAreaM2 !== b.scrapAreaM2) return a.scrapAreaM2 - b.scrapAreaM2;
    return a.widthCm - b.widthCm;
  });
}

/** Without consent, GULLIK/UNSURE shaped cuts must never be offered. */
export function filterVariantsByConsent(
  variants: CutVariant[],
  consentGiven: boolean,
): CutVariant[] {
  return consentGiven
    ? variants
    : variants.filter((v) => !v.requiresPatternConsent);
}

/**
 * Picks at most 3 recommendations:
 *  1. narrowest single-piece FULL coverage (exact width included, reserveTight flagged)
 *  2. next wider FULL coverage
 *  3. open-gap variant only when every open gap is <= 80 cm
 * Strips that do not cover the room (> 80 cm open) are never shown.
 */
export function selectRecommendations(variants: CutVariant[]): CutVariant[] {
  const maxGap = (v: CutVariant) =>
    v.openGaps.reduce((m, g) => Math.max(m, g.cm), 0);
  const full = variants.filter(
    (v) => v.openAreaM2 === 0 && v.openGaps.length === 0,
  );
  const sortedFull = [...full].sort(
    (a, b) =>
      a.widthCm - b.widthCm ||
      a.paidAreaM2 - b.paidAreaM2 ||
      Number(a.requiresPatternConsent) - Number(b.requiresPatternConsent),
  );

  const result: CutVariant[] = [];
  const best = sortedFull[0];
  if (best) {
    result.push({ ...best, role: 'BEST_FULL', recommended: true });
    const next = sortedFull.find((v) => v.widthCm > best.widthCm);
    if (next) {
      result.push({ ...next, role: 'NEXT_FULL', recommended: false });
    }
  }

  const chosenKeys = new Set(
    result.map((v) => `${v.widthCm}|${v.orientation}|${v.mode}`),
  );
  const openEligible = variants
    .filter(
      (v) =>
        v.openAreaM2 > 0 &&
        maxGap(v) > 0 &&
        maxGap(v) <= MAX_OPEN_GAP_CM &&
        !v.requiresPatternConsent,
    )
    .sort(
      (a, b) =>
        maxGap(a) - maxGap(b) ||
        a.openAreaM2 - b.openAreaM2 ||
        a.widthCm - b.widthCm,
    );
  const open = openEligible.find(
    (v) => !chosenKeys.has(`${v.widthCm}|${v.orientation}|${v.mode}`),
  );
  if (open) {
    result.push({ ...open, role: 'OPEN_LE_80', recommended: false });
  }

  return result.slice(0, 3);
}

export function assertRollWidths(rollWidths: RollWidthOption[]): void {
  if (!rollWidths || rollWidths.length === 0) {
    throw new RoomPlanError(
      'NO_ROLL_WIDTHS',
      'Bazada mavjud rulon enlari topilmadi.',
    );
  }
}

export function explainRejectedWidths(
  plan: BuiltPlan,
  rollWidths: RollWidthOption[],
  selectedVariants: CutVariant[],
  reserveCm = CUT_RESERVE_CM,
): RejectedWidthInfo[] {
  const chosen = new Set(selectedVariants.map((v) => v.widthCm));
  const minCutLengthCm = Math.min(
    Math.round(plan.bounds.widthCm + reserveCm),
    Math.round(plan.bounds.heightCm + reserveCm),
  );
  const rejected: RejectedWidthInfo[] = [];

  for (const roll of rollWidths) {
    if (!Number.isInteger(roll.widthCm) || roll.widthCm <= 0) continue;
    if (chosen.has(roll.widthCm)) continue;

    if (roll.availableLengthCm < minCutLengthCm) {
      rejected.push({
        widthCm: roll.widthCm,
        reason: 'SHORT_STOCK',
        neededCm: minCutLengthCm,
        availableCm: roll.availableLengthCm,
      });
      continue;
    }

    const gapX = Math.max(0, Math.round(plan.bounds.heightCm - roll.widthCm));
    const gapY = Math.max(0, Math.round(plan.bounds.widthCm - roll.widthCm));
    const minGap = Math.min(gapX, gapY);
    if (minGap > MAX_OPEN_GAP_CM) {
      rejected.push({
        widthCm: roll.widthCm,
        reason: 'OPEN_TOO_WIDE',
        minOpenGapCm: minGap,
      });
    }
  }
  return rejected;
}
