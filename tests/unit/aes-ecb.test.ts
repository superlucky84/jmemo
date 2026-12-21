import { createCipheriv, createDecipheriv } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptAes128EcbBase64,
  encryptAes128EcbBase64,
  getUtf8ByteLength,
  isLikelyAesBase64Ciphertext,
  isValidAes128Key,
  tryDecryptAes128EcbBase64
} from "../../src/features/vault/crypto/aes-ecb";

function nodeEncryptAes128Ecb(plaintext: string, key: string): string {
  const cipher = createCipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  cipher.setAutoPadding(true);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return encrypted.toString("base64");
}

function nodeDecryptAes128Ecb(base64Ciphertext: string, key: string): string {
  const decipher = createDecipheriv("aes-128-ecb", Buffer.from(key, "utf8"), null);
  decipher.setAutoPadding(true);
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(base64Ciphertext, "base64")),
    decipher.final()
  ]);
  return decrypted.toString("utf8");
}

describe("AES-128-ECB + PKCS5Padding + Base64", () => {
  const key = "1234567890abcdef";

  it("matches Node.js crypto aes-128-ecb identically across block boundaries and UTF-8", () => {
    const samples = [
      "",
      "a",
      "P@ssw0rd!",
      "exactly16bytes!!",
      "17-bytes-boundary",
      "ghp_1234567890abcdefghijklmnopqrstuvwxyzABCD",
      "한글비밀번호!@#2026🔐"
    ];

    for (const sample of samples) {
      const expectedCiphertext = nodeEncryptAes128Ecb(sample, key);
      const actualCiphertext = encryptAes128EcbBase64(sample, key);

      expect(actualCiphertext).toBe(expectedCiphertext);
      expect(decryptAes128EcbBase64(actualCiphertext, key)).toBe(sample);
      expect(nodeDecryptAes128Ecb(actualCiphertext, key)).toBe(sample);
      expect(isLikelyAesBase64Ciphertext(actualCiphertext)).toBe(true);
    }
  });

  it("validates 16-byte UTF-8 secret key length", () => {
    expect(isValidAes128Key("1234567890abcdef")).toBe(true);
    expect(isValidAes128Key("short")).toBe(false);
    expect(isValidAes128Key("1234567890abcdef_extra")).toBe(false);
    expect(getUtf8ByteLength("가나다라1234")).toBe(16);
    expect(isValidAes128Key("가나다라1234")).toBe(true);

    expect(() => encryptAes128EcbBase64("hello", "too-short")).toThrow(/16 bytes/);
  });

  it("fails cleanly on wrong secret key or malformed ciphertext", () => {
    const cipher = encryptAes128EcbBase64("MySecretPass#1", key);
    const wrongKey = "fedcba0987654321";

    const result = tryDecryptAes128EcbBase64(cipher, wrongKey);
    expect(result.ok).toBe(false);

    expect(tryDecryptAes128EcbBase64("not-base64!!!", key).ok).toBe(false);
    expect(tryDecryptAes128EcbBase64("YWJjZA==", key).ok).toBe(false); // 4 bytes, not 16-byte multiple
    expect(isLikelyAesBase64Ciphertext("YWJjZA==")).toBe(false);
  });
});
