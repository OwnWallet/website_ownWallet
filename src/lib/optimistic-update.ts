/**
 * Cập nhật "đọc – tính – ghi" an toàn khi có request đồng thời (VD bấm 2 lần "Nạp", "Trả nợ").
 *
 * Cách làm (khóa lạc quan, chỉ dùng ORM): đọc dòng hiện tại → tính giá trị mới →
 * UPDATE ... WHERE <khóa> AND <cột> = <giá trị vừa đọc>. Nếu request khác đã đổi cột đó
 * (Postgres READ COMMITTED đánh giá lại WHERE sau khi chờ khóa dòng) thì không dòng nào khớp
 * → đọc lại và tính lại. Nhờ vậy không bao giờ ghi đè mất phần cộng của request kia.
 *
 * QUAN TRỌNG (Prisma 8 rc.8): KHÔNG dùng `.update()` / `.delete()` để so sánh điều kiện. Hai hàm đó chạy
 * SELECT lấy id trước rồi mới UPDATE ... WHERE id = $1, nên điều kiện không còn được kiểm tra lúc ghi.
 * Chỉ `.updateAndCount()` / `.updateAll()` mới biên dịch thành 1 câu UPDATE ... WHERE <mọi điều kiện>.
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
    updateAndCount(data: Record<string, unknown>): PromiseLike<number>;
  };
}

/**
 * @param guardFields cột (hoặc các cột) dùng để phát hiện xung đột — phải gồm MỌI cột mà compute() đọc để tính
 * @param compute nhận dòng hiện tại, trả về dữ liệu cần ghi; ném ActionError để hủy với thông báo
 * @returns dòng TRƯỚC khi cập nhật và dữ liệu đã ghi, hoặc null nếu không tìm thấy dòng
 */
export async function updateWithRetry<Row extends Record<string, unknown>, Patch extends Record<string, unknown>>(
  model: OrmModelLike<Row>,
  where: Record<string, unknown>,
  guardFields: (keyof Row & string) | readonly (keyof Row & string)[],
  compute: (current: Row) => Patch,
  maxAttempts = 5
): Promise<{ before: Row; patch: Patch } | null> {
  const fields = typeof guardFields === "string" ? [guardFields] : guardFields;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const current = await model.where(where).first();
    if (!current) return null;
    const patch = compute(current);
    const guard = Object.fromEntries(fields.map((f) => [f, current[f]]));
    const count = await model.where({ ...where, ...guard }).updateAndCount(patch);
    if (count > 0) return { before: current, patch };
  }
  throw new ConcurrentUpdateError();
}

/**
 * Khóa một dòng của người dùng rồi đọc lại dữ liệu mới nhất — BẮT BUỘC gọi bên trong db.transaction.
 *
 * Câu UPDATE không đổi giá trị vẫn giữ khóa dòng tới khi transaction kết thúc (tương đương
 * SELECT ... FOR NO KEY UPDATE), nên các request khác cùng đi qua hàm này phải xếp hàng.
 * Dùng khi cần đọc – kiểm tra – ghi trên nhiều bảng (tách nợ, bán đầu tư, trả góp...).
 * @returns dòng mới nhất, hoặc null nếu không tồn tại / không thuộc người dùng
 */
export async function lockOwnedRow<Row = any>(model: OrmModelLike<Row>, id: string, userId: string): Promise<Row | null> {
  const count = await model.where({ id, userId }).updateAndCount({ userId });
  return count > 0 ? model.where({ id, userId }).first() : null;
}

/**
 * Xếp hàng các thao tác ảnh hưởng nhiều dòng của cùng một người dùng (ví mặc định, import, đồng bộ nợ).
 * Gọi ở ĐẦU transaction, trước mọi khóa dòng khác, để không bị khóa chéo.
 */
export async function lockUser(tx: any, userId: string): Promise<void> {
  const count = await tx.orm.public.User.where({ id: userId }).updateAndCount({ id: userId });
  if (count === 0) throw new ActionError("Không tìm thấy người dùng");
}

/** Lỗi hiển thị cho người dùng: giữ thông điệp nghiệp vụ, giấu chi tiết nội bộ của Postgres / Prisma (chỉ ghi log). */
export function safeErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ActionError) return err.message;
  console.error(`[action] ${fallback}:`, err);
  return fallback;
}

/** Trả thông điệp lỗi nghiệp vụ nếu là ActionError, ngược lại ném tiếp */
export function actionErrorMessage(err: unknown): string {
  if (err instanceof ActionError) return err.message;
  throw err;
}
