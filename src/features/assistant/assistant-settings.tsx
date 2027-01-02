"use client";

// The key and the model of the assistant, in the settings. The key is only ever
// sent: the server gives back its last four characters alone.
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { Section, settingClass } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { FailureMessage } from "@/components/ui/failure-message";
import { LoadingState } from "@/components/ui/loading-state";
import { TextField } from "@/components/ui/text-field";
import {
  settingsRequestSchema,
  type AssistantModel,
  type AssistantSettings as Settings,
  type SettingsRequest,
} from "@/lib/assistant";
import { formatNumber } from "@/lib/format";

import { loadModels, saveSettings, type Problem } from "./api";
import { useClearChat } from "./assistant-provider";

/** More models than these are only found by searching. */
const SHOWN_MODELS = 50;

type Failed = { text: string; signedOut?: boolean };

export function AssistantSettings({ initial }: { initial: Settings }) {
  const t = useTranslations("Assistant");
  const common = useTranslations("Common");
  const router = useRouter();
  const clearChat = useClearChat();
  const [settings, setSettings] = useState(initial);
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<Failed>();
  const [said, setSaid] = useState("");
  // At once, before the next render, against a double submit.
  const sending = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  const replaceButton = useRef<HTMLButtonElement>(null);
  const modelButton = useRef<HTMLButtonElement>(null);

  const { hasKey, readable, last4, model } = settings;
  const entering = !hasKey || !readable || replacing;

  function reason(problem: Problem | { status: "failed"; kind: string }): Failed {
    if (problem.status === "signed_out") {
      return { text: t("settings.signedOut"), signedOut: true };
    }
    if (problem.status !== "failed") return { text: t(`settings.failure.${problem.status}`) };
    const { kind } = problem;
    const key = `failure.${kind}` as "failure.other";
    return { text: t(t.has(key) ? key : "failure.other") };
  }

  /** Says whether it was saved. */
  async function save(request: SettingsRequest, done: string) {
    if (sending.current) return false;
    sending.current = true;
    setPending(true);
    setFailed(undefined);
    setSaid("");
    const reply = await saveSettings(request);
    sending.current = false;
    setPending(false);
    if (reply.status !== "ok") {
      // A model that is not in the list of OpenRouter, or no longer.
      const unknown = request.type === "model" && reply.status === "refused";
      setFailed(unknown ? { text: t("settings.modelRefused") } : reason(reply));
      return false;
    }
    setSettings(reply.settings);
    // Nothing of a chat outlives its key.
    if (request.type !== "model") clearChat();
    setSaid(done);
    // Today shows the chat or not, as the server renders it.
    router.refresh();
    return true;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const request = settingsRequestSchema.safeParse({ type: "key", key });
    if (!request.success) {
      setFailed({ text: t("settings.invalidKey") });
      return field.current?.focus();
    }
    if (!(await save(request.data, t("settings.saved")))) return field.current?.focus();
    // Not kept, and the field goes.
    flushSync(() => {
      setKey("");
      setReplacing(false);
    });
    replaceButton.current?.focus();
  }

  return (
    <Section title={t("settings.title")}>
      <div className="flex flex-col gap-1 px-3.5 py-2.5 text-sm text-muted">
        <p>{t("settings.what")}</p>
        <p>{t("settings.costs")}</p>
      </div>

      {hasKey && !readable && (
        <div className="px-3.5 py-2">
          <FailureMessage failure={t("settings.unreadable")} />
        </div>
      )}
      {hasKey && (
        <div className={settingClass}>
          <div className="min-w-0">
            <p className="font-medium">{t("settings.key")}</p>
            <p className="text-sm text-muted tabular-nums">
              <span aria-hidden="true">•••• {last4}</span>
              <span className="sr-only">{t("settings.ending", { last4: last4 ?? "" })}</span>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {readable && !replacing && (
              <Button
                ref={replaceButton}
                variant="secondary"
                onClick={() => {
                  setFailed(undefined);
                  flushSync(() => setReplacing(true));
                  field.current?.focus();
                }}
              >
                {t("settings.replace")}
              </Button>
            )}
            <Button variant="soft" onClick={() => setAsking(true)}>
              {t("settings.remove")}
            </Button>
          </div>
        </div>
      )}

      {entering && (
        <form noValidate onSubmit={submit} className="flex flex-col gap-3 px-3.5 py-2.5">
          {!hasKey && <p>{t("settings.noKey")}</p>}
          <TextField
            ref={field}
            label={hasKey ? t("settings.newKey") : t("settings.enterKey")}
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(event) => setKey(event.target.value)}
          />
          {failed && !asking && <FailureMessage failure={failed.text} signedOut={failed.signedOut} />}
          <div className="flex flex-wrap justify-end gap-2">
            {replacing && (
              <Button
                variant="secondary"
                onClick={() => {
                  flushSync(() => {
                    setKey("");
                    setFailed(undefined);
                    setReplacing(false);
                  });
                  replaceButton.current?.focus();
                }}
              >
                {t("settings.cancel")}
              </Button>
            )}
            <Button type="submit" pending={pending}>
              {t("settings.save")}
            </Button>
          </div>
        </form>
      )}

      {hasKey && readable && (
        <div className={settingClass}>
          <div className="min-w-0">
            <p className="font-medium">{t("settings.model")}</p>
            <p className="text-sm text-muted wrap-anywhere">{model ?? t("settings.noModel")}</p>
          </div>
          <Button ref={modelButton} variant="secondary" onClick={() => setChoosing(true)}>
            {t("settings.choose")}
          </Button>
        </div>
      )}
      <p role="status" className="sr-only">
        {pending ? common("pending") : said}
      </p>

      {choosing && (
        <Models
          chosen={model}
          onClose={() => {
            setFailed(undefined);
            setChoosing(false);
          }}
          onChoose={async (id) => {
            if (await save({ type: "model", model: id }, t("settings.chosen"))) setChoosing(false);
          }}
          failed={failed}
          returnFocus={() => [modelButton.current]}
        />
      )}
      <Dialog
        open={asking}
        onClose={() => {
          setFailed(undefined);
          setAsking(false);
        }}
        title={t("settings.removeTitle")}
        returnFocus={() => [replaceButton.current, field.current]}
      >
        <div className="flex flex-col gap-3">
          <p>{t("settings.removeQuestion")}</p>
          {failed && <FailureMessage failure={failed.text} signedOut={failed.signedOut} />}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => setAsking(false)}>
              {t("settings.cancel")}
            </Button>
            <Button
              variant="danger"
              pending={pending}
              onClick={async () => {
                if (!(await save({ type: "remove" }, t("settings.removed")))) return;
                // Before the dialog closes, so that the field is there for the focus.
                flushSync(() => {
                  setReplacing(false);
                  setKey("");
                });
                setAsking(false);
              }}
            >
              {t("settings.remove")}
            </Button>
          </div>
        </div>
      </Dialog>
    </Section>
  );
}

type ModelsProps = {
  chosen: string | null;
  onClose: () => void;
  onChoose: (id: string) => void;
  /** Why the choice was not saved. */
  failed?: Failed;
  returnFocus: () => (Element | null)[];
};

type Loaded = AssistantModel[] | Failed | undefined;

/** The models of OpenRouter that can use tools, read when this opens. */
function Models({ chosen, onClose, onChoose, failed, returnFocus }: ModelsProps) {
  const t = useTranslations("Assistant");
  const locale = useLocale();
  const [models, setModels] = useState<Loaded>();
  const [search, setSearch] = useState("");
  const [attempt, setAttempt] = useState(0);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let over = false;
    void loadModels().then((reply) => {
      if (over) return;
      if (reply.status === "ok") return setModels(reply.models);
      const signedOut = reply.status === "signed_out";
      const kind = reply.status === "failed" ? reply.kind : undefined;
      const key = `failure.${kind}` as "failure.other";
      const why = kind && t.has(key) ? ` ${t(key)}` : "";
      setModels({
        text: signedOut ? t("settings.signedOut") : `${t("settings.listFailed")}${why}`,
        signedOut,
      });
    });
    return () => {
      over = true;
    };
    // Only another attempt reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const price = (perToken: number) =>
    formatNumber(perToken * 1_000_000, {
      locale,
      options: { style: "currency", currency: "USD", maximumFractionDigits: 3 },
    });
  const wanted = search.trim().toLowerCase();
  const found = Array.isArray(models)
    ? models.filter(({ id, name }) => `${name} ${id}`.toLowerCase().includes(wanted))
    : [];

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("settings.choose")}
      initialFocus={field}
      returnFocus={returnFocus}
    >
      <div className="flex flex-col gap-3">
        <TextField
          ref={field}
          type="search"
          label={t("settings.search")}
          autoComplete="off"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {failed && <FailureMessage failure={failed.text} signedOut={failed.signedOut} />}
        {!models ? (
          <LoadingState />
        ) : !Array.isArray(models) ? (
          <>
            <FailureMessage failure={models.text} signedOut={models.signedOut} />
            <Button
              variant="secondary"
              onClick={() => {
                setModels(undefined);
                setAttempt((count) => count + 1);
              }}
            >
              {t("retry")}
            </Button>
          </>
        ) : (
          <>
            <p role="status" className="text-sm text-muted">
              {t("settings.found", { count: found.length })}
              {found.length > SHOWN_MODELS && ` ${t("settings.narrow", { count: SHOWN_MODELS })}`}
            </p>
            <ul className="flex max-h-[50dvh] flex-col gap-1 overflow-y-auto">
              {found.slice(0, SHOWN_MODELS).map((model) => (
                <li key={model.id}>
                  <button
                    type="button"
                    aria-pressed={model.id === chosen}
                    onClick={() => onChoose(model.id)}
                    className="flex min-h-11 w-full cursor-pointer flex-col rounded-item px-3 py-1.5 text-left hover:bg-surface-hover aria-pressed:bg-selected aria-pressed:text-on-selected"
                  >
                    <span className="font-medium wrap-anywhere">{model.name}</span>
                    <span className="text-sm">
                      {model.promptPrice === null || model.completionPrice === null
                        ? t("settings.priceVaries")
                        : t("settings.price", {
                            input: price(model.promptPrice),
                            output: price(model.completionPrice),
                          })}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}
