// Splits the text at white space. All phrases are matched against whole tokens,
// so nothing is found inside a word such as "Morgenrunde" or "me@example.org".

export type Token = {
  /** Position in the original text, in UTF-16 code units, as `slice` uses them. */
  start: number;
  end: number;
  /** In NFC and lower case. */
  lower: string;
  /** `lower` without punctuation at its end. */
  word: string;
  /** `word` with the capitals as written, in NFC. */
  original: string;
  /** Where `word` ends in the original text. */
  wordEnd: number;
  /** Whether nothing follows the word, so that a phrase can continue. */
  open: boolean;
  /** Whether the token begins with a capital letter and is not all capitals. */
  capitalised: boolean;
  /** The name of a quoted project such as `@"Home office"`. */
  quotedProject: string | null;
};

const punctuation = ",.;:!?";
/** Longer than any project name, so that the search stays short. */
const maxQuoted = 210;
const closingQuotes: Record<string, string> = { '"': '"', "“": "”", "„": "“”" };

function makeToken(text: string, start: number, end: number, quotedProject: string | null): Token {
  const raw = text.slice(start, end);
  // A loop, because `/[,.]+$/` takes quadratic time on a long run of punctuation.
  let length = raw.length;
  while (length > 0 && punctuation.includes(raw.charAt(length - 1))) length -= 1;
  const lower = raw.normalize("NFC").toLowerCase();
  const original = raw.slice(0, length).normalize("NFC");
  const first = raw.charAt(0);
  return {
    start,
    end,
    lower,
    word: original.toLowerCase(),
    original,
    wordEnd: start + length,
    open: length === raw.length,
    capitalised:
      first !== first.toLowerCase() && raw.slice(0, length) !== raw.slice(0, length).toUpperCase(),
    quotedProject,
  };
}

/** A token for `@"name"` at `start`, or `null` if the quote is not closed. */
function quotedToken(text: string, start: number): Token | null {
  const closing = closingQuotes[text.charAt(start + 1)];
  if (text.charAt(start) !== "@" || !closing) return null;
  const limit = Math.min(text.length, start + maxQuoted);
  for (let index = start + 2; index < limit; index += 1) {
    if (!closing.includes(text.charAt(index))) continue;
    let end = index + 1;
    while (end < text.length && punctuation.includes(text.charAt(end))) end += 1;
    // Something is attached to the closing quote, so this is not the form.
    if (end < text.length && !/\s/.test(text.charAt(end))) return null;
    const token = makeToken(text, start, end, text.slice(start + 2, index));
    return { ...token, wordEnd: index + 1, open: end === index + 1 };
  }
  return null;
}

export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const words = /\S+/g;
  for (let match = words.exec(text); match; match = words.exec(text)) {
    const quoted = quotedToken(text, match.index);
    const token = quoted ?? makeToken(text, match.index, words.lastIndex, null);
    words.lastIndex = token.end;
    tokens.push(token);
  }
  return tokens;
}
