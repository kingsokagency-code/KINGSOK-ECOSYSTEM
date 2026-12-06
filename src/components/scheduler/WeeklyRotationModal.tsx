"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { CalendarRange, CheckCircle2, Film, ImageIcon, Repeat, X } from "lucide-react";
import {
  SchedulerTemplateRecord,
  ScheduleTargetType,
  WhatsAppGroupRecord,
} from "@/lib/scheduler/types";

interface WeeklyRotationModalProps {
  open: boolean;
  onClose: () => void;
  templates: SchedulerTemplateRecord[];
  groups: WhatsAppGroupRecord[];
  onCompleted: (createdCount: number) => Promise<void>;
}

const AVAILABLE_HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];

function formatHourLabel(hr: number): string {
  if (hr === 0) return "12 AM";
  if (hr === 12) return "12 PM";
  return hr > 12 ? `${hr - 12} PM` : `${hr} AM`;
}

function defaultStartDate(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function WeeklyRotationModal({
  open,
  onClose,
  templates,
  groups,
  onCompleted,
}: WeeklyRotationModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([]);
  const [targetType, setTargetType] = useState<"group" | "status">("group");
  const [selectedGroupJids, setSelectedGroupJids] = useState<string[]>([]);
  const [selectedHours, setSelectedHours] = useState<number[]>([8, 9]);
  const [startDate, setStartDate] = useState(defaultStartDate);
  const [daysCount, setDaysCount] = useState(7);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  const toggleId = (id: string, list: string[], setter: React.Dispatch<React.SetStateAction<string[]>>) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  const toggleHour = (hr: number) => {
    setSelectedHours((prev) =>
      prev.includes(hr) ? prev.filter((h) => h !== hr) : [...prev, hr].sort((a, b) => a - b)
    );
  };

  // Build rotating schedule preview
  const rotationSlots = useMemo(() => {
    const chosenTemplates = templates.filter((t) => selectedTemplateIds.includes(t.id));
    if (chosenTemplates.length === 0 || selectedHours.length === 0 || !startDate) return [];

    const [y, m, d] = startDate.split("-").map(Number);
    if (!y || !m || !d) return [];

    const slots: Array<{
      dateObj: Date;
      template: SchedulerTemplateRecord;
    }> = [];

    let tmplIndex = 0;
    const nowMs = Date.now();
    for (let dayOffset = 0; dayOffset < daysCount; dayOffset++) {
      for (const hr of selectedHours) {
        const dt = new Date(y, m - 1, d + dayOffset, hr, 0, 0, 0);
        if (dt.getTime() < nowMs - 60_000) continue;
        slots.push({
          dateObj: dt,
          template: chosenTemplates[tmplIndex % chosenTemplates.length],
        });
        tmplIndex++;
      }
    }
    return slots;
  }, [templates, selectedTemplateIds, selectedHours, startDate, daysCount]);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (selectedTemplateIds.length === 0) {
      setErrorMsg("Select at least 1 saved template to rotate.");
      return;
    }
    if (targetType === "group" && selectedGroupJids.length === 0) {
      setErrorMsg("Select at least 1 WhatsApp Group.");
      return;
    }
    if (selectedHours.length === 0) {
      setErrorMsg("Select at least 1 daily posting hour (e.g. 8 AM, 9 AM).");
      return;
    }
    if (rotationSlots.length === 0) {
      setErrorMsg("All generated time slots are in the past. Choose a future start date.");
      return;
    }

    const targets =
      targetType === "status"
        ? [{ target_type: "status" as ScheduleTargetType, target_jid: "status@broadcast", target_name: "WhatsApp Status" }]
        : selectedGroupJids.map((jid) => {
            const g = groups.find((x) => x.jid === jid);
            return {
              target_type: "group" as ScheduleTargetType,
              target_jid: jid,
              target_name: g?.name || jid,
            };
          });

    setSubmitting(true);
    let totalCreated = 0;
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos";
      for (const slot of rotationSlots) {
        const res = await fetch("/api/scheduler/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: slot.template.title,
            targets,
            message_text: slot.template.message_text,
            media_attachments: slot.template.media_attachments || [],
            scheduled_for: slot.dateObj.toISOString(),
            timezone,
            recurrence: "once",
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed creating rotation post.");
        }
        totalCreated += Number(data.count || 1);
      }

      await onCompleted(totalCreated);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed generating weekly rotation.");
    } finally {
      setSubmitting(false);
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
      className="backdrop:bg-slate-950/75 bg-transparent p-0 m-auto max-w-2xl w-[calc(100%-2rem)] rounded-2xl shadow-2xl"
    >
      <form
        onSubmit={handleGenerate}
        className="bg-slate-900 border border-slate-700 text-slate-100 rounded-2xl overflow-hidden"
      >
        <div className="px-6 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Repeat className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-white">
                Auto-Interchange Weekly Template Rotation
              </h2>
              <p className="text-[11px] text-slate-400">
                Pick multiple write-ups + flyers/videos and rotate them automatically at 8 AM, 9 AM, etc. all week.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rotation modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/60 border border-rose-500/40 text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* 1. Pick Templates to Interchange */}
          <div className="space-y-1.5">
            <span className="block font-semibold text-slate-300">
              1. Select Templates to Rotate ({selectedTemplateIds.length} selected)
            </span>
            {templates.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-slate-400">
                Save at least 1 write-up + flyer/video using <strong>Save as Template</strong> first,
                then come back here to schedule a rotating week.
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 divide-y divide-slate-800">
                {templates.map((t) => {
                  const checked = selectedTemplateIds.includes(t.id);
                  const hasVideo = t.media_attachments?.some(
                    (a) => a.mediaType === "video" || a.mimeType?.startsWith("video/")
                  );
                  return (
                    <label
                      key={t.id}
                      className={`flex items-center gap-2.5 p-2.5 cursor-pointer ${
                        checked ? "bg-emerald-950/30" : ""
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          toggleId(t.id, selectedTemplateIds, setSelectedTemplateIds)
                        }
                        className="accent-emerald-500"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="font-semibold text-white truncate">{t.title}</div>
                        <div className="text-[10px] text-slate-400 flex items-center gap-2">
                          <span className="flex items-center gap-1">
                            {hasVideo ? (
                              <Film className="w-3 h-3 text-sky-400" />
                            ) : (
                              <ImageIcon className="w-3 h-3 text-emerald-400" />
                            )}
                            {t.media_attachments?.length || 0} media file(s)
                          </span>
                          <span className="truncate">{t.message_text.slice(0, 60)}</span>
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2. Target */}
          <div className="space-y-2">
            <span className="block font-semibold text-slate-300">2. Destination</span>
            <div className="grid grid-cols-2 gap-2">
              <label
                className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border cursor-pointer font-semibold ${
                  targetType === "group"
                    ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-200"
                    : "bg-slate-950 border-slate-800 text-slate-400"
                }`}
              >
                <input
                  type="radio"
                  name="rotTarget"
                  checked={targetType === "group"}
                  onChange={() => setTargetType("group")}
                  className="accent-emerald-500"
                />
                <span>WhatsApp Groups</span>
              </label>

              <label
                className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl border cursor-pointer font-semibold ${
                  targetType === "status"
                    ? "bg-emerald-950/70 border-emerald-500/50 text-emerald-200"
                    : "bg-slate-950 border-slate-800 text-slate-400"
                }`}
              >
                <input
                  type="radio"
                  name="rotTarget"
                  checked={targetType === "status"}
                  onChange={() => setTargetType("status")}
                  className="accent-emerald-500"
                />
                <span>WhatsApp Status</span>
              </label>
            </div>

            {targetType === "group" && groups.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 divide-y divide-slate-800">
                {groups.map((g) => (
                  <label
                    key={g.jid}
                    className="flex items-center gap-2 p-2 cursor-pointer hover:bg-slate-900/60"
                  >
                    <input
                      type="checkbox"
                      checked={selectedGroupJids.includes(g.jid)}
                      onChange={() =>
                        toggleId(g.jid, selectedGroupJids, setSelectedGroupJids)
                      }
                      className="accent-emerald-500"
                    />
                    <span className="text-slate-200 truncate">{g.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* 3. Daily Hours & Days */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="rot-start-date" className="block font-semibold text-slate-300 mb-1">
                Start Date
              </label>
              <input
                id="rot-start-date"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              />
            </div>

            <div>
              <label htmlFor="rot-days" className="block font-semibold text-slate-300 mb-1">
                Duration
              </label>
              <select
                id="rot-days"
                value={daysCount}
                onChange={(e) => setDaysCount(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white"
              >
                <option value={3}>3 Days</option>
                <option value={5}>5 Days (Mon–Fri)</option>
                <option value={7}>7 Days (Full Week)</option>
                <option value={14}>14 Days (2 Weeks)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block font-semibold text-slate-300">
              3. Daily Posting Times ({selectedHours.length} slots/day)
            </span>
            <div className="flex flex-wrap gap-1.5">
              {AVAILABLE_HOURS.map((hr) => {
                const active = selectedHours.includes(hr);
                return (
                  <button
                    key={hr}
                    type="button"
                    onClick={() => toggleHour(hr)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                      active
                        ? "bg-emerald-950 border-emerald-500/60 text-emerald-300"
                        : "bg-slate-950 border-slate-800 text-slate-400"
                    }`}
                  >
                    {formatHourLabel(hr)}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4. Preview */}
          {rotationSlots.length > 0 && (
            <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
              <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                <CalendarRange className="w-3.5 h-3.5" />
                <span>
                  Preview: {rotationSlots.length} rotating post(s) will be queued
                </span>
              </div>
              <div className="max-h-28 overflow-y-auto space-y-1 text-[11px] text-slate-300">
                {rotationSlots.slice(0, 12).map((s, idx) => (
                  <div key={idx} className="flex justify-between gap-2">
                    <span className="text-slate-400">
                      {s.dateObj.toLocaleString(undefined, {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="font-semibold text-white truncate">{s.template.title}</span>
                  </div>
                ))}
                {rotationSlots.length > 12 && (
                  <div className="text-slate-500">
                    ...and {rotationSlots.length - 12} more slot(s)
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || rotationSlots.length === 0}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-50"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>{submitting ? "Scheduling Week..." : "Schedule Full Rotation"}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
