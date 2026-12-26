import { describe, expect, it } from 'vitest';
import { createPinVerifier, verifyPinVerifier } from '../lib/pinSecurity';

describe('PIN verifier', () => {
  it('stores a salted verifier and checks the PIN without storing plaintext', async () => {
    const verifier = await createPinVerifier('4826');
    expect(verifier).not.toContain('4826');
    expect((await verifyPinVerifier('4826', verifier)).valid).toBe(true);
    expect((await verifyPinVerifier('4827', verifier)).valid).toBe(false);
  });

  it('recognizes a legacy plaintext PIN for one-time verifier upgrade', async () => {
    expect(await verifyPinVerifier('1357', '1357')).toEqual({ valid: true, needsUpgrade: true });
    expect(await verifyPinVerifier('1358', '1357')).toEqual({ valid: false, needsUpgrade: false });
  });

  it('rejects malformed PINs and malformed verifier records', async () => {
    await expect(createPinVerifier('12')).rejects.toThrow(/4 to 6/);
    expect(await verifyPinVerifier('1234', 'pbkdf2-sha256$bad$salt$digest')).toEqual({
      valid: false,
      needsUpgrade: false,
    });
  });
});
