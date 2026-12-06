"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  X,
  Copy,
  Check,
  Cloud,
  Database,
  Server,
  Terminal,
  ShieldCheck,
} from "lucide-react";

interface CloudSetupModalProps {
  open: boolean;
  onClose: () => void;
  storageMode: "supabase" | "local";
  storageReason: string | null;
}

const SUPABASE_SQL_SNIPPET = `-- Run this in Supabase Dashboard -> SQL Editor
CREATE TABLE IF NOT EXISTS public.whatsapp_bot_status (
    id text PRIMARY KEY DEFAULT 'default',
    status text NOT NULL DEFAULT 'disconnected'
        CHECK (status IN ('disconnected', 'connecting', 'qr_ready', 'pairing_ready', 'connected', 'logged_out', 'error')),
    qr_code text,
    pairing_code text,
    pairing_phone text,
    phone_number text,
    display_name text,
    control_action text,
    control_payload text,
    last_heartbeat timestamptz,
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.whatsapp_bot_status (id, status)
VALUES ('default', 'disconnected')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.whatsapp_auth_state (
    session_id text NOT NULL DEFAULT 'default',
    key_id text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, key_id)
);

CREATE TABLE IF NOT EXISTS public.whatsapp_groups (
    jid text PRIMARY KEY,
    name text NOT NULL,
    participant_count integer NOT NULL DEFAULT 0,
    is_announce boolean NOT NULL DEFAULT false,
    is_bot_admin boolean NOT NULL DEFAULT false,
    description text,
    synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.whatsapp_contacts (
    jid text PRIMARY KEY,
    name text,
    source text NOT NULL DEFAULT 'whatsapp',
    synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scheduled_messages (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text,
    target_type text NOT NULL DEFAULT 'group' CHECK (target_type IN ('group', 'status', 'individual')),
    target_jid text NOT NULL,
    target_name text NOT NULL,
    message_text text NOT NULL DEFAULT '',
    media_attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
    status_bg_color text DEFAULT '#065f46',
    scheduled_for timestamptz NOT NULL,
    timezone text NOT NULL DEFAULT 'Africa/Lagos',
    recurrence text NOT NULL DEFAULT 'once' CHECK (recurrence IN ('once', 'interval', 'daily', 'weekly', 'weekdays')),
    interval_minutes integer,
    active_start_hour integer,
    active_end_hour integer,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
    attempts integer NOT NULL DEFAULT 0,
    max_attempts integer NOT NULL DEFAULT 3,
    last_error text,
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scheduler_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL,
    category text NOT NULL DEFAULT 'general',
    message_text text NOT NULL DEFAULT '',
    media_attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.scheduled_message_logs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    scheduled_message_id uuid REFERENCES public.scheduled_messages(id) ON DELETE SET NULL,
    target_jid text NOT NULL,
    target_name text NOT NULL,
    message_preview text NOT NULL,
    status text NOT NULL CHECK (status IN ('sent', 'failed')),
    wa_message_id text,
    error_message text,
    executed_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.whatsapp_bot_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_auth_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduler_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_message_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scheduler_all_bot_status" ON public.whatsapp_bot_status;
CREATE POLICY "scheduler_all_bot_status" ON public.whatsapp_bot_status FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "scheduler_all_auth_state" ON public.whatsapp_auth_state;
CREATE POLICY "scheduler_all_auth_state" ON public.whatsapp_auth_state FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "scheduler_all_groups" ON public.whatsapp_groups;
CREATE POLICY "scheduler_all_groups" ON public.whatsapp_groups FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "scheduler_all_contacts" ON public.whatsapp_contacts;
CREATE POLICY "scheduler_all_contacts" ON public.whatsapp_contacts FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "scheduler_all_messages" ON public.scheduled_messages;
CREATE POLICY "scheduler_all_messages" ON public.scheduled_messages FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "scheduler_all_templates" ON public.scheduler_templates;
CREATE POLICY "scheduler_all_templates" ON public.scheduler_templates FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "scheduler_all_logs" ON public.scheduled_message_logs;
CREATE POLICY "scheduler_all_logs" ON public.scheduled_message_logs FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);`;

export default function CloudSetupModal({
  open,
  onClose,
  storageMode,
  storageReason,
}: CloudSetupModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SQL_SNIPPET);
      setCopiedSql(true);
      setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      // Fallback ignored
    }
  };

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
      className="backdrop:bg-slate-950/75 bg-transparent p-0 m-auto max-w-3xl w-[calc(100%-2rem)] rounded-2xl shadow-2xl"
    >
      <div className="bg-slate-900 border border-slate-700 text-slate-100 rounded-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Cloud className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                24/7 Cloud Setup Guide (Run Without Your Laptop)
              </h2>
              <p className="text-xs text-slate-400">
                Current storage mode:{" "}
                <strong className={storageMode === "supabase" ? "text-emerald-400" : "text-amber-400"}>
                  {storageMode === "supabase" ? "Cloud Sync (Supabase)" : "Local File Fallback"}
                </strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close setup guide"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto text-xs leading-relaxed">
          {storageReason && storageMode === "local" && (
            <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-500/40 text-amber-200">
              <strong>Why you are in Local Mode right now:</strong> {storageReason}
              <br />
              Local Mode works great for testing on this computer, and once you run Step 1 below,
              your scheduled messages and WhatsApp session will sync to the cloud automatically.
            </div>
          )}

          {/* Step 1 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-400" />
                <span>Step 1: Create the Scheduler Tables in Supabase</span>
              </h3>
              <button
                type="button"
                onClick={handleCopySql}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1.5 transition-colors"
              >
                {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedSql ? "Copied SQL!" : "Copy SQL"}</span>
              </button>
            </div>
            <p className="text-slate-300">
              Open your <strong>Supabase Dashboard &rarr; SQL Editor</strong>, paste the SQL below,
              and click <strong>Run</strong>. This stores your scheduled queue, group list, and
              WhatsApp login credentials safely in the cloud.
            </p>
            <pre className="bg-slate-950 border border-slate-800 rounded-xl p-3 text-[11px] text-emerald-300 overflow-x-auto max-h-48">
              {SUPABASE_SQL_SNIPPET}
            </pre>
          </div>

          {/* Step 2 */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Terminal className="w-4 h-4 text-emerald-400" />
              <span>Step 2: Test Locally Right Now (Optional)</span>
            </h3>
            <p className="text-slate-300">
              In a separate terminal window on your PC, start the bot worker:
            </p>
            <div className="bg-slate-950 border border-slate-800 rounded-xl px-4 py-2.5 font-mono text-emerald-300">
              npm.cmd run bot:start
            </div>
            <p className="text-slate-400">
              Wait ~5 seconds for the QR code to appear right on this webpage, then scan it with{" "}
              <strong>WhatsApp &rarr; Linked Devices &rarr; Link a Device</strong>.
            </p>
          </div>

          {/* Step 3 */}
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-400" />
              <span>Step 3: Host 24/7 in the Cloud (Laptop Can Stay Off)</span>
            </h3>
            <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
              <li>
                <strong>Website Dashboard:</strong> Deploy this Next.js app to{" "}
                <strong>Vercel</strong> (or Railway) with your Supabase env variables +{" "}
                <code className="px-1 py-0.5 rounded bg-slate-800 text-amber-300">
                  SCHEDULER_ADMIN_PASSCODE
                </code>{" "}
                so only you can log into <code className="text-emerald-300">/scheduler</code>.
              </li>
              <li>
                <strong>Always-On Bot Worker:</strong> Deploy{" "}
                <code className="text-emerald-300">Dockerfile.worker</code> (or start command{" "}
                <code className="text-emerald-300">npm run bot:start</code>) to{" "}
                <strong>Railway</strong>, <strong>Render</strong>, <strong>Fly.io</strong>, or any
                Node.js VPS with the exact same{" "}
                <code className="text-emerald-300">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
                <code className="text-emerald-300">SUPABASE_SERVICE_ROLE_KEY</code> (or anon key).
              </li>
              <li>
                <strong>Done!</strong> You log into your website from your phone or laptop anytime,
                type your group messages + pick the time, and close your laptop — the cloud worker
                sends everything on schedule 24/7.
              </li>
            </ol>
          </div>

          {/* Security reminder */}
          <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 flex items-start gap-2.5 text-emerald-200">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <strong>Security Tip:</strong> Set{" "}
              <code className="px-1 py-0.5 rounded bg-slate-900 text-amber-300">
                SCHEDULER_ADMIN_PASSCODE=your-secret-pin
              </code>{" "}
              in your Vercel / Railway environment variables before publishing online so visitors
              must enter your passcode to view or schedule messages.
            </div>
          </div>
        </div>
      </div>
    </dialog>
  );
}
