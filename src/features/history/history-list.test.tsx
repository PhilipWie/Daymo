// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithMessages } from "@/test/render";

import { HistoryList } from "./history-list";
import type { EntryView, HistorySnapshot } from "./types";

vi.mock("next/navigation", () => ({ usePathname: () => "/history" }));
vi.mock("./api", () => ({ loadHistory: vi.fn(async () => ({ status: "signed_out" })) }));
const history = vi.hoisted(() => ({
  snapshot: null,
  attempts: {},
  receive: () => {},
  undo: () => {},
  showPages: () => {},
  dismiss: () => {},
}));
vi.mock("@/components/changes/changes-provider", () => ({ useChanges: () => ({ history }) }));
vi.mock("@/features/tasks/tasks-provider", () => ({
  useTasks: () => ({ store: { meta: null } }),
}));

// 00:30 in Berlin on 29 March 2027, the day after the clocks went forward.
const now = Date.parse("2027-03-28T22:30:00Z");

beforeEach(() => {
  vi.useFakeTimers({ now });
});
afterEach(() => {
  vi.useRealTimers();
});

const entry = (title: string, day: string): EntryView => ({
  changeId: title,
  text: title,
  title,
  createdAt: `${day}T10:00:00.000Z`,
  day,
  dayLabel: `Full date of ${day}`,
  timeLabel: "10:00",
  actor: "Du",
  actorKind: "ui",
  items: [
    { id: title, text: title, fields: [{ label: "Titel", before: "a", after: "b" }] },
  ],
  moreItems: 0,
  undoOf: null,
  undoneBy: null,
  undo: { state: "possible" },
});

const snapshot = (entries: EntryView[], readAt = now, pages = 1): HistorySnapshot => ({
  readAt,
  pages,
  timeZone: "Europe/Berlin",
  entries,
  hasMore: false,
  cutOff: false,
});

const headings = () => screen.queryAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const titles = (day: string) =>
  within(screen.getByRole("list", { name: day }))
    .getAllByRole("heading", { level: 3 })
    .map((h) => h.textContent);
const button = (name: string) => screen.getByRole("button", { name });

const first = [entry("C", "2027-03-29"), entry("B", "2027-03-28")];

describe("HistoryList", () => {
  it("lists the changes under their day, and a loaded page continues the last one", () => {
    const view = renderWithMessages(<HistoryList snapshot={snapshot(first)} />);
    expect(headings()).toEqual(["Heute", "Gestern"]);
    expect(titles("Heute")).toEqual(["C"]);
    expect(titles("Gestern")).toEqual(["B"]);

    const more = [...first, entry("A", "2027-03-28"), entry("Z", "2027-03-27")];
    view.rerender(<HistoryList snapshot={snapshot(more, now + 1, 2)} />);

    expect(headings()).toEqual(["Heute", "Gestern", "Full date of 2027-03-27"]);
    expect(titles("Gestern")).toEqual(["B", "A"]);
  });

  it("keeps open details and the focus when a new change joins the day", () => {
    const view = renderWithMessages(<HistoryList snapshot={snapshot(first)} />);
    const details = button("Details: C");
    fireEvent.click(details);
    details.focus();

    view.rerender(
      <HistoryList snapshot={snapshot([entry("D", "2027-03-29"), ...first], now + 1)} />,
    );

    expect(titles("Heute")).toEqual(["D", "C"]);
    expect(button("Details: C")).toBe(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(details);
  });

  it("gives a day that comes twice two headings", () => {
    const entries = [...first, entry("A", "2027-03-29")];
    renderWithMessages(<HistoryList snapshot={snapshot(entries)} />);

    expect(headings()).toEqual(["Heute", "Gestern", "Heute"]);
  });

  it("changes the names of the days at midnight", () => {
    renderWithMessages(<HistoryList snapshot={snapshot(first)} />);

    // To 00:00 in Berlin on 30 March.
    act(() => void vi.advanceTimersByTime(23.5 * 3_600_000));

    expect(headings()).toEqual(["Gestern", "Full date of 2027-03-28"]);
  });
});
