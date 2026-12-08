/**
 * KINGSOK 24/7 WhatsApp Scheduler — Dual-Mode Storage Layer
 *
 * Primary Mode: Supabase PostgreSQL (required for 24/7 cloud deployment across
 * Next.js web dashboard + Railway/Render/VPS worker).
 *
 * Fallback Mode: Shared local JSON store (.kingsok-scheduler-data/db.json) when
 * Supabase scheduler tables have not been migrated yet or offline local testing.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import {
  CreateScheduledMessageInput,
  MediaAttachment,
  ScheduledMessageLogRecord,
  ScheduledMessageRecord,
  SchedulerStorageMode,
  SchedulerTemplateRecord,
  UpdateScheduledMessageInput,
  WhatsAppBotStatusRecord,
  WhatsAppContactRecord,
  WhatsAppGroupRecord,
} from './types';

const LOCAL_DATA_DIR = path.join(process.cwd(), '.kingsok-scheduler-data');
const LOCAL_DB_PATH = path.join(LOCAL_DATA_DIR, 'db.json');

interface LocalDbSchema {
  bot_status: WhatsAppBotStatusRecord;
  groups: WhatsAppGroupRecord[];
  contacts: WhatsAppContactRecord[];
  messages: ScheduledMessageRecord[];
  templates: SchedulerTemplateRecord[];
  logs: ScheduledMessageLogRecord[];
}

function defaultBotStatus(): WhatsAppBotStatusRecord {
  return {
    id: 'default',
    status: 'disconnected',
    qr_code: null,
    pairing_code: null,
    pairing_phone: null,
    phone_number: null,
    display_name: null,
    control_action: null,
    control_payload: null,
    last_heartbeat: null,
    last_error: null,
    updated_at: new Date().toISOString(),
  };
}

function defaultLocalDb(): LocalDbSchema {
  return {
    bot_status: defaultBotStatus(),
    groups: [],
    contacts: [],
    messages: [],
    templates: [],
    logs: [],
  };
}

let cachedSupabaseClient: SupabaseClient | null = null;
let cachedModeCheck: { mode: SchedulerStorageMode; reason?: string; checkedAt: number } | null = null;

function cleanEnvValue(raw?: string): string {
  let val = (raw || '').trim();
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

export function getAdminSupabaseClient(): SupabaseClient | null {
  let url = cleanEnvValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = cleanEnvValue(
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );

  if (!url || !key) return null;

  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    url = `https://${url}`;
  }

  if (!cachedSupabaseClient) {
    try {
      new URL(url);
      cachedSupabaseClient = createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
    } catch (err: any) {
      console.error(
        `[KINGSOK Storage] Invalid NEXT_PUBLIC_SUPABASE_URL ("${url}"): ${err?.message || err}`
      );
      return null;
    }
  }
  return cachedSupabaseClient;
}

export async function resolveStorageMode(forceRefresh = false): Promise<{
  mode: SchedulerStorageMode;
  reason?: string;
}> {
  if (!forceRefresh && cachedModeCheck && Date.now() - cachedModeCheck.checkedAt < 15000) {
    return { mode: cachedModeCheck.mode, reason: cachedModeCheck.reason };
  }

  const supabase = getAdminSupabaseClient();
  if (!supabase) {
    cachedModeCheck = {
      mode: 'local',
      reason: 'Supabase credentials are not configured in environment variables.',
      checkedAt: Date.now(),
    };
    return { mode: cachedModeCheck.mode, reason: cachedModeCheck.reason };
  }

  try {
    const { error } = await supabase
      .from('whatsapp_bot_status')
      .select('id')
      .eq('id', 'default')
      .maybeSingle();

    if (error) {
      const msg = error.message || '';
      const isMissingTable =
        error.code === '42P01' ||
        error.code === 'PGRST205' ||
        msg.includes('does not exist') ||
        msg.includes('Could not find the table');

      cachedModeCheck = {
        mode: 'local',
        reason: isMissingTable
          ? 'Supabase scheduler tables have not been created yet (run the SQL migration in Supabase Dashboard).'
          : `Supabase connection issue (${msg}) — using local fallback.`,
        checkedAt: Date.now(),
      };
      return { mode: cachedModeCheck.mode, reason: cachedModeCheck.reason };
    }

    cachedModeCheck = { mode: 'supabase', checkedAt: Date.now() };
    return { mode: 'supabase' };
  } catch (err: any) {
    cachedModeCheck = {
      mode: 'local',
      reason: `Supabase unreachable (${err?.message || 'network error'}) — using local fallback.`,
      checkedAt: Date.now(),
    };
    return { mode: cachedModeCheck.mode, reason: cachedModeCheck.reason };
  }
}

function ensureLocalDir() {
  if (!fs.existsSync(LOCAL_DATA_DIR)) {
    fs.mkdirSync(LOCAL_DATA_DIR, { recursive: true });
  }
}

function readLocalDb(): LocalDbSchema {
  ensureLocalDir();
  if (!fs.existsSync(LOCAL_DB_PATH)) {
    const initial = defaultLocalDb();
    fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }

  try {
    const raw = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalDbSchema>;
    return {
      bot_status: parsed.bot_status || defaultBotStatus(),
      groups: Array.isArray(parsed.groups) ? parsed.groups : [],
      contacts: Array.isArray(parsed.contacts) ? parsed.contacts : [],
      messages: Array.isArray(parsed.messages)
        ? parsed.messages.map((m) => ({
            ...m,
            media_attachments: Array.isArray(m.media_attachments) ? m.media_attachments : [],
          }))
        : [],
      templates: Array.isArray(parsed.templates) ? parsed.templates : [],
      logs: Array.isArray(parsed.logs) ? parsed.logs : [],
    };
  } catch {
    return defaultLocalDb();
  }
}

function writeLocalDb(db: LocalDbSchema) {
  ensureLocalDir();
  const tmpPath = `${LOCAL_DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpPath, LOCAL_DB_PATH);
}

// ---------------------------------------------------------------------------
// Bot Status Operations
// ---------------------------------------------------------------------------

export async function getBotStatus(): Promise<WhatsAppBotStatusRecord> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('whatsapp_bot_status')
      .select('*')
      .eq('id', 'default')
      .maybeSingle();

    if (!error && data) {
      return data as WhatsAppBotStatusRecord;
    }
    return defaultBotStatus();
  }

  return readLocalDb().bot_status;
}

export async function updateBotStatus(
  patch: Partial<Omit<WhatsAppBotStatusRecord, 'id'>>
): Promise<WhatsAppBotStatusRecord> {
  const { mode } = await resolveStorageMode();
  const updatedAt = new Date().toISOString();

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const payload = { id: 'default', ...patch, updated_at: updatedAt };
    const { data, error } = await supabase
      .from('whatsapp_bot_status')
      .upsert(payload, { onConflict: 'id' })
      .select('*')
      .single();

    if (!error && data) {
      return data as WhatsAppBotStatusRecord;
    }
    throw new Error(error?.message || 'Failed to update bot status in Supabase.');
  }

  const db = readLocalDb();
  db.bot_status = {
    ...db.bot_status,
    ...patch,
    id: 'default',
    updated_at: updatedAt,
  };
  writeLocalDb(db);
  return db.bot_status;
}

// ---------------------------------------------------------------------------
// WhatsApp Groups & Contacts Operations
// ---------------------------------------------------------------------------

export async function listWhatsAppGroups(): Promise<WhatsAppGroupRecord[]> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('whatsapp_groups')
      .select('*')
      .order('name', { ascending: true });

    if (!error && Array.isArray(data)) {
      return data as WhatsAppGroupRecord[];
    }
    return [];
  }

  const db = readLocalDb();
  return [...db.groups].sort((a, b) => a.name.localeCompare(b.name));
}

export async function syncWhatsAppGroups(groups: WhatsAppGroupRecord[]): Promise<void> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    if (groups.length > 0) {
      for (let i = 0; i < groups.length; i += 50) {
        const chunk = groups.slice(i, i + 50);
        const { error } = await supabase
          .from('whatsapp_groups')
          .upsert(chunk, { onConflict: 'jid' });
        if (error) {
          throw new Error(`Failed to upsert WhatsApp groups: ${error.message}`);
        }
      }
      const currentJids = new Set(groups.map((g) => g.jid));
      const { data: existing } = await supabase.from('whatsapp_groups').select('jid');
      if (Array.isArray(existing)) {
        const staleJids = existing
          .map((row: { jid: string }) => row.jid)
          .filter((jid) => !currentJids.has(jid));
        if (staleJids.length > 0) {
          await supabase.from('whatsapp_groups').delete().in('jid', staleJids);
        }
      }
    }
    return;
  }

  const db = readLocalDb();
  if (groups.length > 0) {
    db.groups = groups;
    writeLocalDb(db);
  }
}

export async function mergeDiscoveredGroups(groups: WhatsAppGroupRecord[]): Promise<void> {
  if (groups.length === 0) return;
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    for (let i = 0; i < groups.length; i += 50) {
      const chunk = groups.slice(i, i + 50);
      await supabase.from('whatsapp_groups').upsert(chunk, { onConflict: 'jid' });
    }
    return;
  }

  const db = readLocalDb();
  const map = new Map<string, WhatsAppGroupRecord>();
  for (const g of db.groups) map.set(g.jid, g);
  for (const g of groups) map.set(g.jid, g);
  db.groups = Array.from(map.values());
  writeLocalDb(db);
}

export async function upsertWhatsAppContacts(contacts: WhatsAppContactRecord[]): Promise<void> {
  const clean = contacts.filter(
    (c) =>
      c.jid &&
      (c.jid.endsWith('@s.whatsapp.net') || c.jid.endsWith('@lid')) &&
      c.jid !== 'status@broadcast'
  );
  if (clean.length === 0) return;

  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    for (let i = 0; i < clean.length; i += 250) {
      const batch = clean.slice(i, i + 250);
      await supabase.from('whatsapp_contacts').upsert(batch, { onConflict: 'jid' });
    }
    return;
  }

  const db = readLocalDb();
  const map = new Map<string, WhatsAppContactRecord>();
  for (const existing of db.contacts) {
    map.set(existing.jid, existing);
  }
  for (const item of clean) {
    const prev = map.get(item.jid);
    map.set(item.jid, {
      jid: item.jid,
      name: item.name || prev?.name || null,
      source: item.source || prev?.source || 'whatsapp',
      synced_at: item.synced_at,
    });
  }
  db.contacts = Array.from(map.values());
  writeLocalDb(db);
}

export async function listWhatsAppContactJids(): Promise<string[]> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('whatsapp_contacts')
      .select('jid')
      .limit(5000);
    if (!error && Array.isArray(data)) {
      return data.map((row: { jid: string }) => row.jid);
    }
    return [];
  }

  return readLocalDb().contacts.map((c) => c.jid);
}

// ---------------------------------------------------------------------------
// Scheduled Messages Operations
// ---------------------------------------------------------------------------

function normalizeMessageRow(row: any): ScheduledMessageRecord {
  return {
    ...row,
    media_attachments: Array.isArray(row?.media_attachments) ? row.media_attachments : [],
  } as ScheduledMessageRecord;
}

export async function listScheduledMessages(): Promise<ScheduledMessageRecord[]> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduled_messages')
      .select('*')
      .order('scheduled_for', { ascending: true });

    if (!error && Array.isArray(data)) {
      return data.map(normalizeMessageRow);
    }
    return [];
  }

  const db = readLocalDb();
  return [...db.messages]
    .map(normalizeMessageRow)
    .sort((a, b) => new Date(a.scheduled_for).getTime() - new Date(b.scheduled_for).getTime());
}

export async function getScheduledMessageById(
  id: string
): Promise<ScheduledMessageRecord | null> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduled_messages')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (!error && data) return normalizeMessageRow(data);
    return null;
  }

  const db = readLocalDb();
  const found = db.messages.find((m) => m.id === id);
  return found ? normalizeMessageRow(found) : null;
}

export async function createScheduledMessage(
  input: CreateScheduledMessageInput
): Promise<ScheduledMessageRecord> {
  const { mode } = await resolveStorageMode();
  const now = new Date().toISOString();
  const attachments: MediaAttachment[] = Array.isArray(input.media_attachments)
    ? input.media_attachments
    : [];

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduled_messages')
      .insert([
        {
          title: input.title?.trim() || null,
          target_type: input.target_type,
          target_jid: input.target_jid,
          target_name: input.target_name,
          message_text: (input.message_text || '').trim(),
          media_attachments: attachments,
          status_bg_color: input.status_bg_color || '#065f46',
          scheduled_for: new Date(input.scheduled_for).toISOString(),
          timezone: input.timezone || 'Africa/Lagos',
          recurrence: input.recurrence || 'once',
          interval_minutes: input.interval_minutes ?? null,
          active_start_hour: input.active_start_hour ?? null,
          active_end_hour: input.active_end_hour ?? null,
          status: 'pending',
          attempts: 0,
          max_attempts: 3,
          created_at: now,
          updated_at: now,
        },
      ])
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Failed to schedule message in Supabase.');
    }
    return normalizeMessageRow(data);
  }

  const db = readLocalDb();
  const record: ScheduledMessageRecord = {
    id: crypto.randomUUID(),
    title: input.title?.trim() || null,
    target_type: input.target_type,
    target_jid: input.target_jid,
    target_name: input.target_name,
    message_text: (input.message_text || '').trim(),
    media_attachments: attachments,
    status_bg_color: input.status_bg_color || '#065f46',
    scheduled_for: new Date(input.scheduled_for).toISOString(),
    timezone: input.timezone || 'Africa/Lagos',
    recurrence: input.recurrence || 'once',
    interval_minutes: input.interval_minutes ?? null,
    active_start_hour: input.active_start_hour ?? null,
    active_end_hour: input.active_end_hour ?? null,
    status: 'pending',
    attempts: 0,
    max_attempts: 3,
    last_error: null,
    sent_at: null,
    created_at: now,
    updated_at: now,
  };
  db.messages.push(record);
  writeLocalDb(db);
  return record;
}

export async function updateScheduledMessage(
  id: string,
  patch: UpdateScheduledMessageInput
): Promise<ScheduledMessageRecord | null> {
  const { mode } = await resolveStorageMode();
  const updatedAt = new Date().toISOString();

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduled_messages')
      .update({ ...patch, updated_at: updatedAt })
      .eq('id', id)
      .select('*')
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }
    return data ? normalizeMessageRow(data) : null;
  }

  const db = readLocalDb();
  const idx = db.messages.findIndex((m) => m.id === id);
  if (idx === -1) return null;
  db.messages[idx] = {
    ...db.messages[idx],
    ...patch,
    updated_at: updatedAt,
  };
  writeLocalDb(db);
  return normalizeMessageRow(db.messages[idx]);
}

export async function deleteScheduledMessage(id: string): Promise<boolean> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { error } = await supabase.from('scheduled_messages').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return true;
  }

  const db = readLocalDb();
  const before = db.messages.length;
  db.messages = db.messages.filter((m) => m.id !== id);
  writeLocalDb(db);
  return db.messages.length < before;
}

// ---------------------------------------------------------------------------
// Custom Reusable Templates (With Attached Flyers)
// ---------------------------------------------------------------------------

export async function listSchedulerTemplates(): Promise<SchedulerTemplateRecord[]> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduler_templates')
      .select('*')
      .order('created_at', { ascending: false });
    if (!error && Array.isArray(data)) {
      return data.map((row: any) => ({
        ...row,
        media_attachments: Array.isArray(row.media_attachments) ? row.media_attachments : [],
      })) as SchedulerTemplateRecord[];
    }
    return [];
  }

  return [...readLocalDb().templates].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function createSchedulerTemplate(input: {
  title: string;
  category?: string;
  message_text: string;
  media_attachments?: MediaAttachment[];
}): Promise<SchedulerTemplateRecord> {
  const { mode } = await resolveStorageMode();
  const now = new Date().toISOString();
  const attachments = Array.isArray(input.media_attachments) ? input.media_attachments : [];

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduler_templates')
      .insert([
        {
          title: input.title.trim(),
          category: (input.category || 'general').trim(),
          message_text: (input.message_text || '').trim(),
          media_attachments: attachments,
          created_at: now,
          updated_at: now,
        },
      ])
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message || 'Failed to save template.');
    }
    return {
      ...data,
      media_attachments: Array.isArray(data.media_attachments) ? data.media_attachments : [],
    } as SchedulerTemplateRecord;
  }

  const db = readLocalDb();
  const record: SchedulerTemplateRecord = {
    id: crypto.randomUUID(),
    title: input.title.trim(),
    category: (input.category || 'general').trim(),
    message_text: (input.message_text || '').trim(),
    media_attachments: attachments,
    created_at: now,
    updated_at: now,
  };
  db.templates.unshift(record);
  writeLocalDb(db);
  return record;
}

export async function deleteSchedulerTemplate(id: string): Promise<boolean> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { error } = await supabase.from('scheduler_templates').delete().eq('id', id);
    if (error) throw new Error(error.message);
    return true;
  }

  const db = readLocalDb();
  const before = db.templates.length;
  db.templates = db.templates.filter((t) => t.id !== id);
  writeLocalDb(db);
  return db.templates.length < before;
}

// ---------------------------------------------------------------------------
// Worker Queue Claiming & Execution Logs
// ---------------------------------------------------------------------------

export async function claimDueMessages(
  nowIso: string = new Date().toISOString()
): Promise<ScheduledMessageRecord[]> {
  const { mode } = await resolveStorageMode();

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data: dueRows, error } = await supabase
      .from('scheduled_messages')
      .select('*')
      .eq('status', 'pending')
      .lte('scheduled_for', nowIso)
      .order('scheduled_for', { ascending: true })
      .limit(10);

    if (error || !dueRows || dueRows.length === 0) return [];

    const claimed: ScheduledMessageRecord[] = [];
    for (const row of dueRows as ScheduledMessageRecord[]) {
      const { data: locked } = await supabase
        .from('scheduled_messages')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending')
        .select('*')
        .maybeSingle();

      if (locked) {
        claimed.push(normalizeMessageRow(locked));
      }
    }
    return claimed;
  }

  const db = readLocalDb();
  const nowMs = new Date(nowIso).getTime();
  const claimed: ScheduledMessageRecord[] = [];

  for (let i = 0; i < db.messages.length && claimed.length < 10; i++) {
    const msg = db.messages[i];
    if (msg.status === 'pending' && new Date(msg.scheduled_for).getTime() <= nowMs) {
      db.messages[i] = {
        ...msg,
        status: 'processing',
        updated_at: new Date().toISOString(),
      };
      claimed.push(normalizeMessageRow(db.messages[i]));
    }
  }

  if (claimed.length > 0) {
    writeLocalDb(db);
  }
  return claimed;
}

export async function recoverStuckProcessingMessages(): Promise<void> {
  const cutoffIso = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const { mode } = await resolveStorageMode();

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    await supabase
      .from('scheduled_messages')
      .update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('status', 'processing')
      .lte('updated_at', cutoffIso);
    return;
  }

  const db = readLocalDb();
  let changed = false;
  const cutoffMs = new Date(cutoffIso).getTime();
  db.messages = db.messages.map((m) => {
    if (m.status === 'processing' && new Date(m.updated_at).getTime() <= cutoffMs) {
      changed = true;
      return { ...m, status: 'pending', updated_at: new Date().toISOString() };
    }
    return m;
  });
  if (changed) writeLocalDb(db);
}

export async function addDeliveryLog(entry: {
  scheduled_message_id: string | null;
  target_jid: string;
  target_name: string;
  message_preview: string;
  status: 'sent' | 'failed';
  wa_message_id?: string | null;
  error_message?: string | null;
}): Promise<void> {
  const { mode } = await resolveStorageMode();
  const now = new Date().toISOString();
  const preview = (entry.message_preview || '[Flyer/Image Post]').slice(0, 180);

  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    await supabase.from('scheduled_message_logs').insert([
      {
        scheduled_message_id: entry.scheduled_message_id,
        target_jid: entry.target_jid,
        target_name: entry.target_name,
        message_preview: preview,
        status: entry.status,
        wa_message_id: entry.wa_message_id || null,
        error_message: entry.error_message || null,
        executed_at: now,
      },
    ]);
    return;
  }

  const db = readLocalDb();
  db.logs.unshift({
    id: crypto.randomUUID(),
    scheduled_message_id: entry.scheduled_message_id,
    target_jid: entry.target_jid,
    target_name: entry.target_name,
    message_preview: preview,
    status: entry.status,
    wa_message_id: entry.wa_message_id || null,
    error_message: entry.error_message || null,
    executed_at: now,
  });
  db.logs = db.logs.slice(0, 200);
  writeLocalDb(db);
}

export async function listDeliveryLogs(limit = 50): Promise<ScheduledMessageLogRecord[]> {
  const { mode } = await resolveStorageMode();
  if (mode === 'supabase') {
    const supabase = getAdminSupabaseClient()!;
    const { data, error } = await supabase
      .from('scheduled_message_logs')
      .select('*')
      .order('executed_at', { ascending: false })
      .limit(limit);

    if (!error && Array.isArray(data)) {
      return data as ScheduledMessageLogRecord[];
    }
    return [];
  }

  return readLocalDb().logs.slice(0, limit);
}

export function getLocalAuthDirPath(): string {
  ensureLocalDir();
  return path.join(LOCAL_DATA_DIR, 'baileys_auth');
}

export function clearLocalAuthDir(): void {
  const dir = getLocalAuthDirPath();
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
