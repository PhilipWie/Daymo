// @vitest-environment jsdom
// The tokens for agents in the settings.
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createToken, revokeToken } from "@/app/(app)/settings/actions";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";
import { renderWithMessages } from "@/test/render";
import { chooseOption } from "@/test/select";

import { ApiTokens, type ApiTokenView } from "./api-tokens";

vi.mock("@/app/(app)/settings/actions", () => ({ createToken: vi.fn(), revokeToken: vi.fn() }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});

// Invented, and only of the shape of a token.
const token = `daymo_${"x".repeat(43)}`;
const active: ApiTokenView = {
  id: "active",
  name: "Demo agent",
  scope: "read",
  created: "1. Jan.",
  lastUsed: null,
  revoked: null,
};
const revoked: ApiTokenView = { ...active, id: "revoked", name: "Old agent", revoked: "2. Jan." };

beforeEach(() => {
  vi.mocked(createToken).mockReset().mockResolvedValue({ status: "ok", token });
  vi.mocked(revokeToken).mockReset().mockResolvedValue(true);
  refresh.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "clipboard");
});

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => act(async () => void fireEvent.click(button(name)));
const type = (name: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: name } });
const tokenField = () => screen.queryByRole<HTMLInputElement>("textbox", { name: "Token" });

const passwordField = () => screen.getByLabelText<HTMLInputElement>("Aktuelles Passwort");
const password = "invented-test-password";
const enter = (value = password) => fireEvent.change(passwordField(), { target: { value } });

async function create() {
  await press("Neuer Zugang");
  type("Demo");
  enter();
  await press("Anlegen");
}

describe("access for agents", () => {
  it("says that there is none, and offers only revoking active ones", () => {
    const { unmount } = renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    expect(screen.getByText("Noch kein Zugang angelegt.")).not.toBeNull();
    unmount();

    renderWithMessages(<ApiTokens tokens={[active, revoked]} username="demo" />);
    expect(button("Demo agent: Widerrufen")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Old agent: Widerrufen" })).toBeNull();
    expect(screen.getByText("Widerrufen: 2. Jan.")).not.toBeNull();
  });

  it("creates with read access first, and sends once", async () => {
    let answer!: () => void;
    vi.mocked(createToken).mockImplementation(
      () => new Promise((resolve) => (answer = () => resolve({ status: "ok", token }))),
    );
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    // For password managers, so that they do not take the name for the account.
    const account = document.querySelector<HTMLInputElement>("input[autocomplete=username]");
    expect(account!.value).toBe("demo");
    await press("Anlegen");
    // Closing now would lose the token.
    await press("Schließen");

    expect(createToken).toHaveBeenCalledTimes(1);
    expect(createToken).toHaveBeenCalledWith({
      name: "Demo",
      scope: "read",
      currentPassword: password,
    });
    await act(async () => answer());

    expect(tokenField()!.value).toBe(token);
    expect(tokenField()!.readOnly).toBe(true);
    expect(document.activeElement).toBe(tokenField());
    expect(screen.getByText(/nur dieses eine Mal/)).not.toBeNull();
  });

  it("has the error at the name when the field gets the focus", async () => {
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await press("Neuer Zugang");
    enter();
    const name = screen.getByRole("textbox", { name: "Name" });
    act(() => name.blur());
    let invalid: string | null = null;
    name.addEventListener("focus", () => (invalid = name.getAttribute("aria-invalid")));

    await press("Anlegen");

    expect(invalid).toBe("true");
  });

  it("sends the chosen scope, and asks for a name", async () => {
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await press("Neuer Zugang");
    await press("Anlegen");
    expect(createToken).not.toHaveBeenCalled();
    expect(screen.getByText(/Gib einen Namen/)).not.toBeNull();

    type("Demo");
    enter();
    chooseOption(screen.getByRole("combobox", { name: "Rechte" }), "Lesen und schreiben");
    await press("Anlegen");
    expect(createToken).toHaveBeenCalledWith({
      name: "Demo",
      scope: "read_write",
      currentPassword: password,
    });
  });

  it("asks for the password in a field of its own", async () => {
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await press("Neuer Zugang");
    expect(passwordField().type).toBe("password");
    expect(passwordField().autocomplete).toBe("current-password");
    expect(screen.getByText(/Deshalb brauchst du dafür dein Passwort/)).not.toBeNull();

    type("Demo");
    await press("Anlegen");
    expect(createToken).not.toHaveBeenCalled();
    expect(screen.getByText("Gib dein aktuelles Passwort ein.")).not.toBeNull();
    expect(document.activeElement).toBe(passwordField());
  });

  it("empties the field and goes there after a wrong password", async () => {
    vi.mocked(createToken).mockResolvedValue({ status: "wrongPassword" });
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();

    expect(passwordField().value).toBe("");
    expect(passwordField().getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(passwordField());
    await vi.waitFor(() =>
      expect(screen.getAllByText("Das aktuelle Passwort ist falsch.")).toHaveLength(2),
    );
    expect(tokenField()).toBeNull();
  });

  it("says when it can be tried again", async () => {
    vi.mocked(createToken).mockResolvedValue({ status: "limited", retryInMinutes: 3 });
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();

    expect(screen.getByRole("alert").textContent).toContain("in 3 Minuten");
  });

  it("does not keep the password", async () => {
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    expect(document.body.innerHTML).not.toContain(password);
    expect(screen.queryByLabelText("Aktuelles Passwort")).toBeNull();
    await press("Fertig");
    await press("Neuer Zugang");
    expect(passwordField().value).toBe("");

    enter();
    await press("Abbrechen");
    await press("Neuer Zugang");
    expect(passwordField().value).toBe("");
  });

  it("forgets the token when it is closed or the page is left", async () => {
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    await press("Fertig");
    expect(tokenField()).toBeNull();
    expect(document.activeElement).toBe(button("Neuer Zugang"));
    await press("Neuer Zugang");
    expect(tokenField()).toBeNull();

    type("Demo");
    enter();
    await press("Anlegen");
    // No `act`: the token has to be gone before the event is over, as the browser
    // may freeze the page then. React warns about that here.
    vi.spyOn(console, "error").mockImplementation(() => {});
    window.dispatchEvent(new Event("pagehide"));
    expect(tokenField()).toBeNull();
    expect(document.body.innerHTML).not.toContain(token);
    expect(sessionStorage.length + localStorage.length).toBe(0);
  });

  it("copies, and says so if that does not work", async () => {
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    // No clipboard, as without HTTPS.
    await press("Token kopieren");
    expect(screen.getByRole("alert").textContent).toContain("Kopieren ging nicht");

    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await press("Token kopieren");
    expect(writeText).toHaveBeenCalledWith(token);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that creating failed", async () => {
    vi.mocked(createToken).mockRejectedValue(new Error("offline"));
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();

    expect(screen.getByRole("alert").textContent).toContain("Das hat nicht geklappt");
    expect(tokenField()).toBeNull();
  });

  it("asks before revoking", async () => {
    renderWithMessages(<ApiTokens tokens={[active]} username="demo" />);
    await press("Demo agent: Widerrufen");
    expect(screen.getByRole("dialog").textContent).toContain("Demo agent");
    await press("Abbrechen");
    expect(revokeToken).not.toHaveBeenCalled();

    await press("Demo agent: Widerrufen");
    await press("Widerrufen");
    expect(revokeToken).toHaveBeenCalledWith("active");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(button("Neuer Zugang"));
    await vi.waitFor(() =>
      expect(screen.getByText("Zugang „Demo agent“ widerrufen.")).not.toBeNull(),
    );
  });

  it("keeps the question open if revoking fails", async () => {
    vi.mocked(revokeToken).mockResolvedValue(false);
    renderWithMessages(<ApiTokens tokens={[active]} username="demo" />);
    await press("Demo agent: Widerrufen");
    await press("Widerrufen");

    expect(screen.getByRole("alert").textContent).toContain("nicht geklappt");
    expect(screen.getByRole("dialog")).not.toBeNull();
  });
});

/** A request whose answer the test gives. */
function held<Result>(mock: { mockImplementation: (run: () => Promise<Result>) => unknown }) {
  const answers: ((result: Result) => Promise<void>)[] = [];
  mock.mockImplementation(
    () =>
      new Promise<Result>((resolve) => {
        answers.push((result) => act(async () => resolve(result)));
      }),
  );
  return answers;
}

const wait = () => act(async () => void vi.advanceTimersByTime(SEND_TIMEOUT));
const dialog = () => screen.queryByRole("dialog");
const disabled = (name: string) => button(name).getAttribute("aria-disabled");
const other: ApiTokenView = { ...active, id: "other", name: "Other agent" };
const created = { status: "ok", token } as const;

describe("a slow answer about access for agents", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("cannot be left while revoking, until it takes too long", async () => {
    const answers = held<boolean>(vi.mocked(revokeToken));
    renderWithMessages(<ApiTokens tokens={[active]} username="demo" />);
    await press("Demo agent: Widerrufen");
    await press("Widerrufen");

    expect(disabled("Abbrechen")).toBe("true");
    await press("Abbrechen");
    await press("Schließen");
    expect(dialog()).not.toBeNull();

    await wait();
    expect(screen.getByRole("alert").textContent).toContain("nicht geklappt");
    expect(disabled("Abbrechen")).toBeNull();
    await press("Widerrufen");
    expect(revokeToken).toHaveBeenCalledTimes(2);

    // The first answer is out of date by now.
    await answers[0]!(false);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(disabled("Abbrechen")).toBe("true");
    await answers[1]!(true);
    expect(dialog()).toBeNull();
  });

  it("does not let a late revocation close another dialog", async () => {
    const answers = held<boolean>(vi.mocked(revokeToken));
    renderWithMessages(<ApiTokens tokens={[active, other]} username="demo" />);
    await press("Demo agent: Widerrufen");
    await press("Widerrufen");
    await wait();
    await press("Abbrechen");
    await press("Other agent: Widerrufen");
    refresh.mockReset();

    await answers[0]!(true);
    expect(dialog()!.textContent).toContain("Other agent");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows a late token while its dialog is open", async () => {
    const answers = held<Awaited<ReturnType<typeof createToken>>>(vi.mocked(createToken));
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    expect(disabled("Abbrechen")).toBe("true");

    await wait();
    expect(screen.getByRole("alert").textContent).toContain("Das hat nicht geklappt");
    expect(disabled("Abbrechen")).toBeNull();
    await answers[0]!(created);

    expect(tokenField()!.value).toBe(token);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("ignores the answer of an earlier attempt", async () => {
    const answers = held<Awaited<ReturnType<typeof createToken>>>(vi.mocked(createToken));
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    await wait();
    await press("Anlegen");

    await answers[0]!(created);
    expect(tokenField()).toBeNull();
    expect(disabled("Abbrechen")).toBe("true");
  });

  it("opens nothing for a token that arrives after closing", async () => {
    const answers = held<Awaited<ReturnType<typeof createToken>>>(vi.mocked(createToken));
    renderWithMessages(<ApiTokens tokens={[]} username="demo" />);
    await create();
    await wait();
    await press("Abbrechen");
    await press("Neuer Zugang");
    refresh.mockReset();

    await answers[0]!(created);
    expect(tokenField()).toBeNull();
    expect(document.body.innerHTML).not.toContain(token);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("leaves no timer behind", async () => {
    held<boolean>(vi.mocked(revokeToken));
    const { unmount } = renderWithMessages(<ApiTokens tokens={[active]} username="demo" />);
    await press("Demo agent: Widerrufen");
    await press("Widerrufen");
    refresh.mockReset();
    unmount();
    await wait();

    expect(refresh).not.toHaveBeenCalled();
  });
});
