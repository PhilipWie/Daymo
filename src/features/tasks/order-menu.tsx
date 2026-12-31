"use client";

import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { formatNumber } from "@/lib/format";

import { startDrag } from "./drag";
import { moveTarget } from "./state";

export type MenuAction = { label: string; icon: ReactNode; danger?: boolean; run: () => void };

type OrderMenuProps = {
  id: string;
  /** The name of the item, for the label and the announcement. */
  title: string;
  /** The IDs of the list in their order. */
  ids: string[];
  onMove: (after: string | null) => void;
  announce: (text: string) => void;
  actions?: MenuAction[];
  /** In the dark navigation. */
  onNav?: boolean;
};

const itemClass =
  "flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-control px-3 text-left whitespace-nowrap aria-disabled:cursor-default aria-disabled:opacity-50";

/**
 * The handle of an item in a list with an order: it is dragged, and a click or
 * the keyboard opens a menu to move it without dragging.
 */
export function OrderMenu({
  id,
  title,
  ids,
  onMove,
  announce,
  actions = [],
  onNav,
}: OrderMenuProps) {
  const t = useTranslations("Order");
  const locale = useLocale();
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const index = ids.indexOf(id);
  const hover = onNav ? "hover:bg-nav" : "hover:bg-surface-hover";

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>("button:not([aria-disabled])")?.focus();
    menu.current?.scrollIntoView({ block: "nearest" });
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function moved(after: string | null) {
    const rest = ids.filter((other) => other !== id);
    const position = after === null ? 1 : rest.indexOf(after) + 2;
    onMove(after);
    announce(
      t("moved", {
        title,
        position: formatNumber(position, { locale }),
        total: formatNumber(ids.length, { locale }),
      }),
    );
  }

  function close() {
    setOpen(false);
    handle.current?.focus();
  }

  function step(by: -1 | 1) {
    const list = root.current?.closest("[data-sort-list]");
    moved(moveTarget(ids, index, by));
    setOpen(false);
    // The item changes its place, which can take the focus away.
    setTimeout(() =>
      list?.querySelector<HTMLElement>(`[data-handle="${id}"]`)?.focus(),
    );
  }

  return (
    <div
      ref={root}
      className="relative shrink-0"
      onBlur={(event) => {
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !open) return;
        // Not also the dialog around it.
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <button
        ref={handle}
        type="button"
        data-handle={id}
        aria-label={t("handle", { title })}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
        onPointerDown={(event) => startDrag(event, moved)}
        className={`flex size-11 cursor-grab touch-none items-center justify-center rounded-control select-none ${onNav ? "text-nav-muted hover:bg-nav-hover" : "text-muted hover:bg-surface-hover"}`}
      >
        <GripVertical aria-hidden="true" className="size-5" />
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          className={`absolute top-11 left-0 z-20 min-w-52 rounded-control border p-1 shadow-raised ${onNav ? "border-nav-muted bg-nav-hover text-nav-text" : "border-border bg-surface"}`}
        >
          <button
            type="button"
            aria-disabled={index <= 0 || undefined}
            onClick={() => index > 0 && step(-1)}
            className={`${itemClass} ${hover}`}
          >
            <ArrowUp aria-hidden="true" className="size-5" />
            {t("up")}
          </button>
          <button
            type="button"
            aria-disabled={index >= ids.length - 1 || undefined}
            onClick={() => index < ids.length - 1 && step(1)}
            className={`${itemClass} ${hover}`}
          >
            <ArrowDown aria-hidden="true" className="size-5" />
            {t("down")}
          </button>
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              onClick={() => {
                close();
                action.run();
              }}
              className={`${itemClass} ${hover} ${action.danger ? "text-danger-ink" : ""}`}
            >
              {action.icon}
              {action.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
