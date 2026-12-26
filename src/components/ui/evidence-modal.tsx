"use client";

import React, { useState } from "react";
import { ExternalLink, Download, FileText, X } from "lucide-react";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface EvidenceModalProps {
  isOpen: boolean;
  onClose: () => void;
  imageUrl?: string | null;
  title?: string;
  subtitle?: string;
}

export function EvidenceModal({
  isOpen,
  onClose,
  imageUrl,
  title = "Bằng chứng giao dịch",
  subtitle,
}: EvidenceModalProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (!imageUrl) return null;
  const downloadUrl = imageUrl.startsWith("/api/evidence/") ? `${imageUrl}?download=1` : imageUrl;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        showCloseButton={false}
        className="sm:max-w-xl max-h-[90dvh] flex flex-col gap-0 p-0 overflow-hidden bg-background"
      >
        <DialogHeader className="p-4 border-b border-border flex flex-row items-center justify-between gap-3 space-y-0">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-base font-bold flex items-center gap-2 min-w-0">
              <FileText size={16} className="text-primary shrink-0" />
              <span className="truncate">{title}</span>
            </DialogTitle>
            {subtitle && (
              <p className="text-xs text-muted-foreground mt-0.5 truncate">{subtitle}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {/* Trình duyệt chặn mở data: URL ở tab mới — chỉ hiện nút với ảnh có đường dẫn thật */}
            {!imageUrl.startsWith("data:") && <button
              type="button"
              onClick={() => window.open(imageUrl, "_blank", "noopener,noreferrer")}
              className="p-2 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors cursor-pointer"
              title="Mở ảnh phóng to ở tab mới"
              aria-label="Mở ảnh phóng to ở tab mới"
            >
              <ExternalLink size={16} />
            </button>}
            <a
              href={downloadUrl}
              download="transaction-evidence"
              className="p-2 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors"
              title="Tải ảnh về"
              aria-label="Tải ảnh về"
            >
              <Download size={16} />
            </a>
            <DialogClose
              className="p-2 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors cursor-pointer"
              aria-label="Đóng"
              title="Đóng"
            >
              <X size={16} />
            </DialogClose>
          </div>
        </DialogHeader>

        {/* Image Preview Container */}
        <div className="relative flex-1 min-h-0 p-4 bg-muted/20 flex items-center justify-center overflow-auto">
          {failedUrl === imageUrl ? (
            <p role="alert" className="text-sm text-muted-foreground text-center py-8">
              Không tải được ảnh. Hãy đóng và mở lại, hoặc tải ảnh về để xem.
            </p>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={imageUrl}
              alt={title}
              onError={() => setFailedUrl(imageUrl)}
              className="max-h-full max-w-full object-contain rounded-lg shadow-sm border border-border/60"
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
