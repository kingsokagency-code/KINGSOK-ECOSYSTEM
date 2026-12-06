"use client";

import React, { useState } from "react";
import {
  Wifi,
  WifiOff,
  QrCode,
  Smartphone,
  RefreshCw,
  LogOut,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Cloud,
  HardDrive,
} from "lucide-react";
import { WhatsAppBotStatusRecord } from "@/lib/scheduler/types";

interface BotStatusWithQr extends WhatsAppBotStatusRecord {
  qr_data_url?: string | null;
}

interface BotConnectionPanelProps {
  bot: BotStatusWithQr | null;
  workerOnline: boolean;
  storageMode: "supabase" | "local";
  onAction: (action: "reconnect" | "logout" | "sync_groups" | "pair_phone", phone?: string) => Promise<void>;
  onOpenSetupGuide: () => void;
  busyAction: string | null;
}

export default function BotConnectionPanel({
  bot,
  workerOnline,
  storageMode,
  onAction,
  onOpenSetupGuide,
  busyAction,
}: BotConnectionPanelProps) {
  const [pairingPhoneInput, setPairingPhoneInput] = useState("");
  const [showPairingForm, setShowPairingForm] = useState(false);

  const status = bot?.status || "disconnected";
  const isConnected = status === "connected";

  const handlePairSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pairingPhoneInput.trim()) return;
    await onAction("pair_phone", pairingPhoneInput.trim());
  };

  return (
    <section
      aria-label="WhatsApp Cloud Bot Connection"
      className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-sm text-slate-100"
    >
      {/* Top Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
              isConnected && workerOnline
                ? "bg-emerald-950 border-emerald-500/40 text-emerald-400"
                : workerOnline
                ? "bg-amber-950 border-amber-500/40 text-amber-400"
                : "bg-slate-800 border-slate-700 text-slate-400"
            }`}
          >
            {isConnected && workerOnline ? (
              <Wifi className="w-5 h-5" />
            ) : (
              <WifiOff className="w-5 h-5" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <span>WhatsApp Bot Link</span>
              <span
                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                  workerOnline
                    ? "bg-emerald-950/90 text-emerald-300 border-emerald-500/40"
                    : "bg-rose-950/80 text-rose-300 border-rose-500/40"
                }`}
              >
                {workerOnline ? "Worker Online" : "Worker Offline"}
              </span>
            </h2>
            <p className="text-xs text-slate-400">
              {isConnected
                ? `Linked to ${bot?.display_name || "WhatsApp"} (${bot?.phone_number || "Connected"})`
                : workerOnline
                ? `Status: ${status.replace("_", " ")}`
                : "Start the bot worker to link WhatsApp & dispatch messages"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenSetupGuide}
          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border flex items-center gap-1.5 transition-colors ${
            storageMode === "supabase"
              ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300 hover:bg-emerald-900/60"
              : "bg-amber-950/60 border-amber-500/40 text-amber-300 hover:bg-amber-900/60"
          }`}
        >
          {storageMode === "supabase" ? (
            <Cloud className="w-3.5 h-3.5" />
          ) : (
            <HardDrive className="w-3.5 h-3.5" />
          )}
          <span>{storageMode === "supabase" ? "Cloud Sync Active" : "Local Mode · Cloud Setup"}</span>
        </button>
      </div>

      {/* Worker Offline Banner */}
      {!workerOnline && (
        <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs space-y-2">
          <div className="flex items-start gap-2 text-amber-300 font-semibold">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>The 24/7 WhatsApp Worker is not currently running.</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            You can still create and edit scheduled messages right now — they are safely queued.
            To connect WhatsApp and send messages automatically, run the worker locally or deploy it
            to Railway / Render / VPS:
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 border border-slate-800 rounded-lg px-3 py-2">
            <code className="text-emerald-300 font-mono text-[11px]">npm.cmd run bot:start</code>
            <button
              type="button"
              onClick={onOpenSetupGuide}
              className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300 underline"
            >
              View 24/7 Cloud Hosting Guide
            </button>
          </div>
        </div>
      )}

      {/* Error Display */}
      {bot?.last_error && (
        <div
          role="status"
          aria-live="polite"
          className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-xs text-rose-200 flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <span>{bot.last_error}</span>
        </div>
      )}

      {/* QR Code Display */}
      {workerOnline && status === "qr_ready" && bot?.qr_data_url && (
        <div className="p-4 rounded-xl bg-slate-950 border border-emerald-500/40 flex flex-col items-center text-center space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-300">
            <QrCode className="w-4 h-4" />
            <span>Scan with WhatsApp &rarr; Linked Devices</span>
          </div>
          <div className="p-2.5 bg-white rounded-xl shadow-md">
            <img
              src={bot.qr_data_url}
              alt="WhatsApp Link QR Code"
              className="w-52 h-52 object-contain"
            />
          </div>
          <p className="text-[11px] text-slate-400 max-w-xs">
            Open WhatsApp on your phone &rarr; <strong>Settings / Menu</strong> &rarr;{" "}
            <strong>Linked Devices</strong> &rarr; <strong>Link a Device</strong>.
          </p>
        </div>
      )}

      {/* Pairing Code Display */}
      {workerOnline && status === "pairing_ready" && bot?.pairing_code && (
        <div className="p-4 rounded-xl bg-slate-950 border border-emerald-500/40 text-center space-y-2">
          <div className="text-xs font-bold text-emerald-300 flex items-center justify-center gap-1.5">
            <Smartphone className="w-4 h-4" />
            <span>Enter This Pairing Code in WhatsApp</span>
          </div>
          <div className="text-2xl sm:text-3xl font-black tracking-[0.2em] text-white font-mono bg-slate-900 border border-slate-700 py-3 px-4 rounded-xl inline-block">
            {bot.pairing_code}
          </div>
          <p className="text-[11px] text-slate-400">
            On your phone: WhatsApp &rarr; Linked Devices &rarr; Link a Device &rarr;{" "}
            <strong>Link with phone number instead</strong>.
          </p>
        </div>
      )}

      {/* Connected Summary */}
      {isConnected && (
        <div className="p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-500/30 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <div className="font-bold text-white">WhatsApp Session Active</div>
              <div className="text-[11px] text-emerald-300/90">
                Scheduled messages will dispatch automatically on time.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Pairing by Phone Number Option (when disconnected / qr_ready) */}
      {workerOnline && !isConnected && (
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowPairingForm((v) => !v)}
            className="text-xs font-semibold text-emerald-400 hover:text-emerald-300 flex items-center gap-1.5"
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>
              {showPairingForm
                ? "Hide Phone Pairing Option"
                : "Only have your phone? Link with an 8-digit pairing code instead"}
            </span>
          </button>

          {showPairingForm && (
            <form onSubmit={handlePairSubmit} className="flex flex-col sm:flex-row gap-2 pt-1">
              <div className="flex-1">
                <label htmlFor="pairing-phone" className="sr-only">
                  WhatsApp Phone Number
                </label>
                <input
                  id="pairing-phone"
                  name="pairingPhone"
                  type="tel"
                  autoComplete="tel"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  value={pairingPhoneInput}
                  onChange={(e) => setPairingPhoneInput(e.target.value)}
                  placeholder="e.g. 08031234567 or +2348031234567"
                  required
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
              <button
                type="submit"
                disabled={busyAction === "pair_phone"}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {busyAction === "pair_phone" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Get Code</span>
              </button>
            </form>
          )}
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-wrap gap-2 pt-1">
        {isConnected && (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => onAction("sync_groups")}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5 border border-slate-700 disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === "sync_groups" ? "animate-spin" : ""}`} />
            <span>Sync Groups</span>
          </button>
        )}

        <button
          type="button"
          disabled={busyAction !== null || !workerOnline}
          onClick={() => onAction("reconnect")}
          className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold flex items-center gap-1.5 border border-slate-700 disabled:opacity-50 transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${busyAction === "reconnect" ? "animate-spin" : ""}`} />
          <span>Reconnect</span>
        </button>

        {isConnected && (
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => onAction("logout")}
            className="px-3 py-2 rounded-lg bg-rose-950/70 hover:bg-rose-900/80 text-rose-200 text-xs font-semibold flex items-center gap-1.5 border border-rose-500/30 disabled:opacity-50 transition-colors ml-auto"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Unlink WhatsApp</span>
          </button>
        )}
      </div>
    </section>
  );
}
