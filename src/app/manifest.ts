import type { MetadataRoute } from "next";

import { appName } from "@/lib/app";
import { themeColors } from "@/lib/theme";

// No translated text: browsers fetch the manifest without cookies, so it could
// not follow the chosen language. It takes one colour only. In the running app,
// the `theme-color` of the page replaces it, also for the dark theme.
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: appName,
    short_name: appName,
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: themeColors.green.light,
    theme_color: themeColors.green.light,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
