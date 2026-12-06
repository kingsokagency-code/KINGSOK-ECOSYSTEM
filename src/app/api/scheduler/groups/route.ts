import { NextResponse } from 'next/server';
import { checkSchedulerApiAuth } from '@/lib/scheduler/auth';
import { listWhatsAppGroups, updateBotStatus } from '@/lib/scheduler/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const groups = await listWhatsAppGroups();
    return NextResponse.json({ groups });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load WhatsApp groups.' },
      { status: 500 }
    );
  }
}

export async function POST() {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    await updateBotStatus({
      control_action: 'sync_groups',
      control_payload: null,
    });
    return NextResponse.json({
      success: true,
      message: 'Group sync requested. Connected worker will refresh groups momentarily.',
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to request group sync.' },
      { status: 500 }
    );
  }
}
