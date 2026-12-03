import { createHash, randomBytes } from "node:crypto";

const TOKEN_PREFIX = "alk_";
const DISPLAY_PREFIX_LENGTH = TOKEN_PREFIX.length + 6;

export function generateApiKeyToken(): {
  token: string;
  tokenHash: string;
  tokenPrefix: string;
} {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return {
    token,
    tokenHash: hashApiKeyToken(token),
    tokenPrefix: token.slice(0, DISPLAY_PREFIX_LENGTH),
  };
}

export function hashApiKeyToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
