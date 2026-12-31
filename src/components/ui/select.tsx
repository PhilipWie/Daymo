"use client";

// The one list for choosing a value, after the select-only combobox of the ARIA
// Authoring Practices. The focus stays on the trigger, and the list is a popover,
// so that no dialog or scrolling area cuts it off.
import { Check, ChevronDown } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

export type SelectOption<T extends string = string> = {
  value: T;
  label: string;
  /** A second, quieter text. */
  hint?: string;
  /** Decoration before the label, such as the colour of a project. */
  icon?: ReactNode;
};

type Props<T extends string> = {
  /** Sends the value with its form. */
  name?: string;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
  /** It keeps the focus and does not open, as while saving. */
  disabled?: boolean;
  error?: ReactNode;
  /** The id of more text about it. */
  describedBy?: string;
  className?: string;
} & (
  | { label: string; labelClassName?: string; labelledBy?: never }
  // The caller shows the label and gives its id.
  | { labelledBy: string; label?: never; labelClassName?: never }
);

/** The time in which further letters belong to what is typed. */
export const TYPING_PAUSE = 500;
const PAGE = 10;
/** Room between the list and the trigger, and to the edge of the window. */
const GAP = 4;
const EDGE = 8;
const MAX_HEIGHT = 352;

/** Without case and accents. */
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase();

/** The option that fits what was typed, or -1. */
function findTyped(options: readonly { label: string }[], typed: string, from: number): number {
  // The same letter again and again goes through those that start with it.
  const repeated = [...typed].every((letter) => letter === typed[0]);
  const wanted = repeated ? typed[0]! : typed;
  const start = repeated ? from + 1 : Math.max(from, 0);
  for (let step = 0; step < options.length; step++) {
    const index = (start + step) % options.length;
    if (plain(options[index]!.label).startsWith(wanted)) return index;
  }
  return -1;
}

/** Below the trigger, or above it if there is more room, and inside the window. */
function place(trigger: HTMLElement, list: HTMLElement) {
  const at = trigger.getBoundingClientRect();
  const width = document.documentElement.clientWidth;
  const height = window.innerHeight;
  const set = (property: string, value: number) =>
    list.style.setProperty(property, `${value}px`);

  set("min-width", Math.min(at.width, width - 2 * EDGE));
  set("max-width", width - 2 * EDGE);
  const below = height - at.bottom - GAP - EDGE;
  const above = at.top - GAP - EDGE;
  const upward = list.scrollHeight > below && above > below;
  // Never less than two options.
  set("max-height", Math.max(Math.min(upward ? above : below, MAX_HEIGHT), 96));
  set("left", Math.max(EDGE, Math.min(at.left, width - EDGE - list.offsetWidth)));
  set("top", upward ? at.top - GAP - list.offsetHeight : at.bottom + GAP);
}

export function Select<T extends string>(props: Props<T>) {
  const { name, value, options, onChange, disabled, error, describedBy, className = "" } = props;
  const id = useId();
  const listId = `${id}-list`;
  const errorId = `${id}-error`;
  const labelId = props.labelledBy ?? `${id}-label`;
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  // The option that the keys are at, or null while the list is closed.
  const [active, setActive] = useState<number | null>(null);
  if (disabled && active !== null) setActive(null);

  const open = active !== null && !disabled && options.length > 0;
  const current = open ? Math.min(active, options.length - 1) : -1;
  const chosen = options.findIndex((option) => option.value === value);
  const selected = options[chosen];
  const optionId = (index: number) => `${id}-option-${index}`;

  const openAt = (index: number) => {
    if (!disabled) setActive(Math.max(index, 0));
  };
  const close = () => setActive(null);

  function choose(index: number) {
    close();
    const option = options[index];
    if (!disabled && option && option.value !== value) onChange(option.value);
  }

  useLayoutEffect(() => {
    const element = list.current;
    const button = trigger.current;
    // Without the Popover API it stays where it is, below the trigger.
    if (!open || !element || !button || typeof element.showPopover !== "function") return;
    element.showPopover();
    place(button, element);
    const follow = (event: Event) => {
      if (event.target !== element) place(button, element);
    };
    window.addEventListener("scroll", follow, true);
    window.addEventListener("resize", follow);
    return () => {
      window.removeEventListener("scroll", follow, true);
      window.removeEventListener("resize", follow);
      if (element.isConnected) element.hidePopover();
    };
  }, [open, options.length]);

  useLayoutEffect(() => {
    if (current < 0) return;
    list.current?.children[current]?.scrollIntoView?.({ block: "nearest" });
  }, [current]);

  // A press elsewhere closes without choosing.
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!wrapper.current?.contains(event.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  function type(letter: string) {
    const now = Date.now();
    const before = now - typed.current.at > TYPING_PAUSE ? "" : typed.current.text;
    const text = before + plain(letter);
    typed.current = { text, at: now };
    const from = open ? current : chosen;
    const found = findTyped(options, text, from);
    openAt(found < 0 ? from : found);
  }

  /** Whether the key belonged to the list. */
  function press({ key, altKey, ctrlKey, metaKey }: KeyboardEvent): boolean {
    if (ctrlKey || metaKey) return false;
    const typing = !!typed.current.text && Date.now() - typed.current.at <= TYPING_PAUSE;
    if (key.length === 1 && !altKey && (key !== " " || typing)) {
      type(key);
      return true;
    }
    const last = options.length - 1;
    if (!open) {
      if (key === "Enter" || key === " " || key === "ArrowDown" || key === "ArrowUp") {
        openAt(chosen);
      } else if (key === "Home") openAt(0);
      else if (key === "End") openAt(last);
      else return false;
      return true;
    }
    const move = (index: number) => setActive(Math.max(0, Math.min(index, last)));
    if (key === "Enter" || key === " " || (key === "ArrowUp" && altKey)) choose(current);
    else if (key === "Escape") close();
    else if (key === "ArrowDown") move(current + 1);
    else if (key === "ArrowUp") move(current - 1);
    else if (key === "Home") move(0);
    else if (key === "End") move(last);
    else if (key === "PageUp") move(current - PAGE);
    else if (key === "PageDown") move(current + PAGE);
    else return false;
    return true;
  }

  return (
    <div ref={wrapper} className={`relative flex min-w-0 flex-col gap-1 ${className}`}>
      {props.label !== undefined && (
        <label
          id={labelId}
          htmlFor={id}
          className={props.labelClassName ?? "font-medium"}
          // Only the focus, as with a native list.
          onClick={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          {props.label}
        </label>
      )}
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        value={value}
        // To find the field with an error. The `name` is that of the hidden input.
        data-field={name}
        aria-labelledby={labelId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(current) : undefined}
        aria-disabled={disabled || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={[describedBy, error && errorId].filter(Boolean).join(" ") || undefined}
        onClick={(event) => {
          // Safari gives a button no focus on a click.
          event.currentTarget.focus();
          if (open) close();
          else openAt(chosen);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          // Tab chooses and moves on.
          if (event.key === "Tab") {
            if (open) choose(current);
            return;
          }
          // Prevented, so that no dialog closes on Escape and nothing scrolls.
          if (press(event)) event.preventDefault();
        }}
        // Firefox clicks a button when the space bar is released.
        onKeyUp={(event) => {
          if (event.key === " ") event.preventDefault();
        }}
        onBlur={close}
        className="flex min-h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-control border border-input bg-surface px-3 text-left text-text aria-disabled:cursor-default aria-invalid:border-danger-ink"
      >
        <span className="flex min-w-0 items-center gap-2">
          {selected?.icon}
          <span className="truncate">{selected?.label}</span>
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted" />
      </button>
      {name && <input type="hidden" name={name} value={value} />}
      <div
        ref={list}
        id={listId}
        role="listbox"
        popover="manual"
        hidden={!open}
        aria-labelledby={open ? labelId : undefined}
        // The focus stays on the trigger.
        onMouseDown={(event) => event.preventDefault()}
        className="absolute inset-auto top-full left-0 z-20 m-0 max-h-88 w-max min-w-full overflow-y-auto overscroll-contain rounded-card border border-border bg-surface p-1 text-text shadow-raised [&:popover-open]:fixed"
      >
        {open &&
          options.map((option, index) => (
            <div
              key={option.value}
              id={optionId(index)}
              role="option"
              aria-selected={index === chosen}
              data-active={index === current || undefined}
              // A click and not a press, so that scrolling by touch chooses nothing.
              onClick={() => choose(index)}
              onPointerMove={(event) => {
                if (event.pointerType !== "touch" && index !== current) setActive(index);
              }}
              // The outline also shows in forced colours, and on the chosen one.
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-item px-3 py-1 outline-focus-ring aria-selected:bg-accent-soft aria-selected:text-accent-soft-ink data-active:outline-2 data-active:-outline-offset-2 [&[data-active][aria-selected=false]]:bg-surface-hover"
            >
              {option.icon}
              <span className="min-w-0 flex-1 break-words">
                {option.label}
                {option.hint && <span className="block text-sm text-muted">{option.hint}</span>}
              </span>
              <Check
                aria-hidden="true"
                className={`size-4 shrink-0 ${index === chosen ? "" : "invisible"}`}
              />
            </div>
          ))}
      </div>
      {error && (
        <p id={errorId} className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}
