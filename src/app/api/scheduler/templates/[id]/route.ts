import { NextRequest, NextResponse } from 'next/server';
import { checkSchedulerApiAuth } from '@/lib/scheduler/auth';
import { deleteSchedulerTemplate } from '@/lib/scheduler/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const { id } = await context.params;
    const deleted = await deleteSchedulerTemplate(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Template not found.' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to delete template.' },
      { status: 500 }
    );
  }
}
