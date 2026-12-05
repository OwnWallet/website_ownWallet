/**
 * Cập nhật "đọc – tính – ghi" an toàn khi có request đồng thời (VD bấm 2 lần "Nạp", "Trả nợ").
 *
 * Cách làm (khóa lạc quan, chỉ dùng ORM): đọc dòng hiện tại → tính giá trị mới →
 * UPDATE ... WHERE <khóa> AND <cột> = <giá trị vừa đọc>. Nếu request khác đã đổi cột đó
 * (Postgres READ COMMITTED đánh giá lại WHERE sau khi chờ khóa dòng) thì không dòng nào khớp
 * → đọc lại và tính lại. Nhờ vậy không bao giờ ghi đè mất phần cộng của request kia.
 */

/** Lỗi nghiệp vụ có thông điệp hiển thị cho người dùng (ném trong transaction để rollback) */
export class ActionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionError";
  }
}

export class ConcurrentUpdateError extends ActionError {
  constructor() {
    super("Dữ liệu vừa được cập nhật ở nơi khác. Vui lòng thử lại.");
    this.name = "ConcurrentUpdateError";
  }
}

/** Tối thiểu cần có của một ORM collection (`tx.orm.public.<Model>`) */
export interface OrmModelLike<Row> {
  where(filter: Record<string, unknown>): {
    first(): PromiseLike<Row | null>;
    update(data: Record<string, unknown>): PromiseLike<Row | null>;
  };
}

/**
 * @param guardField cột dùng để phát hiện xung đột (thường chính là cột tiền được cộng/trừ)
 * @param compute nhận dòng hiện tại, trả về dữ liệu cần ghi; ném ActionError để hủy với thông báo
 * @returns dòng TRƯỚC khi cập nhật và dữ liệu đã ghi, hoặc null nếu không tìm thấy dòng
 */
export async function updateWithRetry<Row extends Record<string, unknown>, Patch extends Record<string, unknown>>(
  model: OrmModelLike<Row>,
  where: Record<string, unknown>,
  guardField: keyof Row & string,
  compute: (current: Row) => Patch,
  maxAttempts = 5
): Promise<{ before: Row; patch: Patch } | null> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const current = await model.where(where).first();
    if (!current) return null;
    const patch = compute(current);
    const updated = await model.where({ ...where, [guardField]: current[guardField] }).update(patch);
    if (updated) return { before: current, patch };
  }
  throw new ConcurrentUpdateError();
}

/** Trả thông điệp lỗi nghiệp vụ nếu là ActionError, ngược lại ném tiếp */
export function actionErrorMessage(err: unknown): string {
  if (err instanceof ActionError) return err.message;
  throw err;
}
