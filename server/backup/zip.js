import zlib from 'node:zlib';

const LFH_SIG = 0x04034b50;
const CDH_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buffer) {
  if (typeof zlib.crc32 === 'function') {
    return zlib.crc32(buffer) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export class ZipValidationError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ZipValidationError';
    this.status = status;
  }
}

export function sanitizeArchiveEntryPath(rawPath) {
  if (typeof rawPath !== 'string' || rawPath.length === 0 || rawPath.length > 512) {
    throw new ZipValidationError('Invalid archive entry path.');
  }
  if (rawPath.includes('\0') || rawPath.includes('\\')) {
    throw new ZipValidationError(`Unsafe archive entry path: "${rawPath}"`);
  }
  if (rawPath.startsWith('/') || rawPath.startsWith('.') || /^[a-zA-Z]:/.test(rawPath)) {
    throw new ZipValidationError(`Unsafe archive entry path: "${rawPath}"`);
  }
  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || !/^[a-zA-Z0-9._-]+$/.test(seg)) {
      throw new ZipValidationError(`Unsafe archive path segment: "${seg}"`);
    }
  }
  return segments.join('/');
}

function getDosDateTime(date = new Date()) {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Builds a deterministic, standard PKZIP archive from `{ name, data }` entries.
 */
export function buildZipArchive(entries, { maxArchiveBytes = null, timestamp = new Date() } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new ZipValidationError('Cannot create an empty ZIP archive.');
  }

  const seen = new Set();
  const { dosTime, dosDate } = getDosDateTime(timestamp);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = sanitizeArchiveEntryPath(entry?.name);
    if (seen.has(safeName)) {
      throw new ZipValidationError(`Duplicate archive entry path: ${safeName}`);
    }
    seen.add(safeName);

    const nameBuf = Buffer.from(safeName, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
    const crc = computeCrc32(rawBuf);
    const deflated = zlib.deflateRawSync(rawBuf, { level: 6 });
    const useDeflate = deflated.length < rawBuf.length;
    const method = useDeflate ? 8 : 0;
    const payload = useDeflate ? deflated : rawBuf;

    const lfh = Buffer.alloc(30 + nameBuf.length);
    lfh.writeUInt32LE(LFH_SIG, 0);
    lfh.writeUInt16LE(20, 4); // version needed to extract (2.0)
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8);
    lfh.writeUInt16LE(dosTime, 10);
    lfh.writeUInt16LE(dosDate, 12);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(rawBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28); // extra len
    nameBuf.copy(lfh, 30);

    const cdh = Buffer.alloc(46 + nameBuf.length);
    cdh.writeUInt32LE(CDH_SIG, 0);
    cdh.writeUInt16LE(0x0314, 4); // Unix + spec 2.0
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0x0800, 8);
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(dosTime, 12);
    cdh.writeUInt16LE(dosDate, 14);
    cdh.writeUInt32LE(crc, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(rawBuf.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt16LE(0, 34);
    cdh.writeUInt16LE(0, 36);
    cdh.writeUInt32LE((0o100644 << 16) >>> 0, 38); // regular file rw-r--r--
    cdh.writeUInt32LE(offset, 42);
    nameBuf.copy(cdh, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    offset += lfh.length + payload.length;

    if (maxArchiveBytes && offset > maxArchiveBytes) {
      throw new ZipValidationError(
        `Backup archive exceeds maximum allowed size (${maxArchiveBytes} bytes).`,
        413
      );
    }
  }

  const cdBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // CD start disk
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment length

  const archive = Buffer.concat([...localParts, cdBuffer, eocd]);
  if (maxArchiveBytes && archive.length > maxArchiveBytes) {
    throw new ZipValidationError(
      `Backup archive exceeds maximum allowed size (${maxArchiveBytes} bytes).`,
      413
    );
  }
  return archive;
}

function findEocdOffset(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Strictly parses and validates a PKZIP archive, verifying CRC-32, bounds, compression limits,
 * and path safety to reject corrupted files, symlinks, path traversal, and zip bombs.
 */
export function parseAndValidateZipArchive(
  zipBuffer,
  {
    maxArchiveBytes = 104857600,
    maxEntries = 5000,
    maxSingleFileBytes = 67108864,
    maxTotalUncompressedBytes = 268435456,
    maxCompressionRatio = 250,
  } = {}
) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < 22) {
    throw new ZipValidationError('Invalid or truncated ZIP archive.');
  }
  if (maxArchiveBytes && zipBuffer.length > maxArchiveBytes) {
    throw new ZipValidationError(
      `Backup archive exceeds maximum allowed size (${maxArchiveBytes} bytes).`,
      413
    );
  }

  const eocdOffset = findEocdOffset(zipBuffer);
  if (eocdOffset < 0) {
    throw new ZipValidationError('Corrupted ZIP archive: missing End of Central Directory.');
  }

  const diskNum = zipBuffer.readUInt16LE(eocdOffset + 4);
  const cdDiskNum = zipBuffer.readUInt16LE(eocdOffset + 6);
  const diskEntries = zipBuffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (diskNum !== 0 || cdDiskNum !== 0 || diskEntries !== totalEntries) {
    throw new ZipValidationError('Unsupported multi-disk or mismatched ZIP central directory.');
  }
  if (totalEntries === 0 || totalEntries > maxEntries) {
    throw new ZipValidationError(`Invalid archive entry count (${totalEntries}).`);
  }
  if (cdOffset + cdSize !== eocdOffset || cdOffset >= eocdOffset) {
    throw new ZipValidationError('Corrupted ZIP archive: central directory bounds mismatch.');
  }

  const files = new Map();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > eocdOffset) {
      throw new ZipValidationError('Corrupted ZIP central directory header.');
    }
    if (zipBuffer.readUInt32LE(cursor) !== CDH_SIG) {
      throw new ZipValidationError('Corrupted ZIP central directory signature.');
    }

    const flags = zipBuffer.readUInt16LE(cursor + 8);
    const method = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLen = zipBuffer.readUInt16LE(cursor + 28);
    const extraLen = zipBuffer.readUInt16LE(cursor + 30);
    const commentLen = zipBuffer.readUInt16LE(cursor + 32);
    const extAttrs = zipBuffer.readUInt32LE(cursor + 38);
    const lfhOffset = zipBuffer.readUInt32LE(cursor + 42);

    const headerEnd = cursor + 46 + nameLen + extraLen + commentLen;
    if (headerEnd > eocdOffset) {
      throw new ZipValidationError('Truncated ZIP central directory record.');
    }

    if ((flags & 0x0001) !== 0) {
      throw new ZipValidationError('Unsupported ZIP-level encryption flag; use Slambook envelope encryption.');
    }
    if (method !== 0 && method !== 8) {
      throw new ZipValidationError(`Unsupported ZIP compression method (${method}).`);
    }

    const unixMode = (extAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      throw new ZipValidationError('Symbolic links are not permitted in backup archives.');
    }

    const rawName = zipBuffer.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    const safeName = sanitizeArchiveEntryPath(rawName);
    if (files.has(safeName)) {
      throw new ZipValidationError(`Duplicate entry in ZIP archive: ${safeName}`);
    }

    if (uncompressedSize > maxSingleFileBytes) {
      throw new ZipValidationError(`Archive entry "${safeName}" exceeds max single file size.`, 413);
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalUncompressedBytes) {
      throw new ZipValidationError('Total uncompressed archive size exceeds safety limit.', 413);
    }
    if (
      uncompressedSize > 1024 * 1024 &&
      (compressedSize === 0 || uncompressedSize / compressedSize > maxCompressionRatio)
    ) {
      throw new ZipValidationError(`Suspicious compression ratio on archive entry "${safeName}".`, 400);
    }

    if (lfhOffset + 30 > cdOffset || zipBuffer.readUInt32LE(lfhOffset) !== LFH_SIG) {
      throw new ZipValidationError(`Corrupted local file header for "${safeName}".`);
    }
    const lfhNameLen = zipBuffer.readUInt16LE(lfhOffset + 26);
    const lfhExtraLen = zipBuffer.readUInt16LE(lfhOffset + 28);
    const dataStart = lfhOffset + 30 + lfhNameLen + lfhExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new ZipValidationError(`Corrupted compressed payload bounds for "${safeName}".`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) {
      if (compressedSize !== uncompressedSize) {
        throw new ZipValidationError(`Stored entry size mismatch for "${safeName}".`);
      }
      data = Buffer.from(compressedSlice);
    } else {
      try {
        data = zlib.inflateRawSync(compressedSlice, { maxOutputLength: maxSingleFileBytes });
      } catch {
        throw new ZipValidationError(`Corrupted deflate stream for "${safeName}".`);
      }
      if (data.length !== uncompressedSize) {
        throw new ZipValidationError(`Uncompressed size mismatch for "${safeName}".`);
      }
    }

    const actualCrc = computeCrc32(data);
    if (actualCrc !== expectedCrc) {
      throw new ZipValidationError(`CRC-32 mismatch for archive entry "${safeName}".`);
    }

    files.set(safeName, data);
    cursor = headerEnd;
  }

  if (cursor !== eocdOffset) {
    throw new ZipValidationError('Unexpected trailing bytes in ZIP central directory.');
  }

  return files;
}
