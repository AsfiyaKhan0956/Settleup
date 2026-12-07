/**
 * Pure TypeScript image data-URL and UPI VPA validation helpers.
 * Zero Node-only imports so Express and Cloudflare Workers share identical rules.
 */

export type AllowedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

const DATA_URL_RE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/i;

export interface ImageValidationOptions {
  maxLength: number;
  allowRelativePath?: boolean;
  label?: string;
}

export interface ImageValidationResult {
  valid: boolean;
  error?: string;
  mime?: AllowedImageMime;
}

function decodeBase64Prefix(b64: string, maxBytes = 16): Uint8Array | null {
  const clean = b64.replace(/\s+/g, '');
  if (clean.length < 4 || clean.length % 4 !== 0) {
    return null;
  }
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    return null;
  }
  // Decode only enough 4-char base64 groups to inspect magic bytes
  const neededChars = Math.min(clean.length, Math.ceil(maxBytes / 3) * 4);
  const slice = clean.slice(0, neededChars);
  try {
    const binary = atob(slice);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function detectMagicMime(bytes: Uint8Array): AllowedImageMime | null {
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: "RIFF" .... "WEBP"
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Validates that an uploaded image string is a genuine PNG, JPEG, or WebP base64 data URL
 * (or, when allowRelativePath is true, a safe same-origin relative asset path).
 * Rejects SVG, HTML, javascript:, malformed base64, oversized payloads, and MIME/magic mismatches.
 */
export function validateSafeImageDataUrl(
  value: unknown,
  options: ImageValidationOptions
): ImageValidationResult {
  const label = options.label ?? 'Image';
  if (typeof value !== 'string') {
    return { valid: false, error: `${label} must be a valid image.` };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: false, error: `${label} cannot be empty.` };
  }
  if (trimmed.length > options.maxLength) {
    return { valid: false, error: `${label} exceeds the maximum allowed size.` };
  }

  if (options.allowRelativePath && trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.includes('..') || /[\s<>"'`]/.test(trimmed)) {
      return { valid: false, error: `Invalid ${label.toLowerCase()} path.` };
    }
    return { valid: true };
  }

  const match = DATA_URL_RE.exec(trimmed);
  if (!match) {
    return {
      valid: false,
      error: `${label} must be a PNG, JPEG, or WebP image (SVG and other formats are not permitted).`,
    };
  }

  const declaredMime = match[1].toLowerCase() as AllowedImageMime;
  const base64Body = match[2];
  const prefix = decodeBase64Prefix(base64Body, 16);
  if (!prefix) {
    return { valid: false, error: `${label} contains malformed base64 image data.` };
  }

  const actualMime = detectMagicMime(prefix);
  if (!actualMime) {
    return {
      valid: false,
      error: `${label} file signature is not a valid PNG, JPEG, or WebP image.`,
    };
  }
  if (actualMime !== declaredMime) {
    return {
      valid: false,
      error: `${label} format mismatch: declared ${declaredMime} does not match actual image content.`,
    };
  }

  return { valid: true, mime: actualMime };
}

/**
 * Validates an Indian UPI Virtual Payment Address (VPA), e.g. "name@okaxis" or "user.1@upi".
 */
export function isValidUpiVpa(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 5 || trimmed.length > 100) return false;
  return /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,64}$/.test(trimmed);
}
