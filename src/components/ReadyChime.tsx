"use client";

import { useEffect, useRef, useState } from "react";
import { Bell, BellRing } from "lucide-react";
import type { OrderStatus } from "@/types/print";

function ring(audio: AudioContext, preview: boolean) {
  const notes = preview ? [659] : [659, 880];
  for (const [i, frequency] of notes.entries()) {
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    const start = audio.currentTime + i * .18;
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0, start);
    volume.gain.linearRampToValueAtTime(.13, start + .015);
    volume.gain.exponentialRampToValueAtTime(.0001, start + .55);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + .6);
  }
}

/** The opt-in belongs to this open pass. Only a real change to ready can ring it. */
export function ReadyChime({ status }: { status: OrderStatus }) {
  const audio = useRef<AudioContext | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => () => {
    void audio.current?.close();
    audio.current = null;
  }, []);

  useEffect(() => {
    if (status !== "ready" || !audio.current) return;
    const ctx = audio.current;
    audio.current = null;
    void ctx.resume().then(() => ring(ctx, false)).catch(() => {
      // A sleeping device may block audio. The pass still shows the ready status.
    });
    window.setTimeout(() => { void ctx.close(); }, 1500);
  }, [status]);

  async function toggle() {
    if (audio.current) {
      void audio.current.close();
      audio.current = null;
      setEnabled(false);
      return;
    }
    try {
      const ctx = new AudioContext();
      audio.current = ctx;
      await ctx.resume();
      if (audio.current !== ctx) return;
      ring(ctx, true);
      setEnabled(true);
    } catch {
      void audio.current?.close();
      audio.current = null;
      setUnavailable(true);
    }
  }

  if (status === "ready" || status === "collected") return null;
  if (unavailable) return <p role="status" className="text-xs text-slate-600">Sound is unavailable. Check this pass for updates.</p>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <button type="button" onClick={toggle} aria-pressed={enabled}
        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 font-bold text-indigo-700 aria-pressed:border-indigo-200 aria-pressed:bg-indigo-50">
        {enabled ? <BellRing className="size-4" /> : <Bell className="size-4" />}
        Chime when ready · {enabled ? "On" : "Off"}
      </button>
      <p className="text-slate-600">{enabled ? "Keep this pass open and sound on." : "Turn on to hear a test tone."}</p>
    </div>
  );
}
