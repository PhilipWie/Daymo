"use client";

import { useLocale } from "next-intl";
import { useEffect } from "react";

import { preferenceCookieMaxAge } from "@/lib/app";
import { localeCookieName, parseLocaleCookie } from "@/lib/locale";

/** Registers the service worker, and keeps what the offline page needs up to date. */
export function PwaSetup() {
  const locale = useLocale();

  // The offline page only has the cookie. The language of the user may have been
  // changed on another device since this one stored it.
  useEffect(() => {
    if (parseLocaleCookie(document.cookie) === locale) return;
    document.cookie = `${localeCookieName}=${locale}; path=/; max-age=${preferenceCookieMaxAge}; samesite=lax`;
  }, [locale]);

  useEffect(() => {
    // Missing without HTTPS, except on the loopback address.
    if (!("serviceWorker" in navigator)) return;

    if (process.env.NODE_ENV !== "production") {
      // Left over from a production build on the same address.
      void navigator.serviceWorker.getRegistration("/").then((found) => found?.unregister());
      return;
    }

    const register = () => {
      // Daymo works without it, so a failure only costs the offline page.
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
    return () => window.removeEventListener("load", register);
  }, []);

  return null;
}
