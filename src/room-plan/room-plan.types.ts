export type CardinalDir = 'R' | 'D' | 'L' | 'U';
export type WallDir = CardinalDir | 'S' | 'CURVE';
export type PatternType = 'HTECH' | 'GULLIK' | 'UNSURE';

export interface WallInput {
  seq?: number;
  dir: WallDir;
  length?: number | null;
  /** Required for S (diagonal): two cardinal directions, e.g. ["R", "D"]. */
  toward?: CardinalDir[];
  confidence?: number;
}

export interface BuiltWall {
  seq: number;
  dir: WallDir;
  lengthCm: number;
  dx: number;
  dy: number;
  computed: boolean;
  toward?: CardinalDir[];
}

export interface PointCm {
  x: number;
  y: number;
}

export interface BuiltPlan {
  unit: 'cm';
  walls: BuiltWall[];
  vertices: PointCm[];
  areaCm2: number;
  areaM2: number;
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    widthCm: number;
    heightCm: number;
  };
}

export type RoomPlanErrorCode =
  | 'EMPTY_PLAN'
  | 'INVALID_WALL'
  | 'UNSUPPORTED_DIR'
  | 'CURVE_NOT_SUPPORTED'
  | 'MULTIPLE_DIAGONALS'
  | 'MISSING_DIMENSIONS'
  | 'DIAGONAL_LENGTH_MISMATCH'
  | 'NOT_CLOSED'
  | 'SELF_INTERSECTING'
  | 'DEGENERATE_AREA'
  | 'NO_ROLL_WIDTHS'
  | 'INVALID_VISION_JSON'
  | 'VISION_KEY_MISSING'
  | 'VISION_EMPTY'
  | 'VISION_FAILED'
  | 'VISION_DISABLED'
  | 'VISION_RATE_LIMIT'
  | 'VISION_UNSUPPORTED_TYPE'
  | 'VISION_NO_FILE';

export class RoomPlanError extends Error {
  constructor(
    public readonly code: RoomPlanErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RoomPlanError';
  }
}

export type CutMode = 'FULL' | 'SHAPED' | 'OPEN';
export type Orientation = 'ALONG_X' | 'ALONG_Y';
export type OpenSide = 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';

export interface OpenGap {
  side: OpenSide;
  cm: number;
  spanCm: number;
}

export interface RollWidthOption {
  widthCm: number;
  availableLengthCm: number;
  minPricePerM2: number;
  /** Local test-only width, not present in stock. */
  isTest?: boolean;
}

export interface CutVariant {
  widthCm: number;
  orientation: Orientation;
  mode: CutMode;
  cutLengthCm: number;
  reserveCm: number;
  paidAreaM2: number;
  coverageAreaM2: number;
  openAreaM2: number;
  scrapAreaM2: number;
  openGaps: OpenGap[];
  /** True when the room contour must be cut (pattern may be damaged). */
  shapeCut: boolean;
  /** True for GULLIK / UNSURE / empty patternType when shapeCut is needed. */
  requiresPatternConsent: boolean;
  /** Roll width leaves less than reserveCm on the perpendicular axis: master must check. */
  reserveTight: boolean;
  /** Perpendicular room span + reserveCm needed for comfortable fit. */
  requiredWidthCm?: number;
  /** Available roll length in warehouse for this width. */
  availableLengthCm?: number;
  pricePerM2: number;
  estimatedPrice: number;
  cutServiceFee: number;
  recommended: boolean;
  role?: VariantRole;
  isTestWidth?: boolean;
  diagramKey?: string;
}

export interface RejectedWidthInfo {
  widthCm: number;
  reason: 'SHORT_STOCK' | 'OPEN_TOO_WIDE';
  neededCm?: number;
  availableCm?: number;
  minOpenGapCm?: number;
}

export interface RollProductOption {
  id: string;
  name: string;
  patternType: string | null;
  widths: Array<{
    widthCm: number;
    pricePerM2: number;
    availableLengthCm: number;
  }>;
}

export type VariantRole = 'BEST_FULL' | 'NEXT_FULL' | 'OPEN_LE_80';

export interface WallLabel {
  wallSeq: number;
  x: number;
  y: number;
  text: string;
  computed: boolean;
  short: boolean;
}

export interface ShortWallRef {
  number: number;
  wallSeq: number;
  dir: string;
  lengthCm: number;
  computed: boolean;
}

export interface PlanDiagram {
  polygon: PointCm[];
  wallLabels: WallLabel[];
  shortWalls: ShortWallRef[];
  bounds: {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
  };
}

export interface DiagramRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VariantDiagram {
  room: PointCm[];
  carpet: DiagramRect;
  /** Room parts left uncovered (colored). */
  openParts: DiagramRect[];
  /** Carpet parts outside the room contour (hatched). */
  cutParts: DiagramRect[];
  widthLabel: string;
  lengthLabel: string;
  maxOpenGapCm: number;
}

export interface CalculatePlanResult {
  plan: BuiltPlan;
  planDiagram: PlanDiagram;
  rollWidths: number[];
  testWidths: number[];
  priceIsExact?: boolean;
  selectedProductName?: string | null;
  rejectedWidths?: RejectedWidthInfo[];
  variants: CutVariant[];
  variantDiagrams: Record<string, VariantDiagram>;
}
