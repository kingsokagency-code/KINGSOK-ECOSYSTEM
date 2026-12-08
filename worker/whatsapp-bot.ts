/**
 * KINGSOK 24/7 Cloud WhatsApp Group Message Scheduler Worker
 *
 * Runs continuously on any Node.js cloud host (Railway, Render, Fly.io, VPS)
 * or locally via `npm run bot:start`. Once linked to your WhatsApp account
 * via QR code or 8-digit pairing code from the web dashboard, this worker
 * stays online 24/7 and dispatches scheduled messages even when your laptop is off.
 */

import fs from 'fs';
import path from 'path';
import http from 'http';
import pino from 'pino';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  getBinaryNodeChild,
  getBinaryNodeChildren,
  GroupMetadata,
  makeCacheableSignalKeyStore,
  WASocket,
} from '@whiskeysockets/baileys';
import {
  addDeliveryLog,
  claimDueMessages,
  getBotStatus,
  listWhatsAppContactJids,
  mergeDiscoveredGroups,
  recoverStuckProcessingMessages,
  resolveStorageMode,
  syncWhatsAppGroups,
  updateBotStatus,
  updateScheduledMessage,
  upsertWhatsAppContacts,
} from '../src/lib/scheduler/storage';
import { createBotAuthState } from '../src/lib/scheduler/supabaseAuthState';
import { computeNextScheduledTime } from '../src/lib/scheduler/recurrence';
import {
  ScheduledMessageRecord,
  WhatsAppContactRecord,
  WhatsAppGroupRecord,
} from '../src/lib/scheduler/types';

// Load .env.local and .env if present (useful for local & VPS runs)
function loadEnvFiles() {
  const candidates = ['.env.local', '.env'];
  for (const file of candidates) {
    const fullPath = path.join(process.cwd(), file);
    if (!fs.existsSync(fullPath)) continue;
    const lines = fs.readFileSync(fullPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key && process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  }
}

loadEnvFiles();

const logger = pino({ level: process.env.BOT_LOG_LEVEL || 'warn' });
const POLL_INTERVAL_MS = 5_000;
const HEARTBEAT_INTERVAL_MS = 15_000;
const GROUP_RESYNC_INTERVAL_MS = 15 * 60 * 1000;

let sock: WASocket | null = null;
let socketGeneration = 0;
let isConnected = false;
let isStartingSocket = false;
let isStopping = false;
let isDispatching = false;
let lastHeartbeatAt = 0;
let lastGroupSyncAt = 0;
let reconnectAttempt = 0;
let reconnectTimer: NodeJS.Timeout | null = null;
let clearAuthFn: (() => Promise<void>) | null = null;
let credsSaveChain: Promise<void> = Promise.resolve();
let pendingPairingPhone: string | null = null;
let pairingInProgress = false;
let lastGroupsCount = 0;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeOwnPhone(jidOrId?: string): string | null {
  if (!jidOrId) return null;
  const userPart = jidOrId.split('@')[0]?.split(':')[0];
  return userPart ? `+${userPart}` : null;
}

function scheduleReconnect(delayMs: number) {
  if (isStopping) return;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    startWhatsAppSocket();
  }, delayMs);
}

async function teardownCurrentSocket() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  socketGeneration++;
  isConnected = false;
  if (sock) {
    const oldSock = sock;
    sock = null;
    try {
      oldSock.ev.removeAllListeners('creds.update');
      oldSock.ev.removeAllListeners('connection.update');
      oldSock.ev.removeAllListeners('groups.upsert');
      oldSock.ev.removeAllListeners('chats.upsert');
      oldSock.ev.removeAllListeners('contacts.upsert');
      oldSock.ev.removeAllListeners('messaging-history.set');
      oldSock.end(undefined);
    } catch {
      // ignore
    }
  }
  // Wait for any in-flight credential write to finish before opening a new socket or clearing auth
  await credsSaveChain.catch(() => {});
}

async function fetchParticipatingLightweight(activeSock: WASocket): Promise<WhatsAppGroupRecord[]> {
  const result = await activeSock.query({
    tag: 'iq',
    attrs: {
      to: '@g.us',
      xmlns: 'w:g2',
      type: 'get',
    },
    content: [
      {
        tag: 'participating',
        attrs: {},
      },
    ],
  });

  const nowIso = new Date().toISOString();
  const groupsChild = getBinaryNodeChild(result, 'groups');
  if (!groupsChild) return [];
  const groupNodes = getBinaryNodeChildren(groupsChild, 'group');
  const records: WhatsAppGroupRecord[] = [];
  for (const node of groupNodes) {
    const rawId = node.attrs?.id;
    if (!rawId) continue;
    const jid = rawId.includes('@') ? rawId : `${rawId}@g.us`;
    const subject = node.attrs?.subject || jid;
    const size = Number(node.attrs?.size || 0);
    const isAnnounce = Boolean(getBinaryNodeChild(node, 'announcement'));
    records.push({
      jid,
      name: subject,
      participant_count: Number.isFinite(size) ? size : 0,
      is_announce: isAnnounce,
      is_bot_admin: false,
      description: null,
      synced_at: nowIso,
    });
  }
  return records;
}

async function syncGroupsFromSocket(activeSock: WASocket) {
  try {
    const nowIso = new Date().toISOString();
    let participating: Record<string, GroupMetadata> = {};
    let records: WhatsAppGroupRecord[] = [];

    try {
      participating = await activeSock.groupFetchAllParticipating();
      const myJid = activeSock.user?.id?.split(':')[0] || '';
      const myLid = (activeSock.user as any)?.lid?.split(':')[0] || '';

      records = Object.values(participating)
        .map((meta) => {
          const participants = Array.isArray(meta.participants) ? meta.participants : [];
          const botParticipant = participants.find((p) => {
            const pBase = p.id?.split(':')[0]?.split('@')[0] || '';
            const pPn = (p as any).phoneNumber?.split(':')[0]?.split('@')[0] || '';
            return (
              (myJid && (pBase === myJid || pPn === myJid)) ||
              (myLid && pBase === myLid)
            );
          });

          const isAdmin =
            botParticipant?.admin === 'admin' ||
            botParticipant?.admin === 'superadmin' ||
            Boolean(botParticipant?.isAdmin || botParticipant?.isSuperAdmin);

          return {
            jid: meta.id,
            name: meta.subject || meta.id,
            participant_count: meta.size ?? participants.length,
            is_announce: Boolean(meta.announce),
            is_bot_admin: isAdmin,
            description: meta.desc ? meta.desc.slice(0, 300) : null,
            synced_at: nowIso,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    } catch (fullErr: any) {
      console.warn('[KINGSOK Bot] Full group fetch failed, trying lightweight sync:', fullErr?.message || fullErr);
      records = await fetchParticipatingLightweight(activeSock);
    }

    if (records.length === 0) {
      // Secondary fallback in case full query returned empty while lightweight succeeds
      const lightRecords = await fetchParticipatingLightweight(activeSock).catch(() => []);
      if (lightRecords.length > 0) {
        records = lightRecords;
      }
    }

    await syncWhatsAppGroups(records);
    lastGroupsCount = records.length;
    lastGroupSyncAt = Date.now();
    await updateBotStatus({ last_error: null }).catch(() => {});
    console.log(`[KINGSOK Bot] Synced ${records.length} WhatsApp group(s).`);

    // Also harvest unique contact JIDs from participating groups so Status updates reach them
    const discoveredContacts: WhatsAppContactRecord[] = [];
    for (const meta of Object.values(participating)) {
      for (const p of meta.participants || []) {
        const candidateJid = (p as any).phoneNumber || p.id;
        if (
          candidateJid &&
          (candidateJid.endsWith('@s.whatsapp.net') || candidateJid.endsWith('@lid'))
        ) {
          discoveredContacts.push({
            jid: candidateJid,
            name: (p as any).notify || (p as any).name || null,
            source: 'group_member',
            synced_at: nowIso,
          });
        }
      }
    }
    if (discoveredContacts.length > 0) {
      await upsertWhatsAppContacts(discoveredContacts).catch(() => {});
    }
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.error('[KINGSOK Bot] Group sync error:', msg);
    await updateBotStatus({ last_error: `Group sync error: ${msg}` }).catch(() => {});
  }
}

async function startWhatsAppSocket(options: { resetUnregisteredAuth?: boolean } = {}) {
  if (isStopping || isStartingSocket) return;
  isStartingSocket = true;

  try {
    await teardownCurrentSocket();
    const gen = socketGeneration;

    await updateBotStatus({
      status: 'connecting',
      last_heartbeat: new Date().toISOString(),
      last_error: null,
    });

    let auth = await createBotAuthState();
    clearAuthFn = auth.clearAuth;

    // If we are starting a fresh pairing-code flow and creds aren't registered yet,
    // reset partial unregistered credentials so Baileys starts cleanly.
    if (options.resetUnregisteredAuth && !auth.state.creds.registered) {
      await auth.clearAuth();
      auth = await createBotAuthState();
      clearAuthFn = auth.clearAuth;
    }

    let version: [number, number, number] | undefined;
    try {
      const fetched = await fetchLatestBaileysVersion();
      version = fetched.version;
    } catch {
      version = undefined;
    }

    if (gen !== socketGeneration || isStopping) return;

    const activeSock = makeWASocket({
      version,
      logger: logger as any,
      auth: {
        creds: auth.state.creds,
        keys: makeCacheableSignalKeyStore(auth.state.keys, logger as any),
      },
      // Use standard Chrome browser signature so WhatsApp accepts both QR & Pairing Code
      browser: Browsers.ubuntu('Chrome'),
      connectTimeoutMs: 60_000,
      defaultQueryTimeoutMs: 60_000,
      qrTimeout: 60_000,
      keepAliveIntervalMs: 25_000,
      markOnlineOnConnect: false,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });

    sock = activeSock;

    activeSock.ev.on('creds.update', (credsUpdate) => {
      if (gen !== socketGeneration) return;
      if (credsUpdate && typeof credsUpdate === 'object') {
        Object.assign(auth.state.creds, credsUpdate);
      }
      credsSaveChain = credsSaveChain
        .then(() => auth.saveCreds())
        .catch((err: any) => {
          console.error('[KINGSOK Bot] Failed saving credentials:', err?.message || err);
        });
    });

    activeSock.ev.on('connection.update', async (update) => {
      if (gen !== socketGeneration) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        // If user requested phone-number pairing, trigger requestPairingCode the exact
        // moment the WhatsApp Noise handshake opens and emits the first QR event.
        if (pendingPairingPhone && !pairingInProgress && !auth.state.creds.registered) {
          const targetPhone = pendingPairingPhone;
          pairingInProgress = true;
          try {
            await sleep(400);
            if (gen !== socketGeneration) return;
            console.log(`[KINGSOK Bot] Requesting WhatsApp pairing code for ${targetPhone}...`);
            const code = await activeSock.requestPairingCode(targetPhone);
            const formatted = code.match(/.{1,4}/g)?.join('-') || code;
            pendingPairingPhone = null;
            await updateBotStatus({
              status: 'pairing_ready',
              qr_code: null,
              pairing_code: formatted,
              pairing_phone: targetPhone,
              last_error: null,
              last_heartbeat: new Date().toISOString(),
            });
            console.log(`[KINGSOK Bot] Pairing code generated: ${formatted}`);
          } catch (err: any) {
            pendingPairingPhone = null;
            console.error('[KINGSOK Bot] Pairing code error:', err?.message || err);
            await updateBotStatus({
              status: 'qr_ready',
              qr_code: qr,
              pairing_code: null,
              last_error: `Pairing code error: ${err?.message || 'Could not generate pairing code'}. You can also scan the QR code below.`,
              last_heartbeat: new Date().toISOString(),
            }).catch(() => {});
          } finally {
            pairingInProgress = false;
          }
          return;
        }

        console.log('[KINGSOK Bot] New QR code ready — scan in the KINGSOK Scheduler web dashboard.');
        await updateBotStatus({
          status: 'qr_ready',
          qr_code: qr,
          pairing_code: null,
          last_heartbeat: new Date().toISOString(),
          last_error: null,
        }).catch(() => {});
      }

      if (connection === 'open') {
        isConnected = true;
        reconnectAttempt = 0;
        pendingPairingPhone = null;
        pairingInProgress = false;

        const phone = normalizeOwnPhone(activeSock.user?.id);
        const displayName = activeSock.user?.name || 'KINGSOK WhatsApp';

        console.log(`[KINGSOK Bot] Connected as ${displayName} (${phone || 'unknown'})`);
        // Ensure registered credentials are flushed to Supabase immediately on open
        credsSaveChain = credsSaveChain.then(() => auth.saveCreds()).catch(() => {});
        await updateBotStatus({
          status: 'connected',
          qr_code: null,
          pairing_code: null,
          control_action: null,
          control_payload: null,
          phone_number: phone,
          display_name: displayName,
          last_heartbeat: new Date().toISOString(),
          last_error: null,
        }).catch(() => {});

        await syncGroupsFromSocket(activeSock);
      }

      if (connection === 'close') {
        isConnected = false;
        const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
        const errMessage = (lastDisconnect?.error as any)?.message || 'Connection closed';
        const isLoggedOut = statusCode === DisconnectReason.loggedOut; // 401
        const isRestartRequired = statusCode === DisconnectReason.restartRequired; // 515

        console.warn(`[KINGSOK Bot] Disconnected (code=${statusCode}): ${errMessage}`);

        // Wait for creds to flush before restarting or clearing
        await credsSaveChain.catch(() => {});
        if (gen !== socketGeneration) return;

        // 515 is completely normal immediately after scanning QR or entering pairing code!
        // WhatsApp requires a fresh socket reconnect using the newly paired credentials.
        if (isRestartRequired) {
          console.log('[KINGSOK Bot] Pairing handshake complete (515 restart required) — connecting session...');
          await updateBotStatus({
            status: 'connecting',
            qr_code: null,
            last_error: null,
            last_heartbeat: new Date().toISOString(),
          }).catch(() => {});
          scheduleReconnect(500);
          return;
        }

        if (isLoggedOut) {
          pendingPairingPhone = null;
          pairingInProgress = false;
          await teardownCurrentSocket();
          if (clearAuthFn) {
            await clearAuthFn().catch(() => {});
          }
          await updateBotStatus({
            status: 'logged_out',
            qr_code: null,
            pairing_code: null,
            phone_number: null,
            display_name: null,
            last_error: 'WhatsApp session ended (401). Waiting for a new QR scan or pairing code.',
            last_heartbeat: new Date().toISOString(),
          }).catch(() => {});

          scheduleReconnect(2000);
          return;
        }

        // For QR timeout (408 "QR refs attempts ended"), silently refresh QR cleanly
        const isQrExpired = errMessage.includes('QR refs attempts ended');
        await updateBotStatus({
          status: 'disconnected',
          last_error: isQrExpired ? null : errMessage,
          last_heartbeat: new Date().toISOString(),
        }).catch(() => {});

        const delayMs = isQrExpired
          ? 1500
          : Math.min(30_000, 2_500 * Math.pow(1.5, reconnectAttempt));
        if (!isQrExpired) reconnectAttempt++;
        console.log(`[KINGSOK Bot] Reconnecting in ${Math.round(delayMs / 1000)}s...`);
        scheduleReconnect(delayMs);
      }
    });

    activeSock.ev.on('groups.upsert', async (newGroups) => {
      if (gen !== socketGeneration) return;
      const nowIso = new Date().toISOString();
      const mapped: WhatsAppGroupRecord[] = (newGroups || [])
        .filter((g) => g.id && g.id.endsWith('@g.us'))
        .map((g) => ({
          jid: g.id,
          name: g.subject || g.id,
          participant_count: g.size ?? g.participants?.length ?? 0,
          is_announce: Boolean(g.announce),
          is_bot_admin: false,
          description: g.desc ? g.desc.slice(0, 300) : null,
          synced_at: nowIso,
        }));
      if (mapped.length > 0) {
        await mergeDiscoveredGroups(mapped).catch(() => {});
      }
      if (isConnected) {
        syncGroupsFromSocket(activeSock);
      }
    });

    activeSock.ev.on('chats.upsert', async (chats) => {
      if (gen !== socketGeneration) return;
      const nowIso = new Date().toISOString();
      const groupChats: WhatsAppGroupRecord[] = (chats || [])
        .filter((ch): ch is typeof ch & { id: string } => Boolean(ch.id && ch.id.endsWith('@g.us')))
        .map((ch) => ({
          jid: ch.id,
          name: ch.name || (ch as any).subject || ch.id,
          participant_count: 0,
          is_announce: false,
          is_bot_admin: false,
          description: null,
          synced_at: nowIso,
        }));
      if (groupChats.length > 0) {
        await mergeDiscoveredGroups(groupChats).catch(() => {});
      }
    });

    activeSock.ev.on('contacts.upsert', async (contacts) => {
      if (gen !== socketGeneration) return;
      const nowIso = new Date().toISOString();
      const mapped: WhatsAppContactRecord[] = contacts
        .filter((c) => c.id && c.id.endsWith('@s.whatsapp.net'))
        .map((c) => ({
          jid: c.id,
          name: c.name || c.notify || null,
          source: 'contacts_sync',
          synced_at: nowIso,
        }));
      if (mapped.length > 0) {
        await upsertWhatsAppContacts(mapped).catch(() => {});
      }
    });

    activeSock.ev.on('messaging-history.set', async ({ contacts, chats }) => {
      if (gen !== socketGeneration) return;
      const nowIso = new Date().toISOString();
      if (Array.isArray(contacts)) {
        const mapped: WhatsAppContactRecord[] = contacts
          .filter((c) => c.id && c.id.endsWith('@s.whatsapp.net'))
          .map((c) => ({
            jid: c.id,
            name: c.name || c.notify || null,
            source: 'history_sync',
            synced_at: nowIso,
          }));
        if (mapped.length > 0) {
          await upsertWhatsAppContacts(mapped).catch(() => {});
        }
      }
      if (Array.isArray(chats)) {
        const groupChats: WhatsAppGroupRecord[] = chats
          .filter((ch): ch is typeof ch & { id: string } => Boolean(ch.id && ch.id.endsWith('@g.us')))
          .map((ch) => ({
            jid: ch.id,
            name: ch.name || (ch as any).subject || ch.id,
            participant_count: 0,
            is_announce: false,
            is_bot_admin: false,
            description: null,
            synced_at: nowIso,
          }));
        if (groupChats.length > 0) {
          await mergeDiscoveredGroups(groupChats).catch(() => {});
        }
      }
    });
  } catch (err: any) {
    isConnected = false;
    console.error('[KINGSOK Bot] Startup error:', err?.message || err);
    await updateBotStatus({
      status: 'error',
      last_error: err?.message || 'Failed to initialize WhatsApp socket.',
      last_heartbeat: new Date().toISOString(),
    }).catch(() => {});

    scheduleReconnect(6000);
  } finally {
    isStartingSocket = false;
  }
}

async function handleDashboardCommands() {
  const status = await getBotStatus().catch(() => null);
  if (!status || !status.control_action) return;

  const action = status.control_action;
  const payload = status.control_payload;

  // Clear command immediately so it only executes once
  await updateBotStatus({ control_action: null, control_payload: null }).catch(() => {});

  if (action === 'sync_groups') {
    if (sock && isConnected) {
      await syncGroupsFromSocket(sock);
    }
    return;
  }

  if (action === 'reconnect') {
    console.log('[KINGSOK Bot] Reconnect requested from dashboard.');
    reconnectAttempt = 0;
    pendingPairingPhone = null;
    await startWhatsAppSocket({ resetUnregisteredAuth: !isConnected });
    return;
  }

  if (action === 'logout') {
    console.log('[KINGSOK Bot] Logout requested from dashboard.');
    pendingPairingPhone = null;
    try {
      if (sock && isConnected) await sock.logout();
    } catch {
      // ignore
    }
    await teardownCurrentSocket();
    if (clearAuthFn) {
      await clearAuthFn().catch(() => {});
    }
    await updateBotStatus({
      status: 'logged_out',
      qr_code: null,
      pairing_code: null,
      phone_number: null,
      display_name: null,
      last_error: null,
    }).catch(() => {});
    await startWhatsAppSocket();
    return;
  }

  if (action === 'pair_phone' && payload) {
    if (isConnected) {
      await updateBotStatus({
        last_error: 'WhatsApp is already connected. Disconnect first before linking a different number.',
      }).catch(() => {});
      return;
    }

    console.log(`[KINGSOK Bot] Starting fresh pairing-code handshake for ${payload}...`);
    pendingPairingPhone = payload;
    pairingInProgress = false;
    await startWhatsAppSocket({ resetUnregisteredAuth: true });
  }
}

async function dispatchSingleScheduledMessage(
  activeSock: WASocket,
  msg: ScheduledMessageRecord
): Promise<string | null> {
  const attachments = Array.isArray(msg.media_attachments) ? msg.media_attachments : [];
  const isStatus = msg.target_type === 'status' || msg.target_jid === 'status@broadcast';

  let sendOptions: Record<string, any> | undefined = undefined;
  if (isStatus) {
    const contactJids = await listWhatsAppContactJids();
    const ownUser = activeSock.user?.id?.split(':')[0];
    const ownJid = ownUser ? `${ownUser}@s.whatsapp.net` : null;
    const statusJidSet = new Set<string>(contactJids);
    if (ownJid) statusJidSet.add(ownJid);

    const statusJidList = Array.from(statusJidSet);
    if (statusJidList.length === 0) {
      throw new Error(
        'No synced contacts available yet for WhatsApp Status. Sync groups/contacts first.'
      );
    }

    sendOptions = {
      statusJidList,
      broadcast: true,
      ...(attachments.length === 0
        ? {
            backgroundColor: msg.status_bg_color || '#065f46',
            font: 1,
          }
        : {}),
    };
  }

  let firstMessageId: string | null = null;

  if (attachments.length > 0) {
    for (let idx = 0; idx < attachments.length; idx++) {
      const att = attachments[idx];
      const buffer = Buffer.from(att.dataBase64, 'base64');
      const caption = idx === 0 && msg.message_text.trim() ? msg.message_text.trim() : undefined;
      const isVideo = att.mediaType === 'video' || (att.mimeType || '').startsWith('video/');

      const payload = isVideo
        ? {
            video: buffer,
            mimetype: att.mimeType || 'video/mp4',
            ...(caption ? { caption } : {}),
          }
        : {
            image: buffer,
            mimetype: att.mimeType || 'image/jpeg',
            ...(caption ? { caption } : {}),
          };

      const sent = await activeSock.sendMessage(msg.target_jid, payload, sendOptions);

      if (idx === 0) {
        firstMessageId = sent?.key?.id || null;
      }
      if (idx < attachments.length - 1) {
        await sleep(1000);
      }
    }
    return firstMessageId;
  }

  const sent = await activeSock.sendMessage(
    msg.target_jid,
    { text: msg.message_text },
    sendOptions
  );
  return sent?.key?.id || null;
}

async function processScheduledQueue() {
  if (!sock || !isConnected || isDispatching) return;
  isDispatching = true;

  try {
    await recoverStuckProcessingMessages();
    const dueMessages = await claimDueMessages(new Date().toISOString());
    if (dueMessages.length === 0) return;

    console.log(`[KINGSOK Bot] Dispatching ${dueMessages.length} due message(s)...`);

    for (let i = 0; i < dueMessages.length; i++) {
      const msg = dueMessages[i];
      const nowIso = new Date().toISOString();

      try {
        const waMessageId = await dispatchSingleScheduledMessage(sock, msg);

        await addDeliveryLog({
          scheduled_message_id: msg.id,
          target_jid: msg.target_jid,
          target_name: msg.target_name,
          message_preview:
            msg.message_text || `[${msg.media_attachments?.length || 1} Flyer(s)]`,
          status: 'sent',
          wa_message_id: waMessageId,
        });

        if (msg.recurrence !== 'once') {
          const nextIso = computeNextScheduledTime(
            msg.scheduled_for,
            msg.recurrence,
            new Date(),
            {
              intervalMinutes: msg.interval_minutes,
              activeStartHour: msg.active_start_hour,
              activeEndHour: msg.active_end_hour,
              timezone: msg.timezone,
            }
          );
          await updateScheduledMessage(msg.id, {
            status: nextIso ? 'pending' : 'sent',
            scheduled_for: nextIso || msg.scheduled_for,
            sent_at: nowIso,
            attempts: 0,
            last_error: null,
          });
        } else {
          await updateScheduledMessage(msg.id, {
            status: 'sent',
            sent_at: nowIso,
            last_error: null,
          });
        }

        console.log(`[KINGSOK Bot] Sent scheduled message "${msg.title || msg.id}" -> ${msg.target_name}`);
      } catch (err: any) {
        const errorText = err?.message || 'Unknown WhatsApp send failure';
        const nextAttempts = (msg.attempts || 0) + 1;
        const maxAttempts = msg.max_attempts || 3;

        await addDeliveryLog({
          scheduled_message_id: msg.id,
          target_jid: msg.target_jid,
          target_name: msg.target_name,
          message_preview:
            msg.message_text || `[${msg.media_attachments?.length || 1} Flyer(s)]`,
          status: 'failed',
          error_message: errorText,
        });

        if (nextAttempts < maxAttempts) {
          const retryIso = new Date(Date.now() + 60_000).toISOString();
          await updateScheduledMessage(msg.id, {
            status: 'pending',
            attempts: nextAttempts,
            scheduled_for: retryIso,
            last_error: `Retry ${nextAttempts}/${maxAttempts}: ${errorText}`,
          });
        } else {
          await updateScheduledMessage(msg.id, {
            status: 'failed',
            attempts: nextAttempts,
            last_error: errorText,
          });
        }

        console.error(`[KINGSOK Bot] Failed sending to ${msg.target_name}: ${errorText}`);
      }

      // Safe randomized pacing (2-4s) between consecutive sends
      if (i < dueMessages.length - 1) {
        const jitterMs = 2000 + Math.floor(Math.random() * 2000);
        await sleep(jitterMs);
      }
    }
  } finally {
    isDispatching = false;
  }
}

function startHealthServer() {
  const port = Number(process.env.PORT || process.env.BOT_PORT || 3001);
  const server = http.createServer(async (_req, res) => {
    const storage = await resolveStorageMode().catch(() => ({ mode: 'local' }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'kingsok-whatsapp-scheduler-worker',
        connected: isConnected,
        storageMode: storage.mode,
        groupsCount: lastGroupsCount,
        uptimeSeconds: Math.round(process.uptime()),
      })
    );
  });

  server.on('error', (err: any) => {
    console.warn(`[KINGSOK Bot] Health server notice on port ${port}: ${err?.message}`);
  });

  server.listen(port, () => {
    console.log(`[KINGSOK Bot] Health endpoint listening on port ${port}`);
  });

  return server;
}

async function main() {
  const storage = await resolveStorageMode(true);
  console.log('==============================================================');
  console.log(' KINGSOK 24/7 WhatsApp Group Scheduler Worker');
  console.log(` Storage Mode: ${storage.mode.toUpperCase()}`);
  if (storage.reason) {
    console.log(` Notice: ${storage.reason}`);
  }
  console.log('==============================================================');

  const healthServer = startHealthServer();
  await startWhatsAppSocket();

  const loopHandle = setInterval(async () => {
    if (isStopping) return;

    const now = Date.now();
    if (now - lastHeartbeatAt >= HEARTBEAT_INTERVAL_MS) {
      lastHeartbeatAt = now;
      await updateBotStatus({ last_heartbeat: new Date().toISOString() }).catch(() => {});
    }

    if (sock && isConnected && now - lastGroupSyncAt >= GROUP_RESYNC_INTERVAL_MS) {
      await syncGroupsFromSocket(sock);
    }

    await handleDashboardCommands();
    await processScheduledQueue();
  }, POLL_INTERVAL_MS);

  const shutdown = async (signal: string) => {
    if (isStopping) return;
    isStopping = true;
    console.log(`\n[KINGSOK Bot] Received ${signal}, shutting down gracefully...`);
    clearInterval(loopHandle);
    await teardownCurrentSocket();
    healthServer.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

process.on('unhandledRejection', (reason: any) => {
  console.error('[KINGSOK Bot] Unhandled promise rejection (kept alive):', reason?.message || reason);
});

process.on('uncaughtException', (err: any) => {
  console.error('[KINGSOK Bot] Uncaught exception (kept alive):', err?.message || err);
});

main().catch((err) => {
  console.error('[KINGSOK Bot] Fatal error:', err);
  process.exit(1);
});
