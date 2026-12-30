import { parse, TYPE, type MessageFormatElement } from "@formatjs/icu-messageformat-parser";
import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";

import { formatNumber } from "@/lib/format";
import { locales } from "@/lib/locale";

import de from "./de.json";
import en from "./en.json";

const messages = { de, en } satisfies Record<(typeof locales)[number], unknown>;

/** Maps each dot-separated key to its text. */
function flatten(tree: object, prefix = ""): Map<string, unknown> {
  return new Map(
    Object.entries(tree).flatMap(([key, value]) =>
      typeof value === "object" && value !== null
        ? [...flatten(value, `${prefix}${key}.`)]
        : [[`${prefix}${key}`, value] as const],
    ),
  );
}

/** The arguments and tags of an ICU message, such as `count:plural`. */
function icuArguments(message: string): string[] {
  const found = new Set<string>();
  const visit = (elements: MessageFormatElement[]) => {
    for (const element of elements) {
      if (element.type === TYPE.literal || element.type === TYPE.pound) continue;
      found.add(`${element.value}:${TYPE[element.type]}`);
      if (element.type === TYPE.tag) visit(element.children);
      if (element.type === TYPE.plural || element.type === TYPE.select) {
        Object.values(element.options).forEach((option) => visit(option.value));
      }
    }
  };
  visit(parse(message));
  return [...found].sort();
}

/** Arguments that next-intl would format itself, bypassing `@/lib/format`. */
function formattedArguments(message: string): string[] {
  return icuArguments(message).filter((argument) => /:(date|time|number)$/.test(argument));
}

const reference = flatten(messages.de);

describe.each(locales)("messages/%s.json", (locale) => {
  const texts = flatten(messages[locale]);

  it("has the same keys as the German file", () => {
    expect([...texts.keys()].sort()).toEqual([...reference.keys()].sort());
  });

  it("has a text for every key", () => {
    const empty = [...texts].filter(([, text]) => typeof text !== "string" || !text.trim());

    expect(empty).toEqual([]);
  });

  it("leaves dates, times and numbers to @/lib/format", () => {
    for (const [key, text] of texts) {
      expect(formattedArguments(String(text)), key).toEqual([]);
    }
  });

  it("has the same ICU arguments as the German file", () => {
    for (const [key, text] of texts) {
      expect(icuArguments(String(text)), key).toEqual(icuArguments(String(reference.get(key) ?? "")));
    }
  });
});

describe("icuArguments", () => {
  it("finds arguments and tags, also inside plural branches", () => {
    expect(icuArguments("{n, plural, one {<b>{name}</b>} other {# more}}")).toEqual([
      "b:tag",
      "n:plural",
      "name:argument",
    ]);
  });
});

describe("formattedArguments", () => {
  it.each(["{d, date, short}", "{t, time}", "{n, number}", "{g, select, a {{n, number}} other {}}"])(
    "finds %s",
    (message) => {
      expect(formattedArguments(message)).toHaveLength(1);
    },
  );

  it("allows plural and select", () => {
    expect(formattedArguments("{n, plural, one {#} other {{g, select, other {#}}}}")).toEqual([]);
  });
});

// next-intl formats `#` itself, with `de` or `en`. That has to match our helper.
describe("# in a plural", () => {
  it.each(locales)("groups digits like formatNumber in %s", (locale) => {
    const t = createTranslator({ locale, messages: { n: "{n, plural, other {#}}" } as never });

    expect(t("n" as never, { n: 1234.5 } as never)).toBe(formatNumber(1234.5, { locale }));
  });
});
