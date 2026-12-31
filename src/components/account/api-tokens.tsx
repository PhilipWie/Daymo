"use client";

// The tokens for agents, in the settings (M-MCP-02).
import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";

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

/** A token as the list shows it, with its times already written out. */
export type ApiTokenView = {
  id: string;
  name: string;
  scope: ApiTokenScope;
  created: string;
  lastUsed: string | null;
  revoked: string | null;
};

export function ApiTokens({ tokens }: { tokens: ApiTokenView[] }) {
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
        <NewToken onClose={() => setCreating(false)} returnFocus={() => [add.current]} />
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
 * The form, and after it the new token. The token is only held here, so it is
 * gone once the dialog closes or the page is left.
 */
function NewToken({
  onClose,
  returnFocus,
}: {
  onClose: () => void;
  returnFocus: () => (Element | null)[];
}) {
  const t = useTranslations("ApiTokens");
  const router = useRouter();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<ApiTokenScope>("read");
  const [nameWrong, setNameWrong] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  const [token, setToken] = useState<string>();
  const [copied, setCopied] = useState<{ count: number; ok?: boolean }>({ count: 0 });
  const announcement = useAnnouncement(
    copied.ok ? t("copied") : token && !copied.count ? t("createdTitle") : "",
    token,
    copied.count,
  );
  const nameField = useRef<HTMLInputElement>(null);
  const tokenField = useRef<HTMLInputElement>(null);
  // At once, before the next render, against a double submit.
  const sending = useRef(false);

  useEffect(() => tokenField.current?.focus(), [token]);
  // Also not kept in the copy of the page that the browser may show again.
  useEffect(() => {
    window.addEventListener("pagehide", onClose);
    return () => window.removeEventListener("pagehide", onClose);
  }, [onClose]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (sending.current) return;
    setFailure(undefined);
    const input = newApiTokenSchema.safeParse({ name, scope });
    setNameWrong(!input.success);
    if (!input.success) return nameField.current?.focus();
    if (!navigator.onLine) return setFailure(t("offline"));
    sending.current = true;
    setPending(true);
    try {
      const result = await createToken(input.data);
      if (result.status === "ok") setToken(result.token);
      else if (result.status === "full") setFailure(t("full", { max: maxActiveApiTokens }));
      else setNameWrong(true);
    } catch {
      // It may have been created all the same.
      setFailure(t("createFailed"));
      router.refresh();
    } finally {
      sending.current = false;
      setPending(false);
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
        if (!sending.current) onClose();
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
  const [failure, setFailure] = useState<string>();
  const [pending, setPending] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const sending = useRef(false);

  async function revoke() {
    if (sending.current) return;
    setFailure(undefined);
    if (!navigator.onLine) return setFailure(t("offline"));
    sending.current = true;
    setPending(true);
    try {
      if (await revokeToken(token.id)) return onRevoked();
      setFailure(t("revokeFailed"));
    } catch {
      setFailure(t("revokeFailed"));
    } finally {
      sending.current = false;
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("revokeTitle")}
      initialFocus={cancel}
      returnFocus={returnFocus}
    >
      <div className="flex flex-col gap-3">
        <p className="break-words">{t("revokeQuestion", { name: token.name })}</p>
        {failure && <FailureMessage failure={failure} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancel} variant="secondary" onClick={onClose}>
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
