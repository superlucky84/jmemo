import { isLikelyAesBase64Ciphertext } from "../crypto/aes-ecb";
import type { VaultEntryInput } from "../types";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CIPHER_SPEC_PATTERN = /^(ecb|cbc|gcm)\s*\/\s*(128|192|256)\s*\/\s*(base64|hex)$/i;
const META_HEADER_PATTERN = /^passwords?$/i;
const DEVGLAN_TOOL_PATTERN = /devglan\.com\/online-tools\/aes-encryption-decryption/i;

function isUrlOrDomain(line: string): boolean {
  const trimmed = line.trim();
  if (/^https?:\/\//i.test(trimmed) || /^www\./i.test(trimmed)) {
    return true;
  }

  // Matches domain names like "superlucky.co.kr" or "windscribe.com (vpn)"
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+\/?(\s+\([^)]+\))?$/i.test(trimmed);
}

function normalizeUrlAndService(line: string): { service: string; url: string } {
  const trimmed = line.trim();

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return {
        service: parsed.hostname.replace(/^www\./i, ""),
        url: trimmed
      };
    } catch {
      return { service: trimmed, url: trimmed };
    }
  }

  if (/^www\./i.test(trimmed)) {
    const normalizedUrl = `https://${trimmed}`;
    try {
      const parsed = new URL(normalizedUrl);
      return {
        service: parsed.hostname.replace(/^www\./i, ""),
        url: normalizedUrl
      };
    } catch {
      return { service: trimmed, url: normalizedUrl };
    }
  }

  const domainMatch = trimmed.match(/^([a-z0-9-]+(?:\.[a-z0-9-]+)+)(\/?)(?:\s+\(([^)]+)\))?$/i);
  if (domainMatch) {
    const host = domainMatch[1];
    const note = domainMatch[3];
    return {
      service: note ? `${host} (${note})` : host,
      url: `https://${host}`
    };
  }

  return { service: trimmed, url: "" };
}

function isStandaloneCiphertext(line: string): boolean {
  const trimmed = line.trim();
  if (trimmed.includes(" ") || trimmed.includes("/") && !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    return false;
  }
  if (isUrlOrDomain(trimmed) || EMAIL_PATTERN.test(trimmed)) {
    return false;
  }
  return isLikelyAesBase64Ciphertext(trimmed);
}

function parseSlashCredential(line: string): { username: string; encryptedPassword: string } | null {
  const separatorIndex = line.indexOf(" / ");
  if (separatorIndex < 1) {
    return null;
  }

  const left = line.slice(0, separatorIndex).trim();
  const right = line.slice(separatorIndex + 3).trim();

  if (!left || !right) {
    return null;
  }

  if (!isLikelyAesBase64Ciphertext(right)) {
    return null;
  }

  return {
    username: left,
    encryptedPassword: right
  };
}

function parsePipeEntry(line: string): VaultEntryInput | null {
  if (!line.includes("|")) {
    return null;
  }

  const parts = line.split("|").map((part) => part.trim());
  if (parts.length < 3 || !parts[0]) {
    return null;
  }

  return {
    service: parts[0],
    username: parts[1] ?? "",
    encryptedPassword: parts[2] ?? "",
    category: parts[3] ?? "",
    url: parts[4] ?? "",
    memo: parts[5] ?? ""
  };
}

/**
 * Parses unstructured multi-line password notes (or pipe-delimited rows)
 * into structured VaultEntryInput items.
 */
export function parseVaultText(rawText: string): VaultEntryInput[] {
  const lines = String(rawText ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.trim());

  const entries: VaultEntryInput[] = [];

  let currentCategory = "";
  let currentService = "";
  let currentUrl = "";
  let hasPendingHeader = false;
  let pendingHeaderIsUrl = false;
  let pendingHeaderRaw = "";

  const flushStandaloneUrlHeader = () => {
    if (hasPendingHeader && pendingHeaderIsUrl && currentService) {
      entries.push({
        service: currentService,
        category: currentCategory,
        url: currentUrl,
        username: "",
        encryptedPassword: "",
        memo: ""
      });
      hasPendingHeader = false;
      pendingHeaderIsUrl = false;
      pendingHeaderRaw = "";
    }
  };

  for (const line of lines) {
    if (!line) {
      flushStandaloneUrlHeader();
      currentCategory = "";
      currentService = "";
      currentUrl = "";
      hasPendingHeader = false;
      pendingHeaderIsUrl = false;
      pendingHeaderRaw = "";
      continue;
    }

    if (
      META_HEADER_PATTERN.test(line) ||
      DEVGLAN_TOOL_PATTERN.test(line) ||
      CIPHER_SPEC_PATTERN.test(line)
    ) {
      continue;
    }

    const pipeEntry = parsePipeEntry(line);
    if (pipeEntry) {
      flushStandaloneUrlHeader();
      entries.push(pipeEntry);
      hasPendingHeader = false;
      continue;
    }

    const slashCredential = parseSlashCredential(line);
    if (slashCredential) {
      entries.push({
        service: currentService || "untitled",
        category: currentCategory,
        url: currentUrl,
        username: slashCredential.username,
        encryptedPassword: slashCredential.encryptedPassword,
        memo: ""
      });
      hasPendingHeader = false;
      pendingHeaderIsUrl = false;
      continue;
    }

    if (isStandaloneCiphertext(line)) {
      entries.push({
        service: currentService || "untitled",
        category: currentCategory,
        url: currentUrl,
        username: "",
        encryptedPassword: line,
        memo: ""
      });
      hasPendingHeader = false;
      pendingHeaderIsUrl = false;
      continue;
    }

    if (EMAIL_PATTERN.test(line) && currentService) {
      entries.push({
        service: currentService,
        category: currentCategory,
        url: currentUrl,
        username: line,
        encryptedPassword: "",
        memo: ""
      });
      hasPendingHeader = false;
      pendingHeaderIsUrl = false;
      continue;
    }

    if (isUrlOrDomain(line)) {
      flushStandaloneUrlHeader();
      const normalized = normalizeUrlAndService(line);
      currentService = normalized.service;
      currentUrl = normalized.url;
      hasPendingHeader = true;
      pendingHeaderIsUrl = true;
      pendingHeaderRaw = line;
      continue;
    }

    // Plain label line (service name, sub-service, or category header)
    if (hasPendingHeader) {
      if (pendingHeaderIsUrl) {
        // e.g. "superlucky.co.kr" followed by "nginx"
        currentService = `${currentService} - ${line}`;
        hasPendingHeader = true;
        pendingHeaderIsUrl = false;
        pendingHeaderRaw = line;
      } else {
        // Two consecutive plain labels: treat the first as category and second as service
        // e.g. "회사" followed by "joinsflow, hiware"
        currentCategory = pendingHeaderRaw;
        currentService = line;
        currentUrl = "";
        hasPendingHeader = true;
        pendingHeaderIsUrl = false;
        pendingHeaderRaw = line;
      }
    } else {
      currentService = line;
      currentUrl = "";
      hasPendingHeader = true;
      pendingHeaderIsUrl = false;
      pendingHeaderRaw = line;
    }
  }

  flushStandaloneUrlHeader();

  return entries;
}
