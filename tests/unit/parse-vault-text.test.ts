import { describe, expect, it } from "vitest";
import { encryptAes128EcbBase64 } from "../../src/features/vault/crypto/aes-ecb";
import { parseVaultText } from "../../src/features/vault/parser/parse-vault-text";

describe("parseVaultText", () => {
  const key = "testkey123456789";
  const c1 = encryptAes128EcbBase64("alpha123", key);
  const c2 = encryptAes128EcbBase64("beta456", key);
  const cLong = encryptAes128EcbBase64("ghp_1234567890abcdefghijklmnopqrstuvwxyz1234", key);

  it("parses informal multi-line password notes with metadata headers, categories, URLs, and emails", () => {
    const raw = [
      "password",
      "https://www.devglan.com/online-tools/aes-encryption-decryption",
      "ECB / 128 / base64",
      "회사",
      "portal, vpn",
      `alice / ${c1}`,
      "mobileotp",
      c2,
      "https://admin.example.com/",
      `alice / ${c2}`,
      "",
      "example.co.kr",
      "nginx",
      `ops / ${c1}`,
      "github token",
      `ops / ${cLong}`,
      "https://app.diagrams.net/",
      "https://www.storage.example.com/",
      "user1@example.com",
      "user2@example.com"
    ].join("\n");

    const parsed = parseVaultText(raw);

    expect(parsed).toEqual([
      {
        service: "portal, vpn",
        category: "회사",
        url: "",
        username: "alice",
        encryptedPassword: c1,
        memo: ""
      },
      {
        service: "mobileotp",
        category: "회사",
        url: "",
        username: "",
        encryptedPassword: c2,
        memo: ""
      },
      {
        service: "admin.example.com",
        category: "회사",
        url: "https://admin.example.com/",
        username: "alice",
        encryptedPassword: c2,
        memo: ""
      },
      {
        service: "example.co.kr - nginx",
        category: "",
        url: "https://example.co.kr",
        username: "ops",
        encryptedPassword: c1,
        memo: ""
      },
      {
        service: "github token",
        category: "",
        url: "",
        username: "ops",
        encryptedPassword: cLong,
        memo: ""
      },
      {
        service: "app.diagrams.net",
        category: "",
        url: "https://app.diagrams.net/",
        username: "",
        encryptedPassword: "",
        memo: ""
      },
      {
        service: "storage.example.com",
        category: "",
        url: "https://www.storage.example.com/",
        username: "user1@example.com",
        encryptedPassword: "",
        memo: ""
      },
      {
        service: "storage.example.com",
        category: "",
        url: "https://www.storage.example.com/",
        username: "user2@example.com",
        encryptedPassword: "",
        memo: ""
      }
    ]);
  });

  it("parses pipe-delimited rows", () => {
    const raw = `gmail | demo@example.com | ${c1} | 개인 | https://mail.google.com | main account`;
    const parsed = parseVaultText(raw);

    expect(parsed).toEqual([
      {
        service: "gmail",
        username: "demo@example.com",
        encryptedPassword: c1,
        category: "개인",
        url: "https://mail.google.com",
        memo: "main account"
      }
    ]);
  });
});
