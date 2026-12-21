export const AES_128_KEY_BYTES = 16;
const AES_BLOCK_SIZE = 16;

// FIPS-197 AES S-box
const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16
]);

const INV_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i += 1) {
  INV_SBOX[SBOX[i]] = i;
}

const RCON = new Uint8Array([0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36]);

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64_ALPHABET.length; i += 1) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i;
}

const utf8Encoder = new TextEncoder();
const strictUtf8Decoder = new TextDecoder("utf-8", { fatal: true });

function xtime(value: number): number {
  return ((value << 1) ^ (((value >> 7) & 1) * 0x1b)) & 0xff;
}

function gmul(a: number, b: number): number {
  let result = 0;
  let multiplicand = a;
  let multiplier = b;

  for (let i = 0; i < 8; i += 1) {
    if ((multiplier & 1) !== 0) {
      result ^= multiplicand;
    }
    multiplicand = xtime(multiplicand);
    multiplier >>= 1;
  }

  return result;
}

function expandKey128(key: Uint8Array): Uint8Array {
  const roundKeys = new Uint8Array(176);
  roundKeys.set(key, 0);

  let bytesGenerated = 16;
  let rconIndex = 0;
  const temp = new Uint8Array(4);

  while (bytesGenerated < 176) {
    temp[0] = roundKeys[bytesGenerated - 4];
    temp[1] = roundKeys[bytesGenerated - 3];
    temp[2] = roundKeys[bytesGenerated - 2];
    temp[3] = roundKeys[bytesGenerated - 1];

    if (bytesGenerated % 16 === 0) {
      const t = temp[0];
      temp[0] = SBOX[temp[1]] ^ RCON[rconIndex];
      temp[1] = SBOX[temp[2]];
      temp[2] = SBOX[temp[3]];
      temp[3] = SBOX[t];
      rconIndex += 1;
    }

    for (let i = 0; i < 4; i += 1) {
      roundKeys[bytesGenerated] = roundKeys[bytesGenerated - 16] ^ temp[i];
      bytesGenerated += 1;
    }
  }

  return roundKeys;
}

function addRoundKey(state: Uint8Array, roundKeys: Uint8Array, round: number): void {
  const offset = round * 16;
  for (let i = 0; i < 16; i += 1) {
    state[i] ^= roundKeys[offset + i];
  }
}

function subBytes(state: Uint8Array): void {
  for (let i = 0; i < 16; i += 1) {
    state[i] = SBOX[state[i]];
  }
}

function invSubBytes(state: Uint8Array): void {
  for (let i = 0; i < 16; i += 1) {
    state[i] = INV_SBOX[state[i]];
  }
}

function shiftRows(state: Uint8Array): void {
  let t = state[1];
  state[1] = state[5];
  state[5] = state[9];
  state[9] = state[13];
  state[13] = t;

  t = state[2];
  state[2] = state[10];
  state[10] = t;
  t = state[6];
  state[6] = state[14];
  state[14] = t;

  t = state[15];
  state[15] = state[11];
  state[11] = state[7];
  state[7] = state[3];
  state[3] = t;
}

function invShiftRows(state: Uint8Array): void {
  let t = state[13];
  state[13] = state[9];
  state[9] = state[5];
  state[5] = state[1];
  state[1] = t;

  t = state[2];
  state[2] = state[10];
  state[10] = t;
  t = state[6];
  state[6] = state[14];
  state[14] = t;

  t = state[3];
  state[3] = state[7];
  state[7] = state[11];
  state[11] = state[15];
  state[15] = t;
}

function mixColumns(state: Uint8Array): void {
  for (let c = 0; c < 4; c += 1) {
    const i = c * 4;
    const s0 = state[i];
    const s1 = state[i + 1];
    const s2 = state[i + 2];
    const s3 = state[i + 3];

    state[i] = gmul(s0, 2) ^ gmul(s1, 3) ^ s2 ^ s3;
    state[i + 1] = s0 ^ gmul(s1, 2) ^ gmul(s2, 3) ^ s3;
    state[i + 2] = s0 ^ s1 ^ gmul(s2, 2) ^ gmul(s3, 3);
    state[i + 3] = gmul(s0, 3) ^ s1 ^ s2 ^ gmul(s3, 2);
  }
}

function invMixColumns(state: Uint8Array): void {
  for (let c = 0; c < 4; c += 1) {
    const i = c * 4;
    const s0 = state[i];
    const s1 = state[i + 1];
    const s2 = state[i + 2];
    const s3 = state[i + 3];

    state[i] = gmul(s0, 14) ^ gmul(s1, 11) ^ gmul(s2, 13) ^ gmul(s3, 9);
    state[i + 1] = gmul(s0, 9) ^ gmul(s1, 14) ^ gmul(s2, 11) ^ gmul(s3, 13);
    state[i + 2] = gmul(s0, 13) ^ gmul(s1, 9) ^ gmul(s2, 14) ^ gmul(s3, 11);
    state[i + 3] = gmul(s0, 11) ^ gmul(s1, 13) ^ gmul(s2, 9) ^ gmul(s3, 14);
  }
}

function encryptBlock(block: Uint8Array, roundKeys: Uint8Array): Uint8Array {
  const state = new Uint8Array(block);
  addRoundKey(state, roundKeys, 0);

  for (let round = 1; round <= 9; round += 1) {
    subBytes(state);
    shiftRows(state);
    mixColumns(state);
    addRoundKey(state, roundKeys, round);
  }

  subBytes(state);
  shiftRows(state);
  addRoundKey(state, roundKeys, 10);

  return state;
}

function decryptBlock(block: Uint8Array, roundKeys: Uint8Array): Uint8Array {
  const state = new Uint8Array(block);
  addRoundKey(state, roundKeys, 10);

  for (let round = 9; round >= 1; round -= 1) {
    invShiftRows(state);
    invSubBytes(state);
    addRoundKey(state, roundKeys, round);
    invMixColumns(state);
  }

  invShiftRows(state);
  invSubBytes(state);
  addRoundKey(state, roundKeys, 0);

  return state;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let output = "";

  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const hasB1 = i + 1 < bytes.length;
    const hasB2 = i + 2 < bytes.length;
    const b1 = hasB1 ? bytes[i + 1] : 0;
    const b2 = hasB2 ? bytes[i + 2] : 0;

    const triple = (b0 << 16) | (b1 << 8) | b2;

    output += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    output += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    output += hasB1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : "=";
    output += hasB2 ? BASE64_ALPHABET[triple & 0x3f] : "=";
  }

  return output;
}

export function base64ToBytes(input: string): Uint8Array {
  const normalized = input.trim();

  if (normalized.length === 0 || normalized.length % 4 !== 0) {
    throw new Error("Invalid Base64 length");
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    throw new Error("Invalid Base64 characters");
  }

  const paddingLength = normalized.endsWith("==") ? 2 : normalized.endsWith("=") ? 1 : 0;
  const outputLength = (normalized.length / 4) * 3 - paddingLength;
  const bytes = new Uint8Array(outputLength);

  let byteOffset = 0;
  for (let i = 0; i < normalized.length; i += 4) {
    const c0 = BASE64_LOOKUP[normalized.charCodeAt(i)];
    const c1 = BASE64_LOOKUP[normalized.charCodeAt(i + 1)];
    const c2Char = normalized.charCodeAt(i + 2);
    const c3Char = normalized.charCodeAt(i + 3);
    const c2 = c2Char === 61 ? 0 : BASE64_LOOKUP[c2Char];
    const c3 = c3Char === 61 ? 0 : BASE64_LOOKUP[c3Char];

    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) {
      throw new Error("Invalid Base64 sequence");
    }

    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;

    if (byteOffset < outputLength) {
      bytes[byteOffset] = (triple >> 16) & 0xff;
      byteOffset += 1;
    }
    if (byteOffset < outputLength) {
      bytes[byteOffset] = (triple >> 8) & 0xff;
      byteOffset += 1;
    }
    if (byteOffset < outputLength) {
      bytes[byteOffset] = triple & 0xff;
      byteOffset += 1;
    }
  }

  return bytes;
}

export function getUtf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).length;
}

export function isValidAes128Key(secretKey: string): boolean {
  return getUtf8ByteLength(secretKey) === AES_128_KEY_BYTES;
}

function resolveKeyBytes(secretKey: string): Uint8Array {
  const keyBytes = utf8Encoder.encode(secretKey);
  if (keyBytes.length !== AES_128_KEY_BYTES) {
    throw new Error(`Secret key must be exactly 16 bytes (got ${keyBytes.length} bytes)`);
  }
  return keyBytes;
}

function applyPkcs7Padding(data: Uint8Array): Uint8Array {
  const padLength = AES_BLOCK_SIZE - (data.length % AES_BLOCK_SIZE);
  const padded = new Uint8Array(data.length + padLength);
  padded.set(data, 0);
  padded.fill(padLength, data.length);
  return padded;
}

function stripPkcs7Padding(data: Uint8Array): Uint8Array {
  if (data.length === 0 || data.length % AES_BLOCK_SIZE !== 0) {
    throw new Error("Invalid decrypted block length");
  }

  const padLength = data[data.length - 1];
  if (padLength < 1 || padLength > AES_BLOCK_SIZE) {
    throw new Error("Invalid PKCS5/PKCS7 padding (wrong secret key or corrupted ciphertext)");
  }

  for (let i = data.length - padLength; i < data.length; i += 1) {
    if (data[i] !== padLength) {
      throw new Error("Invalid PKCS5/PKCS7 padding (wrong secret key or corrupted ciphertext)");
    }
  }

  return data.subarray(0, data.length - padLength);
}

export function isLikelyAesBase64Ciphertext(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 24 || trimmed.length % 4 !== 0) {
    return false;
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    return false;
  }

  try {
    const decoded = base64ToBytes(trimmed);
    return decoded.length >= AES_BLOCK_SIZE && decoded.length % AES_BLOCK_SIZE === 0;
  } catch {
    return false;
  }
}

export function encryptAes128EcbBase64(plaintext: string, secretKey: string): string {
  const keyBytes = resolveKeyBytes(secretKey);
  const roundKeys = expandKey128(keyBytes);
  const plainBytes = utf8Encoder.encode(plaintext);
  const padded = applyPkcs7Padding(plainBytes);
  const encrypted = new Uint8Array(padded.length);

  for (let offset = 0; offset < padded.length; offset += AES_BLOCK_SIZE) {
    const block = padded.subarray(offset, offset + AES_BLOCK_SIZE);
    encrypted.set(encryptBlock(block, roundKeys), offset);
  }

  return bytesToBase64(encrypted);
}

export function decryptAes128EcbBase64(base64Ciphertext: string, secretKey: string): string {
  const keyBytes = resolveKeyBytes(secretKey);
  const cipherBytes = base64ToBytes(base64Ciphertext);

  if (cipherBytes.length === 0 || cipherBytes.length % AES_BLOCK_SIZE !== 0) {
    throw new Error("Ciphertext length must be a non-empty multiple of 16 bytes");
  }

  const roundKeys = expandKey128(keyBytes);
  const decrypted = new Uint8Array(cipherBytes.length);

  for (let offset = 0; offset < cipherBytes.length; offset += AES_BLOCK_SIZE) {
    const block = cipherBytes.subarray(offset, offset + AES_BLOCK_SIZE);
    decrypted.set(decryptBlock(block, roundKeys), offset);
  }

  const unpadded = stripPkcs7Padding(decrypted);

  try {
    return strictUtf8Decoder.decode(unpadded);
  } catch {
    throw new Error("Decrypted data is not valid UTF-8 (wrong secret key)");
  }
}

export function tryDecryptAes128EcbBase64(
  base64Ciphertext: string,
  secretKey: string
): { ok: true; value: string } | { ok: false; error: string } {
  try {
    return {
      ok: true,
      value: decryptAes128EcbBase64(base64Ciphertext, secretKey)
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  }
}
