"use client";

import { useEffect } from "react";
import { isMoneyText } from "@/lib/privacy";

const SKIP = new Set(["SCRIPT", "STYLE", "OPTION", "TITLE"]);

function markNode(node: Node) {
  const parent = node.parentElement;
  if (!parent || SKIP.has(parent.tagName)) return;
  // React có thể tách "+", số tiền và ký hiệu thành nhiều text node → xét cả chữ của phần tử cha khi nó chỉ chứa chữ
  const own = parent.childElementCount === 0 ? parent.textContent : node.nodeValue;
  const hide = isMoneyText(own);
  if (hide && !parent.hasAttribute("data-money")) parent.setAttribute("data-money", "");
  else if (!hide && parent.childElementCount === 0) parent.removeAttribute("data-money");
}

function markTree(root: Node) {
  if (root.nodeType === Node.TEXT_NODE) return markNode(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) markNode(walker.currentNode);
}

/** Đánh dấu phần tử chứa số tiền; CSS trong globals.css làm mờ khi <html data-privacy="on"> */
export function PrivacyMask({ enabled }: { enabled: boolean }) {
  useEffect(() => {
    const html = document.documentElement;
    if (!enabled) return;
    markTree(document.body);
    html.dataset.privacy = "on";
    const observer = new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") markNode(r.target);
        else r.addedNodes.forEach(markTree);
      }
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      delete html.dataset.privacy;
    };
  }, [enabled]);
  return null;
}
