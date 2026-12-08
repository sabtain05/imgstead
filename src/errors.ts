import type { ImageErrorCode, ImageLoadErrorLike } from "./types.js";

export class ImageLoadError extends Error implements ImageLoadErrorLike {
  readonly code: ImageErrorCode;
  readonly src: string;
  readonly sourceIndex: number;
  readonly attempt: number;
  readonly retryable: boolean;
  override readonly cause?: unknown;

  constructor(
    code: ImageErrorCode,
    message: string,
    details: {
      src: string;
      sourceIndex: number;
      attempt: number;
      retryable: boolean;
      cause?: unknown;
    }
  ) {
    super(message);
    this.name = "ImageLoadError";
    this.code = code;
    this.src = details.src;
    this.sourceIndex = details.sourceIndex;
    this.attempt = details.attempt;
    this.retryable = details.retryable;
    if (details.cause !== undefined) {
      this.cause = details.cause;
    }
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isImageLoadError(value: unknown): value is ImageLoadError {
  return value instanceof ImageLoadError;
}
