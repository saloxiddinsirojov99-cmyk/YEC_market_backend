export interface VisionImageInput {
  buffer: Buffer;
  mimeType: string;
}

export interface VisionExtractOptions {
  /** Second, stricter attempt after invalid JSON. */
  retry?: boolean;
}

/**
 * Single provider interface for wall extraction.
 * Implementations must return JSON text with walls only (no tools, no calculations).
 */
export interface WallVisionProvider {
  readonly name: string;
  readonly model: string;
  extractWallsJson(
    image: VisionImageInput,
    options?: VisionExtractOptions,
  ): Promise<string>;
}
