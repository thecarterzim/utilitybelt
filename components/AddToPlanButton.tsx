"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarCheck, CalendarPlus, Check } from "lucide-react";
import { WEEK_BUCKETS } from "@/lib/constants";
import type { WeekBucket, WeekItem } from "@/lib/types";

// Adds a recipe to (or takes it out of) the weekly plan from wherever the
// recipe is shown. A menu of the plan's buckets; tapping one toggles it.
export function AddToPlanButton({
  recipeId,
  weekItems,
  onAdd,
  onRemove,
  variant = "pill",
}: {
  recipeId: string;
  weekItems: WeekItem[];
  onAdd: (bucket: WeekBucket, recipeId: string) => void;
  onRemove: (weekItemId: string) => void;
  // "icon": a round button that sits on a recipe card's photo.
  variant?: "pill" | "icon";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const inPlan = weekItems.filter((w) => w.recipeId === recipeId);
  const planned = inPlan.length > 0;

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  const Icon = planned ? CalendarCheck : CalendarPlus;
  const firstLabel = WEEK_BUCKETS.find((b) => b.key === inPlan[0]?.bucket)?.label;

  return (
    // Clicks inside never reach a clickable card underneath.
    <div ref={ref} className="relative" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      {variant === "icon" ? (
        <button
          onClick={() => setOpen((o) => !o)}
          title={planned ? "In the weekly plan" : "Add to weekly plan"}
          aria-label={planned ? "In the weekly plan" : "Add to weekly plan"}
          className={`w-9 h-9 flex items-center justify-center rounded-full shadow-sm backdrop-blur-sm ${
            planned ? "bg-[#0f4a35] text-white" : "bg-white/90 text-stone-700 hover:bg-white"
          }`}
        >
          <Icon size={16} />
        </button>
      ) : (
        <button
          onClick={() => setOpen((o) => !o)}
          className={`flex items-center gap-1.5 text-sm font-medium px-3.5 py-2 rounded-full ${
            planned ? "bg-emerald-50 text-emerald-900 border border-emerald-200" : "bg-white border border-stone-200 text-stone-700 hover:bg-stone-100"
          }`}
        >
          <Icon size={15} />
          {planned ? `In plan · ${firstLabel}${inPlan.length > 1 ? ` +${inPlan.length - 1}` : ""}` : "Add to plan"}
        </button>
      )}

      {open && (
        <div className="absolute right-0 top-full mt-2 w-60 bg-white border border-black/[0.09] rounded-2xl shadow-lg p-1.5 z-30 text-left">
          <p className="px-3 pt-1.5 pb-1 text-[10.5px] tracking-[.13em] uppercase font-semibold text-black/40">Weekly plan</p>
          {WEEK_BUCKETS.map((b) => {
            const item = inPlan.find((w) => w.bucket === b.key);
            return (
              <button
                key={b.key}
                onClick={() => (item ? onRemove(item.id) : onAdd(b.key, recipeId))}
                className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl hover:bg-black/[0.04]"
              >
                <span
                  className={`w-5 h-5 rounded-full border flex items-center justify-center flex-shrink-0 ${
                    item ? "bg-[#0f4a35] border-[#0f4a35]" : "border-black/20"
                  }`}
                >
                  {item && <Check size={12} className="text-white" />}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-stone-800">{b.label}</span>
                  {b.hint && <span className="block text-[11px] text-black/45">{b.hint}</span>}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
