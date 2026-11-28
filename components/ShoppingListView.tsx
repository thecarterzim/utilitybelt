"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { FormEvent, ReactNode } from "react";
import { Check, ChevronDown, MoreHorizontal, Pencil, Plus, RefreshCw, Repeat, ShoppingCart, Trash2, X } from "lucide-react";
import { ConfirmModal } from "@/components/ConfirmModal";
import { EmptyState } from "@/components/EmptyState";
import { SHOPPING_SECTIONS, UNITS } from "@/lib/constants";
import { buyAmountFor, groupShoppingLines, linesBySection, weekStaples, type ShoppingLine } from "@/lib/shopping";
import type { LibraryIngredient, Recipe, ShoppingItem, ShoppingRegular, WeekItem } from "@/lib/types";

const STORE_MODE_KEY = "larder.storeMode";
const STORE_MODE_EVENT = "larder:storemode";

// Store mode is remembered per device (it's a phone-in-the-aisle thing), so
// it lives in localStorage; read through useSyncExternalStore so the server
// render (always off) and the first client render agree.
function readStoreMode(): boolean {
  try {
    return localStorage.getItem(STORE_MODE_KEY) === "1";
  } catch {
    return false;
  }
}
function subscribeStoreMode(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(STORE_MODE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(STORE_MODE_EVENT, onChange);
  };
}

export function ShoppingListView({
  list,
  library,
  recipes,
  weekItems,
  regulars,
  onToggle,
  onSetHave,
  onRebuild,
  onClearChecked,
  onClearAll,
  onAdd,
  onAddRegular,
  onRemoveRegular,
  onAddRegularsToList,
  onEditLine,
}: {
  list: ShoppingItem[];
  library: LibraryIngredient[];
  recipes: Recipe[];
  weekItems: WeekItem[];
  regulars: ShoppingRegular[];
  onToggle: (ids: string[], checked: boolean) => void;
  onSetHave: (ids: string[], have: boolean) => void;
  onRebuild: () => void;
  onClearChecked: () => void;
  onClearAll: () => void;
  onAdd: (name: string) => void;
  onAddRegular: (name: string) => void;
  onRemoveRegular: (id: string) => void;
  onAddRegularsToList: () => void;
  // Resolves to an error message, or null when saved.
  onEditLine: (line: ShoppingLine, edit: LineEdit, scope: "list" | "library") => Promise<string | null>;
}) {
  const [newItemName, setNewItemName] = useState("");
  const [showHave, setShowHave] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [showRegulars, setShowRegulars] = useState(false);
  const [editingLine, setEditingLine] = useState<ShoppingLine | null>(null);
  const storeMode = useSyncExternalStore(subscribeStoreMode, readStoreMode, () => false);
  const [openDoneSections, setOpenDoneSections] = useState<Set<string>>(new Set());
  const menuRef = useRef<HTMLDivElement>(null);

  function setStore(on: boolean) {
    setMenuOpen(false);
    try {
      localStorage.setItem(STORE_MODE_KEY, on ? "1" : "0");
    } catch {}
    window.dispatchEvent(new Event(STORE_MODE_EVENT));
    window.scrollTo({ top: 0 });
  }

  // Keep the screen awake while shopping.
  useEffect(() => {
    if (!storeMode || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let active = true;
    async function request() {
      try {
        const next = await navigator.wakeLock.request("screen");
        if (active) lock = next;
        else next.release().catch(() => {});
      } catch {}
    }
    function onVisible() {
      if (document.visibilityState === "visible") request();
    }
    request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      lock?.release().catch(() => {});
    };
  }, [storeMode]);

  useEffect(() => {
    if (!menuOpen) return;
    function onDocClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);

  const toBuy = useMemo(() => list.filter((i) => !i.have), [list]);
  const lines = useMemo(() => groupShoppingLines(toBuy, library), [toBuy, library]);
  const sections = useMemo(() => linesBySection(lines), [lines]);
  const haveLines = useMemo(() => groupShoppingLines(list.filter((i) => i.have), library), [list, library]);
  const staples = useMemo(() => {
    const onList = new Set(lines.map((l) => l.key));
    return weekStaples(weekItems, recipes, library).filter((s) => !onList.has(s.key));
  }, [weekItems, recipes, library, lines]);

  const checkedCount = lines.filter((l) => l.checked).length;
  const missingRegulars = useMemo(() => {
    const onList = new Set(lines.map((l) => l.key));
    return regulars.filter((r) => !onList.has(r.name.trim().toLowerCase())).length;
  }, [regulars, lines]);

  function submitAdd(e: FormEvent) {
    e.preventDefault();
    if (!newItemName.trim()) return;
    onAdd(newItemName.trim());
    setNewItemName("");
  }

  const isEmpty = list.length === 0 && staples.length === 0;
  const big = storeMode;

  function lineRow(line: ShoppingLine) {
    const secondary = [line.buyAmount ? line.recipeAmount : "", line.recipes.length ? `for ${line.recipes.join(", ")}` : ""]
      .filter(Boolean)
      .join(" · ");
    return (
      <div key={line.key} className="flex items-center">
        <button
          onClick={() => onToggle(line.ids, !line.checked)}
          className={`flex-1 min-w-0 flex items-center gap-3 pl-4 pr-2 text-left ${big ? "py-4" : "py-3.5"}`}
        >
          <span
            className={`rounded-full border flex items-center justify-center flex-shrink-0 ${big ? "w-6 h-6" : "w-5 h-5"} ${
              line.checked ? "bg-[#0f4a35] border-[#0f4a35]" : "border-black/20"
            }`}
          >
            {line.checked && <Check size={big ? 14 : 12} className="text-white" />}
          </span>
          <div className="flex-1 min-w-0">
            <p className={`${big ? "text-base" : "text-sm"} ${line.checked ? "line-through text-black/35" : "text-stone-800"}`}>
              {line.name}
              {line.source === "regular" && !line.checked && (
                <Repeat size={11} className="inline ml-1.5 -mt-0.5 text-stone-400" aria-label="Weekly regular" />
              )}
            </p>
            {secondary && !big && <p className="text-[11px] text-stone-400 truncate">{secondary}</p>}
            {big && line.buyAmount && line.recipeAmount && (
              <p className="text-[12px] text-stone-400">{line.recipeAmount}</p>
            )}
          </div>
          {(line.buyAmount || line.recipeAmount) && (
            <span
              className={`${big ? "text-base" : "text-sm"} font-medium whitespace-nowrap ${
                line.checked ? "text-stone-300" : line.buyAmount ? "text-[#0f4a35]" : "text-stone-600"
              }`}
            >
              {line.buyAmount || line.recipeAmount}
            </span>
          )}
        </button>
        {!storeMode && (
          <button
            onClick={() => setEditingLine(line)}
            title="Edit"
            className="mr-1 w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-full text-black/35 hover:text-black/70 hover:bg-black/[0.04]"
          >
            <Pencil size={13} />
          </button>
        )}
        {/* Already in the kitchen: off the list without being "bought". */}
        {!line.checked && !storeMode && (
          <button
            onClick={() => onSetHave(line.ids, true)}
            title="We already have this"
            className="mr-3 flex-shrink-0 text-[12px] font-medium px-3 py-2 rounded-full border border-black/[0.09] text-black/55 hover:text-black/80 hover:border-black/20"
          >
            Have it
          </button>
        )}
      </div>
    );
  }

  return (
    <div>
      {storeMode ? (
        <div className="sticky top-0 z-20 -mx-4 px-4 pt-2 pb-3 mb-4 bg-[#f7f6f3]/95 backdrop-blur border-b border-black/[0.06]">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h1 className="font-display text-2xl font-semibold tracking-tight text-stone-900">In the store</h1>
              <p className="text-[13px] text-black/50">
                {checkedCount} of {lines.length} in the cart
              </p>
            </div>
            <div className="flex items-center gap-2">
              {checkedCount > 0 && (
                <button
                  onClick={onClearChecked}
                  className="text-[13px] font-medium px-3.5 py-2.5 rounded-full bg-white border border-black/[0.09] text-orange-700"
                >
                  Clear checked
                </button>
              )}
              <button
                onClick={() => setStore(false)}
                className="text-[13px] font-semibold px-4 py-2.5 rounded-full bg-[#0f4a35] text-white"
              >
                Done
              </button>
            </div>
          </div>
          <div className="mt-2.5 h-1.5 rounded-full bg-black/[0.07] overflow-hidden">
            <div
              className="h-full bg-[#0f4a35] transition-all"
              style={{ width: `${lines.length ? (checkedCount / lines.length) * 100 : 0}%` }}
            />
          </div>
        </div>
      ) : (
        <>
          <div className="flex items-end justify-between mb-5 flex-wrap gap-3">
            <div>
              <h1 className="font-display text-[32px] font-semibold tracking-tight text-stone-900">Shopping list</h1>
              <p className="text-[13px] text-black/45 mt-1">
                {lines.length} item{lines.length === 1 ? "" : "s"}
                {checkedCount > 0 ? ` · ${checkedCount} checked` : ""}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {checkedCount > 0 && (
                <button
                  onClick={onClearChecked}
                  className="text-[13px] font-medium px-4 py-[11px] rounded-full bg-white border border-black/[0.09] text-orange-700"
                >
                  Clear checked
                </button>
              )}
              <button
                onClick={() => setStore(true)}
                disabled={lines.length === 0}
                className="flex items-center gap-1.5 text-[13px] font-semibold px-4 py-[11px] rounded-full bg-[#0f4a35] text-white disabled:opacity-40"
              >
                <ShoppingCart size={14} /> Store mode
              </button>
              <div className="relative" ref={menuRef}>
                <button
                  onClick={() => setMenuOpen((o) => !o)}
                  title="More"
                  className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-black/[0.09] text-black/60"
                >
                  <MoreHorizontal size={16} />
                </button>
                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-56 bg-white border border-black/[0.09] rounded-2xl shadow-lg p-1.5 z-30">
                    <MenuItem
                      icon={<RefreshCw size={15} />}
                      label="Rebuild from weekly plan"
                      onClick={() => {
                        setMenuOpen(false);
                        onRebuild();
                      }}
                    />
                    <MenuItem
                      icon={<Repeat size={15} />}
                      label="Weekly regulars"
                      onClick={() => {
                        setMenuOpen(false);
                        setShowRegulars(true);
                      }}
                    />
                    <MenuItem
                      icon={<Trash2 size={15} />}
                      label="Clear list"
                      danger
                      disabled={list.length === 0}
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmClear(true);
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>

          <form onSubmit={submitAdd} className="flex gap-2.5 mb-5">
            <input
              value={newItemName}
              onChange={(e) => setNewItemName(e.target.value)}
              placeholder="Add an item…"
              className="flex-1 h-12 px-[18px] rounded-full bg-[#f7f6f3] border border-black/[0.08] text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
            />
            <button
              type="submit"
              disabled={!newItemName.trim()}
              className="flex items-center gap-1.5 h-12 px-6 rounded-full bg-[#0f4a35] text-white text-sm font-semibold disabled:opacity-40"
            >
              <Plus size={15} /> Add
            </button>
          </form>
        </>
      )}

      {isEmpty ? (
        <EmptyState title="No shopping list yet" body="Add recipes to the weekly plan, then build your list from there." />
      ) : (
        <div className="space-y-4">
          {lines.length === 0 && (
            <p className="text-sm text-stone-500 bg-white border border-black/[0.07] rounded-2xl px-4 py-5 text-center">
              Nothing left to buy.
            </p>
          )}

          {sections.map(({ section, lines: sectionLines }) => {
            const done = sectionLines.every((l) => l.checked);
            const collapsed = storeMode && done && !openDoneSections.has(section);
            return (
              <div key={section}>
                <button
                  onClick={() =>
                    storeMode &&
                    done &&
                    setOpenDoneSections((prev) => {
                      const next = new Set(prev);
                      if (next.has(section)) next.delete(section);
                      else next.add(section);
                      return next;
                    })
                  }
                  className={`w-full flex items-center gap-2 px-1 mb-1.5 text-left ${storeMode && done ? "" : "cursor-default"}`}
                >
                  <h2 className="text-[10.5px] tracking-[.13em] uppercase font-semibold text-black/45">{section}</h2>
                  <span className="text-[11px] text-black/35">
                    {done ? "all done" : `${sectionLines.filter((l) => !l.checked).length} left`}
                  </span>
                  {done && <Check size={12} className="text-[#0f4a35]" />}
                  {storeMode && done && (
                    <ChevronDown size={13} className={`ml-auto text-black/35 transition-transform ${collapsed ? "-rotate-90" : ""}`} />
                  )}
                </button>
                {!collapsed && (
                  <div className="bg-white border border-black/[0.07] rounded-2xl divide-y divide-black/[0.06]">
                    {sectionLines.map(lineRow)}
                  </div>
                )}
              </div>
            );
          })}

          {staples.length > 0 && (
            <div>
              <div className="flex items-baseline gap-2 px-1 mb-1.5">
                <h2 className="text-[10.5px] tracking-[.13em] uppercase font-semibold text-black/45">Staples</h2>
                <span className="text-[11px] text-black/35">check you have these</span>
              </div>
              <div className="bg-white/60 border border-black/[0.06] rounded-2xl divide-y divide-black/[0.05]">
                {staples.map((s) => (
                  <div key={s.key} className="flex items-center gap-3 pl-4 pr-3 py-2.5">
                    <span className="w-5 h-5 rounded-full bg-black/15 flex items-center justify-center flex-shrink-0">
                      <Check size={12} className="text-white" />
                    </span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-black/45">{s.name}</p>
                      {!storeMode && <p className="text-[11px] text-black/30 truncate">for {s.recipes.join(", ")}</p>}
                    </div>
                    <button
                      onClick={() => onAdd(s.name)}
                      title="We're out — add it to the list"
                      className="flex-shrink-0 text-[12px] font-medium px-3 py-1.5 rounded-full text-emerald-800 hover:bg-emerald-50"
                    >
                      Need it
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {haveLines.length > 0 && !storeMode && (
            <div>
              <button
                onClick={() => setShowHave((v) => !v)}
                className="flex items-center gap-1.5 text-[13px] font-medium text-black/50 hover:text-black/75 px-1 py-2"
              >
                <ChevronDown size={15} className={`transition-transform ${showHave ? "" : "-rotate-90"}`} />
                Already have · {haveLines.length}
              </button>
              {showHave && (
                <div className="mt-1 bg-white/60 border border-black/[0.06] rounded-2xl divide-y divide-black/[0.05]">
                  {haveLines.map((line) => (
                    <div key={line.key} className="flex items-center gap-3 pl-4 pr-3 py-2.5">
                      <p className="flex-1 min-w-0 text-sm text-black/45">{line.name}</p>
                      <button
                        onClick={() => onSetHave(line.ids, false)}
                        title="Put it back on the list"
                        className="flex-shrink-0 text-[12px] font-medium px-3 py-1.5 rounded-full text-emerald-800 hover:bg-emerald-50"
                      >
                        Need it
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {confirmClear && (
        <ConfirmModal
          message="Clear the whole shopping list? Everything on it goes, including things you added by hand. Rebuild from weekly plan brings the recipe items back."
          confirmLabel="Clear list"
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            setConfirmClear(false);
            onClearAll();
          }}
        />
      )}

      {editingLine && (
        <EditLineModal
          line={editingLine}
          onSave={async (edit, scope) => {
            const error = await onEditLine(editingLine, edit, scope);
            if (!error) setEditingLine(null);
            return error;
          }}
          onClose={() => setEditingLine(null)}
        />
      )}

      {showRegulars && (
        <RegularsModal
          regulars={regulars}
          library={library}
          missingCount={missingRegulars}
          onAdd={onAddRegular}
          onRemove={onRemoveRegular}
          onAddToList={() => {
            onAddRegularsToList();
            setShowRegulars(false);
          }}
          onClose={() => setShowRegulars(false)}
        />
      )}
    </div>
  );
}

function MenuItem({
  icon,
  label,
  onClick,
  danger = false,
  disabled = false,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-left text-sm font-medium hover:bg-black/[0.04] disabled:opacity-40 ${
        danger ? "text-orange-700" : "text-stone-800"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function RegularsModal({
  regulars,
  library,
  missingCount,
  onAdd,
  onRemove,
  onAddToList,
  onClose,
}: {
  regulars: ShoppingRegular[];
  library: LibraryIngredient[];
  missingCount: number;
  onAdd: (name: string) => void;
  onRemove: (id: string) => void;
  onAddToList: () => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!regulars.some((r) => r.name.trim().toLowerCase() === trimmed.toLowerCase())) onAdd(trimmed);
    setName("");
  }
  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-amber-50 w-full sm:max-w-md max-h-[85vh] rounded-t-2xl sm:rounded-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between px-5 pt-5 pb-2">
          <div>
            <h2 className="font-display text-xl text-stone-900">Weekly regulars</h2>
            <p className="text-xs text-stone-500 mt-0.5">Added to the list every time you start a new week.</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-full text-stone-500 hover:bg-stone-200">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={submit} className="flex gap-2 px-5 py-3">
          <input
            autoFocus
            list="regulars-library"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Eggs, Bananas, Milk"
            className="flex-1 px-3.5 py-2.5 rounded-lg border border-stone-200 bg-white text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
          />
          <datalist id="regulars-library">
            {library.map((l) => (
              <option key={l.id} value={l.name} />
            ))}
          </datalist>
          <button
            type="submit"
            disabled={!name.trim()}
            className="px-4 rounded-lg bg-[#0f4a35] text-white text-sm font-semibold disabled:opacity-40"
          >
            Add
          </button>
        </form>
        <div className="overflow-y-auto px-5 pb-3 space-y-1.5">
          {regulars.length === 0 && <p className="text-sm text-stone-400 py-3 text-center">No regulars yet.</p>}
          {regulars.map((r) => (
            <div key={r.id} className="flex items-center gap-2 bg-white border border-stone-200 rounded-xl pl-3 pr-1.5 py-1.5">
              <Repeat size={13} className="text-stone-400 flex-shrink-0" />
              <p className="flex-1 min-w-0 text-sm text-stone-800 truncate">{r.name}</p>
              <button
                onClick={() => onRemove(r.id)}
                title="Remove"
                className="w-7 h-7 flex items-center justify-center rounded-full text-stone-400 hover:bg-stone-100 hover:text-stone-700"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
        <div className="px-5 pb-5 pt-2">
          <button
            onClick={onAddToList}
            disabled={missingCount === 0}
            className="w-full py-2.5 rounded-xl border border-dashed border-stone-300 text-sm text-emerald-800 font-medium hover:bg-emerald-50 disabled:opacity-40"
          >
            {missingCount === 0 ? "All regulars are on the list" : `Add ${missingCount} to this week's list now`}
          </button>
        </div>
      </div>
    </div>
  );
}

export type LineEdit = {
  name: string;
  section: string | null;
  buyLabel: string | null;
  buySize: number | null;
  buySizeUnit: string | null;
};

function EditLineModal({
  line,
  onSave,
  onClose,
}: {
  line: ShoppingLine;
  onSave: (edit: LineEdit, scope: "list" | "library") => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState(line.name);
  const [section, setSection] = useState(line.section === "Other" ? "" : line.section);
  const [buyLabel, setBuyLabel] = useState(line.buy?.buyLabel ?? "");
  const [buySize, setBuySize] = useState(line.buy ? String(line.buy.buySize) : "");
  const [buySizeUnit, setBuySizeUnit] = useState(line.buy?.buySizeUnit ?? line.amounts[0]?.unit ?? "count");
  const [saving, setSaving] = useState<"list" | "library" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const size = parseFloat(buySize);
  const edit: LineEdit = {
    name: name.trim(),
    section: section || null,
    buyLabel: buyLabel.trim() || null,
    buySize: Number.isFinite(size) && size > 0 ? size : null,
    buySizeUnit: buySizeUnit || null,
  };
  const preview =
    edit.buyLabel && edit.buySize && edit.buySizeUnit
      ? buyAmountFor(line.amounts, { buyLabel: edit.buyLabel, buySize: edit.buySize, buySizeUnit: edit.buySizeUnit })
      : "";
  const recipeAmount = line.amounts.map((a) => `${Math.round(a.quantity * 100) / 100} ${a.unit}`).join(" + ");

  async function save(scope: "list" | "library") {
    if (!edit.name || saving) return;
    setSaving(scope);
    setError(null);
    const message = await onSave(edit, scope);
    setSaving(null);
    if (message) setError(message);
  }

  const input = "px-3 py-2.5 rounded-lg border border-stone-200 bg-white text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700";

  return (
    <div className="fixed inset-0 z-50 bg-stone-900/40 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div
        className="bg-amber-50 w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="font-display text-xl text-stone-900">Edit item</h2>
          <button onClick={onClose} className="w-8 h-8 flex items-center justify-center rounded-full text-stone-500 hover:bg-stone-200">
            <X size={16} />
          </button>
        </div>

        <label className="block text-xs font-medium text-stone-500 uppercase tracking-wide mb-1">Name</label>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} className={`w-full mb-4 ${input}`} />

        <label className="block text-xs font-medium text-stone-500 uppercase tracking-wide mb-1">Section</label>
        <select value={section} onChange={(e) => setSection(e.target.value)} className={`w-full mb-4 ${input}`}>
          <option value="">Other</option>
          {SHOPPING_SECTIONS.filter((s) => s !== "Other").map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <label className="block text-xs font-medium text-stone-500 uppercase tracking-wide mb-1">One purchase holds</label>
        <div className="flex items-center gap-2 text-sm text-stone-500">
          <span>1</span>
          <input value={buyLabel} onChange={(e) => setBuyLabel(e.target.value)} placeholder="box" className={`w-20 ${input}`} />
          <span>=</span>
          <input
            value={buySize}
            onChange={(e) => setBuySize(e.target.value)}
            inputMode="decimal"
            placeholder="3"
            className={`w-16 ${input}`}
          />
          <select value={buySizeUnit} onChange={(e) => setBuySizeUnit(e.target.value)} className={input}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </div>
        {(recipeAmount || preview) && (
          <p className="text-xs text-stone-500 mt-2">
            {recipeAmount && <>Recipes need {recipeAmount}</>}
            {recipeAmount && preview && " → "}
            {preview && <span className="font-semibold text-[#0f4a35]">buy {preview}</span>}
          </p>
        )}

        {error && <p className="text-sm text-orange-700 mt-3">{error}</p>}

        <p className="text-xs font-medium text-stone-500 uppercase tracking-wide mt-5 mb-2">Save for</p>
        <div className="grid grid-cols-2 gap-2">
          <button
            onClick={() => save("list")}
            disabled={!edit.name || !!saving}
            className="py-2.5 rounded-xl border border-stone-300 bg-white text-sm font-semibold text-stone-800 disabled:opacity-40"
          >
            {saving === "list" ? "Saving…" : "Just this list"}
          </button>
          <button
            onClick={() => save("library")}
            disabled={!edit.name || !!saving}
            className="py-2.5 rounded-xl bg-[#0f4a35] text-sm font-semibold text-white disabled:opacity-40"
          >
            {saving === "library" ? "Saving…" : "Ingredient library"}
          </button>
        </div>
        <p className="text-[11px] text-stone-400 mt-2 leading-snug">
          {line.libraryId
            ? "Ingredient library updates this ingredient everywhere: future lists, and its name in every recipe that uses it."
            : "Ingredient library adds it to your library, so future lists sort and size it the same way."}{" "}
          Just this list changes only this week&apos;s item.
        </p>
      </div>
    </div>
  );
}
