"use client";

/** Khoản ghi lúc mất mạng. public/offline.html dùng cùng khóa và cùng định dạng. */
export interface OfflineItem {
  id: string;
  text: string;
  at: string;
}
const KEY = "ow_offline_queue";

export function readOfflineQueue(): OfflineItem[] {
  try {
    const items = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(items) ? items.filter((i) => typeof i?.id === "string" && typeof i?.text === "string" && typeof i?.at === "string") : [];
  } catch {
    return [];
  }
}

export function addOfflineItem(text: string) {
  localStorage.setItem(KEY, JSON.stringify([...readOfflineQueue(), { id: crypto.randomUUID(), text, at: new Date().toISOString() }]));
}

/** Đọc lại trước khi ghi: người dùng có thể vừa thêm khoản mới trong lúc đồng bộ */
export function removeOfflineItems(ids: string[]) {
  localStorage.setItem(KEY, JSON.stringify(readOfflineQueue().filter((i) => !ids.includes(i.id))));
}
