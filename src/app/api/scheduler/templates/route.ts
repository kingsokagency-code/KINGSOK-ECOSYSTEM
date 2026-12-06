import { NextRequest, NextResponse } from 'next/server';
import { checkSchedulerApiAuth } from '@/lib/scheduler/auth';
import {
  createSchedulerTemplate,
  listSchedulerTemplates,
} from '@/lib/scheduler/storage';
import { MediaAttachment } from '@/lib/scheduler/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const templates = await listSchedulerTemplates();
    return NextResponse.json({ templates });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load templates.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json().catch(() => ({}));
    const title = String(body?.title || '').trim();
    const category = String(body?.category || 'general').trim();
    const message_text = String(body?.message_text || '').trim();
    const media_attachments: MediaAttachment[] = Array.isArray(body?.media_attachments)
      ? body.media_attachments
      : [];

    if (!title) {
      return NextResponse.json({ error: 'Template title is required.' }, { status: 400 });
    }
    if (!message_text && media_attachments.length === 0) {
      return NextResponse.json(
        { error: 'Provide message text or at least one flyer image.' },
        { status: 400 }
      );
    }

    const template = await createSchedulerTemplate({
      title,
      category,
      message_text,
      media_attachments,
    });

    return NextResponse.json({ success: true, template }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to save template.' },
      { status: 500 }
    );
  }
}
