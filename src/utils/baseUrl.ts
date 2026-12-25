import * as net from "net";
import * as vscode from "vscode";

export const DEFAULT_BASE_URL = "https://lynxprompt.com";

const LEGACY_BASE_URL = "https://lynxprompt.geiser.cloud";

/** Loopback, private, link-local and tailnet (100.64.0.0/10) addresses. */
const PRIVATE_ADDRESSES = new net.BlockList();
for (const [address, prefix] of [
  ["127.0.0.0", 8],
  ["10.0.0.0", 8],
  ["172.16.0.0", 12],
  ["192.168.0.0", 16],
  ["169.254.0.0", 16],
  ["100.64.0.0", 10],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(address, prefix, "ipv4");
}
for (const [address, prefix] of [
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
] as const) {
  PRIVATE_ADDRESSES.addSubnet(address, prefix, "ipv6");
}

/** Names that only resolve on this computer, a local network or a tailnet. */
const PRIVATE_NAME = /(^|\.)localhost$|\.(local|lan|internal|home\.arpa|ts\.net)$/;

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  const family = net.isIP(host);
  if (family !== 0) {
    return PRIVATE_ADDRESSES.check(host, family === 6 ? "ipv6" : "ipv4");
  }
  return PRIVATE_NAME.test(host) || !host.includes(".");
}

/**
 * Normalize a configured base URL. The official instance is lynxprompt.com
 * and lynxprompt.geiser.cloud is its earlier address, so a saved setting with
 * either one means the same server. Any other URL is kept as is. Throws when
 * the URL is not usable: it needs https, or http on a private host.
 */
export function resolveBaseUrl(raw: string | undefined): string {
  const url = (raw ?? "").trim().replace(/\/+$/, "");
  if (url === "") {
    return DEFAULT_BASE_URL;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`The lynxprompt.apiUrl setting is not a valid URL: ${url}`);
  }
  if (
    parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && isPrivateHost(parsed.hostname))
  ) {
    throw new Error(
      `The lynxprompt.apiUrl setting must start with https:// (http:// works only for localhost and private network hosts): ${url}`
    );
  }
  if (
    parsed.pathname === "/" &&
    (parsed.origin === DEFAULT_BASE_URL || parsed.origin === LEGACY_BASE_URL)
  ) {
    return DEFAULT_BASE_URL;
  }
  return url;
}

export function getBaseUrl(): string {
  return resolveBaseUrl(
    vscode.workspace
      .getConfiguration("lynxprompt")
      .get<string>("apiUrl", DEFAULT_BASE_URL)
  );
}
