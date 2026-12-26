import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decodeEvidenceDataUrl, isS3Ref, ownedS3Key, signEvidenceUrl, storeEvidence, storeEvidenceBatch } from "../evidence-storage";
import { evidenceViewPath } from "../evidence";
import { TransactionSchema } from "../../schemas/transaction";
import { ImportEvidenceUrlSchema } from "../../schemas/ai-import";

const PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).toString("base64")}`;
const S3_VARS = ["S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const;

async function withEnv(vars: Record<string, string | undefined>, fn: () => Promise<void>) {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  const set = (o: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  set(vars);
  try {
    await fn();
  } finally {
    set(old);
  }
}

describe("ảnh chứng từ trên S3", () => {
  it("chỉ nhận khóa thuộc đúng người dùng", () => {
    assert.equal(ownedS3Key("s3:receipts/u1/a.png", "u1"), "receipts/u1/a.png");
    assert.equal(ownedS3Key("s3:receipts/u2/a.png", "u1"), null);
    assert.equal(ownedS3Key("s3:receipts/u1/../u2/a.png", "u2"), null);
    assert.equal(ownedS3Key("s3:receipts/u1/x/a.png", "u1"), null);
    assert.equal(ownedS3Key("s3:u1", "u1"), null);
    assert.equal(ownedS3Key("data:image/png;base64,AA", "u1"), null);
    assert.equal(ownedS3Key(null, "u1"), null);
    assert.equal(ownedS3Key("s3:receipts//a.png", ""), null);
  });

  it("client không gửi được khóa S3 hay đường dẫn xem ảnh", () => {
    const base = { amount: 1, type: "EXPENSE", categoryId: "c", recordedAt: new Date().toISOString() };
    for (const evidenceUrl of ["s3:receipts/u2/a.png", evidenceViewPath("t1"), "https://x.test/a.png"]) {
      assert.equal(TransactionSchema.safeParse({ ...base, evidenceUrl }).success, false, evidenceUrl);
      assert.equal(ImportEvidenceUrlSchema.safeParse(evidenceUrl).success, false, evidenceUrl);
    }
  });

  it("nhận diện ảnh theo nội dung", () => {
    assert.equal(decodeEvidenceDataUrl(PNG)?.mime, "image/png");
    assert.equal(decodeEvidenceDataUrl("data:image/png;base64,PHN2Zy8+PHN2Zy8+"), null);
  });

  it("chưa cấu hình S3 thì giữ ảnh trong DB", () =>
    withEnv(Object.fromEntries(S3_VARS.map((k) => [k, undefined])), async () => {
      assert.equal(await storeEvidence("u1", PNG), PNG);
      assert.equal(await storeEvidence("u1", null), null);
      assert.deepEqual(await storeEvidenceBatch("u1", [null, PNG, undefined]), [null, PNG, null]);
      await assert.rejects(() => storeEvidence("u1", "data:image/svg+xml;base64,AAAA"));
    }));

  it("link tạm có hạn và không lộ khóa bí mật", () =>
    withEnv(
      { S3_BUCKET: "b", S3_REGION: "ap-southeast-1", S3_ACCESS_KEY_ID: "AKIDTEST", S3_SECRET_ACCESS_KEY: "sekret", S3_PRESIGNED_URL_TTL_SECONDS: "999999", S3_ENDPOINT: undefined },
      async () => {
        const url = new URL(await signEvidenceUrl("receipts/u1/a.png", { download: true }));
        assert.equal(url.searchParams.get("X-Amz-Expires"), "3600");
        assert.match(url.searchParams.get("response-content-disposition") ?? "", /^attachment/);
        assert.ok(!url.href.includes("sekret"));
        assert.ok(isS3Ref("s3:x"));
      }
    ));
});
