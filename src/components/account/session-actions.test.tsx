// @vitest-environment jsdom
// The logout button, with the providers that know what is not saved.
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ChangesProvider } from "@/components/changes/changes-provider";
import { sendChange, type Answer } from "@/features/tasks/api";
import { TasksProvider, useTasks } from "@/features/tasks/tasks-provider";
import { renderWithMessages } from "@/test/render";

import { SessionActions } from "./session-actions";

vi.mock("@/app/(app)/settings/actions", () => ({ logoutOtherDevices: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/settings" }));
// After an unknown outcome the provider reads the lists again, until it is answered.
vi.mock("@/features/tasks/api", () => ({
  sendChange: vi.fn(),
  loadSnapshot: vi.fn(async () => ({ status: "signed_out" })),
}));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

let tasks: ReturnType<typeof useTasks>;
function Grab() {
  const value = useTasks();
  useEffect(() => {
    tasks = value;
  });
  return null;
}

/** Whether each submit went on to the server. jsdom itself does not navigate. */
let submits: boolean[];
const record = (event: Event) => {
  submits.push(!event.defaultPrevented);
  event.preventDefault();
};
/** Whether the browser would ask before the page is left. */
function warns() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

let answer: ((value: Answer) => void) | undefined;

beforeEach(() => {
  submits = [];
  window.addEventListener("submit", record);
  vi.mocked(sendChange).mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  vi.useFakeTimers();
});
afterEach(async () => {
  // Frees the queue for the next test.
  await act(async () => answer?.({ outcome: { status: "offline" } }));
  answer = undefined;
  act(() => void vi.runAllTimers());
  cleanup();
  window.removeEventListener("submit", record);
  sessionStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const render = (failed?: boolean) =>
  renderWithMessages(
    <ChangesProvider>
      <TasksProvider>
        <Grab />
        <SessionActions failed={failed} />
      </TasksProvider>
    </ChangesProvider>,
  );
const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => act(async () => void fireEvent.click(button(name)));
const busy = () => button("Abmelden").getAttribute("aria-disabled");
const question = () => screen.queryByRole("dialog", { name: "Noch nicht alles gespeichert" });
const change = () =>
  act(async () => {
    tasks.send({
      change: { type: "trash", id: "demo" },
      request: () => ({ type: "trash", id: "demo", input: {} }),
      done: () => {},
    });
  });

describe("logout button", () => {
  it("posts at once if everything is saved, and is usable again after a while", async () => {
    render();
    await press("Abmelden");

    const form = button("Abmelden").closest("form")!;
    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/logout");
    expect(submits).toEqual([true]);
    expect(question()).toBeNull();
    expect(sessionStorage.length).toBe(1);
    expect(busy()).toBe("true");

    act(() => void vi.advanceTimersByTime(10_000));
    expect(busy()).toBeNull();
  });

  it("asks while a change is on its way, and staying leaves nothing behind", async () => {
    render();
    await change();
    await press("Abmelden");

    expect(submits).toEqual([false]);
    expect(question()).not.toBeNull();

    await press("Bleiben");
    expect(question()).toBeNull();
    expect(sessionStorage.length).toBe(0);
    expect(busy()).toBeNull();
    expect(warns()).toBe(true);
  });

  it("asks about unsaved input", async () => {
    render();
    await act(async () => tasks.openNew(null, { title: "Demo" }));
    await press("Abmelden");

    expect(submits).toEqual([false]);
    expect(question()).not.toBeNull();
    expect(question()!.textContent).not.toContain("Demo");
  });

  it("logs out anyway, without a second question from the browser", async () => {
    render();
    await change();
    await press("Abmelden");
    await press("Trotzdem abmelden");

    expect(submits).toEqual([false, true]);
    expect(sessionStorage.length).toBe(1);
    expect(warns()).toBe(false);
    // The page has stayed after all.
    act(() => void vi.advanceTimersByTime(10_000));
    expect(warns()).toBe(true);
    expect(busy()).toBeNull();
  });

  it("sends nothing without a connection, and says so", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render();
    await press("Abmelden");

    expect(submits).toEqual([false]);
    expect(sessionStorage.length).toBe(0);
    expect(screen.getByText(/Daymo ist gerade nicht erreichbar/)).not.toBeNull();
  });

  it("says that a logout has failed", () => {
    render(true);

    expect(screen.getByText(/Das Abmelden hat nicht funktioniert/)).not.toBeNull();
  });
});
