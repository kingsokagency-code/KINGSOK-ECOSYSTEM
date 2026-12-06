-- ==============================================================================
-- KINGSOK Ecosystem: Migration 20261206000001
-- Scope: 24/7 Cloud WhatsApp Group & Status Scheduler + Media Flyers & Templates
-- ==============================================================================

-- 1. WhatsApp Bot Connection Status & QR/Pairing Bridge
CREATE TABLE IF NOT EXISTS public.whatsapp_bot_status (
    id text PRIMARY KEY DEFAULT 'default',
    status text NOT NULL DEFAULT 'disconnected'
        CHECK (status IN ('disconnected', 'connecting', 'qr_ready', 'pairing_ready', 'connected', 'logged_out', 'error')),
    qr_code text,
    pairing_code text,
    pairing_phone text,
    phone_number text,
    display_name text,
    control_action text, -- 'reconnect' | 'logout' | 'sync_groups' | 'pair_phone'
    control_payload text,
    last_heartbeat timestamptz,
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.whatsapp_bot_status (id, status)
VALUES ('default', 'disconnected')
ON CONFLICT (id) DO NOTHING;

-- 2. Baileys Multi-Device Auth State (Persists WhatsApp Login Across Cloud Restarts)
CREATE TABLE IF NOT EXISTS public.whatsapp_auth_state (
    session_id text NOT NULL DEFAULT 'default',
    key_id text NOT NULL,
    value jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (session_id, key_id)
);

-- 3. Discovered WhatsApp Groups (Auto-Synced by Cloud Worker)
CREATE TABLE IF NOT EXISTS public.whatsapp_groups (
    jid text PRIMARY KEY,
    name text NOT NULL,
    participant_count integer NOT NULL DEFAULT 0,
    is_announce boolean NOT NULL DEFAULT false,
    is_bot_admin boolean NOT NULL DEFAULT false,
    description text,
    synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_groups_name ON public.whatsapp_groups (name);

-- 4. Discovered WhatsApp Contacts (Used for Status@broadcast Audience Delivery)
CREATE TABLE IF NOT EXISTS public.whatsapp_contacts (
    jid text PRIMARY KEY,
    name text,
    source text NOT NULL DEFAULT 'whatsapp',
    synced_at timestamptz NOT NULL DEFAULT now()
);

-- 5. Scheduled Messages Queue (Supports Groups, WhatsApp Status, Individuals, Flyers & Intervals)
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

-- Safe additive migrations if table existed from earlier version
ALTER TABLE public.scheduled_messages ADD COLUMN IF NOT EXISTS media_attachments jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.scheduled_messages ADD COLUMN IF NOT EXISTS status_bg_color text DEFAULT '#065f46';
ALTER TABLE public.scheduled_messages ADD COLUMN IF NOT EXISTS interval_minutes integer;
ALTER TABLE public.scheduled_messages ADD COLUMN IF NOT EXISTS active_start_hour integer;
ALTER TABLE public.scheduled_messages ADD COLUMN IF NOT EXISTS active_end_hour integer;

ALTER TABLE public.scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_target_type_check;
ALTER TABLE public.scheduled_messages ADD CONSTRAINT scheduled_messages_target_type_check
    CHECK (target_type IN ('group', 'status', 'individual'));

ALTER TABLE public.scheduled_messages DROP CONSTRAINT IF EXISTS scheduled_messages_recurrence_check;
ALTER TABLE public.scheduled_messages ADD CONSTRAINT scheduled_messages_recurrence_check
    CHECK (recurrence IN ('once', 'interval', 'daily', 'weekly', 'weekdays'));

CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due
    ON public.scheduled_messages (status, scheduled_for ASC);
CREATE INDEX IF NOT EXISTS idx_scheduled_messages_created
    ON public.scheduled_messages (created_at DESC);

-- 6. Reusable Custom Templates with Attached Flyers
CREATE TABLE IF NOT EXISTS public.scheduler_templates (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title text NOT NULL,
    category text NOT NULL DEFAULT 'general',
    message_text text NOT NULL DEFAULT '',
    media_attachments jsonb NOT NULL DEFAULT '[]'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Delivery Execution Audit Logs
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

CREATE INDEX IF NOT EXISTS idx_scheduled_message_logs_executed
    ON public.scheduled_message_logs (executed_at DESC);

-- 8. Attach reusable audit trigger if foundation migration is present
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fn_audit_log_tracker') THEN
        DROP TRIGGER IF EXISTS trg_audit_scheduled_messages ON public.scheduled_messages;
        CREATE TRIGGER trg_audit_scheduled_messages
        AFTER INSERT OR UPDATE OR DELETE ON public.scheduled_messages
        FOR EACH ROW EXECUTE FUNCTION public.fn_audit_log_tracker();
    END IF;
END $$;

-- 9. Row-Level Security Policies
ALTER TABLE public.whatsapp_bot_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_auth_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_contacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduler_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.scheduled_message_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scheduler_all_bot_status" ON public.whatsapp_bot_status;
CREATE POLICY "scheduler_all_bot_status" ON public.whatsapp_bot_status
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "scheduler_all_auth_state" ON public.whatsapp_auth_state;
CREATE POLICY "scheduler_all_auth_state" ON public.whatsapp_auth_state
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "scheduler_all_groups" ON public.whatsapp_groups;
CREATE POLICY "scheduler_all_groups" ON public.whatsapp_groups
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "scheduler_all_contacts" ON public.whatsapp_contacts;
CREATE POLICY "scheduler_all_contacts" ON public.whatsapp_contacts
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "scheduler_all_messages" ON public.scheduled_messages;
CREATE POLICY "scheduler_all_messages" ON public.scheduled_messages
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "scheduler_all_templates" ON public.scheduler_templates;
CREATE POLICY "scheduler_all_templates" ON public.scheduler_templates
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "scheduler_all_logs" ON public.scheduled_message_logs;
CREATE POLICY "scheduler_all_logs" ON public.scheduled_message_logs
    FOR ALL TO authenticated, anon, service_role USING (true) WITH CHECK (true);
