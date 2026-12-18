"use client";
import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, MapPin, Check, Printer, Ticket, Wallet, LifeBuoy } from "lucide-react";
import { acceptsOrders } from "@/lib/hub-availability";
import { useShopStatus } from "@/lib/useShopStatus";

/** Hub status pill with switcher dropdown. */
export function HubPill() {
  const { hubs, selectedHubId, state } = useShopStatus();
  const [open, setOpen] = useState(false);
  const [hubId, setHubId] = useState<string | null>(null);

  const shown = hubs.find(h => h.id === (hubId ?? selectedHubId) && acceptsOrders(h)) ?? hubs.find(acceptsOrders) ?? null;
  const dot = !shown ? "bg-slate-400" : shown.store_status === "open" ? "bg-emerald-500" : shown.store_status === "busy" ? "bg-amber-500" : "bg-red-500";

  return (
    <div className="relative min-w-0">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E8F0] bg-white pl-2.5 pr-2 py-1.5 text-[11px] sm:text-xs font-semibold text-slate-700 hover:border-indigo-300 max-w-[168px] sm:max-w-[260px] transition">
        <span className="relative grid place-items-center shrink-0">
          <span className={`size-2 rounded-full ${dot}`} />
          {shown?.store_status === "open" && <span className={`absolute size-2 rounded-full dot-ping ${dot}`} />}
        </span>
        <span className="truncate">
          {shown ? <>{shown.name} <span className="text-slate-400">•</span> ~{shown.avg_wait_mins} min</> : state === "ready" ? "Orders paused" : "Print hub"}
        </span>
        <ChevronDown className={`size-3.5 text-slate-400 transition shrink-0 ${open ? "rotate-180" : ""}`} />
      </button>
      <AnimatePresence>
        {open && (
          <>
            <button aria-hidden tabIndex={-1} className="fixed inset-0 z-30 cursor-default" onClick={() => setOpen(false)} />
            <motion.ul initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }}
              className="absolute left-0 sm:right-0 sm:left-auto z-40 top-[calc(100%+6px)] w-[272px] rounded-2xl border border-[#E2E8F0] bg-white shadow-xl shadow-slate-200/70 p-1.5 space-y-0.5">
              {hubs.map(h => (
                <li key={h.id}>
                  <button type="button" disabled={!h.is_active || h.store_status === "closed"} onClick={() => { setHubId(h.id); setOpen(false); try { localStorage.setItem("velox_hub", h.id); } catch {} window.dispatchEvent(new CustomEvent("velox-hub-changed", { detail: h.id })); }}
                    className={`w-full flex items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm hover:bg-slate-50 ${shown?.id === h.id ? "bg-indigo-50" : ""}`}>
                    <MapPin className="size-4 text-slate-400 shrink-0" />
                    <span className="flex-1 min-w-0">
                      <span className="block font-semibold truncate">{h.name}</span>
                      <span className="block text-[11px] text-slate-500 truncate">{h.address}</span>
                    </span>
                    <span className="text-[10px] font-bold shrink-0 font-mono">
                      {h.store_status === "open" ? <span className="text-emerald-600">~{h.avg_wait_mins}m</span>
                        : h.store_status === "busy" ? <span className="text-amber-600">Busy</span>
                        : <span className="text-red-600">Closed</span>}
                    </span>
                    {shown?.id === h.id && <Check className="size-4 text-[#4F46E5] shrink-0" />}
                  </button>
                </li>
              ))}
              {!hubs.length && <li className="px-3 py-2 text-xs text-slate-500">{state === "error" ? "Could not check shops." : state === "loading" ? "Checking shops…" : "No shops are taking orders."}</li>}
            </motion.ul>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}

/** Public customer navigation. Operator tools live on the separate admin site. */
export function ViewTabs() {
  const pathname = usePathname();
  const { activeOrder } = useShopStatus();
  const onOrder = pathname.startsWith("/order/");
  const tabs = [
    { href: "/", label: "Order Print", short: "Print", icon: Printer, active: pathname === "/" },
    { href: activeOrder ? `/order/${encodeURIComponent(activeOrder)}` : "/track", label: "Pickup Pass", short: "Pass", icon: Ticket, active: onOrder, live: Boolean(activeOrder) },
    { href: "/payment", label: "Payment", short: "Pay", icon: Wallet, active: pathname.startsWith("/payment") },
    { href: "/help", label: "Help · Track", short: "Help", icon: LifeBuoy, active: pathname.startsWith("/help") || pathname.startsWith("/track") },
  ];

  return (
    <nav className="flex w-full rounded-full bg-slate-100 p-1 gap-0.5" aria-label="Views">
      {tabs.map(t => (
        <Link key={t.label} href={t.href}
          className={`relative inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-2 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-bold whitespace-nowrap transition ${
            t.active ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}>
          <t.icon className="size-3.5 shrink-0" />
          <span className="hidden min-[420px]:inline">{t.label}</span>
          <span className="min-[420px]:hidden">{t.short}</span>
          {t.live && (
            <span className="relative grid place-items-center shrink-0">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              <span className="absolute size-1.5 rounded-full bg-emerald-500 dot-ping" />
            </span>
          )}
        </Link>
      ))}
    </nav>
  );
}

