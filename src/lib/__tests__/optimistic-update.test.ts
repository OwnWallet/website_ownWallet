import test from "node:test";
import assert from "node:assert/strict";
import { updateWithRetry, ActionError, ConcurrentUpdateError, type OrmModelLike } from "../optimistic-update";
import { addMoney } from "../money";

type Row = { id: string; savedAmount: string };

/** Model giả lập: dòng lưu trong bộ nhớ, update có điều kiện như SQL; có thể chen 1 "request khác" giữa đọc và ghi */
function fakeModel(initial: Row, interleave?: () => void) {
  const state = { row: { ...initial }, updates: 0 };
  let interleaved = false;
  const model: OrmModelLike<Row> = {
    where(filter) {
      const matches = () => Object.entries(filter).every(([k, v]) => (state.row as any)[k] === v);
      return {
        async first() {
          return matches() ? { ...state.row } : null;
        },
        async updateAndCount(data) {
          if (interleave && !interleaved) {
            interleaved = true;
            interleave();
          }
          if (!matches()) return 0;
          state.row = { ...state.row, ...(data as Partial<Row>) };
          state.updates++;
          return 1;
        },
      };
    },
  };
  return { model, state };
}

test("updateWithRetry", async (t) => {
  await t.test("applies the change", async () => {
    const { model, state } = fakeModel({ id: "g", savedAmount: "100" });
    const res = await updateWithRetry(model, { id: "g" }, "savedAmount", (r) => ({ savedAmount: String(addMoney(r.savedAmount, 50)) }));
    assert.equal(state.row.savedAmount, "150");
    assert.equal(res?.before.savedAmount, "100");
  });

  await t.test("does not lose a concurrent increment (re-reads and retries)", async () => {
    const holder: { state?: { row: Row } } = {};
    const { model, state } = fakeModel({ id: "g", savedAmount: "100" }, () => {
      // Request khác cộng 30 ngay giữa lúc ta đọc và ghi
      holder.state!.row.savedAmount = String(addMoney(holder.state!.row.savedAmount, 30));
    });
    holder.state = state;
    await updateWithRetry(model, { id: "g" }, "savedAmount", (r) => ({ savedAmount: String(addMoney(r.savedAmount, 50)) }));
    assert.equal(state.row.savedAmount, "180"); // 100 + 30 + 50, không phải 150
    assert.equal(state.updates, 1);
  });

  await t.test("guards every listed field", async () => {
    const filters: Record<string, unknown>[] = [];
    const row = { id: "d", amount: "100", paidAmount: "30" };
    const model: OrmModelLike<typeof row> = {
      where: (f) => {
        filters.push(f);
        return { first: async () => row, updateAndCount: async () => 1 };
      },
    };
    await updateWithRetry(model, { id: "d" }, ["amount", "paidAmount"], () => ({ paidAmount: "40" }));
    assert.deepEqual(filters[1], { id: "d", amount: "100", paidAmount: "30" });
  });

  await t.test("returns null when the row does not exist", async () => {
    const { model } = fakeModel({ id: "g", savedAmount: "1" });
    assert.equal(await updateWithRetry(model, { id: "x" }, "savedAmount", () => ({})), null);
  });

  await t.test("propagates business errors from compute", async () => {
    const { model, state } = fakeModel({ id: "g", savedAmount: "1" });
    await assert.rejects(
      updateWithRetry(model, { id: "g" }, "savedAmount", () => {
        throw new ActionError("Đã trả đủ");
      }),
      /Đã trả đủ/
    );
    assert.equal(state.updates, 0);
  });

  await t.test("gives up after max attempts under constant contention", async () => {
    let n = 0;
    const model: OrmModelLike<Row> = {
      where: () => ({
        first: async () => ({ id: "g", savedAmount: String(n++) }),
        updateAndCount: async () => 0,
      }),
    };
    await assert.rejects(updateWithRetry(model, { id: "g" }, "savedAmount", () => ({ savedAmount: "1" }), 3), ConcurrentUpdateError);
  });
});
