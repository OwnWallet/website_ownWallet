"use client";

import { DEFAULT_GEMINI_MODEL, SUGGESTED_GEMINI_MODELS } from "@/lib/ai/models";
import { CategoryRulesSection } from "./CategoryRulesSection";
import { ExchangeRateSection } from "./exchange-rate-section";
import { CategoryEditDialog } from "./category-edit-dialog";
import { DataSection } from "./data-section";
import { TagsSection } from "./tags-section";
import { IntegrationsSection } from "./integrations-section";
import type { IntegrationsSnapshot } from "@/actions/integrations";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import {
  changePassword,
  updateProfile,
  createCategory,
  deleteCategory,
  updateAiApiKey,
  testAiApiKey,
} from "@/actions/settings";
import {
  ChangePasswordSchema,
  SetPasswordSchema,
  UpdateProfileSchema,
  CreateCategorySchema,
  type ChangePasswordInput,
  type UpdateProfileInput,
  type CreateCategoryInput,
} from "@/schemas/settings";
import { CATEGORY_TYPE_COLORS, CATEGORY_TYPE_LABELS, getCategoryTags } from "@/lib/constants";
import { cn } from "@/lib/utils";
import {
  User,
  KeyRound,
  FolderPlus,
  Trash2,
  Pencil,
  Check,
  AlertCircle,
  Loader2,
  Shield,
  Clock,
  Sparkles,
  Bot,
  Eye,
  EyeOff,
  ExternalLink,
  Cpu,
  Tag,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

interface Props {
  user: {
    name: string | null;
    email: string;
    timezone: string;
    createdAt: Date;
  };
  categories: {
    id: string;
    name: string;
    type: "EXPENSE" | "INCOME" | "INVEST" | "DEBT" | "SAVINGS";
    color: string;
    icon: string | null;
    isDefault: boolean;
    isHidden: boolean;
  }[];
  tags: { id: string; name: string; color: string }[];
  usdToVndRate: number;
  initialAiConfig?: {
    isConfigured: boolean;
    maskedKey: string;
    model: string;
    canManage: boolean;
  };
  initialIntegrations: IntegrationsSnapshot;
  /** Vừa đăng nhập Google (≤ 15 phút) → đặt mật khẩu không cần mật khẩu hiện tại */
  canSetPassword?: boolean;
}

export function SettingsClient({ user, categories, tags, usdToVndRate, initialAiConfig, initialIntegrations, canSetPassword = false }: Props) {
  const router = useRouter();
  // AI Config Form
  const [aiConfig, setAiConfig] = useState(
    initialAiConfig || { isConfigured: false, maskedKey: "", model: DEFAULT_GEMINI_MODEL, canManage: false }
  );
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [modelInput, setModelInput] = useState(aiConfig.model || DEFAULT_GEMINI_MODEL);
  const [showApiKey, setShowApiKey] = useState(false);
  const [isSavingAi, setIsSavingAi] = useState(false);
  const [isTestingAi, setIsTestingAi] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ success?: boolean; warning?: boolean; message?: string } | null>(null);
  const [aiSaveSuccess, setAiSaveSuccess] = useState(false);
  const [aiSaveError, setAiSaveError] = useState<string | null>(null);

  async function handleSaveAiKey(e: React.FormEvent) {
    e.preventDefault();
    if (!apiKeyInput.trim() && !aiConfig.isConfigured) {
      setAiSaveError("Vui lòng nhập API Key.");
      return;
    }
    setIsSavingAi(true);
    setAiSaveError(null);
    setAiSaveSuccess(false);
    setAiTestResult(null);

    const fd = new FormData();
    fd.append("apiKey", apiKeyInput.trim());
    fd.append("model", modelInput);

    const res = await updateAiApiKey(fd);
    setIsSavingAi(false);

    if (res?.error) {
      setAiSaveError(res.error);
    } else {
      setAiSaveSuccess(true);
      const newKey = apiKeyInput.trim();
      const masked = !newKey
        ? aiConfig.maskedKey
        : newKey.length > 12
          ? `${newKey.slice(0, 6)}••••••••${newKey.slice(-4)}`
          : "••••••••";
      setAiConfig({
        isConfigured: true,
        maskedKey: masked,
        model: modelInput,
        canManage: true,
      });
      setApiKeyInput("");
      setTimeout(() => setAiSaveSuccess(false), 3000);
    }
  }

  async function handleTestAiKey() {
    setIsTestingAi(true);
    setAiTestResult(null);
    setAiSaveError(null);

    const res = await testAiApiKey(apiKeyInput.trim() || undefined, modelInput.trim() || undefined);
    setIsTestingAi(false);

    if (res?.success) {
      setAiTestResult({ success: true, warning: Boolean((res as any).warning), message: res.message });
    } else {
      setAiTestResult({ success: false, message: res.error });
    }
  }
  // Profile Form
  const [profileSuccess, setProfileSuccess] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const {
    register: regProfile,
    handleSubmit: handleProfile,
    formState: { isSubmitting: isSubmittingProfile },
  } = useForm<UpdateProfileInput>({
    resolver: zodResolver(UpdateProfileSchema) as any,
    defaultValues: {
      name: user.name || "",
      timezone: user.timezone || "Asia/Ho_Chi_Minh",
    },
  });

  // Password Form
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordSuccess, setPasswordSuccess] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const {
    register: regPass,
    handleSubmit: handlePass,
    reset: resetPass,
    formState: { errors: passErrors, isSubmitting: isSubmittingPass },
  } = useForm<ChangePasswordInput>({
    resolver: zodResolver(canSetPassword ? SetPasswordSchema : ChangePasswordSchema) as any,
  });

  // Category Form
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categorySuccess, setCategorySuccess] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<{ id: string; name: string } | null>(null);
  const [editCat, setEditCat] = useState<Props["categories"][number] | null>(null);
  const [expandedCatId, setExpandedCatId] = useState<string | null>(null);

  const {
    register: regCat,
    handleSubmit: handleCat,
    reset: resetCat,
    setValue: setCatValue,
    control: catControl,
    formState: { errors: catErrors, isSubmitting: isSubmittingCat },
  } = useForm<CreateCategoryInput>({
    resolver: zodResolver(CreateCategorySchema) as any,
    defaultValues: {
      name: "",
      type: "EXPENSE",
      color: "#ea580c",
      icon: "🍜",
    },
  });

  const watchedCatColor = useWatch({ control: catControl, name: "color" });
  const selectedCatColor = watchedCatColor || "#ea580c";
  const PRESET_COLORS = [
    "#ea580c", "#059669", "#2563eb", "#d97706", "#7c3aed",
    "#e11d48", "#0891b2", "#4f46e5", "#0d9488", "#475569"
  ];

  async function onUpdateProfile(data: UpdateProfileInput) {
    setProfileError(null);
    setProfileSuccess(false);
    const fd = new FormData();
    fd.append("name", data.name);
    fd.append("timezone", data.timezone);

    const res = await updateProfile(fd);
    if (res?.error) {
      setProfileError("Không thể cập nhật thông tin.");
    } else {
      setProfileSuccess(true);
      setTimeout(() => setProfileSuccess(false), 3000);
    }
  }

  async function onChangePassword(data: ChangePasswordInput) {
    setPasswordError(null);
    setPasswordSuccess(false);
    const fd = new FormData();
    fd.append("oldPassword", data.oldPassword ?? "");
    fd.append("newPassword", data.newPassword);
    fd.append("confirmPassword", data.confirmPassword);

    const res = await changePassword(fd);
    if (res?.error) {
      const message = typeof res.error === "string" ? res.error : Object.values(res.error).flat()[0];
      setPasswordError(message || "Đổi mật khẩu thất bại. Vui lòng kiểm tra lại.");
    } else if ("needsLogin" in res && res.needsLogin) {
      router.push("/login");
    } else {
      setPasswordSuccess(true);
      resetPass();
      setTimeout(() => {
        setPasswordSuccess(false);
        setPasswordOpen(false);
      }, 2000);
    }
  }

  async function onCreateCategory(data: CreateCategoryInput) {
    setCategoryError(null);
    setCategorySuccess(false);
    const fd = new FormData();
    fd.append("name", data.name);
    fd.append("type", data.type);
    fd.append("color", data.color);
    fd.append("icon", data.icon);

    const res = await createCategory(fd);
    if (res?.error) {
      if (typeof res.error === "object" && "name" in res.error) {
        setCategoryError((res.error as any).name[0]);
      } else {
        setCategoryError("Không thể tạo danh mục");
      }
    } else {
      setCategorySuccess(true);
      resetCat();
      setTimeout(() => {
        setCategorySuccess(false);
        setCategoryOpen(false);
      }, 1500);
    }
  }

  function handleDeleteCategory(id: string, name: string) {
    setDeleteCatTarget({ id, name });
  }

  // Group categories by type
  const groupedCategories = categories.reduce((acc, cat) => {
    if (!acc[cat.type]) acc[cat.type] = [];
    acc[cat.type].push(cat);
    return acc;
  }, {} as Record<string, typeof categories>);

  return (
    <div className="space-y-8 animate-fade-in max-w-4xl">
      {/* ── 1. User Profile ── */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <User size={18} className="text-primary" />
          <h2 className="text-lg font-bold">Thông tin cá nhân</h2>
        </div>

        <div className="card space-y-4">
          <form onSubmit={handleProfile(onUpdateProfile)} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="settings-field" className="block text-xs font-medium text-muted mb-1.5">Email đăng nhập</label>
                <input
                  id="settings-field"
                  type="email"
                  disabled
                  value={user.email}
                  className="w-full bg-background border border-border-strong rounded-lg px-3 py-2 text-sm text-muted opacity-80 cursor-not-allowed"
                />
              </div>

              <div>
                <label htmlFor="settings-field-2" className="block text-xs font-medium text-muted mb-1.5">Tên hiển thị</label>
                <input
                  id="settings-field-2"
                  {...regProfile("name")}
                  type="text"
                  placeholder="Tên của bạn..."
                  className="w-full bg-elevated border border-border-strong rounded-lg px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                />
              </div>

              <div>
                <label htmlFor="settings-field-3" className="block text-xs font-medium text-muted mb-1.5">
                  <Clock size={12} className="inline mr-1" />
                  Múi giờ
                </label>
                <select
                  id="settings-field-3"
                  {...regProfile("timezone")}
                  className="w-full bg-elevated border border-border-strong rounded-lg px-3 py-2 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                >
                  <option value="Asia/Ho_Chi_Minh">Asia/Ho_Chi_Minh (GMT+7)</option>
                  <option value="UTC">UTC (GMT+0)</option>
                  <option value="Asia/Bangkok">Asia/Bangkok (GMT+7)</option>
                  <option value="Asia/Tokyo">Asia/Tokyo (GMT+9)</option>
                  <option value="America/New_York">America/New_York (EST)</option>
                </select>
              </div>
            </div>

            {profileError && (
              <p className="text-xs text-danger flex items-center gap-1">
                <AlertCircle size={14} /> {profileError}
              </p>
            )}

            {profileSuccess && (
              <p className="text-xs text-income flex items-center gap-1">
                <Check size={14} /> Đã lưu thông tin thành công!
              </p>
            )}

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSubmittingProfile}
                className="btn-primary py-2 px-5 text-xs flex items-center gap-1.5 cursor-pointer"
              >
                {isSubmittingProfile && <Loader2 size={14} className="animate-spin" />}
                Lưu thông tin
              </button>
            </div>
          </form>
        </div>
      </section>

      {/* ── 2. Security & Password ── */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound size={18} className="text-primary" />
          <h2 className="text-lg font-bold">Bảo mật & Mật khẩu</h2>
        </div>

        <div className="card space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2.5">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground">Đổi mật khẩu tài khoản</p>
              <p className="text-xs text-muted mt-0.5">
                {canSetPassword
                  ? "Bạn vừa đăng nhập bằng Google nên có thể đặt mật khẩu mới mà không cần mật khẩu hiện tại."
                  : "Đăng nhập bằng Google và chưa có mật khẩu? Hãy đăng xuất, đăng nhập lại bằng Google rồi đặt mật khẩu trong vòng 15 phút."}
              </p>
              <p className="text-xs text-muted mt-0.5">Đổi mật khẩu sẽ đăng xuất mọi thiết bị khác.</p>
            </div>
            <button
              onClick={() => setPasswordOpen(!passwordOpen)}
              className="btn-secondary py-1.5 px-4 text-xs font-semibold cursor-pointer shrink-0"
            >
              {passwordOpen ? "Đóng form" : "Đổi mật khẩu"}
            </button>
          </div>

          {passwordOpen && (
            <form
              onSubmit={handlePass(onChangePassword)}
              className="pt-4 border-t border-border-strong space-y-3 animate-fade-in"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {!canSetPassword && <div>
                  <label htmlFor="settings-field-4" className="block text-xs text-muted mb-1">Mật khẩu hiện tại *</label>
                  <input
                    id="settings-field-4"
                    {...regPass("oldPassword")}
                    type="password"
                    placeholder="••••••••"
                    className="w-full bg-elevated border border-border-strong rounded-lg px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                  />
                  {passErrors.oldPassword && (
                    <p className="text-[11px] text-danger mt-1">{passErrors.oldPassword.message}</p>
                  )}
                </div>}

                <div>
                  <label htmlFor="settings-field-5" className="block text-xs text-muted mb-1">Mật khẩu mới *</label>
                  <input
                    id="settings-field-5"
                    {...regPass("newPassword")}
                    type="password"
                    placeholder="Tối thiểu 8 ký tự"
                    className="w-full bg-elevated border border-border-strong rounded-lg px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                  />
                  {passErrors.newPassword && (
                    <p className="text-[11px] text-danger mt-1">{passErrors.newPassword.message}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="settings-field-6" className="block text-xs text-muted mb-1">Xác nhận mật khẩu mới *</label>
                  <input
                    id="settings-field-6"
                    {...regPass("confirmPassword")}
                    type="password"
                    placeholder="Nhập lại mật khẩu"
                    className="w-full bg-elevated border border-border-strong rounded-lg px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground"
                  />
                  {passErrors.confirmPassword && (
                    <p className="text-[11px] text-danger mt-1">{passErrors.confirmPassword.message}</p>
                  )}
                </div>
              </div>

              {passwordError && (
                <p className="text-xs text-danger flex items-center gap-1">
                  <AlertCircle size={14} /> {passwordError}
                </p>
              )}

              {passwordSuccess && (
                <p className="text-xs text-income flex items-center gap-1">
                  <Check size={14} /> Đổi mật khẩu thành công!
                </p>
              )}

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={isSubmittingPass}
                  className="btn-primary py-2 px-5 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmittingPass && <Loader2 size={14} className="animate-spin" />}
                  Cập nhật mật khẩu
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* ── 3. AI Gemini Configuration ── */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Bot size={18} className="text-orange-600" />
            <h2 className="text-lg font-bold">Cấu hình AI (Google Gemini)</h2>
          </div>
          {aiConfig.isConfigured ? (
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-1.5 min-w-0 max-w-full">
              <Check size={12} /> Đang hoạt động{aiConfig.maskedKey ? ` (${aiConfig.maskedKey})` : ""}
            </span>
          ) : (
            <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 border border-amber-200 flex items-center gap-1.5">
              <AlertCircle size={12} /> Chưa cấu hình API Key
            </span>
          )}
        </div>

        <div className="card space-y-4 p-5">
          <p className="text-xs text-muted-foreground leading-relaxed">
            API Key được sử dụng cho tính năng <strong>Import</strong> tự động trích xuất sao kê ngân hàng (PDF, Excel, hóa đơn hình ảnh) và phân loại thu chi thông minh.
          </p>

          {!aiConfig.canManage ? (
            <p className="text-xs p-3 rounded-lg bg-slate-50 border border-border/80 text-muted-foreground flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              API Key dùng chung cho toàn hệ thống và chỉ quản trị viên mới được thay đổi.
            </p>
          ) : (
          <form onSubmit={handleSaveAiKey} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {/* API Key Input */}
              <div className="sm:col-span-2">
                <label htmlFor="settings-field-7" className="block text-xs font-medium text-muted mb-1.5">
                  Gemini API Key {!aiConfig.isConfigured && <span className="text-danger">*</span>}
                </label>
                <div className="relative">
                  <input
                    id="settings-field-7"
                    type={showApiKey ? "text" : "password"}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      aiConfig.isConfigured
                        ? `Khóa hiện tại: ${aiConfig.maskedKey} (bỏ trống để giữ nguyên)`
                        : "Dán mã API Key tại đây (VD: AIzaSy... hoặc AQ.Ab...)"
                    }
                    className="w-full bg-elevated border border-border-strong rounded-lg pl-3 pr-10 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey(!showApiKey)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                    title={showApiKey ? "Ẩn khóa" : "Hiện khóa"}
                  >
                    {showApiKey ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>

              {/* Model selection */}
              <div>
                <label htmlFor="settings-field-8" className="text-xs font-medium text-muted mb-1.5 flex items-center gap-1">
                  <Cpu size={12} /> Model AI
                </label>
                <select
                  id="settings-field-8"
                  value={modelInput}
                  onChange={(e) => setModelInput(e.target.value)}
                  className="w-full bg-elevated border border-border-strong rounded-lg px-2.5 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-foreground cursor-pointer"
                >
                  {SUGGESTED_GEMINI_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                  {!SUGGESTED_GEMINI_MODELS.some((m) => m.id === modelInput) && modelInput && (
                    <option value={modelInput}>{modelInput} (đang dùng)</option>
                  )}
                </select>
              </div>
            </div>

            {/* Hint & external link */}
            <div className="text-[11px] text-muted-foreground flex flex-wrap items-center gap-1 bg-slate-50 p-2.5 rounded-lg border border-border/80">
              <span>💡 Bạn có thể tạo hoặc lấy API Key miễn phí từ Google tại:</span>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-orange-600 font-semibold hover:underline inline-flex items-center gap-0.5 ml-1"
              >
                Google AI Studio <ExternalLink size={11} />
              </a>
            </div>

            {/* Test result message */}
            {aiTestResult && (
              <div
                className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
                  aiTestResult.success && aiTestResult.warning
                    ? "bg-amber-50 text-amber-800 border border-amber-200"
                    : aiTestResult.success
                    ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                    : "bg-rose-50 text-rose-800 border border-rose-200"
                }`}
              >
                {aiTestResult.success && !aiTestResult.warning ? <Check size={14} /> : <AlertCircle size={14} />}
                <span>{aiTestResult.message}</span>
              </div>
            )}

            {/* Save error / success */}
            {aiSaveError && (
              <p className="text-xs text-danger flex items-center gap-1">
                <AlertCircle size={14} /> {aiSaveError}
              </p>
            )}
            {aiSaveSuccess && (
              <p className="text-xs text-income flex items-center gap-1">
                <Check size={14} /> Đã lưu cấu hình AI thành công!
              </p>
            )}

            {/* Buttons */}
            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={handleTestAiKey}
                disabled={isTestingAi || (!apiKeyInput.trim() && !aiConfig.isConfigured)}
                className="btn-secondary py-2 px-4 text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isTestingAi && <Loader2 size={13} className="animate-spin" />}
                <span>{isTestingAi ? "Đang kiểm tra kết nối..." : "Kiểm tra kết nối AI"}</span>
              </button>

              <button
                type="submit"
                disabled={isSavingAi}
                className="btn-primary py-2 px-5 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingAi && <Loader2 size={13} className="animate-spin" />}
                <span>{isSavingAi ? "Đang lưu..." : "Lưu cấu hình AI"}</span>
              </button>
            </div>
          </form>
          )}
        </div>
      </section>

      <ExchangeRateSection key={usdToVndRate} usdToVndRate={usdToVndRate} />

      {/* ── 3b. Quy tắc phân loại tự học (Import) ── */}
      <CategoryRulesSection />

      {/* ── 4. Categories Management ── */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <FolderPlus size={18} className="text-primary" />
            <h2 className="text-lg font-bold">Danh mục tài chính</h2>
          </div>
          <button
            onClick={() => setCategoryOpen(!categoryOpen)}
            className="btn-primary py-1.5 px-3 text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <FolderPlus size={14} />
            <span>{categoryOpen ? "Đóng" : "+ Thêm danh mục mới"}</span>
          </button>
        </div>

        {/* Add Category Form */}
        {categoryOpen && (
          <div className="card bg-white border border-slate-300 shadow-sm animate-fade-in p-5 space-y-4">
            <h3 className="text-sm font-bold text-foreground">Tạo danh mục tùy chỉnh</h3>
            <form onSubmit={handleCat(onCreateCategory)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label htmlFor="settings-field-9" className="block text-xs font-semibold text-slate-700 mb-1">Tên danh mục *</label>
                  <input
                    id="settings-field-9"
                    {...regCat("name")}
                    type="text"
                    placeholder="VD: Nuôi thú cưng, Cafe..."
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-slate-900 placeholder:text-slate-500 font-medium"
                  />
                  {catErrors.name && (
                    <p className="text-[11px] text-danger mt-1">{catErrors.name.message}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="settings-field-10" className="block text-xs font-semibold text-slate-700 mb-1">Loại danh mục *</label>
                  <select
                    id="settings-field-10"
                    {...regCat("type")}
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 text-xs outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-slate-900 font-semibold"
                  >
                    <option value="EXPENSE">Chi tiêu (EXPENSE)</option>
                    <option value="INCOME">Thu nhập (INCOME)</option>
                    <option value="INVEST">Đầu tư (INVEST)</option>
                    <option value="DEBT">Nợ (DEBT)</option>
                    <option value="SAVINGS">Tiết kiệm (SAVINGS)</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="settings-field-11" className="block text-xs font-semibold text-slate-700 mb-1">Icon / Emoji</label>
                  <input
                    id="settings-field-11"
                    {...regCat("icon")}
                    type="text"
                    placeholder="🐱"
                    className="w-full bg-white border border-slate-300 rounded-lg px-3 py-2 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 text-slate-900 text-center text-sm"
                  />
                </div>
              </div>

              {/* Curated Color Swatches & Native Picker */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Màu sắc nhận diện
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {PRESET_COLORS.map((hex) => {
                    const isSelected = selectedCatColor.toLowerCase() === hex.toLowerCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setCatValue("color", hex, { shouldValidate: true })}
                        className={cn(
                          "w-7 h-7 rounded-lg transition-transform flex items-center justify-center cursor-pointer border shadow-2xs relative",
                          isSelected
                            ? "ring-2 ring-orange-500 ring-offset-2 scale-110 z-10 border-white"
                            : "hover:scale-105 border-slate-200"
                        )}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      >
                        {isSelected && <Check size={14} className="text-white drop-shadow-sm font-bold" />}
                      </button>
                    );
                  })}
                  <div className="flex items-center gap-1.5 pl-2 border-l border-slate-200">
                    <input
                      {...regCat("color")}
                      type="color"
                      className="w-7 h-7 p-0.5 bg-white border border-slate-300 rounded-lg cursor-pointer shrink-0"
                      title="Chọn mã màu tùy biến"
                    />
                    <span className="text-[11px] font-mono font-semibold text-slate-600 uppercase">
                      {selectedCatColor}
                    </span>
                  </div>
                </div>
              </div>

              {categoryError && (
                <p className="text-xs text-danger flex items-center gap-1">
                  <AlertCircle size={14} /> {categoryError}
                </p>
              )}

              {categorySuccess && (
                <p className="text-xs text-income flex items-center gap-1">
                  <Check size={14} /> Đã thêm danh mục thành công!
                </p>
              )}

              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={isSubmittingCat}
                  className="btn-primary py-2 px-5 text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  {isSubmittingCat && <Loader2 size={14} className="animate-spin" />}
                  Lưu danh mục
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Categories List by Type */}
        <div className="card space-y-6">
          {Object.entries(groupedCategories).map(([type, cats]) => (
            <div key={type} className="space-y-3">
              <h3
                className="text-xs font-bold uppercase tracking-wider pb-1 border-b border-border inline-block"
                style={{ color: CATEGORY_TYPE_COLORS[type as keyof typeof CATEGORY_TYPE_COLORS] }}
              >
                {CATEGORY_TYPE_LABELS[type as keyof typeof CATEGORY_TYPE_LABELS]} ({cats.length})
              </h3>
              <div className="flex flex-wrap items-start gap-2.5">
                {cats.map((cat) => {
                  const tags = getCategoryTags(cat.name);
                  const isExpanded = expandedCatId === cat.id;
                  return (
                    <div
                      key={cat.id}
                      className="bg-elevated border border-border-strong rounded-xl text-xs transition-all overflow-hidden"
                    >
                      <div className="flex items-center gap-2 px-3 py-2">
                        <span className="text-base">{cat.icon || "📁"}</span>
                        <span className="font-semibold text-foreground">{cat.name}</span>
                        {cat.isHidden && <span className="text-muted-foreground">(đã ẩn)</span>}
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        {tags.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedCatId(isExpanded ? null : cat.id)}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium bg-muted/80 text-muted-foreground hover:text-foreground hover:bg-muted border border-border cursor-pointer transition-colors"
                            title="Xem các tag chi tiết"
                          >
                            <Tag size={10} className="text-primary" />
                            <span>{tags.length} tag</span>
                            {isExpanded ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setEditCat(cat)}
                          title="Sửa hoặc gộp danh mục"
                          aria-label={`Sửa hoặc gộp danh mục ${cat.name}`}
                          className="ml-auto text-muted-foreground hover:text-primary p-1 rounded transition-colors cursor-pointer"
                        >
                          <Pencil size={12} />
                        </button>
                        {!cat.isDefault && (
                          <button
                            onClick={() => handleDeleteCategory(cat.id, cat.name)}
                            title="Xóa danh mục tùy chỉnh"
                            className="text-muted-foreground hover:text-danger p-1 rounded transition-colors cursor-pointer"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>

                      {/* Expanded Tag List */}
                      {isExpanded && tags.length > 0 && (
                        <div className="px-3 pb-2.5 pt-1.5 border-t border-border/60 bg-muted/30">
                          <p className="text-[11px] text-muted-foreground mb-1.5 font-medium">Tag gợi ý chi tiết:</p>
                          <div className="flex flex-wrap gap-1">
                            {tags.map((tag) => (
                              <span
                                key={tag}
                                className="inline-flex items-center text-[11px] px-2 py-0.5 rounded-md bg-card border border-border text-foreground font-medium"
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>

      <TagsSection tags={tags} />

      <IntegrationsSection initial={initialIntegrations} />

      <DataSection />

      {/* ── 4. System Info ── */}
      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <Shield size={18} className="text-primary" />
          <h2 className="text-lg font-bold">Hệ thống OwnWallet</h2>
        </div>

        <div className="card text-xs space-y-2.5 text-slate-600 bg-white border border-slate-200">
          <div className="flex flex-wrap justify-between gap-x-2.5 gap-y-0.5 py-1 border-b border-border">
            <span>Phiên bản ứng dụng</span>
            <span className="font-semibold text-foreground">v1.2.0 (Next.js 16 + React 19)</span>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2.5 gap-y-0.5 py-1 border-b border-border">
            <span>Cơ sở dữ liệu & ORM</span>
            <span className="font-semibold text-foreground">PostgreSQL + Prisma 8 (Next)</span>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2.5 gap-y-0.5 py-1 border-b border-border">
            <span>Xác thực & Bảo mật</span>
            <span className="font-semibold text-foreground">Auth.js v5 (bcryptjs)</span>
          </div>
          <div className="flex flex-wrap justify-between gap-x-2.5 gap-y-0.5 py-1">
            <span>Chế độ giao diện</span>
            <span className="font-semibold text-primary flex items-center gap-1">
              <Sparkles size={12} /> Modern Crisp Orange Financial UI
            </span>
          </div>
        </div>
      </section>

      {editCat && <CategoryEditDialog category={editCat} categories={categories} onClose={() => setEditCat(null)} />}

      <AlertDialog open={!!deleteCatTarget} onOpenChange={(open) => !open && setDeleteCatTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-rose-600">Xác nhận xóa danh mục</AlertDialogTitle>
            <AlertDialogDescription>
              Bạn có chắc chắn muốn xóa danh mục &ldquo;{deleteCatTarget?.name}&rdquo;? Hành động này không thể hoàn tác.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setDeleteCatTarget(null)}>Hủy bỏ</AlertDialogCancel>
            <AlertDialogAction
              className="bg-rose-600 hover:bg-rose-700 text-white"
              onClick={async () => {
                if (deleteCatTarget) {
                  const res = await deleteCategory(deleteCatTarget.id);
                  if (res?.error) {
                    toast.error(res.error);
                  } else {
                    toast.success(`Đã xóa danh mục "${deleteCatTarget.name}"`);
                  }
                  setDeleteCatTarget(null);
                }
              }}
            >
              Xóa danh mục
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
