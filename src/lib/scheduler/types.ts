/**
 * KINGSOK 24/7 Cloud WhatsApp Scheduler — Core Domain Types
 */

export type BotConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'qr_ready'
  | 'pairing_ready'
  | 'connected'
  | 'logged_out'
  | 'error';

export type BotControlAction =
  | 'reconnect'
  | 'logout'
  | 'sync_groups'
  | 'pair_phone';

export interface WhatsAppBotStatusRecord {
  id: string;
  status: BotConnectionState;
  qr_code: string | null;
  pairing_code: string | null;
  pairing_phone: string | null;
  phone_number: string | null;
  display_name: string | null;
  control_action: BotControlAction | null;
  control_payload: string | null;
  last_heartbeat: string | null;
  last_error: string | null;
  updated_at: string;
}

export interface WhatsAppGroupRecord {
  jid: string;
  name: string;
  participant_count: number;
  is_announce: boolean;
  is_bot_admin: boolean;
  description: string | null;
  synced_at: string;
}

export interface WhatsAppContactRecord {
  jid: string;
  name: string | null;
  source: string;
  synced_at: string;
}

export interface MediaAttachment {
  id: string;
  name: string;
  mediaType?: 'image' | 'video';
  mimeType: string;
  dataBase64: string;
  sizeBytes?: number;
}

export interface SchedulerTemplateRecord {
  id: string;
  title: string;
  category: string;
  message_text: string;
  media_attachments: MediaAttachment[];
  created_at: string;
  updated_at: string;
}

export type ScheduleTargetType = 'group' | 'status' | 'individual';
export type RecurrencePattern = 'once' | 'interval' | 'daily' | 'weekly' | 'weekdays';
export type ScheduledMessageStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'failed'
  | 'cancelled';

export interface ScheduledMessageRecord {
  id: string;
  title: string | null;
  target_type: ScheduleTargetType;
  target_jid: string;
  target_name: string;
  message_text: string;
  media_attachments: MediaAttachment[];
  status_bg_color?: string | null;
  scheduled_for: string;
  timezone: string;
  recurrence: RecurrencePattern;
  interval_minutes?: number | null;
  active_start_hour?: number | null;
  active_end_hour?: number | null;
  status: ScheduledMessageStatus;
  attempts: number;
  max_attempts: number;
  last_error: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ScheduledMessageLogRecord {
  id: string;
  scheduled_message_id: string | null;
  target_jid: string;
  target_name: string;
  message_preview: string;
  status: 'sent' | 'failed';
  wa_message_id: string | null;
  error_message: string | null;
  executed_at: string;
}

export interface CreateScheduledMessageInput {
  title?: string;
  target_type: ScheduleTargetType;
  target_jid: string;
  target_name: string;
  message_text: string;
  media_attachments?: MediaAttachment[];
  status_bg_color?: string | null;
  scheduled_for: string;
  timezone?: string;
  recurrence?: RecurrencePattern;
  interval_minutes?: number | null;
  active_start_hour?: number | null;
  active_end_hour?: number | null;
}

export interface UpdateScheduledMessageInput {
  title?: string | null;
  target_jid?: string;
  target_name?: string;
  message_text?: string;
  media_attachments?: MediaAttachment[];
  status_bg_color?: string | null;
  scheduled_for?: string;
  timezone?: string;
  recurrence?: RecurrencePattern;
  interval_minutes?: number | null;
  active_start_hour?: number | null;
  active_end_hour?: number | null;
  status?: ScheduledMessageStatus;
  attempts?: number;
  last_error?: string | null;
  sent_at?: string | null;
}

export type SchedulerStorageMode = 'supabase' | 'local';
