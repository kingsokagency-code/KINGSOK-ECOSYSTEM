/**
 * KINGSOK 24/7 WhatsApp Scheduler — Verification Test Suite
 */

import assert from 'assert';
import fs from 'fs';
import path from 'path';
import {
  computeNextScheduledTime,
  formatPhoneForPairingCode,
  formatPhoneToWhatsAppJid,
  validateCreateScheduleInput,
} from '../src/lib/scheduler/recurrence';
import {
  addDeliveryLog,
  claimDueMessages,
  createScheduledMessage,
  createSchedulerTemplate,
  deleteScheduledMessage,
  deleteSchedulerTemplate,
  listDeliveryLogs,
  listScheduledMessages,
  listSchedulerTemplates,
  listWhatsAppContactJids,
  listWhatsAppGroups,
  syncWhatsAppGroups,
  updateScheduledMessage,
  upsertWhatsAppContacts,
} from '../src/lib/scheduler/storage';

let passed = 0;
let failed = 0;

async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  [PASS] ${name}`);
    passed++;
  } catch (err: any) {
    console.error(`  [FAIL] ${name}: ${err?.message || err}`);
    failed++;
  }
}

async function main() {
  console.log('==============================================================================');
  console.log(' KINGSOK WHATSAPP GROUP SCHEDULER - VERIFICATION SUITE');
  console.log('==============================================================================');

  // 1. Phone & JID Formatting
  await test('Normalizes 11-digit Nigerian number to WhatsApp JID', () => {
    assert.strictEqual(
      formatPhoneToWhatsAppJid('0803 123 4567'),
      '2348031234567@s.whatsapp.net'
    );
  });

  await test('Normalizes +234 international format to WhatsApp JID', () => {
    assert.strictEqual(
      formatPhoneToWhatsAppJid('+234 (0) 810 341 5600'.replace('(0) ', '')),
      '2348103415600@s.whatsapp.net'
    );
  });

  await test('Formats pairing phone digits cleanly without @s.whatsapp.net', () => {
    assert.strictEqual(formatPhoneForPairingCode('08031234567'), '2348031234567');
  });

  await test('Rejects invalid/short phone numbers', () => {
    assert.strictEqual(formatPhoneToWhatsAppJid('12345'), null);
  });

  // 2. Recurrence Computation
  await test('Returns null for one-time recurrence', () => {
    assert.strictEqual(
      computeNextScheduledTime('2026-12-06T10:00:00.000Z', 'once'),
      null
    );
  });

  await test('Advances daily recurrence by 1 day into the future', () => {
    const now = new Date('2026-12-06T10:05:00.000Z');
    const next = computeNextScheduledTime('2026-12-06T10:00:00.000Z', 'daily', now);
    assert.strictEqual(next, '2026-12-07T10:00:00.000Z');
  });

  await test('Advances weekly recurrence by 7 days', () => {
    const now = new Date('2026-12-06T10:05:00.000Z');
    const next = computeNextScheduledTime('2026-12-06T10:00:00.000Z', 'weekly', now);
    assert.strictEqual(next, '2026-12-13T10:00:00.000Z');
  });

  await test('Skips Saturday & Sunday for weekdays recurrence', () => {
    // 2026-12-04 is a Friday
    const now = new Date('2026-12-04T08:01:00.000Z');
    const next = computeNextScheduledTime('2026-12-04T08:00:00.000Z', 'weekdays', now);
    // Next weekday is Monday 2026-12-07
    assert.strictEqual(next, '2026-12-07T08:00:00.000Z');
  });

  await test('Advances hourly interval and respects active hours window', () => {
    // 20:00 UTC in Africa/Lagos (+01:00) is 21:00 WAT (9 PM).
    // Next hour (22:00 WAT) is outside 07:00-21:00, so it must skip overnight to 07:00 WAT (06:00 UTC).
    const currentIso = '2026-12-06T20:00:00.000Z';
    const now = new Date('2026-12-06T20:00:30.000Z');
    const next = computeNextScheduledTime(currentIso, 'interval', now, {
      intervalMinutes: 60,
      activeStartHour: 7,
      activeEndHour: 21,
      timezone: 'Africa/Lagos',
    });
    assert.strictEqual(next, '2026-12-07T06:00:00.000Z');
  });

  await test('Accepts WhatsApp Status target and flyer-only attachments', () => {
    const res = validateCreateScheduleInput({
      target_type: 'status',
      target_jid: 'status@broadcast',
      message_text: '',
      media_attachments: [
        {
          id: 'flyer-1',
          name: 'lodge.jpg',
          mimeType: 'image/jpeg',
          dataBase64: 'AAAA',
        },
      ],
      scheduled_for: new Date().toISOString(),
      recurrence: 'interval',
      interval_minutes: 60,
    });
    assert.strictEqual(res.valid, true);
    if (res.valid) {
      assert.strictEqual(res.normalizedJid, 'status@broadcast');
      assert.strictEqual(res.normalizedType, 'status');
    }
  });

  // 3. Input Validation
  await test('Rejects group schedule without @g.us JID', () => {
    const res = validateCreateScheduleInput({
      target_type: 'group',
      target_jid: 'not-a-group',
      message_text: 'Hello group',
      scheduled_for: new Date().toISOString(),
    });
    assert.strictEqual(res.valid, false);
  });

  await test('Rejects empty message text', () => {
    const res = validateCreateScheduleInput({
      target_type: 'group',
      target_jid: '120363012345678901@g.us',
      message_text: '   ',
      scheduled_for: new Date().toISOString(),
    });
    assert.strictEqual(res.valid, false);
  });

  await test('Accepts valid group schedule input', () => {
    const res = validateCreateScheduleInput({
      target_type: 'group',
      target_jid: '120363012345678901@g.us',
      target_name: 'KINGSOK Accommodation Group 1',
      message_text: 'New verified rooms available at Hilltop!',
      scheduled_for: new Date().toISOString(),
      recurrence: 'daily',
    });
    assert.strictEqual(res.valid, true);
  });

  // 4. Storage Lifecycle (Isolated backup/restore if local db exists)
  const localDbFile = path.join(process.cwd(), '.kingsok-scheduler-data', 'db.json');
  const hadDb = fs.existsSync(localDbFile);
  const backupContent = hadDb ? fs.readFileSync(localDbFile, 'utf8') : null;

  try {
    const testGroupJid = '120363999999999999@g.us';

    await test('Syncs and lists WhatsApp groups', async () => {
      await syncWhatsAppGroups([
        {
          jid: testGroupJid,
          name: 'KINGSOK Test Group',
          participant_count: 142,
          is_announce: false,
          is_bot_admin: true,
          description: 'Test group',
          synced_at: new Date().toISOString(),
        },
      ]);
      const groups = await listWhatsAppGroups();
      assert.ok(groups.some((g) => g.jid === testGroupJid));
    });

    let createdId = '';
    await test('Creates, claims atomically, logs, updates, and deletes scheduled message', async () => {
      const dueTime = new Date(Date.now() - 5000).toISOString();
      const created = await createScheduledMessage({
        title: 'Test Announcement',
        target_type: 'group',
        target_jid: testGroupJid,
        target_name: 'KINGSOK Test Group',
        message_text: 'Automated test dispatch',
        scheduled_for: dueTime,
        recurrence: 'once',
      });
      createdId = created.id;
      assert.strictEqual(created.status, 'pending');

      const all = await listScheduledMessages();
      assert.ok(all.some((m) => m.id === createdId));

      const claimed = await claimDueMessages(new Date().toISOString());
      assert.ok(claimed.some((m) => m.id === createdId && m.status === 'processing'));

      // Second claim immediately after must NOT double-claim the same message
      const secondClaim = await claimDueMessages(new Date().toISOString());
      assert.ok(!secondClaim.some((m) => m.id === createdId));

      await updateScheduledMessage(createdId, {
        status: 'sent',
        sent_at: new Date().toISOString(),
      });

      await addDeliveryLog({
        scheduled_message_id: createdId,
        target_jid: testGroupJid,
        target_name: 'KINGSOK Test Group',
        message_preview: 'Automated test dispatch',
        status: 'sent',
        wa_message_id: 'TEST_WA_MSG_001',
      });

      const logs = await listDeliveryLogs(10);
      assert.ok(logs.some((l) => l.scheduled_message_id === createdId));

      const deleted = await deleteScheduledMessage(createdId);
      assert.strictEqual(deleted, true);
    });

    await test('Saves, lists, and deletes custom flyer templates + status contacts', async () => {
      await upsertWhatsAppContacts([
        {
          jid: '2348030000001@s.whatsapp.net',
          name: 'Test Fresher',
          source: 'test',
          synced_at: new Date().toISOString(),
        },
      ]);
      const jids = await listWhatsAppContactJids();
      assert.ok(jids.includes('2348030000001@s.whatsapp.net'));

      const tmpl = await createSchedulerTemplate({
        title: 'UNN Clearance Flyer',
        category: 'admission',
        message_text: 'Clearance starts at 8 AM!',
        media_attachments: [
          {
            id: 'att-1',
            name: 'clearance.png',
            mimeType: 'image/png',
            dataBase64: 'AAAA',
          },
        ],
      });
      const templates = await listSchedulerTemplates();
      assert.ok(templates.some((t) => t.id === tmpl.id && t.media_attachments.length === 1));

      const deletedTmpl = await deleteSchedulerTemplate(tmpl.id);
      assert.strictEqual(deletedTmpl, true);
    });
  } finally {
    // Restore original local DB state so test leaves workspace clean
    if (hadDb && backupContent !== null) {
      fs.writeFileSync(localDbFile, backupContent, 'utf8');
    } else if (!hadDb && fs.existsSync(localDbFile)) {
      fs.unlinkSync(localDbFile);
    }
  }

  console.log('==============================================================================');
  console.log(` TEST SUMMARY: ${passed} PASSED, ${failed} FAILED`);
  console.log('==============================================================================');

  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
