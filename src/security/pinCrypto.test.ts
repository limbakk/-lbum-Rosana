import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PBKDF2_ITERATIONS,
  isValidPinFormat,
  computeLockoutDurationMs,
  getLockoutRemainingSeconds,
  formatRemainingWaitSpanish,
  timingSafeEqualBytes,
  createPinConfig,
  verifyPinAgainstConfig,
  encryptLocalBytes,
  decryptLocalBytes,
} from './pinCrypto';
import {
  CANONICAL_ALBUM_PATH,
  CANONICAL_ALBUM_SLUG,
  buildPermanentNfcUrl,
  parseAlbumEntryRoute,
} from '../utils/nfcRouting';

describe('isValidPinFormat', () => {
  it('accepts numeric PINs between 4 and 8 digits', () => {
    assert.equal(isValidPinFormat('1234'), true);
    assert.equal(isValidPinFormat('000000'), true);
    assert.equal(isValidPinFormat('98765432'), true);
  });

  it('rejects empty, too short, too long, or non-numeric strings', () => {
    assert.equal(isValidPinFormat(''), false);
    assert.equal(isValidPinFormat('123'), false);
    assert.equal(isValidPinFormat('123456789'), false);
    assert.equal(isValidPinFormat('12a4'), false);
    assert.equal(isValidPinFormat('12 4'), false);
    assert.equal(isValidPinFormat('12-34'), false);
  });
});

describe('lockout backoff helpers', () => {
  it('allows first 3 attempts without lockout then backs off exponentially capped at 300s', () => {
    assert.equal(computeLockoutDurationMs(0), 0);
    assert.equal(computeLockoutDurationMs(1), 0);
    assert.equal(computeLockoutDurationMs(2), 0);
    assert.equal(computeLockoutDurationMs(3), 0);
    assert.equal(computeLockoutDurationMs(4), 15_000);
    assert.equal(computeLockoutDurationMs(5), 30_000);
    assert.equal(computeLockoutDurationMs(6), 60_000);
    assert.equal(computeLockoutDurationMs(7), 120_000);
    assert.equal(computeLockoutDurationMs(8), 240_000);
    assert.equal(computeLockoutDurationMs(9), 300_000);
    assert.equal(computeLockoutDurationMs(20), 300_000);
  });

  it('computes remaining lockout seconds safely', () => {
    assert.equal(getLockoutRemainingSeconds(0, 1000), 0);
    assert.equal(getLockoutRemainingSeconds(1000, 1000), 0);
    assert.equal(getLockoutRemainingSeconds(999, 1000), 0);
    assert.equal(getLockoutRemainingSeconds(2001, 1000), 2);
    assert.equal(getLockoutRemainingSeconds(16_000, 1000), 15);
  });

  it('formats wait durations in natural Spanish', () => {
    assert.equal(formatRemainingWaitSpanish(0), '0 segundos');
    assert.equal(formatRemainingWaitSpanish(1), '1 segundo');
    assert.equal(formatRemainingWaitSpanish(15), '15 segundos');
    assert.equal(formatRemainingWaitSpanish(60), '1 minuto');
    assert.equal(formatRemainingWaitSpanish(120), '2 minutos');
    assert.equal(formatRemainingWaitSpanish(75), '1 min 15 s');
  });
});

describe('timingSafeEqualBytes', () => {
  it('matches identical arrays and rejects differences or mismatched lengths', () => {
    assert.equal(
      timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])),
      true,
    );
    assert.equal(
      timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])),
      false,
    );
    assert.equal(
      timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2])),
      false,
    );
  });
});

describe('createPinConfig and verifyPinAgainstConfig', () => {
  it('derives PBKDF2-SHA256 hash with unique random salt and verifies accurately', async () => {
    const configA = await createPinConfig('2468', 5, 1000);
    const configB = await createPinConfig('2468', 5, 1000);

    assert.equal(configA.algorithm, 'PBKDF2-SHA256');
    assert.equal(configA.iterations, PBKDF2_ITERATIONS);
    assert.equal(configA.autoLockMinutes, 5);
    assert.equal(configA.failedAttempts, 0);
    assert.equal(configA.lockoutUntil, 0);
    assert.notEqual(configA.hashBase64, '2468');
    assert.notEqual(configA.saltBase64, configB.saltBase64);
    assert.notEqual(configA.hashBase64, configB.hashBase64);
    assert.equal(JSON.stringify(configA).includes('2468'), false);

    assert.equal(await verifyPinAgainstConfig('2468', configA), true);
    assert.equal(await verifyPinAgainstConfig('2469', configA), false);
    assert.equal(await verifyPinAgainstConfig('abcd', configA), false);
  });

  it('rejects invalid PIN formats during creation', async () => {
    await assert.rejects(() => createPinConfig('12'));
    await assert.rejects(() => createPinConfig('12ab'));
  });
});

describe('AES-256-GCM local encryption helpers', () => {
  it('round-trips bytes with correct passphrase and rejects wrong passphrase', async () => {
    const sample = new TextEncoder().encode('recuerdo-familiar-2026');
    const encrypted = await encryptLocalBytes(sample, 'clave-local-segura');

    assert.equal(encrypted.algorithm, 'AES-GCM-256');
    assert.equal(encrypted.ciphertextBase64.includes('recuerdo'), false);

    const decrypted = await decryptLocalBytes(encrypted, 'clave-local-segura');
    assert.equal(new TextDecoder().decode(decrypted), 'recuerdo-familiar-2026');

    await assert.rejects(() => decryptLocalBytes(encrypted, 'clave-incorrecta'));
  });
});

describe('NFC routing utilities', () => {
  it('builds a clean canonical permanent URL without sensitive params', () => {
    assert.equal(
      buildPermanentNfcUrl('https://ejemplo.app/'),
      `https://ejemplo.app${CANONICAL_ALBUM_PATH}`,
    );
    assert.equal(
      buildPermanentNfcUrl('https://ejemplo.app'),
      'https://ejemplo.app/album/rosana-diaz-lopez',
    );
  });

  it('parses canonical path, hash alias, query alias, and default root accurately', () => {
    assert.deepEqual(parseAlbumEntryRoute(CANONICAL_ALBUM_PATH), {
      isDirectAlbumEntry: true,
      isCanonicalPath: true,
      viaNfcParam: false,
    });
    assert.deepEqual(parseAlbumEntryRoute(`${CANONICAL_ALBUM_PATH}/`), {
      isDirectAlbumEntry: true,
      isCanonicalPath: true,
      viaNfcParam: false,
    });
    assert.deepEqual(parseAlbumEntryRoute('/', `#${CANONICAL_ALBUM_PATH}`), {
      isDirectAlbumEntry: true,
      isCanonicalPath: false,
      viaNfcParam: false,
    });
    assert.deepEqual(parseAlbumEntryRoute('/', '', '?acceso=nfc'), {
      isDirectAlbumEntry: true,
      isCanonicalPath: false,
      viaNfcParam: true,
    });
    assert.deepEqual(
      parseAlbumEntryRoute('/', '', `?album=${CANONICAL_ALBUM_SLUG}`),
      {
        isDirectAlbumEntry: true,
        isCanonicalPath: false,
        viaNfcParam: true,
      },
    );
    assert.deepEqual(parseAlbumEntryRoute('/'), {
      isDirectAlbumEntry: false,
      isCanonicalPath: false,
      viaNfcParam: false,
    });
    assert.deepEqual(parseAlbumEntryRoute('/otro-sitio'), {
      isDirectAlbumEntry: false,
      isCanonicalPath: false,
      viaNfcParam: false,
    });
  });
});
