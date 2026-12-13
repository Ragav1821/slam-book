import crypto from 'node:crypto';

export const SECRETS_ENVELOPE_FORMAT = 'slambook-encrypted-secrets-v1';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 32;

export class BackupCryptoError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'BackupCryptoError';
    this.status = status;
  }
}

export function resolveConfiguredBackupEncryptionKey(overrideKey = null) {
  const raw =
    overrideKey !== null && overrideKey !== undefined
      ? String(overrideKey).trim()
      : String(process.env.BACKUP_ENCRYPTION_KEY || '').trim();
  if (!raw || raw === 'replace-with-random-64-hex-or-passphrase') {
    return null;
  }
  return raw;
}

/**
 * Encrypts owner PIN hash/salt and HMAC signing secret with AES-256-GCM + scrypt KDF.
 * Ordinary backups never store plaintext secrets; decrypted material is never logged.
 */
export function encryptSecretsPayload(
  { pinSalt, pinHash, hmacSecret },
  passphrase,
  { backupId, backupSchema }
) {
  const keyText = String(passphrase || '').trim();
  if (!keyText) {
    throw new BackupCryptoError('Encryption passphrase is required to encrypt secrets.', 400);
  }
  if (!hmacSecret || String(hmacSecret).length < 32) {
    throw new BackupCryptoError('Valid HMAC secret is missing for encryption.', 500);
  }

  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const derivedKey = crypto.scryptSync(keyText, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });

  try {
    const aad = Buffer.from(`${backupSchema}:${backupId}`, 'utf8');
    const cipher = crypto.createCipheriv('aes-256-gcm', derivedKey, iv);
    cipher.setAAD(aad);
    const plaintext = Buffer.from(
      JSON.stringify({
        backupId: String(backupId),
        backupSchema: String(backupSchema),
        pinSalt: String(pinSalt || ''),
        pinHash: String(pinHash || ''),
        hmacSecret: String(hmacSecret),
        exportedAt: new Date().toISOString(),
      }),
      'utf8'
    );
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();

    return {
      format: SECRETS_ENVELOPE_FORMAT,
      algorithm: 'aes-256-gcm',
      kdf: 'scrypt',
      kdfParams: { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, keyLen: KEY_LEN },
      saltHex: salt.toString('hex'),
      ivHex: iv.toString('hex'),
      authTagHex: authTag.toString('hex'),
      ciphertextB64: ciphertext.toString('base64'),
    };
  } finally {
    derivedKey.fill(0);
  }
}

export function decryptSecretsPayload(envelope, passphrase, { backupId, backupSchema }) {
  const keyText = String(passphrase || '').trim();
  if (!keyText) {
    throw new BackupCryptoError(
      'This backup contains encrypted secrets (`secrets.enc.json`). Provide a valid decryption key or BACKUP_ENCRYPTION_KEY.',
      400
    );
  }
  if (
    !envelope ||
    typeof envelope !== 'object' ||
    envelope.format !== SECRETS_ENVELOPE_FORMAT ||
    envelope.algorithm !== 'aes-256-gcm' ||
    envelope.kdf !== 'scrypt'
  ) {
    throw new BackupCryptoError('Unsupported encrypted secrets envelope format.', 400);
  }

  const salt = Buffer.from(String(envelope.saltHex || ''), 'hex');
  const iv = Buffer.from(String(envelope.ivHex || ''), 'hex');
  const authTag = Buffer.from(String(envelope.authTagHex || ''), 'hex');
  const ciphertext = Buffer.from(String(envelope.ciphertextB64 || ''), 'base64');

  if (salt.length !== 16 || iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
    throw new BackupCryptoError('Malformed encrypted secrets envelope.', 400);
  }

  const N = Number(envelope.kdfParams?.N || SCRYPT_N);
  const r = Number(envelope.kdfParams?.r || SCRYPT_R);
  const p = Number(envelope.kdfParams?.p || SCRYPT_P);
  const keyLen = Number(envelope.kdfParams?.keyLen || KEY_LEN);
  if (N > 65536 || r > 16 || p > 4 || keyLen !== KEY_LEN) {
    throw new BackupCryptoError('Rejected unsupported key derivation parameters.', 400);
  }

  const derivedKey = crypto.scryptSync(keyText, salt, keyLen, { N, r, p });
  try {
    const aad = Buffer.from(`${backupSchema}:${backupId}`, 'utf8');
    const decipher = crypto.createDecipheriv('aes-256-gcm', derivedKey, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    if (parsed.backupId !== backupId || parsed.backupSchema !== backupSchema) {
      throw new BackupCryptoError('Encrypted secrets metadata mismatch.', 400);
    }
    if (typeof parsed.hmacSecret !== 'string' || parsed.hmacSecret.length < 32) {
      throw new BackupCryptoError('Decrypted secrets payload is incomplete.', 400);
    }
    return {
      pinSalt: String(parsed.pinSalt || ''),
      pinHash: String(parsed.pinHash || ''),
      hmacSecret: String(parsed.hmacSecret),
    };
  } catch (err) {
    if (err instanceof BackupCryptoError) throw err;
    throw new BackupCryptoError('Failed to decrypt secrets envelope (invalid key or tampered archive).', 400);
  } finally {
    derivedKey.fill(0);
  }
}
