"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { EyeOff, Keyboard, Landmark, Plus, Search, type LucideIcon } from "lucide-react";
import { ModalFrame } from "@/components/ui/modal-frame";
import { NAV_ITEMS } from "@/lib/navigation";
import { matchesQuery } from "@/lib/fuzzy";
import { cn } from "@/lib/utils";

interface Command {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  run: () => void;
}

interface Props {
  wallets: { id: string; name: string }[];
  onClose: () => void;
  onQuickAdd: () => void;
  onTogglePrivacy: () => void;
  onShowShortcuts: () => void;
}

export function CommandPalette({ wallets, onClose, onQuickAdd, onTogglePrivacy, onShowShortcuts }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const go = (href: string) => () => {
    onClose();
    router.push(href);
  };

  const commands: Command[] = [
    { id: "add", label: "Thêm giao dịch", hint: "N", icon: Plus, run: onQuickAdd },
    ...NAV_ITEMS.map((n) => ({ id: n.href, label: n.label, hint: "Trang", icon: n.icon, run: go(n.href) })),
    ...wallets.map((w) => ({ id: w.id, label: w.name, hint: "Ví", icon: Landmark, run: go(`/transactions?wallet=${w.id}`) })),
    { id: "privacy", label: "Ẩn / hiện số tiền", hint: "Shift+P", icon: EyeOff, run: onTogglePrivacy },
    { id: "keys", label: "Phím tắt", hint: "?", icon: Keyboard, run: onShowShortcuts },
  ];
  const text = query.trim();
  const results = text ? commands.filter((c) => matchesQuery(c.label, text)) : commands;
  if (text) {
    results.push({
      id: "search",
      label: `Tìm giao dịch "${text}"`,
      hint: "Mọi thời gian",
      icon: Search,
      run: go(`/transactions?month=ALL&year=ALL&wallet=ALL&q=${encodeURIComponent(text)}`),
    });
  }
  const current = Math.min(active, results.length - 1);

  return (
    <ModalFrame
      onClose={onClose}
      dismissOnBackdrop
      aria-label="Bảng lệnh"
      className="top-[12vh] translate-y-0 max-w-lg rounded-2xl border border-border bg-card shadow-2xl overflow-hidden"
    >
      <div className="flex items-center gap-2.5 px-4 border-b border-border">
        <Search size={16} className="text-muted-foreground shrink-0" aria-hidden="true" />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="command-list"
          aria-activedescendant={results[current] ? `command-${results[current].id}` : undefined}
          aria-label="Tìm trang, ví hoặc giao dịch"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((current + step + results.length) % results.length);
            } else if (e.key === "Enter") {
              e.preventDefault();
              results[current]?.run();
            }
          }}
          placeholder="Tìm trang, ví hoặc giao dịch"
          className="w-full py-3.5 text-sm bg-transparent outline-none text-foreground placeholder:text-muted-foreground"
        />
      </div>
      <ul id="command-list" role="listbox" aria-label="Kết quả" className="max-h-[50vh] overflow-y-auto p-1.5">
        {results.map((c, i) => (
          <li
            key={c.id}
            id={`command-${c.id}`}
            role="option"
            aria-selected={i === current}
            ref={(el) => {
              if (i === current) el?.scrollIntoView({ block: "nearest" });
            }}
            onMouseMove={() => i !== active && setActive(i)}
            onClick={c.run}
            className={cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm cursor-pointer",
              i === current ? "bg-primary text-primary-foreground" : "text-foreground"
            )}
          >
            <c.icon size={16} aria-hidden="true" className="shrink-0" />
            <span className="min-w-0 truncate flex-1">{c.label}</span>
            <span className={cn("text-[11px] shrink-0", i === current ? "text-primary-foreground/90" : "text-muted-foreground")}>{c.hint}</span>
          </li>
        ))}
      </ul>
    </ModalFrame>
  );
}
