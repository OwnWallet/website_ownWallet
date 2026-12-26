import assert from "node:assert/strict";
import { test } from "node:test";
import { usesSharedFilters, withSharedFilters } from "../navigation";
import { DEFAULT_SIDEBAR_WIDTH, parseShellPrefs } from "../shell-prefs";

const reader = (o: Record<string, string>) => (name: string) => o[name];

test("parseShellPrefs: chưa có cookie → mặc định", () => {
  assert.deepEqual(parseShellPrefs(reader({})), {
    isCollapsed: false,
    layoutWidth: "adaptive",
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    hasCookie: false,
  });
});

test("parseShellPrefs: đọc giá trị hợp lệ, bỏ giá trị sai", () => {
  const ok = parseShellPrefs(reader({ ownwallet_sidebar_collapsed: "true", ownwallet_layout_width: "full", ownwallet_sidebar_width: "300" }));
  assert.deepEqual(ok, { isCollapsed: true, layoutWidth: "full", sidebarWidth: 300, hasCookie: true });
  const bad = parseShellPrefs(reader({ ownwallet_layout_width: "x;}", ownwallet_sidebar_width: "9999" }));
  assert.equal(bad.layoutWidth, "adaptive");
  assert.equal(bad.sidebarWidth, DEFAULT_SIDEBAR_WIDTH);
});

test("withSharedFilters: chỉ giữ tháng / năm / ví, không kéo ?tab= sang trang khác", () => {
  const params = new URLSearchParams("tab=costs&month=3&year=2026&q=x");
  assert.equal(withSharedFilters("/budget", params), "/budget?month=3&year=2026");
  assert.equal(withSharedFilters("/income?tab=income", params), "/income?tab=income&month=3&year=2026");
  assert.equal(withSharedFilters("/goals", null), "/goals");
});

test("usesSharedFilters: chỉ các trang thực sự lọc", () => {
  assert.equal(usesSharedFilters("/transactions"), true);
  assert.equal(usesSharedFilters("/settings"), false);
  assert.equal(usesSharedFilters("/transactions/new"), false);
});
