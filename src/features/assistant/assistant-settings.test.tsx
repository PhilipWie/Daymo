// @vitest-environment jsdom
import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AssistantSettings as Settings } from "@/lib/assistant";
import { renderWithMessages } from "@/test/render";

import { AssistantSettings } from "./assistant-settings";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const clearChat = vi.hoisted(() => vi.fn());
vi.mock("./assistant-provider", () => ({ useClearChat: () => clearChat }));

const none: Settings = { hasKey: false, last4: null, model: null, readable: false };
const saved: Settings = { hasKey: true, last4: "wxyz", model: null, readable: true };

const replies: Response[] = [];
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
  replies.shift()!,
);
const reply = (body: unknown, status = 200) =>
  replies.push(new Response(JSON.stringify(body), { status }));
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
const button = (name: string) => screen.getByRole("button", { name });
const keyField = (name = "OpenRouter-Schlüssel") =>
  screen.getByLabelText<HTMLInputElement>(name);

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
beforeEach(() => {
  replies.length = 0;
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function enter(key: string) {
  fireEvent.change(keyField(), { target: { value: key } });
  fireEvent.click(button("Speichern"));
  await settle();
}

describe("the settings of the assistant", () => {
  it("saves a key, which is never filled in again", async () => {
    renderWithMessages(<AssistantSettings initial={none} />);
    expect(keyField().type).toBe("password");
    expect(keyField().getAttribute("autocomplete")).toBe("off");
    reply({ status: "ok", settings: saved });

    await enter("sk-or-1234567890wxyz");

    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({
      type: "key",
      key: "sk-or-1234567890wxyz",
    });
    expect(screen.getByText("•••• wxyz")).toBeTruthy();
    expect(clearChat).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText("OpenRouter-Schlüssel", { selector: "input" })).toBeNull();
    fireEvent.click(button("Ersetzen"));
    expect(keyField("Neuer Schlüssel").value).toBe("");
  });

  it.each([
    [200, { status: "failed", kind: "bad_key" }, "OpenRouter lehnt den Schlüssel ab."],
    [429, { error: "too_many_requests" }, "Zu viele Versuche."],
  ])("says why a key was not saved (%i)", async (status, body, text) => {
    renderWithMessages(<AssistantSettings initial={none} />);
    reply(body, status);
    await enter("sk-or-1234567890wxyz");
    expect(screen.getByRole("alert").textContent).toContain(text);
  });

  it("does not send what cannot be a key", async () => {
    renderWithMessages(<AssistantSettings initial={none} />);
    await enter("kurz");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("nicht nach einem Schlüssel");
  });

  it("asks before it removes the key", async () => {
    renderWithMessages(<AssistantSettings initial={saved} />);
    fireEvent.click(button("Entfernen"));
    expect(fetchMock).not.toHaveBeenCalled();
    reply({ status: "ok", settings: none });

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Entfernen" }));
    await settle();

    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toEqual({ type: "remove" });
    expect(keyField().value).toBe("");
    expect(clearChat).toHaveBeenCalledOnce();
  });

  it("asks for an unreadable key again and offers no models", () => {
    renderWithMessages(<AssistantSettings initial={{ ...saved, readable: false }} />);
    expect(screen.getByRole("alert").textContent).toContain("nicht mehr lesbar");
    expect(keyField("Neuer Schlüssel")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Modell wählen" })).toBeNull();
  });

  it("searches the models, shows their prices and saves the choice", async () => {
    renderWithMessages(<AssistantSettings initial={saved} />);
    reply({
      status: "ok",
      models: [
        { id: "a/one", name: "One", promptPrice: 0.000003, completionPrice: 0.000015 },
        { id: "b/two", name: "Two", promptPrice: null, completionPrice: null },
      ],
    });
    fireEvent.click(button("Modell wählen"));
    await settle();
    expect(screen.getByRole("button", { name: /One/ }).textContent).toMatch(/3,00.*15,00/);
    expect(screen.getByRole("button", { name: /Two/ }).textContent).toContain("unterschiedlich");

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "two" } });
    expect(screen.queryByRole("button", { name: /One/ })).toBeNull();
    reply({ error: "invalid" }, 400);
    fireEvent.click(screen.getByRole("button", { name: /Two/ }));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("steht nicht zur Wahl");

    reply({ status: "ok", settings: { ...saved, model: "b/two" } });
    fireEvent.click(screen.getByRole("button", { name: /Two/ }));
    await settle();
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.getByText("b/two")).toBeTruthy();
  });

  it("says that the list cannot be loaded, and tries again", async () => {
    renderWithMessages(<AssistantSettings initial={saved} />);
    reply({ status: "failed", kind: "unavailable" });
    fireEvent.click(button("Modell wählen"));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("konnten nicht geladen werden");

    reply({ status: "ok", models: [] });
    fireEvent.click(button("Erneut versuchen"));
    await settle();
    expect(screen.getByText("Keine Modelle gefunden.")).toBeTruthy();
  });
});
