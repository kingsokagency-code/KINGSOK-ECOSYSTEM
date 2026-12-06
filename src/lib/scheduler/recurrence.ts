/**
 * KINGSOK WhatsApp Scheduler — Recurrence, JID Formatting & Validation Helpers
 */

import { MediaAttachment, RecurrencePattern, ScheduleTargetType } from './types';

/**
 * Formats a Nigerian or international phone number into a WhatsApp individual JID
 * (e.g. "0803 123 4567" -> "2348031234567@s.whatsapp.net").
 */
export function formatPhoneToWhatsAppJid(rawPhone: string): string | null {
  const trimmed = (rawPhone || '').trim();
  if (!trimmed) return null;

  if (
    trimmed === 'status@broadcast' ||
    trimmed.endsWith('@s.whatsapp.net') ||
    trimmed.endsWith('@g.us')
  ) {
    return trimmed;
  }

  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  let normalizedDigits = digits;
  if (digits.length === 11 && digits.startsWith('0')) {
    normalizedDigits = '234' + digits.slice(1);
  } else if (digits.length === 10 && /^[789]/.test(digits)) {
    normalizedDigits = '234' + digits;
  }

  if (normalizedDigits.length < 10 || normalizedDigits.length > 15) {
    return null;
  }

  return `${normalizedDigits}@s.whatsapp.net`;
}

/**
 * Normalizes a phone string into clean international digits for WhatsApp pairing code
 * (e.g. "0803 123 4567" -> "2348031234567").
 */
export function formatPhoneForPairingCode(rawPhone: string): string | null {
  const jid = formatPhoneToWhatsAppJid(rawPhone);
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return null;
  return jid.replace('@s.whatsapp.net', '');
}

/**
 * Resolves the local hour (0-23) in a given IANA timezone (e.g. Africa/Lagos).
 */
function getHourInTimezone(date: Date, timezone: string): number {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Africa/Lagos',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const hourStr = parts.find((p) => p.type === 'hour')?.value || '0';
    return Number(hourStr) % 24;
  } catch {
    return date.getUTCHours();
  }
}

/**
 * Computes the next scheduled ISO timestamp given the previous run timestamp and recurrence rule.
 * Supports one-time, custom minute/hour intervals (with optional active hours window),
 * daily, weekdays (Mon-Fri), and weekly schedules.
 */
export function computeNextScheduledTime(
  currentIso: string,
  recurrence: RecurrencePattern,
  now: Date = new Date(),
  options: {
    intervalMinutes?: number | null;
    activeStartHour?: number | null;
    activeEndHour?: number | null;
    timezone?: string;
  } = {}
): string | null {
  if (recurrence === 'once') return null;

  const base = new Date(currentIso);
  if (Number.isNaN(base.getTime())) return null;

  const next = new Date(base.getTime());
  const intervalMins = Math.max(1, Math.min(43200, Number(options.intervalMinutes || 60)));

  const stepForward = () => {
    if (recurrence === 'interval') {
      next.setTime(next.getTime() + intervalMins * 60_000);
    } else if (recurrence === 'daily') {
      next.setUTCDate(next.getUTCDate() + 1);
    } else if (recurrence === 'weekly') {
      next.setUTCDate(next.getUTCDate() + 7);
    } else if (recurrence === 'weekdays') {
      do {
        next.setUTCDate(next.getUTCDate() + 1);
      } while (next.getUTCDay() === 0 || next.getUTCDay() === 6);
    }
  };

  let safetyCounter = 0;
  do {
    stepForward();
    safetyCounter++;
  } while (next.getTime() <= now.getTime() && safetyCounter < 2000);

  // If interval recurrence has an active hours window (e.g. 7 AM - 9 PM),
  // advance past quiet overnight hours so we don't wake students at 2 AM.
  const startH = options.activeStartHour;
  const endH = options.activeEndHour;
  if (
    recurrence === 'interval' &&
    typeof startH === 'number' &&
    typeof endH === 'number' &&
    startH >= 0 &&
    startH <= 23 &&
    endH >= 0 &&
    endH <= 23 &&
    startH !== endH
  ) {
    const tz = options.timezone || 'Africa/Lagos';
    let guard = 0;
    while (guard < 1440) {
      const h = getHourInTimezone(next, tz);
      const isInside =
        startH < endH ? h >= startH && h <= endH : h >= startH || h <= endH;
      if (isInside) break;
      next.setTime(next.getTime() + intervalMins * 60_000);
      guard++;
    }
  }

  return next.toISOString();
}

/**
 * Validates input payload before creating a scheduled message.
 */
export function validateCreateScheduleInput(input: {
  target_type?: string;
  target_jid?: string;
  target_name?: string;
  message_text?: string;
  media_attachments?: MediaAttachment[];
  scheduled_for?: string;
  recurrence?: string;
  interval_minutes?: number | null;
}):
  | { valid: true; normalizedJid: string; normalizedType: ScheduleTargetType }
  | { valid: false; error: string } {
  const targetType = (input.target_type || 'group') as ScheduleTargetType;
  if (targetType !== 'group' && targetType !== 'status' && targetType !== 'individual') {
    return { valid: false, error: 'Target type must be group, status, or individual.' };
  }

  let normalizedJid = (input.target_jid || '').trim();
  if (targetType === 'status') {
    normalizedJid = 'status@broadcast';
  } else if (targetType === 'group') {
    if (!normalizedJid || !normalizedJid.endsWith('@g.us')) {
      return { valid: false, error: 'Invalid WhatsApp group ID (must end with @g.us).' };
    }
  } else {
    const jid = formatPhoneToWhatsAppJid(normalizedJid);
    if (!jid || !jid.endsWith('@s.whatsapp.net')) {
      return {
        valid: false,
        error: 'Please enter a valid phone number (e.g. 08031234567 or +2348031234567).',
      };
    }
    normalizedJid = jid;
  }

  const message = (input.message_text || '').trim();
  const attachments = Array.isArray(input.media_attachments) ? input.media_attachments : [];

  if (!message && attachments.length === 0) {
    return {
      valid: false,
      error: 'Please write a message or attach at least one picture/flyer or video.',
    };
  }
  if (message.length > 4096) {
    return { valid: false, error: 'Message text exceeds WhatsApp 4,096 character limit.' };
  }
  if (attachments.length > 8) {
    return { valid: false, error: 'Maximum 8 pictures or videos per scheduled post.' };
  }

  const scheduledDate = new Date(input.scheduled_for || '');
  if (!input.scheduled_for || Number.isNaN(scheduledDate.getTime())) {
    return { valid: false, error: 'Please select a valid scheduled date and time.' };
  }

  const validRecurrences: RecurrencePattern[] = ['once', 'interval', 'daily', 'weekly', 'weekdays'];
  if (input.recurrence && !validRecurrences.includes(input.recurrence as RecurrencePattern)) {
    return { valid: false, error: 'Invalid recurrence pattern.' };
  }

  if (input.recurrence === 'interval') {
    const mins = Number(input.interval_minutes);
    if (!Number.isFinite(mins) || mins < 1 || mins > 43200) {
      return {
        valid: false,
        error: 'Interval must be between 1 minute and 30 days (43,200 minutes).',
      };
    }
  }

  return { valid: true, normalizedJid, normalizedType: targetType };
}
