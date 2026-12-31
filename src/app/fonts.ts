// The build downloads the fonts, and the app serves them itself: no browser
// contacts Google. Both are under the SIL Open Font License.
import { Bricolage_Grotesque, Instrument_Sans } from "next/font/google";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-bricolage",
});

const body = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-instrument-sans",
});

/** For the `html` element, where `globals.css` reads the variables. */
export const fontClassName = `${display.variable} ${body.variable}`;
