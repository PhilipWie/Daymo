"use client";

// The tokens for agents, in the settings (M-MCP-02).
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { createToken, revokeToken } from "@/app/(app)/settings/actions";
import { Button } from "@/components/ui/button";
import { Section } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { FailureMessage } from "@/components/ui/failure-message";
import { Pill } from "@/components/ui/pill";
import { Select } from "@/components/ui/select";
import { TextField } from "@/components/ui/text-field";
import { useAnnouncement } from "@/components/ui/use-announcement";
import {
  apiTokenNameMaxLength,
  apiTokenScopes,
  maxActiveApiTokens,
  newApiTokenSchema,
  type ApiTokenScope,
} from "@/lib/api-token";
import { currentPasswordMaxLength } from "@/lib/credentials";
import { SEND_TIMEOUT } from "@/lib/changes/send-queue";

/** A token as the list shows it, with its times already written out. */
export type ApiTokenView = {
  id: string;
  name: string;
  scope: ApiTokenScope;
  created: string;
  lastUsed: string | null;
  revoked: string | null;
};

export function ApiTokens({ tokens, username }: { tokens: ApiTokenView[]; username: string }) {
  const t = useTranslations("ApiTokens");
  const [creating, setCreating] = useState(false);
  const [asked, setAsked] = useState<ApiTokenView>();
  // Counts the revocations, so that each one is announced.
  const [done, setDone] = useState({ count: 0, name: "" });
  const announcement = useAnnouncement(
    done.count ? t("revoked", { name: done.name }) : "",
    done.count,
  );
  const add = useRef<HTMLButtonElement>(null);
  const revokedNow = useRef(false);

  return (
    <Section title={t("title")}>
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-3.5 py-2.5">
        <p className="min-w-0 flex-[1_1_10rem] text-sm text-muted">{t("hint")}</p>
        <Button ref={add} variant="secondary" onClick={() => setCreating(true)}>
          <Plus aria-hidden="true" className="size-5" />
          {t("new")}
        </Button>
      </div>
      {tokens.length === 0 ? (
        <p className="px-3.5 pt-1 pb-3.5">{t("empty")}</p>
      ) : (
        <ul>
          {tokens.map((token) => (
            <li
              key={token.id}
              className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 px-3.5 py-2.5"
            >
              <div className="min-w-0 flex-[1_1_12rem]">
                <p className="font-medium wrap-anywhere">{token.name}</p>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
                  <Pill tone={token.revoked ? "neutral" : "accent"}>{t(token.scope)}</Pill>
                  <span>{t("created", { when: token.created })}</span>
                  <span>
                    {token.lastUsed ? t("lastUsed", { when: token.lastUsed }) : t("neverUsed")}
                  </span>
                  <span>
                    {token.revoked ? t("revokedAt", { when: token.revoked }) : t("active")}
                  </span>
                </div>
              </div>
              {!token.revoked && (
                <Button
                  variant="soft"
                  aria-label={t("revokeName", { name: token.name })}
                  onClick={() => {
                    revokedNow.current = false;
                    setAsked(token);
                  }}
                >
                  {t("revoke")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
      {creating && (
        // Safari does not focus a clicked button, so the way back is named.
        <NewToken
          username={username}
          onClose={() => setCreating(false)}
          returnFocus={() => [add.current]}
        />
      )}
      {asked && (
        <Revoke
          key={asked.id}
          token={asked}
          onClose={() => setAsked(undefined)}
          onRevoked={() => {
            revokedNow.current = true;
            setDone(({ count }) => ({ count: count + 1, name: asked.name }));
            setAsked(undefined);
          }}
          // Its button is gone with the revocation.
          returnFocus={() => (revokedNow.current ? [add.current] : [])}
        />
      )}
    </Section>
  );
}

/**
 * Locks a dialog while its request is on the way, but never for longer than
 * `SEND_TIMEOUT`, after which it can be closed or the request sent again.
 */
function useSending() {
  const [pending, setPending] = useState(false);
  // At once, before the next render, against a double submit.
  const locked = useRef(false);
  const attempt = useRef(0);
  const open = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
      clearTimeout(timer.current);
    };
  }, []);

  function unlock() {
    clearTimeout(timer.current);
    locked.current = false;
    setPending(false);
  }

  /**
   * Returns what the answer calls first. It is false if the dialog is closed or
   * a newer request was sent, so that the answer is not shown.
   */
  function lock(onTimeout: () => void) {
    const mine = ++attempt.current;
    locked.current = true;
    setPending(true);
    timer.current = setTimeout(() => {
      unlock();
      onTimeout();
    }, SEND_TIMEOUT);
    return () => {
      if (!open.current || mine !== attempt.current) return false;
      unlock();
      return true;
    };
  }

  return { pending, locked, lock };
}

/**
 * The form, and after it the new token. The token is only held here, so it is
 * gone once the dialog closes or the page is left.
 */
function NewToken({
  username,
  onClose,
  returnFocus,
}: {
  username: string;
  onClose: () => void;
  returnFocus: () => (Element | null)[];
}) {
  const t = useTranslations("ApiTokens");
  const account = useTranslations("Account");
  const router = useRouter();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiTokenScope>("read");
  const [nameWrong, setNameWrong] = useState(false);
  const [password, setPassword] = useState("");
  // Counted, so that the same error is announced again.
  const [passwordError, setPasswordError] = useState({ count: 0, text: "" });
  const [failure, setFailure] = useState<string>();
  const { pending, locked, lock } = useSending();
  const [token, setToken] = useState<string>();
  const [copied, setCopied] = useState<{ count: number; ok?: boolean }>({ count: 0 });
  const announcement = useAnnouncement(
    copied.ok ? t("copied") : token ? (copied.count ? "" : t("createdTitle")) : passwordError.text,
    token,
    // Both only grow, so each new copy and each new error is announced.
    copied.count + passwordError.count,
  );
  const nameField = useRef<HTMLInputElement>(null);
  const tokenField = useRef<HTMLInputElement>(null);
  const passwordField = useRef<HTMLInputElement>(null);

  useEffect(() => tokenField.current?.focus(), [token]);
  // Also not kept in the copy of the page that the browser may show again.
  useEffect(() => {
    // At once: the browser may freeze the page before React renders by itself.
    const leave = () => flushSync(onClose);
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [onClose]);

  /** Shows the error at the field and goes there. */
  function rejectPassword(text: string) {
    // At once, so that the field has its error when it gets the focus.
    flushSync(() => setPasswordError(({ count }) => ({ count: count + 1, text })));
    passwordField.current?.focus();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (locked.current) return;
    setFailure(undefined);
    const input = newApiTokenSchema.safeParse({ name, scope });
    // At once, so that the field has its error when it gets the focus.
    flushSync(() => setNameWrong(!input.success));
    setPasswordError(({ count }) => ({ count, text: "" }));
    if (!password) rejectPassword(t("passwordMissing"));
    if (!input.success) return nameField.current?.focus();
    if (!password) return;
    if (!navigator.onLine) return setFailure(t("offline"));
    // It may have been created all the same.
    const failed = () => {
      setFailure(t("createFailed"));
      router.refresh();
    };
    const answered = lock(failed);
    try {
      const result = await createToken({ ...input.data, currentPassword: password });
      // Nothing opens late, but the list shows what was created.
      if (!answered()) return router.refresh();
      setFailure(undefined);
      if (result.status === "ok") {
        setPassword("");
        setToken(result.token);
      } else if (result.status === "wrongPassword") {
        setPassword("");
        rejectPassword(account("wrongPassword"));
      } else if (result.status === "limited") {
        setFailure(account("limited", { minutes: result.retryInMinutes }));
      } else if (result.status === "full") setFailure(t("full", { max: maxActiveApiTokens }));
      else setNameWrong(true);
    } catch {
      if (answered()) failed();
      else router.refresh();
    }
  }

  async function copy() {
    let ok = true;
    try {
      // Missing without HTTPS.
      await navigator.clipboard.writeText(token!);
    } catch {
      ok = false;
      tokenField.current?.focus();
      tokenField.current?.select();
    }
    setCopied(({ count }) => ({ count: count + 1, ok }));
  }

  return (
    <Dialog
      open
      // Not while it is on its way: the token would be lost.
      onClose={() => {
        if (!locked.current) onClose();
      }}
      title={t(token ? "createdTitle" : "new")}
      initialFocus={nameField}
      returnFocus={returnFocus}
    >
      {token ? (
        <div className="flex flex-col gap-3">
          <TextField
            ref={tokenField}
            label={t("token")}
            hint={t("tokenHint")}
            value={token}
            readOnly
            autoComplete="off"
            spellCheck={false}
            className="font-mono"
            onFocus={(event) => event.target.select()}
          />
          {copied.ok === false && <FailureMessage failure={t("copyFailed")} />}
          {copied.ok && <p>{t("copied")}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={copy}>
              {t("copy")}
            </Button>
            <Button onClick={onClose}>{t("done")}</Button>
          </div>
        </div>
      ) : (
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <TextField
            ref={nameField}
            label={t("name")}
            value={name}
            maxLength={apiTokenNameMaxLength}
            autoComplete="off"
            error={nameWrong ? t("nameError", { max: apiTokenNameMaxLength }) : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          <Select
            label={t("scope")}
            value={scope}
            onChange={setScope}
            options={apiTokenScopes.map((value) => ({ value, label: t(value) }))}
          />
          {/* Tells password managers that the name above is not the account. */}
          <input type="text" autoComplete="username" value={username} readOnly className="hidden" />
          <TextField
            ref={passwordField}
            label={account("currentPassword")}
            hint={t("passwordHint")}
            type="password"
            autoComplete="current-password"
            value={password}
            maxLength={currentPasswordMaxLength}
            error={passwordError.text || undefined}
            announced
            onChange={(event) => setPassword(event.target.value)}
          />
          {failure && <FailureMessage failure={failure} />}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onClose} aria-disabled={pending}>
              {t("cancel")}
            </Button>
            <Button type="submit" pending={pending}>
              {t("create")}
            </Button>
          </div>
        </form>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </Dialog>
  );
}

type RevokeProps = {
  token: ApiTokenView;
  onClose: () => void;
  onRevoked: () => void;
  returnFocus: () => (Element | null)[];
};

function Revoke({ token, onClose, onRevoked, returnFocus }: RevokeProps) {
  const t = useTranslations("ApiTokens");
  const router = useRouter();
  const [failure, setFailure] = useState<string>();
  const { pending, locked, lock } = useSending();
  const cancel = useRef<HTMLButtonElement>(null);

  async function revoke() {
    if (locked.current) return;
    setFailure(undefined);
    if (!navigator.onLine) return setFailure(t("offline"));
    const failed = () => {
      setFailure(t("revokeFailed"));
      router.refresh();
    };
    const answered = lock(failed);
    try {
      const revoked = await revokeToken(token.id);
      // A late answer must not close the dialog of another token.
      if (!answered()) return router.refresh();
      if (revoked) onRevoked();
      else failed();
    } catch {
      if (answered()) failed();
      else router.refresh();
    }
  }

  return (
    <Dialog
      open
      // Not while it is on its way, so that a failure is not lost.
      onClose={() => {
        if (!locked.current) onClose();
      }}
      title={t("revokeTitle")}
      initialFocus={cancel}
      returnFocus={returnFocus}
    >
      <div className="flex flex-col gap-3">
        <p className="break-words">{t("revokeQuestion", { name: token.name })}</p>
        {failure && <FailureMessage failure={failure} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancel} variant="secondary" onClick={onClose} aria-disabled={pending}>
            {t("cancel")}
          </Button>
          <Button variant="danger" pending={pending} onClick={revoke}>
            {t("revoke")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
