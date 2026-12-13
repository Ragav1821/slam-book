import crypto from 'node:crypto';
import { StorageError, StorageValidationError } from './config.js';

export function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function verifySha256(buffer, expectedHex) {
  if (!expectedHex || typeof expectedHex !== 'string' || !/^[a-f0-9]{64}$/i.test(expectedHex)) {
    return false;
  }
  const actual = Buffer.from(sha256Hex(buffer), 'hex');
  const expected = Buffer.from(expectedHex.toLowerCase(), 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function assertSha256(buffer, expectedHex, context = 'object') {
  if (!verifySha256(buffer, expectedHex)) {
    throw new StorageError(`SHA-256 checksum mismatch for ${context}.`, {
      code: 'STORAGE_CHECKSUM_MISMATCH',
      status: 500,
    });
  }
}

export function decodeBase64DataUrl(dataUrl, allowedMimeToExt) {
  if (typeof dataUrl !== 'string') {
    throw new StorageValidationError('Expected a base64 data URL string.');
  }
  const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(dataUrl.trim());
  if (!match) {
    throw new StorageValidationError('Invalid base64 image data URL format.');
  }

  const mimeType = match[1].toLowerCase().trim();
  const ext = allowedMimeToExt[mimeType];
  if (!ext) {
    throw new StorageValidationError(`Unsupported MIME type: ${mimeType}`, 415);
  }

  const cleanedBase64 = match[2].replace(/\s+/g, '');
  const buffer = Buffer.from(cleanedBase64, 'base64');
  if (!buffer || buffer.length === 0) {
    throw new StorageValidationError('Decoded image payload is empty.');
  }

  return {
    mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
    ext,
    buffer,
  };
}
