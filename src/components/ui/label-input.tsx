"use client";

import { useState } from "react";
import { X } from "lucide-react";

/** Ô nhập nhiều nhãn: Enter hoặc dấu phẩy để thêm, Backspace để bỏ nhãn cuối */
export function LabelInput({ id, value, onChange, suggestions }: { id: string; value: string[]; onChange: (v: string[]) => void; suggestions: string[] }) {
  const [text, setText] = useState("");
  const has = (name: string) => value.some((v) => v.toLowerCase() === name.toLowerCase());

  function add(raw: string) {
    const name = raw.trim().replace(/^#+/, "").trim();
    if (name && !has(name) && value.length < 10) onChange([...value, name.slice(0, 40)]);
    setText("");
  }

  return (
    <div>
      <div className="form-input flex flex-wrap items-center gap-1.5 h-auto min-h-10 py-1.5">
        {value.map((name) => (
          <span key={name} className="inline-flex items-center gap-1 rounded-md bg-primary/10 text-primary px-2 py-0.5 text-xs font-semibold">
            #{name}
            <button type="button" aria-label={`Bỏ nhãn ${name}`} onClick={() => onChange(value.filter((v) => v !== name))} className="cursor-pointer">
              <X size={12} />
            </button>
          </span>
        ))}
        <input
          id={id}
          value={text}
          onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && text.trim()) {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text) onChange(value.slice(0, -1));
          }}
          onBlur={() => add(text)}
          placeholder={value.length ? "" : "VD: DuLichDaLat, CongTac"}
          className="flex-1 min-w-32 bg-transparent outline-none text-sm"
        />
      </div>
      {suggestions.some((s) => !has(s)) && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {suggestions.filter((s) => !has(s)).slice(0, 12).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => add(s)}
              className="text-xs px-2 py-1 rounded-lg border border-border bg-card hover:bg-muted/70 cursor-pointer"
            >
              #{s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
