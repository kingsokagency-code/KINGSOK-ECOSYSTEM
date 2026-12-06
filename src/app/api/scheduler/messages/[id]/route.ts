import { NextRequest, NextResponse } from 'next/server';
import { checkSchedulerApiAuth } from '@/lib/scheduler/auth';
import {
  deleteScheduledMessage,
  getScheduledMessageById,
  updateScheduledMessage,
} from '@/lib/scheduler/storage';
import { MediaAttachment, RecurrencePattern, ScheduledMessageStatus } from '@/lib/scheduler/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const { id } = await context.params;
    const existing = await getScheduledMessageById(id);
    if (!existing) {
      return NextResponse.json({ error: 'Scheduled message not found.' }, { status: 404 });
    }

    const body = await req.json().catch(() => ({}));
    const action = body?.action as string | undefined;

    if (action === 'cancel') {
      const updated = await updateScheduledMessage(id, { status: 'cancelled' });
      return NextResponse.json({ success: true, message: updated });
    }

    if (action === 'send_now') {
      const updated = await updateScheduledMessage(id, {
        status: 'pending',
        scheduled_for: new Date().toISOString(),
        attempts: 0,
        last_error: null,
      });
      return NextResponse.json({ success: true, message: updated });
    }

    if (action === 'retry') {
      const updated = await updateScheduledMessage(id, {
        status: 'pending',
        attempts: 0,
        last_error: null,
      });
      return NextResponse.json({ success: true, message: updated });
    }

    const patch: Record<string, any> = {};
    if (typeof body?.title === 'string') patch.title = body.title.trim() || null;
    if (typeof body?.message_text === 'string') {
      patch.message_text = body.message_text.trim();
    }
    if (Array.isArray(body?.media_attachments)) {
      patch.media_attachments = body.media_attachments as MediaAttachment[];
    }
    const resultingText =
      typeof patch.message_text === 'string' ? patch.message_text : existing.message_text;
    const resultingMedia = Array.isArray(patch.media_attachments)
      ? patch.media_attachments
      : existing.media_attachments;
    if (!resultingText.trim() && (!resultingMedia || resultingMedia.length === 0)) {
      return NextResponse.json(
        { error: 'Provide message text or at least one flyer image.' },
        { status: 400 }
      );
    }

    if (typeof body?.scheduled_for === 'string') {
      const dt = new Date(body.scheduled_for);
      if (Number.isNaN(dt.getTime())) {
        return NextResponse.json({ error: 'Invalid scheduled date/time.' }, { status: 400 });
      }
      patch.scheduled_for = dt.toISOString();
      if (existing.status === 'failed' || existing.status === 'cancelled') {
        patch.status = 'pending' as ScheduledMessageStatus;
        patch.attempts = 0;
        patch.last_error = null;
      }
    }
    if (typeof body?.recurrence === 'string') {
      const valid: RecurrencePattern[] = ['once', 'interval', 'daily', 'weekly', 'weekdays'];
      if (!valid.includes(body.recurrence as RecurrencePattern)) {
        return NextResponse.json({ error: 'Invalid recurrence pattern.' }, { status: 400 });
      }
      patch.recurrence = body.recurrence;
      if (body.recurrence === 'interval') {
        patch.interval_minutes = Number(body?.interval_minutes || existing.interval_minutes || 60);
      } else {
        patch.interval_minutes = null;
      }
    }

    const updated = await updateScheduledMessage(id, patch);
    return NextResponse.json({ success: true, message: updated });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to update scheduled message.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const { id } = await context.params;
    const deleted = await deleteScheduledMessage(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Scheduled message not found.' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete scheduled message.' },
      { status: 500 }
    );
  }
}
