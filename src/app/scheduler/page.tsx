"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BookmarkPlus,
  CalendarClock,
  CheckCircle2,
  Clock,
  Cloud,
  Edit3,
  GraduationCap,
  Home,
  ImagePlus,
  Lock,
  LogOut,
  MessageSquarePlus,
  Play,
  Radio,
  RefreshCw,
  Repeat,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
  XCircle,
  AlertCircle,
} from "lucide-react";
import BotConnectionPanel from "@/components/scheduler/BotConnectionPanel";
import CloudSetupModal from "@/components/scheduler/CloudSetupModal";
import WeeklyRotationModal from "@/components/scheduler/WeeklyRotationModal";
import { DEFAULT_TEMPLATES } from "@/lib/contacts/templates";
import { fileToMediaAttachment } from "@/lib/scheduler/imageUtils";
import {
  MediaAttachment,
  RecurrencePattern,
  ScheduledMessageLogRecord,
  ScheduledMessageRecord,
  SchedulerTemplateRecord,
  ScheduleTargetType,
  WhatsAppBotStatusRecord,
  WhatsAppGroupRecord,
} from "@/lib/scheduler/types";

interface BotStatusWithQr extends WhatsAppBotStatusRecord {
  qr_data_url?: string | null;
}

const STATUS_BG_COLORS = [
  { hex: "#065f46", label: "KINGSOK Emerald" },
  { hex: "#0f172a", label: "Midnight Slate" },
  { hex: "#1e3a8a", label: "Royal Blue" },
  { hex: "#9f1239", label: "Crimson" },
  { hex: "#b45309", label: "Amber Gold" },
  { hex: "#581c87", label: "Deep Purple" },
];

const INTERVAL_PRESETS = [
  { mins: 1, label: "Every 1 min" },
  { mins: 15, label: "Every 15 mins" },
  { mins: 30, label: "Every 30 mins" },
  { mins: 60, label: "Every 1 hour" },
  { mins: 120, label: "Every 2 hours" },
  { mins: 240, label: "Every 4 hours" },
];

function toLocalDatetimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function defaultScheduleTime(): string {
  const d = new Date(Date.now() + 10 * 60 * 1000);
  d.setSeconds(0, 0);
  return toLocalDatetimeInputValue(d);
}

function formatDateTimeDisplay(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function formatRecurrenceBadge(msg: ScheduledMessageRecord): string {
  if (msg.recurrence === "interval") {
    const mins = msg.interval_minutes || 60;
    const label = mins >= 60 && mins % 60 === 0 ? `Every ${mins / 60}h` : `Every ${mins}m`;
    if (typeof msg.active_start_hour === "number" && typeof msg.active_end_hour === "number") {
      return `${label} (${msg.active_start_hour}:00–${msg.active_end_hour}:00)`;
    }
    return label;
  }
  return msg.recurrence;
}

function getStatusBadge(status: ScheduledMessageRecord["status"]) {
  switch (status) {
    case "pending":
      return "bg-amber-950/80 text-amber-300 border-amber-500/40";
    case "processing":
      return "bg-sky-950/80 text-sky-300 border-sky-500/40";
    case "sent":
      return "bg-emerald-950/80 text-emerald-300 border-emerald-500/40";
    case "failed":
      return "bg-rose-950/80 text-rose-300 border-rose-500/40";
    case "cancelled":
      return "bg-slate-800 text-slate-400 border-slate-700";
  }
}

export default function SchedulerDashboardPage() {
  // Auth state
  const [authChecking, setAuthChecking] = useState(true);
  const [protectionEnabled, setProtectionEnabled] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState("");
  const [passcodeError, setPasscodeError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);

  // Bot & Storage state
  const [bot, setBot] = useState<BotStatusWithQr | null>(null);
  const [workerOnline, setWorkerOnline] = useState(false);
  const [contactsCount, setContactsCount] = useState(0);
  const [storageMode, setStorageMode] = useState<"supabase" | "local">("local");
  const [storageReason, setStorageReason] = useState<string | null>(null);
  const [busyBotAction, setBusyBotAction] = useState<string | null>(null);

  // Groups, Templates, Queue & Logs
  const [groups, setGroups] = useState<WhatsAppGroupRecord[]>([]);
  const [customTemplates, setCustomTemplates] = useState<SchedulerTemplateRecord[]>([]);
  const [messages, setMessages] = useState<ScheduledMessageRecord[]>([]);
  const [logs, setLogs] = useState<ScheduledMessageLogRecord[]>([]);
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  const [rotationModalOpen, setRotationModalOpen] = useState(false);

  // Composer Form State
  const [targetType, setTargetType] = useState<ScheduleTargetType>("group");
  const [selectedGroupJids, setSelectedGroupJids] = useState<string[]>([]);
  const [groupSearch, setGroupSearch] = useState("");
  const [manualPhone, setManualPhone] = useState("");
  const [manualPhoneLabel, setManualPhoneLabel] = useState("");
  const [statusBgColor, setStatusBgColor] = useState("#065f46");
  const [messageTitle, setMessageTitle] = useState("");
  const [messageText, setMessageText] = useState("");
  const [mediaAttachments, setMediaAttachments] = useState<MediaAttachment[]>([]);
  const [uploadingImages, setUploadingImages] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);

  // Scheduling & Recurrence
  const [scheduledForLocal, setScheduledForLocal] = useState(defaultScheduleTime);
  const [extraHours, setExtraHours] = useState<number[]>([]);
  const [recurrence, setRecurrence] = useState<RecurrencePattern>("once");
  const [intervalMinutes, setIntervalMinutes] = useState(60);
  const [useActiveWindow, setUseActiveWindow] = useState(true);
  const [activeStartHour, setActiveStartHour] = useState(7);
  const [activeEndHour, setActiveEndHour] = useState(21);

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>({});
  const markTouched = (field: string) =>
    setTouchedFields((prev) => (prev[field] ? prev : { ...prev, [field]: true }));

  // Queue / Logs / Templates Right Panel
  const [rightTab, setRightTab] = useState<"queue" | "templates" | "logs">("queue");
  const [statusFilter, setStatusFilter] = useState<"all" | ScheduledMessageRecord["status"]>("all");
  const [editingMsg, setEditingMsg] = useState<ScheduledMessageRecord | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editText, setEditText] = useState("");
  const [editMedia, setEditMedia] = useState<MediaAttachment[]>([]);
  const [editTimeLocal, setEditTimeLocal] = useState("");
  const [editRecurrence, setEditRecurrence] = useState<RecurrencePattern>("once");
  const [editIntervalMinutes, setEditIntervalMinutes] = useState(60);
  const [savingEdit, setSavingEdit] = useState(false);
  const editDialogRef = useRef<HTMLDialogElement>(null);

  const [toast, setToast] = useState<{ text: string; tone: "success" | "error" | "info" } | null>(
    null
  );
  const showToast = useCallback(
    (text: string, tone: "success" | "error" | "info" = "success") => {
      setToast({ text, tone });
      setTimeout(() => setToast(null), 4000);
    },
    []
  );

  const checkAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/scheduler/auth", { cache: "no-store" });
      const data = await res.json();
      setProtectionEnabled(Boolean(data.protectionEnabled));
      setAuthenticated(Boolean(data.authenticated));
    } catch {
      setAuthenticated(false);
    } finally {
      setAuthChecking(false);
    }
  }, []);

  const refreshAllData = useCallback(async () => {
    if (!authenticated) return;
    try {
      const [statusRes, groupsRes, msgsRes, tmplRes] = await Promise.all([
        fetch("/api/scheduler/status", { cache: "no-store" }),
        fetch("/api/scheduler/groups", { cache: "no-store" }),
        fetch("/api/scheduler/messages", { cache: "no-store" }),
        fetch("/api/scheduler/templates", { cache: "no-store" }),
      ]);

      if (statusRes.status === 401) {
        setAuthenticated(false);
        return;
      }

      if (statusRes.ok) {
        const sData = await statusRes.json();
        setBot(sData.bot || null);
        setWorkerOnline(Boolean(sData.workerOnline));
        setContactsCount(Number(sData.contactsCount || 0));
        setStorageMode(sData.storageMode === "supabase" ? "supabase" : "local");
        setStorageReason(sData.storageReason || null);
      }

      if (groupsRes.ok) {
        const gData = await groupsRes.json();
        setGroups(Array.isArray(gData.groups) ? gData.groups : []);
      }

      if (msgsRes.ok) {
        const mData = await msgsRes.json();
        setMessages(Array.isArray(mData.messages) ? mData.messages : []);
        setLogs(Array.isArray(mData.logs) ? mData.logs : []);
      }

      if (tmplRes.ok) {
        const tData = await tmplRes.json();
        setCustomTemplates(Array.isArray(tData.templates) ? tData.templates : []);
      }
    } catch {
      // Silent background poll failure
    }
  }, [authenticated]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!authenticated) return;
    refreshAllData();
    const interval = setInterval(refreshAllData, 4000);
    return () => clearInterval(interval);
  }, [authenticated, refreshAllData]);

  useEffect(() => {
    const dlg = editDialogRef.current;
    if (!dlg) return;
    if (editingMsg && !dlg.open) {
      dlg.showModal();
    } else if (!editingMsg && dlg.open) {
      dlg.close();
    }
  }, [editingMsg]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeError(null);
    setUnlocking(true);
    try {
      const res = await fetch("/api/scheduler/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode: passcodeInput }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPasscodeError(data.error || "Invalid passcode.");
        return;
      }
      setAuthenticated(true);
      setPasscodeInput("");
    } catch {
      setPasscodeError("Network error while verifying passcode.");
    } finally {
      setUnlocking(false);
    }
  };

  const handleLockOut = async () => {
    await fetch("/api/scheduler/auth", { method: "DELETE" });
    setAuthenticated(false);
  };

  const handleBotAction = async (
    action: "reconnect" | "logout" | "sync_groups" | "pair_phone",
    phone?: string
  ) => {
    setBusyBotAction(action);
    try {
      const res = await fetch("/api/scheduler/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, phone }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Bot action failed.", "error");
        return;
      }
      showToast(
        action === "sync_groups"
          ? "Syncing WhatsApp groups & contacts..."
          : action === "pair_phone"
          ? "Pairing code requested — watch the Bot Link panel!"
          : action === "logout"
          ? "Unlinking WhatsApp session..."
          : "Reconnect signal sent to worker.",
        "info"
      );
      await refreshAllData();
    } catch {
      showToast("Failed to communicate with bot API.", "error");
    } finally {
      setBusyBotAction(null);
    }
  };

  const handleImageFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingImages(true);
    try {
      const remainingSlots = Math.max(0, 8 - mediaAttachments.length);
      const picked = Array.from(files)
        .filter((f) => f.type.startsWith("image/") || f.type.startsWith("video/"))
        .slice(0, remainingSlots);

      if (picked.length === 0) {
        showToast("Please select image or video files (PNG, JPG, WebP, MP4, MOV) up to 8 items.", "info");
        return;
      }

      const converted = await Promise.all(picked.map((f) => fileToMediaAttachment(f)));
      setMediaAttachments((prev) => [...prev, ...converted]);
    } catch (err: any) {
      showToast(err?.message || "Could not process selected file(s).", "error");
    } finally {
      setUploadingImages(false);
    }
  };

  const handleSaveAsTemplate = async () => {
    const title = messageTitle.trim() || `Template (${new Date().toLocaleDateString()})`;
    if (!messageText.trim() && mediaAttachments.length === 0) {
      showToast("Write a message or attach a flyer before saving as a template.", "error");
      return;
    }

    setSavingTemplate(true);
    try {
      const res = await fetch("/api/scheduler/templates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          category: targetType === "status" ? "status" : "custom",
          message_text: messageText.trim(),
          media_attachments: mediaAttachments,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Could not save template.", "error");
        return;
      }
      showToast(`Saved "${data.template.title}" to your Templates Library!`);
      await refreshAllData();
    } catch {
      showToast("Network error saving template.", "error");
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleLoadCustomTemplate = (tmpl: SchedulerTemplateRecord) => {
    setMessageTitle(tmpl.title);
    setMessageText(tmpl.message_text);
    setMediaAttachments(Array.isArray(tmpl.media_attachments) ? tmpl.media_attachments : []);
    showToast(`Loaded template "${tmpl.title}"`, "info");
  };

  const handleDeleteTemplate = async (id: string) => {
    try {
      const res = await fetch(`/api/scheduler/templates/${id}`, { method: "DELETE" });
      if (!res.ok) {
        showToast("Failed to delete template.", "error");
        return;
      }
      showToast("Template deleted.", "info");
      await refreshAllData();
    } catch {
      showToast("Network error deleting template.", "error");
    }
  };

  const filteredGroups = useMemo(() => {
    const q = groupSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, groupSearch]);

  const toggleGroupSelection = (jid: string) => {
    setSelectedGroupJids((prev) =>
      prev.includes(jid) ? prev.filter((item) => item !== jid) : [...prev, jid]
    );
  };

  const toggleExtraHour = (hour: number) => {
    setExtraHours((prev) =>
      prev.includes(hour) ? prev.filter((h) => h !== hour) : [...prev, hour].sort((a, b) => a - b)
    );
  };

  const applyTimePreset = (minutesFromNow?: number, fixedHour?: number, tomorrow?: boolean) => {
    const d = new Date();
    if (minutesFromNow !== undefined) {
      d.setMinutes(d.getMinutes() + minutesFromNow);
    } else if (fixedHour !== undefined) {
      if (tomorrow) d.setDate(d.getDate() + 1);
      d.setHours(fixedHour, 0, 0, 0);
      if (!tomorrow && d.getTime() <= Date.now()) {
        d.setDate(d.getDate() + 1);
      }
    }
    d.setSeconds(0, 0);
    setScheduledForLocal(toLocalDatetimeInputValue(d));
  };

  const handleApplyTemplatePicker = (value: string) => {
    if (!value) return;
    if (value.startsWith("custom:")) {
      const id = value.slice("custom:".length);
      const found = customTemplates.find((t) => t.id === id);
      if (found) handleLoadCustomTemplate(found);
      return;
    }

    const tmpl = DEFAULT_TEMPLATES.find((t) => t.id === value);
    if (!tmpl) return;
    const groupFriendly = tmpl.content
      .replace(/Hello \{\{first_name\}\}!/g, "Hello everyone!")
      .replace(/Hi \{\{first_name\}\}!/g, "Hi everyone!")
      .replace(/Good day \{\{first_name\}\},/g, "Good day everyone,")
      .replace(/Hello \{\{first_name\}\},/g, "Hello everyone,");
    setMessageText(groupFriendly);
    if (!messageTitle.trim()) {
      setMessageTitle(tmpl.title.slice(0, 60));
    }
  };

  const handleScheduleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (targetType === "group" && selectedGroupJids.length === 0) {
      setFormError("Select at least one WhatsApp Group from the list.");
      return;
    }
    if (targetType === "individual" && !manualPhone.trim()) {
      markTouched("manualPhone");
      setFormError("Enter a recipient phone number (e.g. 08031234567).");
      return;
    }
    if (!messageText.trim() && mediaAttachments.length === 0) {
      markTouched("messageText");
      setFormError("Write a message or attach at least one flyer image.");
      return;
    }

    const primaryDate = new Date(scheduledForLocal);
    if (Number.isNaN(primaryDate.getTime())) {
      setFormError("Please choose a valid date and time.");
      return;
    }

    // Build all scheduled time slots (primary picker + any extra hourly slots selected)
    const scheduledTimesSet = new Set<string>();
    if (extraHours.length > 0) {
      for (const hr of extraHours) {
        const slot = new Date(primaryDate.getTime());
        slot.setHours(hr, 0, 0, 0);
        if (slot.getTime() < Date.now() - 60_000) {
          slot.setDate(slot.getDate() + 1);
        }
        scheduledTimesSet.add(slot.toISOString());
      }
    } else {
      scheduledTimesSet.add(primaryDate.toISOString());
    }

    setSubmitting(true);
    try {
      const targets =
        targetType === "status"
          ? [
              {
                target_type: "status",
                target_jid: "status@broadcast",
                target_name: "WhatsApp Status",
              },
            ]
          : targetType === "group"
          ? selectedGroupJids.map((jid) => {
              const g = groups.find((item) => item.jid === jid);
              return {
                target_type: "group",
                target_jid: jid,
                target_name: g?.name || jid,
              };
            })
          : [
              {
                target_type: "individual",
                target_jid: manualPhone.trim(),
                target_name: manualPhoneLabel.trim() || manualPhone.trim(),
              },
            ];

      const res = await fetch("/api/scheduler/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: messageTitle.trim() || undefined,
          targets,
          message_text: messageText.trim(),
          media_attachments: mediaAttachments,
          status_bg_color: statusBgColor,
          scheduled_for: primaryDate.toISOString(),
          scheduled_times: Array.from(scheduledTimesSet),
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos",
          recurrence,
          interval_minutes: recurrence === "interval" ? intervalMinutes : null,
          active_start_hour:
            recurrence === "interval" && useActiveWindow ? activeStartHour : null,
          active_end_hour:
            recurrence === "interval" && useActiveWindow ? activeEndHour : null,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        setFormError(data.error || "Could not schedule message.");
        return;
      }

      showToast(
        `Scheduled ${data.count} post${data.count === 1 ? "" : "s"} successfully!`
      );
      setMessageTitle("");
      setMessageText("");
      setMediaAttachments([]);
      setSelectedGroupJids([]);
      setExtraHours([]);
      setManualPhone("");
      setManualPhoneLabel("");
      setTouchedFields({});
      setScheduledForLocal(defaultScheduleTime());
      await refreshAllData();
    } catch {
      setFormError("Network error while scheduling message.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleMessageAction = async (
    id: string,
    action: "cancel" | "send_now" | "retry"
  ) => {
    try {
      const res = await fetch(`/api/scheduler/messages/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || "Action failed.", "error");
        return;
      }
      showToast(
        action === "send_now"
          ? "Moved to front of queue — sending shortly!"
          : action === "retry"
          ? "Message re-queued for sending."
          : "Scheduled message cancelled.",
        "info"
      );
      await refreshAllData();
    } catch {
      showToast("Failed to update message.", "error");
    }
  };

  const handleDeleteMessage = async (id: string) => {
    try {
      const res = await fetch(`/api/scheduler/messages/${id}`, { method: "DELETE" });
      if (!res.ok) {
        showToast("Could not delete scheduled message.", "error");
        return;
      }
      showToast("Scheduled message deleted.", "info");
      await refreshAllData();
    } catch {
      showToast("Failed to delete scheduled message.", "error");
    }
  };

  const openEditModal = (msg: ScheduledMessageRecord) => {
    setEditingMsg(msg);
    setEditTitle(msg.title || "");
    setEditText(msg.message_text || "");
    setEditMedia(Array.isArray(msg.media_attachments) ? msg.media_attachments : []);
    setEditTimeLocal(toLocalDatetimeInputValue(new Date(msg.scheduled_for)));
    setEditRecurrence(msg.recurrence);
    setEditIntervalMinutes(msg.interval_minutes || 60);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMsg) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/scheduler/messages/${editingMsg.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editTitle.trim(),
          message_text: editText.trim(),
          media_attachments: editMedia,
          scheduled_for: new Date(editTimeLocal).toISOString(),
          recurrence: editRecurrence,
          interval_minutes: editRecurrence === "interval" ? editIntervalMinutes : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "Failed to save changes.", "error");
        return;
      }
      showToast("Scheduled post updated!");
      setEditingMsg(null);
      await refreshAllData();
    } catch {
      showToast("Network error saving changes.", "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const filteredMessages = useMemo(() => {
    if (statusFilter === "all") return messages;
    return messages.filter((m) => m.status === statusFilter);
  }, [messages, statusFilter]);

  const counts = useMemo(() => {
    const pending = messages.filter((m) => m.status === "pending" || m.status === "processing").length;
    const sent = messages.filter((m) => m.status === "sent").length;
    return { pending, sent };
  }, [messages]);

  if (authChecking) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-200 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm font-semibold">
          <RefreshCw className="w-5 h-5 text-emerald-400 animate-spin" />
          <span>Loading KINGSOK WhatsApp Scheduler...</span>
        </div>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center justify-between">
            <Link
              href="/"
              className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Ecosystem Home</span>
            </Link>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-950 border border-emerald-500/40 text-emerald-300">
              Protected Access
            </span>
          </div>

          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl bg-emerald-950 border border-emerald-500/40 text-emerald-400 flex items-center justify-center mx-auto">
              <Lock className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-black text-white">KINGSOK WhatsApp Scheduler</h1>
            <p className="text-xs text-slate-400">
              Enter your scheduler admin passcode to manage scheduled WhatsApp group &amp; status posts.
            </p>
          </div>

          {passcodeError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{passcodeError}</span>
            </div>
          )}

          <form onSubmit={handleUnlock} className="space-y-4">
            <div>
              <label
                htmlFor="scheduler-passcode"
                className="block text-xs font-semibold text-slate-300 mb-1.5"
              >
                Admin Passcode
              </label>
              <input
                id="scheduler-passcode"
                name="passcode"
                type="password"
                autoComplete="current-password"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                required
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder="Enter scheduler passcode"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <button
              type="submit"
              disabled={unlocking}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm transition-colors disabled:opacity-60"
            >
              {unlocking ? "Verifying..." : "Unlock Scheduler Dashboard"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="bg-neutral-950 border-b border-slate-800 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="text-slate-400 hover:text-white text-xs font-semibold flex items-center gap-1 pr-3 border-r border-slate-800"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Ecosystem</span>
            </Link>
            <Link
              href="/contacts"
              className="text-slate-400 hover:text-white text-xs font-semibold hidden lg:flex items-center gap-1 pr-3 border-r border-slate-800"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Contacts</span>
            </Link>
            <Link
              href="/accommodation"
              className="text-slate-400 hover:text-white text-xs font-semibold hidden lg:flex items-center gap-1 pr-3 border-r border-slate-800"
            >
              <Home className="w-3.5 h-3.5" />
              <span>Accommodation</span>
            </Link>
            <Link
              href="/admissions"
              className="text-slate-400 hover:text-white text-xs font-semibold hidden lg:flex items-center gap-1 pr-3 border-r border-slate-800"
            >
              <GraduationCap className="w-3.5 h-3.5 text-emerald-400" />
              <span>Admissions</span>
            </Link>

            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-950 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
                <CalendarClock className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-white text-sm tracking-tight">KINGSOK</span>
                  <span className="bg-emerald-950 text-emerald-300 text-[10px] font-bold px-1.5 py-0.5 rounded border border-emerald-500/30">
                    24/7 BOT SCHEDULER
                  </span>
                </div>
                <span className="text-[11px] text-slate-400 block -mt-0.5">
                  Groups, Flyers &amp; WhatsApp Status Dispatcher
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRotationModalOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Rotate Week</span>
            </button>

            <button
              type="button"
              onClick={() => setSetupModalOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1.5"
            >
              <Cloud className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">24/7 Cloud Setup</span>
            </button>

            {protectionEnabled && (
              <button
                type="button"
                onClick={handleLockOut}
                title="Lock Scheduler"
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300 flex items-center gap-1"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Lock</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-xl border text-xs font-semibold flex items-center gap-2 max-w-sm ${
            toast.tone === "error"
              ? "bg-rose-950 border-rose-500/50 text-rose-100"
              : toast.tone === "info"
              ? "bg-slate-900 border-slate-700 text-slate-100"
              : "bg-emerald-950 border-emerald-500/50 text-emerald-100"
          }`}
        >
          {toast.tone === "error" ? (
            <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          )}
          <span>{toast.text}</span>
        </div>
      )}

      <main className="max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6 flex-1">
        {/* KPI Overview */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              WhatsApp Status
            </div>
            <div className="mt-1 text-base font-extrabold text-white flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  bot?.status === "connected" && workerOnline
                    ? "bg-emerald-400 animate-pulse"
                    : workerOnline
                    ? "bg-amber-400"
                    : "bg-rose-400"
                }`}
              />
              <span>
                {bot?.status === "connected" && workerOnline
                  ? "Connected"
                  : workerOnline
                  ? "Awaiting Link"
                  : "Worker Offline"}
              </span>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Synced Groups
            </div>
            <div className="mt-1 text-2xl font-black text-emerald-400">{groups.length}</div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Status Reach
            </div>
            <div className="mt-1 text-2xl font-black text-sky-400">{contactsCount}</div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Pending Queue
            </div>
            <div className="mt-1 text-2xl font-black text-amber-300">{counts.pending}</div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 col-span-2 sm:col-span-1">
            <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Sent Total
            </div>
            <div className="mt-1 text-2xl font-black text-white">{counts.sent}</div>
          </div>
        </div>

        {/* Security Banner */}
        {!protectionEnabled && (
          <div className="p-3.5 rounded-xl bg-amber-950/30 border border-amber-500/30 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>Open Local Mode:</strong> Set{" "}
                <code className="px-1 py-0.5 rounded bg-slate-900 text-amber-300">
                  SCHEDULER_ADMIN_PASSCODE
                </code>{" "}
                before deploying online so only you can log into this dashboard.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSetupModalOpen(true)}
              className="text-xs font-bold text-amber-300 hover:text-amber-200 underline"
            >
              Setup Guide
            </button>
          </div>
        )}

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Connection + Schedule Form */}
          <div className="lg:col-span-5 space-y-6">
            <BotConnectionPanel
              bot={bot}
              workerOnline={workerOnline}
              storageMode={storageMode}
              onAction={handleBotAction}
              onOpenSetupGuide={() => setSetupModalOpen(true)}
              busyAction={busyBotAction}
            />

            {/* Schedule Message Form */}
            <section
              aria-label="Schedule a WhatsApp Post"
              className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm"
            >
              <div className="flex items-center gap-2 pb-3 border-b border-slate-800">
                <MessageSquarePlus className="w-5 h-5 text-emerald-400" />
                <div>
                  <h2 className="text-sm font-bold text-white">Schedule New Post &amp; Flyers</h2>
                  <p className="text-[11px] text-slate-400">
                    Attach flyers, choose Groups or WhatsApp Status, and schedule every hour or specific times.
                  </p>
                </div>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <form onSubmit={handleScheduleSubmit} className="space-y-4" noValidate>
                {/* Target Type Radio Group (3 options) */}
                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-semibold text-slate-300">Post Destination</legend>
                  <div className="grid grid-cols-3 gap-2">
                    <label
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        targetType === "group"
                          ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-200"
                          : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                      }`}
                    >
                      <input
                        type="radio"
                        name="targetType"
                        value="group"
                        checked={targetType === "group"}
                        onChange={() => setTargetType("group")}
                        className="accent-emerald-500"
                      />
                      <span>Groups</span>
                    </label>

                    <label
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        targetType === "status"
                          ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-200"
                          : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                      }`}
                    >
                      <input
                        type="radio"
                        name="targetType"
                        value="status"
                        checked={targetType === "status"}
                        onChange={() => setTargetType("status")}
                        className="accent-emerald-500"
                      />
                      <span>Status</span>
                    </label>

                    <label
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                        targetType === "individual"
                          ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-200"
                          : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                      }`}
                    >
                      <input
                        type="radio"
                        name="targetType"
                        value="individual"
                        checked={targetType === "individual"}
                        onChange={() => setTargetType("individual")}
                        className="accent-emerald-500"
                      />
                      <span>Number</span>
                    </label>
                  </div>
                </fieldset>

                {/* Group Multi-Selector OR Status Config OR Individual Phone Input */}
                {targetType === "group" ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label htmlFor="group-search" className="text-xs font-semibold text-slate-300">
                        Select WhatsApp Group(s) ({selectedGroupJids.length} selected)
                      </label>
                      {groups.length > 0 && (
                        <button
                          type="button"
                          onClick={() => handleBotAction("sync_groups")}
                          className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300"
                        >
                          Refresh list
                        </button>
                      )}
                    </div>

                    {groups.length === 0 ? (
                      <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-400 space-y-1.5">
                        <p className="font-semibold text-slate-300">No WhatsApp groups synced yet.</p>
                        <p>
                          Link your WhatsApp above and all your KINGSOK groups will appear right here.
                        </p>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <div className="relative">
                          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            id="group-search"
                            name="groupSearch"
                            type="search"
                            autoCorrect="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            value={groupSearch}
                            onChange={(e) => setGroupSearch(e.target.value)}
                            placeholder="Search your WhatsApp groups..."
                            className="w-full pl-8 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                          />
                        </div>

                        <div className="max-h-44 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 divide-y divide-slate-800/80">
                          {filteredGroups.map((g) => {
                            const checked = selectedGroupJids.includes(g.jid);
                            const lockedOut = g.is_announce && !g.is_bot_admin;
                            return (
                              <label
                                key={g.jid}
                                className={`flex items-start gap-2.5 p-2.5 cursor-pointer text-xs hover:bg-slate-900/70 transition-colors ${
                                  checked ? "bg-emerald-950/30" : ""
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleGroupSelection(g.jid)}
                                  className="mt-0.5 accent-emerald-500"
                                />
                                <div className="flex-1 min-w-0">
                                  <div className="font-semibold text-slate-100 truncate">
                                    {g.name}
                                  </div>
                                  <div className="flex items-center gap-2 text-[10px] text-slate-400">
                                    <span>{g.participant_count} members</span>
                                    {g.is_announce && (
                                      <span
                                        className={`px-1.5 py-0.2 rounded ${
                                          lockedOut
                                            ? "bg-rose-950 text-rose-300"
                                            : "bg-emerald-950 text-emerald-300"
                                        }`}
                                      >
                                        {lockedOut ? "Admins only (not admin)" : "Admin"}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                ) : targetType === "status" ? (
                  <div className="p-3.5 rounded-xl bg-slate-950 border border-emerald-500/30 space-y-3 text-xs">
                    <div className="flex items-start gap-2 text-emerald-200">
                      <Radio className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold text-white">WhatsApp Status Update</div>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                          Posts automatically to your WhatsApp Status for{" "}
                          <strong className="text-emerald-300">
                            {contactsCount > 0 ? `${contactsCount} synced contacts & group members` : "your synced contacts"}
                          </strong>
                          . Attach flyers for photo status slides, or write text below for a colored text status.
                        </p>
                      </div>
                    </div>

                    {mediaAttachments.length === 0 && (
                      <div className="space-y-1.5">
                        <span className="block text-[11px] font-semibold text-slate-300">
                          Text Status Background Color
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {STATUS_BG_COLORS.map((c) => (
                            <button
                              key={c.hex}
                              type="button"
                              title={c.label}
                              aria-label={c.label}
                              onClick={() => setStatusBgColor(c.hex)}
                              style={{ backgroundColor: c.hex }}
                              className={`w-7 h-7 rounded-full border-2 transition-transform ${
                                statusBgColor === c.hex
                                  ? "border-white scale-110"
                                  : "border-slate-700 opacity-80 hover:opacity-100"
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label
                        htmlFor="manual-phone"
                        className="block text-xs font-semibold text-slate-300 mb-1"
                      >
                        Recipient Phone *
                      </label>
                      <input
                        id="manual-phone"
                        name="manualPhone"
                        type="tel"
                        autoComplete="tel"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        required={targetType === "individual"}
                        value={manualPhone}
                        aria-invalid={
                          touchedFields.manualPhone && !manualPhone.trim() ? "true" : undefined
                        }
                        onBlur={() => markTouched("manualPhone")}
                        onChange={(e) => setManualPhone(e.target.value)}
                        placeholder="0803 123 4567"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="manual-phone-label"
                        className="block text-xs font-semibold text-slate-300 mb-1"
                      >
                        Contact Label (Optional)
                      </label>
                      <input
                        id="manual-phone-label"
                        name="manualPhoneLabel"
                        type="text"
                        value={manualPhoneLabel}
                        onChange={(e) => setManualPhoneLabel(e.target.value)}
                        placeholder="e.g. Caretaker John"
                        className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                      />
                    </div>
                  </div>
                )}

                {/* Load Saved or KINGSOK Template */}
                <div>
                  <label
                    htmlFor="template-picker"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Load Saved Template (Write-up + Flyers)
                  </label>
                  <select
                    id="template-picker"
                    name="templatePicker"
                    defaultValue=""
                    onChange={(e) => handleApplyTemplatePicker(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">-- Choose a template or write from scratch --</option>
                    {customTemplates.length > 0 && (
                      <optgroup label="Your Saved Templates (With Flyers)">
                        {customTemplates.map((t) => (
                          <option key={t.id} value={`custom:${t.id}`}>
                            {t.title}
                            {t.media_attachments?.length
                              ? ` (${t.media_attachments.length} flyer${
                                  t.media_attachments.length > 1 ? "s" : ""
                                })`
                              : ""}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label="KINGSOK Built-In Presets">
                      {DEFAULT_TEMPLATES.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>

                {/* Label / Title */}
                <div>
                  <label
                    htmlFor="message-title"
                    className="block text-xs font-semibold text-slate-300 mb-1"
                  >
                    Post / Template Label (Optional)
                  </label>
                  <input
                    id="message-title"
                    name="messageTitle"
                    type="text"
                    value={messageTitle}
                    onChange={(e) => setMessageTitle(e.target.value)}
                    placeholder="e.g. 8AM Fresher Clearance & Lodge Flyer"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                {/* Flyer / Picture Uploader */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="flyer-upload"
                      className="text-xs font-semibold text-slate-300 flex items-center gap-1.5"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Attach Flyers / Pictures / Videos ({mediaAttachments.length}/8)</span>
                    </label>
                    {mediaAttachments.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setMediaAttachments([])}
                        className="text-[11px] text-rose-400 hover:text-rose-300 font-semibold"
                      >
                        Clear all
                      </button>
                    )}
                  </div>

                  <label
                    htmlFor="flyer-upload"
                    className="flex flex-col items-center justify-center p-4 rounded-xl border border-dashed border-slate-700 hover:border-emerald-500/60 bg-slate-950/70 cursor-pointer transition-colors text-center"
                  >
                    <ImagePlus className="w-5 h-5 text-emerald-400 mb-1" />
                    <span className="text-xs font-semibold text-slate-200">
                      {uploadingImages
                        ? "Processing media file(s)..."
                        : "Click to upload picture(s), flyer(s), or video(s)"}
                    </span>
                    <span className="text-[10px] text-slate-500 mt-0.5">
                      PNG, JPG, WebP, or MP4/MOV video (up to 15 MB) · First file carries your caption
                    </span>
                    <input
                      id="flyer-upload"
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      disabled={uploadingImages || mediaAttachments.length >= 8}
                      onChange={(e) => {
                        handleImageFilesSelected(e.target.files);
                        e.target.value = "";
                      }}
                      className="sr-only"
                    />
                  </label>

                  {mediaAttachments.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 pt-1">
                      {mediaAttachments.map((att, idx) => {
                        const isVideo = att.mediaType === "video" || att.mimeType?.startsWith("video/");
                        return (
                          <div
                            key={att.id}
                            className="relative group rounded-lg overflow-hidden border border-slate-700 bg-slate-950 aspect-square"
                          >
                            {isVideo ? (
                              <video
                                src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                muted
                                playsInline
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                alt={att.name}
                                className="w-full h-full object-cover"
                              />
                            )}
                            <span className="absolute bottom-1 left-1 text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-950/90 text-emerald-300 border border-emerald-500/40">
                              {isVideo ? (idx === 0 ? "Video · Caption" : "Video") : idx === 0 ? "Caption" : "Img"}
                            </span>
                            <button
                              type="button"
                              aria-label={`Remove ${att.name}`}
                              onClick={() =>
                                setMediaAttachments((prev) => prev.filter((item) => item.id !== att.id))
                              }
                              className="absolute top-1 right-1 w-5 h-5 rounded-full bg-slate-950/90 text-white hover:bg-rose-600 flex items-center justify-center text-xs"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Message Composer */}
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="message-text"
                      className="block text-xs font-semibold text-slate-300"
                    >
                      Write-up / Flyer Caption
                    </label>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={savingTemplate}
                        onClick={handleSaveAsTemplate}
                        className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 flex items-center gap-1 disabled:opacity-50"
                      >
                        <BookmarkPlus className="w-3.5 h-3.5" />
                        <span>{savingTemplate ? "Saving..." : "Save as Template"}</span>
                      </button>
                      <span className="text-[10px] text-slate-500">
                        {messageText.length} / 4096
                      </span>
                    </div>
                  </div>
                  <textarea
                    id="message-text"
                    name="messageText"
                    rows={5}
                    maxLength={4096}
                    aria-describedby="message-text-hint"
                    aria-invalid={
                      touchedFields.messageText &&
                      !messageText.trim() &&
                      mediaAttachments.length === 0
                        ? "true"
                        : undefined
                    }
                    onBlur={() => markTouched("messageText")}
                    value={messageText}
                    onChange={(e) => setMessageText(e.target.value)}
                    placeholder="Paste your write-up for UNN clearance, accommodation, or status update..."
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
                  />
                  <p id="message-text-hint" className="text-[11px] text-slate-500 mt-1">
                    Optional if sending flyers only. Supports *bold*, _italic_, emojis, and links.
                  </p>
                </div>

                {/* Date & Time Picker + Multi-Slot Hourly Checkboxes */}
                <div className="space-y-2">
                  <label
                    htmlFor="scheduled-for"
                    className="block text-xs font-semibold text-slate-300"
                  >
                    Start Date &amp; Time *
                  </label>
                  <input
                    id="scheduled-for"
                    name="scheduledFor"
                    type="datetime-local"
                    required
                    value={scheduledForLocal}
                    onChange={(e) => setScheduledForLocal(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyTimePreset(1)}
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                    >
                      In 1 min
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimePreset(undefined, 8, true)}
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                    >
                      Tomorrow 8:00 AM
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimePreset(undefined, 9, true)}
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                    >
                      Tomorrow 9:00 AM
                    </button>
                    <button
                      type="button"
                      onClick={() => applyTimePreset(undefined, 18, false)}
                      className="px-2 py-1 rounded-md bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
                    >
                      6:00 PM
                    </button>
                  </div>

                  {/* Quick multi-hour slots */}
                  <div className="pt-1 space-y-1.5">
                    <span className="block text-[11px] font-semibold text-slate-400">
                      Or batch-schedule at specific hours ({extraHours.length} selected):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {[7, 8, 9, 10, 12, 15, 18, 20].map((hr) => {
                        const active = extraHours.includes(hr);
                        const label = hr === 12 ? "12 PM" : hr > 12 ? `${hr - 12} PM` : `${hr} AM`;
                        return (
                          <button
                            key={hr}
                            type="button"
                            onClick={() => toggleExtraHour(hr)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                              active
                                ? "bg-emerald-950 border-emerald-500/60 text-emerald-300"
                                : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Recurrence Radio Group */}
                <fieldset className="space-y-2">
                  <legend className="text-xs font-semibold text-slate-300 flex items-center gap-1.5">
                    <Repeat className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Repeat Schedule</span>
                  </legend>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                    {(
                      [
                        { value: "once", label: "Once" },
                        { value: "interval", label: "Hourly/Min" },
                        { value: "daily", label: "Daily" },
                        { value: "weekdays", label: "Mon–Fri" },
                        { value: "weekly", label: "Weekly" },
                      ] as const
                    ).map((opt) => (
                      <label
                        key={opt.value}
                        className={`flex items-center justify-center gap-1 px-2 py-2 rounded-xl border text-[11px] font-semibold cursor-pointer transition-colors ${
                          recurrence === opt.value
                            ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-200"
                            : "bg-slate-950 border-slate-800 text-slate-400 hover:border-slate-700"
                        }`}
                      >
                        <input
                          type="radio"
                          name="recurrence"
                          value={opt.value}
                          checked={recurrence === opt.value}
                          onChange={() => setRecurrence(opt.value)}
                          className="accent-emerald-500"
                        />
                        <span>{opt.label}</span>
                      </label>
                    ))}
                  </div>

                  {/* Interval Controls (Every X Minutes / Hours + Active Hours Window) */}
                  {recurrence === "interval" && (
                    <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-3 text-xs">
                      <div className="flex flex-wrap gap-1.5">
                        {INTERVAL_PRESETS.map((p) => (
                          <button
                            key={p.mins}
                            type="button"
                            onClick={() => setIntervalMinutes(p.mins)}
                            className={`px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                              intervalMinutes === p.mins
                                ? "bg-emerald-950 border-emerald-500/60 text-emerald-300"
                                : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-2">
                        <label htmlFor="interval-mins" className="text-[11px] text-slate-400">
                          Custom interval (minutes):
                        </label>
                        <input
                          id="interval-mins"
                          type="number"
                          min={1}
                          max={43200}
                          value={intervalMinutes}
                          onChange={(e) => setIntervalMinutes(Math.max(1, Number(e.target.value) || 1))}
                          className="w-24 px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                        />
                      </div>

                      <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
                        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={useActiveWindow}
                            onChange={(e) => setUseActiveWindow(e.target.checked)}
                            className="accent-emerald-500"
                          />
                          <span>Pause overnight (only send between active hours)</span>
                        </label>
                        {useActiveWindow && (
                          <div className="flex items-center gap-2 text-[11px] text-slate-400">
                            <span>From</span>
                            <select
                              aria-label="Active start hour"
                              value={activeStartHour}
                              onChange={(e) => setActiveStartHour(Number(e.target.value))}
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-white"
                            >
                              {Array.from({ length: 24 }, (_, h) => (
                                <option key={h} value={h}>
                                  {h === 0 ? "12 AM" : h === 12 ? "12 PM" : h > 12 ? `${h - 12} PM` : `${h} AM`}
                                </option>
                              ))}
                            </select>
                            <span>to</span>
                            <select
                              aria-label="Active end hour"
                              value={activeEndHour}
                              onChange={(e) => setActiveEndHour(Number(e.target.value))}
                              className="px-2 py-1 rounded bg-slate-900 border border-slate-700 text-white"
                            >
                              {Array.from({ length: 24 }, (_, h) => (
                                <option key={h} value={h}>
                                  {h === 0 ? "12 AM" : h === 12 ? "12 PM" : h > 12 ? `${h - 12} PM` : `${h} AM`}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </fieldset>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-lg shadow-emerald-950/50 flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  <Send className="w-4 h-4" />
                  <span>
                    {submitting
                      ? "Scheduling..."
                      : targetType === "status"
                      ? "Schedule WhatsApp Status"
                      : targetType === "group" && selectedGroupJids.length > 1
                      ? `Schedule for ${selectedGroupJids.length} Groups`
                      : "Schedule Post"}
                  </span>
                </button>
              </form>
            </section>
          </div>

          {/* RIGHT COLUMN: Scheduled Queue, Templates Library & Delivery Logs */}
          <div className="lg:col-span-7 bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden shadow-sm">
            <div className="px-5 pt-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRightTab("queue")}
                  className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors ${
                    rightTab === "queue"
                      ? "border-emerald-400 text-white"
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Scheduled Queue ({messages.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("templates")}
                  className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors ${
                    rightTab === "templates"
                      ? "border-emerald-400 text-white"
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  My Templates ({customTemplates.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab("logs")}
                  className={`px-3 py-2 text-xs font-bold border-b-2 transition-colors ${
                    rightTab === "logs"
                      ? "border-emerald-400 text-white"
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Delivery Logs ({logs.length})
                </button>
              </div>

              {rightTab === "queue" && (
                <div className="flex flex-wrap gap-1 pb-2">
                  {(["all", "pending", "sent", "failed", "cancelled"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize transition-colors ${
                        statusFilter === st
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-950 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5">
              {rightTab === "queue" ? (
                filteredMessages.length === 0 ? (
                  <div className="py-14 text-center space-y-2 text-slate-400">
                    <Sparkles className="w-8 h-8 text-emerald-500/50 mx-auto" />
                    <p className="text-sm font-semibold text-slate-300">
                      No scheduled posts in this view
                    </p>
                    <p className="text-xs max-w-sm mx-auto">
                      Upload flyers, write your announcement, and choose your time or hourly
                      schedule on the left.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {filteredMessages.map((msg) => (
                      <article
                        key={msg.id}
                        className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border ${getStatusBadge(
                                  msg.status
                                )}`}
                              >
                                {msg.status}
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-800 text-slate-200 border border-slate-700">
                                {msg.target_type === "status"
                                  ? "Status"
                                  : msg.target_type === "group"
                                  ? "Group"
                                  : "Direct"}
                              </span>
                              {msg.recurrence !== "once" && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-950/70 text-indigo-300 border border-indigo-500/30 flex items-center gap-1">
                                  <Repeat className="w-2.5 h-2.5" />
                                  {formatRecurrenceBadge(msg)}
                                </span>
                              )}
                              <h3 className="text-xs font-bold text-white truncate">
                                {msg.title || msg.target_name}
                              </h3>
                            </div>
                            <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span>
                                Target: <strong className="text-slate-200">{msg.target_name}</strong>
                              </span>
                              <span className="flex items-center gap-1">
                                <Clock className="w-3 h-3 text-emerald-400" />
                                {formatDateTimeDisplay(msg.scheduled_for)}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            {msg.status === "pending" && (
                              <>
                                <button
                                  type="button"
                                  title="Send Now"
                                  onClick={() => handleMessageAction(msg.id, "send_now")}
                                  className="px-2 py-1 rounded-lg bg-emerald-950 hover:bg-emerald-900 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300 flex items-center gap-1"
                                >
                                  <Play className="w-3 h-3" />
                                  <span>Send Now</span>
                                </button>
                                <button
                                  type="button"
                                  title="Edit / Reschedule"
                                  onClick={() => openEditModal(msg)}
                                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  title="Cancel"
                                  onClick={() => handleMessageAction(msg.id, "cancel")}
                                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-amber-300"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            {(msg.status === "failed" || msg.status === "cancelled") && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleMessageAction(msg.id, "retry")}
                                  className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-emerald-300"
                                >
                                  Retry
                                </button>
                                <button
                                  type="button"
                                  title="Edit"
                                  onClick={() => openEditModal(msg)}
                                  className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              title="Delete"
                              onClick={() => handleDeleteMessage(msg.id)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 border border-slate-700 hover:border-rose-500/40 text-slate-400 hover:text-rose-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Flyer / Video thumbnails */}
                        {Array.isArray(msg.media_attachments) && msg.media_attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {msg.media_attachments.map((att) =>
                              att.mediaType === "video" || att.mimeType?.startsWith("video/") ? (
                                <video
                                  key={att.id}
                                  src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                  controls
                                  muted
                                  playsInline
                                  className="w-24 h-16 rounded-lg object-cover border border-slate-700 bg-black"
                                />
                              ) : (
                                <img
                                  key={att.id}
                                  src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                  alt={att.name}
                                  className="w-16 h-16 rounded-lg object-cover border border-slate-700"
                                />
                              )
                            )}
                          </div>
                        )}

                        {msg.message_text && (
                          <p className="text-xs text-slate-200 whitespace-pre-wrap bg-slate-900/80 border border-slate-800/80 rounded-lg p-3 leading-relaxed">
                            {msg.message_text}
                          </p>
                        )}

                        {msg.last_error && (
                          <div className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                            Error: {msg.last_error}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )
              ) : rightTab === "templates" ? (
                customTemplates.length === 0 ? (
                  <div className="py-14 text-center space-y-2 text-slate-400">
                    <BookmarkPlus className="w-8 h-8 text-emerald-500/50 mx-auto" />
                    <p className="text-sm font-semibold text-slate-300">
                      No saved templates yet
                    </p>
                    <p className="text-xs max-w-sm mx-auto">
                      Upload your flyers and paste your write-up on the left, then click{" "}
                      <strong>Save as Template</strong> to reuse them anytime in 1 click.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="p-3.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-emerald-200">
                        Want to interchange your templates automatically at 8 AM, 9 AM, etc. all week?
                      </span>
                      <button
                        type="button"
                        onClick={() => setRotationModalOpen(true)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold flex items-center gap-1.5"
                      >
                        <Repeat className="w-3.5 h-3.5" />
                        <span>Auto-Rotate Week</span>
                      </button>
                    </div>
                    {customTemplates.map((tmpl) => (
                      <div
                        key={tmpl.id}
                        className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-xs font-bold text-white">{tmpl.title}</h3>
                            <span className="text-[10px] text-slate-400">
                              {tmpl.media_attachments?.length || 0} media file(s) attached
                            </span>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleLoadCustomTemplate(tmpl)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold"
                            >
                              Use Template
                            </button>
                            <button
                              type="button"
                              title="Delete template"
                              onClick={() => handleDeleteTemplate(tmpl.id)}
                              className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 border border-slate-700 text-slate-400 hover:text-rose-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {Array.isArray(tmpl.media_attachments) &&
                          tmpl.media_attachments.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {tmpl.media_attachments.map((att) =>
                                att.mediaType === "video" || att.mimeType?.startsWith("video/") ? (
                                  <video
                                    key={att.id}
                                    src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                    controls
                                    muted
                                    playsInline
                                    className="w-24 h-16 rounded-lg object-cover border border-slate-700 bg-black"
                                  />
                                ) : (
                                  <img
                                    key={att.id}
                                    src={`data:${att.mimeType};base64,${att.dataBase64}`}
                                    alt={att.name}
                                    className="w-16 h-16 rounded-lg object-cover border border-slate-700"
                                  />
                                )
                              )}
                            </div>
                          )}

                        {tmpl.message_text && (
                          <p className="text-xs text-slate-300 whitespace-pre-wrap bg-slate-900/70 border border-slate-800 rounded-lg p-2.5 line-clamp-4">
                            {tmpl.message_text}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )
              ) : logs.length === 0 ? (
                <div className="py-14 text-center text-xs text-slate-400">
                  No delivery logs recorded yet. Once posts dispatch, receipts appear here.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {logs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 font-bold text-white">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] uppercase border ${
                              log.status === "sent"
                                ? "bg-emerald-950 text-emerald-300 border-emerald-500/40"
                                : "bg-rose-950 text-rose-300 border-rose-500/40"
                            }`}
                          >
                            {log.status}
                          </span>
                          <span>{log.target_name}</span>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {formatDateTimeDisplay(log.executed_at)}
                        </span>
                      </div>
                      <p className="text-slate-300 line-clamp-2">{log.message_preview}</p>
                      {log.wa_message_id && (
                        <div className="text-[10px] text-slate-500 font-mono">
                          WA ID: {log.wa_message_id}
                        </div>
                      )}
                      {log.error_message && (
                        <div className="text-[11px] text-rose-300">{log.error_message}</div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Edit / Reschedule Native <dialog> */}
      <dialog
        ref={editDialogRef}
        onClose={() => setEditingMsg(null)}
        onClick={(e) => {
          if (e.target === editDialogRef.current) setEditingMsg(null);
        }}
        className="backdrop:bg-slate-950/75 bg-transparent p-0 m-auto max-w-lg w-[calc(100%-2rem)] rounded-2xl shadow-2xl"
      >
        {editingMsg && (
          <form
            onSubmit={handleSaveEdit}
            className="bg-slate-900 border border-slate-700 text-slate-100 rounded-2xl p-6 space-y-4"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <h2 className="text-sm font-bold text-white">Edit Scheduled Post</h2>
              <button
                type="button"
                onClick={() => setEditingMsg(null)}
                aria-label="Close edit dialog"
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label htmlFor="edit-title" className="block text-xs font-semibold text-slate-300 mb-1">
                Label (Optional)
              </label>
              <input
                id="edit-title"
                name="editTitle"
                type="text"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            {editMedia.length > 0 && (
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-slate-300">
                  Attached Media ({editMedia.length})
                </span>
                <div className="flex flex-wrap gap-2">
                  {editMedia.map((att) => (
                    <div key={att.id} className="relative w-14 h-14">
                      {att.mediaType === "video" || att.mimeType?.startsWith("video/") ? (
                        <video
                          src={`data:${att.mimeType};base64,${att.dataBase64}`}
                          muted
                          playsInline
                          className="w-full h-full rounded-lg object-cover border border-slate-700 bg-black"
                        />
                      ) : (
                        <img
                          src={`data:${att.mimeType};base64,${att.dataBase64}`}
                          alt={att.name}
                          className="w-full h-full rounded-lg object-cover border border-slate-700"
                        />
                      )}
                      <button
                        type="button"
                        aria-label={`Remove ${att.name}`}
                        onClick={() =>
                          setEditMedia((prev) => prev.filter((item) => item.id !== att.id))
                        }
                        className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="edit-text" className="block text-xs font-semibold text-slate-300 mb-1">
                Message / Caption
              </label>
              <textarea
                id="edit-text"
                name="editText"
                rows={5}
                value={editText}
                onChange={(e) => setEditText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="edit-time" className="block text-xs font-semibold text-slate-300 mb-1">
                  Scheduled Date &amp; Time *
                </label>
                <input
                  id="edit-time"
                  name="editTime"
                  type="datetime-local"
                  required
                  value={editTimeLocal}
                  onChange={(e) => setEditTimeLocal(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-recurrence"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Repeat
                </label>
                <select
                  id="edit-recurrence"
                  name="editRecurrence"
                  value={editRecurrence}
                  onChange={(e) => setEditRecurrence(e.target.value as RecurrencePattern)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="once">Once</option>
                  <option value="interval">Hourly / Custom Interval</option>
                  <option value="daily">Daily</option>
                  <option value="weekdays">Mon–Fri</option>
                  <option value="weekly">Weekly</option>
                </select>
              </div>
            </div>

            {editRecurrence === "interval" && (
              <div>
                <label
                  htmlFor="edit-interval-mins"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Interval (Minutes)
                </label>
                <input
                  id="edit-interval-mins"
                  type="number"
                  min={1}
                  max={43200}
                  value={editIntervalMinutes}
                  onChange={(e) => setEditIntervalMinutes(Math.max(1, Number(e.target.value) || 1))}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingMsg(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white disabled:opacity-60"
              >
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        )}
      </dialog>

      <CloudSetupModal
        open={setupModalOpen}
        onClose={() => setSetupModalOpen(false)}
        storageMode={storageMode}
        storageReason={storageReason}
      />

      <WeeklyRotationModal
        open={rotationModalOpen}
        onClose={() => setRotationModalOpen(false)}
        templates={customTemplates}
        groups={groups}
        onCompleted={async (createdCount) => {
          showToast(`Scheduled ${createdCount} rotating post(s) across the week!`);
          await refreshAllData();
        }}
      />
    </div>
  );
}
