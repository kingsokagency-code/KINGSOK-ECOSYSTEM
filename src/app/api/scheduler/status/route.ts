import { NextRequest, NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { checkSchedulerApiAuth } from '@/lib/scheduler/auth';
import { formatPhoneForPairingCode } from '@/lib/scheduler/recurrence';
import {
  getBotStatus,
  listWhatsAppContactJids,
  resolveStorageMode,
  updateBotStatus,
} from '@/lib/scheduler/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const [storage, statusRecord, contactJids] = await Promise.all([
      resolveStorageMode(),
      getBotStatus(),
      listWhatsAppContactJids(),
    ]);

    let qrDataUrl: string | null = null;
    if (statusRecord.status === 'qr_ready' && statusRecord.qr_code) {
      try {
        qrDataUrl = await QRCode.toDataURL(statusRecord.qr_code, {
          width: 300,
          margin: 2,
          color: { dark: '#0f172a', light: '#ffffff' },
        });
      } catch {
        qrDataUrl = null;
      }
    }

    const heartbeatMs = statusRecord.last_heartbeat
      ? new Date(statusRecord.last_heartbeat).getTime()
      : 0;
    const workerOnline = heartbeatMs > 0 && Date.now() - heartbeatMs < 45_000;

    return NextResponse.json({
      storageMode: storage.mode,
      storageReason: storage.reason || null,
      workerOnline,
      contactsCount: contactJids.length,
      bot: {
        ...statusRecord,
        qr_data_url: qrDataUrl,
      },
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to read bot status.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const unauthorized = await checkSchedulerApiAuth();
  if (unauthorized) return unauthorized;

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim();

    if (action === 'reconnect') {
      const updated = await updateBotStatus({
        control_action: 'reconnect',
        control_payload: null,
        last_error: null,
      });
      return NextResponse.json({ success: true, bot: updated });
    }

    if (action === 'logout') {
      const updated = await updateBotStatus({
        control_action: 'logout',
        control_payload: null,
        qr_code: null,
        pairing_code: null,
      });
      return NextResponse.json({ success: true, bot: updated });
    }

    if (action === 'sync_groups') {
      const updated = await updateBotStatus({
        control_action: 'sync_groups',
        control_payload: null,
      });
      return NextResponse.json({ success: true, bot: updated });
    }

    if (action === 'pair_phone') {
      const formattedPhone = formatPhoneForPairingCode(String(body?.phone || ''));
      if (!formattedPhone) {
        return NextResponse.json(
          { error: 'Please enter a valid WhatsApp phone number (e.g. 08031234567 or +2348031234567).' },
          { status: 400 }
        );
      }

      const updated = await updateBotStatus({
        control_action: 'pair_phone',
        control_payload: formattedPhone,
        pairing_phone: formattedPhone,
        pairing_code: null,
        last_error: null,
      });
      return NextResponse.json({ success: true, bot: updated });
    }

    return NextResponse.json(
      { error: 'Unsupported action. Use reconnect, logout, sync_groups, or pair_phone.' },
      { status: 400 }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to send command to WhatsApp bot worker.' },
      { status: 500 }
    );
  }
}
