/**
 * KINGSOK WhatsApp Scheduler — Optional Passcode Session Guard
 *
 * When SCHEDULER_ADMIN_PASSCODE is configured in environment variables,
 * all /api/scheduler/* endpoints and the /scheduler dashboard require
 * signing in with that passcode (persisted via signed HTTP-only cookie).
 *
 * When SCHEDULER_ADMIN_PASSCODE is unset, local development runs friction-free
 * while reminding the operator to set a passcode before deploying online.
 */

import crypto from 'crypto';
import { cookies } from 'next/headers';

const COOKIE_NAME = 'kingsok_scheduler_session';

export function isPasscodeProtectionEnabled(): boolean {
  return Boolean(process.env.SCHEDULER_ADMIN_PASSCODE?.trim());
}

function getSigningSecret(): string {
  return (
    process.env.SCHEDULER_SESSION_SECRET ||
    process.env.SCHEDULER_ADMIN_PASSCODE ||
    'kingsok-local-dev-secret'
  );
}

function signToken(issuedAt: string): string {
  const hmac = crypto
    .createHmac('sha256', getSigningSecret())
    .update(`kingsok_scheduler:${issuedAt}`)
    .digest('hex');
  return `${issuedAt}.${hmac}`;
}

function verifyToken(token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [issuedAt, signature] = parts;
  if (!issuedAt || !signature) return false;

  const expected = signToken(issuedAt).split('.')[1];
  const a = Buffer.from(signature, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  if (!crypto.timingSafeEqual(a, b)) return false;

  // 14-day session lifetime
  const ageMs = Date.now() - Number(issuedAt);
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 14 * 24 * 60 * 60 * 1000;
}

export function verifyPasscode(input: string): boolean {
  const configured = process.env.SCHEDULER_ADMIN_PASSCODE?.trim();
  if (!configured) return true;
  const a = Buffer.from((input || '').trim(), 'utf8');
  const b = Buffer.from(configured, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function isSchedulerAuthenticated(): Promise<boolean> {
  if (!isPasscodeProtectionEnabled()) return true;
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;
  if (!token) return false;
  return verifyToken(token);
}

export function createSessionCookieValue(): string {
  return signToken(String(Date.now()));
}

export async function checkSchedulerApiAuth(): Promise<Response | null> {
  const authed = await isSchedulerAuthenticated();
  if (!authed) {
    return Response.json(
      { error: 'Unauthorized. Please unlock the scheduler with your passcode.' },
      { status: 401 }
    );
  }
  return null;
}

export const SCHEDULER_COOKIE_NAME = COOKIE_NAME;
