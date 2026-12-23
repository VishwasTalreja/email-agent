import "server-only";
import { OAuth2Client, type Credentials } from "google-auth-library";
import { getEnv } from "@/lib/env";
import { prisma } from "@/lib/db/client";
import { decrypt, encrypt } from "@/lib/security/crypto";
import { logger } from "@/lib/logger";
import { SEND_SCOPE } from "./send";

/**
 * Gmail access: read-only + send. The app never requests modify/delete/label scopes,
 * so it cannot archive, delete or change mail. Sending only happens when the user
 * explicitly approves a reply in the dashboard.
 */
export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", SEND_SCOPE, "openid", "email"];
const FORBIDDEN_SCOPES = /gmail\.(modify|compose|insert|labels|settings)|mail\.google\.com/;

export function createOAuthClient(): OAuth2Client {
  const env = getEnv();
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    throw new Error("Gmail OAuth is not configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  }
  return new OAuth2Client({
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    redirectUri: env.GOOGLE_REDIRECT_URI,
  });
}

export function buildAuthUrl(state: string): string {
  return createOAuthClient().generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: GMAIL_SCOPES,
    include_granted_scopes: false,
    state,
  });
}

export async function exchangeCode(code: string): Promise<{ email: string | null; scope: string }> {
  const client = createOAuthClient();
  const { tokens } = await client.getToken(code);
  const scope = tokens.scope ?? "";
  if (FORBIDDEN_SCOPES.test(scope)) {
    throw new Error("Refusing to store a token that can modify or delete Gmail messages.");
  }
  let email: string | null = null;
  if (tokens.id_token) {
    const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: getEnv().GOOGLE_CLIENT_ID });
    email = ticket.getPayload()?.email ?? null;
  }
  await saveTokens(tokens, email);
  return { email, scope };
}

async function saveTokens(tokens: Credentials, email: string | null) {
  const env = getEnv();
  const existing = await loadTokens();
  // Google only returns a refresh_token on first consent; keep the old one if absent.
  const merged = { ...existing?.tokens, ...tokens, refresh_token: tokens.refresh_token ?? existing?.tokens.refresh_token };
  const encryptedTokens = encrypt(JSON.stringify(merged), env.TOKEN_ENCRYPTION_KEY);
  await prisma.oAuthToken.upsert({
    where: { id: "gmail" },
    create: { id: "gmail", email, encryptedTokens, scope: merged.scope ?? "" },
    update: { encryptedTokens, scope: merged.scope ?? "", ...(email ? { email } : {}) },
  });
}

async function loadTokens(): Promise<{ tokens: Credentials; email: string | null } | null> {
  const row = await prisma.oAuthToken.findUnique({ where: { id: "gmail" } });
  if (!row) return null;
  try {
    return { tokens: JSON.parse(decrypt(row.encryptedTokens, getEnv().TOKEN_ENCRYPTION_KEY)), email: row.email };
  } catch {
    logger.error("gmail.token_decrypt_failed");
    return null;
  }
}

export async function getConnection(): Promise<{ email: string | null; canSend: boolean } | null> {
  const row = await prisma.oAuthToken.findUnique({ where: { id: "gmail" }, select: { email: true, scope: true } });
  return row ? { email: row.email, canSend: row.scope.split(/\s+/).includes(SEND_SCOPE) } : null;
}

export async function getAuthorizedClient(): Promise<OAuth2Client | null> {
  const stored = await loadTokens();
  if (!stored) return null;
  const client = createOAuthClient();
  client.setCredentials(stored.tokens);
  client.on("tokens", (t) => {
    saveTokens(t, stored.email).catch(() => logger.error("gmail.token_refresh_save_failed"));
  });
  return client;
}

export async function disconnect(): Promise<void> {
  const stored = await loadTokens();
  if (stored?.tokens.access_token || stored?.tokens.refresh_token) {
    try {
      await createOAuthClient().revokeToken((stored.tokens.refresh_token ?? stored.tokens.access_token)!);
    } catch {
      logger.warn("gmail.revoke_failed");
    }
  }
  await prisma.oAuthToken.deleteMany({ where: { id: "gmail" } });
}
