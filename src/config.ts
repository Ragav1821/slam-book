import { BOOK_CONFIG } from '../shared/bookConfig.js';

export const SLAM_BOOK_CONFIG = BOOK_CONFIG;

export function formatOwnerReadableName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return BOOK_CONFIG.ownerShortName;
  if (trimmed.toUpperCase() === BOOK_CONFIG.ownerName.toUpperCase()) {
    return BOOK_CONFIG.ownerShortName;
  }
  return trimmed;
}
