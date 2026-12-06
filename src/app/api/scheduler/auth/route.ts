import { NextRequest, NextResponse } from 'next/server';
import {
  createSessionCookieValue,
  isPasscodeProtectionEnabled,
  isSchedulerAuthenticated,
  SCHEDULER_COOKIE_NAME,
  verifyPasscode,
} from '@/lib/scheduler/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const protectionEnabled = isPasscodeProtectionEnabled();
  const authenticated = await isSchedulerAuthenticated();
  return NextResponse.json({
    protectionEnabled,
    authenticated,
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const passcode = String(body?.passcode || '');

    if (!verifyPasscode(passcode)) {
      return NextResponse.json(
        { error: 'Invalid scheduler passcode.' },
        { status: 401 }
      );
    }

    const res = NextResponse.json({ success: true, authenticated: true });
    if (isPasscodeProtectionEnabled()) {
      res.cookies.set(SCHEDULER_COOKIE_NAME, createSessionCookieValue(), {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 14 * 24 * 60 * 60,
      });
    }
    return res;
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Authentication failed.' },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  const res = NextResponse.json({ success: true, authenticated: false });
  res.cookies.delete(SCHEDULER_COOKIE_NAME);
  return res;
}
