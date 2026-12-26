const PIN_ITERATIONS = 210_000;
const PIN_FORMAT = 'pbkdf2-sha256';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
}

function fromHex(value: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const saltBuffer = new Uint8Array(salt).buffer as ArrayBuffer;
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBuffer, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function createPinVerifier(pin: string): Promise<string> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN must be 4 to 6 numeric digits.');
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.getRandomValues) {
    throw new Error('Secure PIN storage is unavailable in this browser.');
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const digest = await derive(pin, salt, PIN_ITERATIONS);
  return `${PIN_FORMAT}$${PIN_ITERATIONS}$${toHex(salt)}$${toHex(digest)}`;
}

export async function verifyPinVerifier(
  pin: string,
  stored: string,
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== PIN_FORMAT) {
    const legacyPin = /^\d{4,6}$/.test(stored);
    return { valid: legacyPin && pin === stored, needsUpgrade: legacyPin && pin === stored };
  }
  const iterations = Number(parts[1]);
  const salt = fromHex(parts[2]);
  const expected = fromHex(parts[3]);
  if (!Number.isSafeInteger(iterations) || iterations < 100_000 || iterations > 1_000_000 || !salt || !expected) {
    return { valid: false, needsUpgrade: false };
  }
  const actual = await derive(pin, salt, iterations);
  if (actual.length !== expected.length) return { valid: false, needsUpgrade: false };
  let difference = 0;
  for (let i = 0; i < actual.length; i++) difference |= actual[i] ^ expected[i];
  return { valid: difference === 0, needsUpgrade: false };
}
