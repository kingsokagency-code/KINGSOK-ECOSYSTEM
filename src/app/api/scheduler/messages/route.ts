import { NextRequest, NextResponse } from 'next/server';
import { checkSchedulerApiAuth } from '@/lib/scheduler/auth';
import { validateCreateScheduleInput } from '@/lib/scheduler/recurrence';
import {
  createScheduledMessage,
  listDeliveryLogs,
  listScheduledMessages,
} from '@/lib/scheduler/storage';
import { MediaAttachment, RecurrencePattern } from '@/lib/scheduler/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const [messages, logs] = await Promise.all([
      listScheduledMessages(),
      listDeliveryLogs(60),
    ]);
    return NextResponse.json({ messages, logs });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to fetch scheduled messages.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json().catch(() => ({}));
    const media_attachments: MediaAttachment[] = Array.isArray(body?.media_attachments)
      ? body.media_attachments
      : [];

    const targets: Array<{ target_type: string; target_jid: string; target_name: string }> =
      Array.isArray(body?.targets) && body.targets.length > 0
        ? body.targets
        : [
            {
              target_type: body?.target_type || 'group',
              target_jid:
                body?.target_type === 'status'
                  ? 'status@broadcast'
                  : body?.target_jid || '',
              target_name:
                body?.target_type === 'status'
                  ? 'WhatsApp Status'
                  : body?.target_name || body?.target_jid || '',
            },
          ];

    // Optional multi-slot scheduling (e.g. schedule the same post at 8:00 AM, 9:00 AM, etc.)
    const scheduledTimes: string[] =
      Array.isArray(body?.scheduled_times) && body.scheduled_times.length > 0
        ? body.scheduled_times
        : [String(body?.scheduled_for || '')];

    const created = [];
    for (const scheduledFor of scheduledTimes) {
      for (const target of targets) {
        const check = validateCreateScheduleInput({
          target_type: target.target_type,
          target_jid: target.target_jid,
          target_name: target.target_name,
          message_text: body?.message_text,
          media_attachments,
          scheduled_for: scheduledFor,
          recurrence: body?.recurrence,
          interval_minutes: body?.interval_minutes,
        });

        if (!check.valid) {
          return NextResponse.json({ error: check.error }, { status: 400 });
        }

        const record = await createScheduledMessage({
          title: body?.title,
          target_type: check.normalizedType,
          target_jid: check.normalizedJid,
          target_name: (target.target_name || check.normalizedJid).trim(),
          message_text: String(body?.message_text || ''),
          media_attachments,
          status_bg_color: body?.status_bg_color || '#065f46',
          scheduled_for: scheduledFor,
          timezone: body?.timezone || 'Africa/Lagos',
          recurrence: (body?.recurrence || 'once') as RecurrencePattern,
          interval_minutes:
            body?.recurrence === 'interval' ? Number(body?.interval_minutes || 60) : null,
          active_start_hour:
            typeof body?.active_start_hour === 'number' ? body.active_start_hour : null,
          active_end_hour:
            typeof body?.active_end_hour === 'number' ? body.active_end_hour : null,
        });
        created.push(record);
      }
    }

    return NextResponse.json(
      {
        success: true,
        count: created.length,
        message: created[0],
        messages: created,
      },
      { status: 201 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to create scheduled message.' },
      { status: 500 }
    );
  }
}
