import { THEME } from "@/lib/theme";

const DEFAULT_SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ||
  "https://tadawa.ibrahimraimi.xyz" ||
  "http://localhost:3000";

export function resolveSiteUrl(rawUrl?: string): string {
  const candidate = rawUrl?.trim();
  if (!candidate) return DEFAULT_SITE_URL;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return DEFAULT_SITE_URL;
    }
    return parsed.origin;
  } catch {
    return DEFAULT_SITE_URL;
  }
}

export interface SiteAuthor {
  readonly name: string;
  readonly url: string;
  readonly twitter: string;
}

const AUTHOR: SiteAuthor = {
  name: "Ibrahim Raimi",
  url: "https://ibrahimraimi.xyz",
  twitter: "@ibrahimraimi_",
};

export interface SiteConfig {
  readonly name: string;
  readonly shortName: string;
  readonly tagline: string;
  readonly description: string;
  readonly url: string;
  readonly locale: string;
  readonly themeColor: string;
  readonly backgroundColor: string;
  readonly keywords: readonly string[];
  readonly author: SiteAuthor;
  readonly creator: SiteAuthor;
}

export const siteConfig: SiteConfig = {
  name: "Tàdáwà · Yorùbá Ink",
  shortName: "Yorùbá Ink",
  tagline: "Official Yoruba Alphabet Calligraphy Studio",
  description:
    "An interactive calligraphy brush engine for the official 25-letter Yoruba alphabet — write, trace, practice stroke order, and export ink pieces.",
  url: resolveSiteUrl(process.env.NEXT_PUBLIC_SITE_URL),
  locale: "en_NG",
  themeColor: THEME.backdrop,
  backgroundColor: THEME.backdrop,
  keywords: [
    "Yoruba calligraphy",
    "Yoruba alphabet",
    "Àbídí Yorùbá",
    "Tàdáwà",
    "calligraphy brush engine",
    "Nigerian Yoruba orthography",
    "Yoruba diacritics",
    "Gb digraph",
    "stroke order practice",
    "digital ink studio",
  ],
  author: AUTHOR,
  creator: AUTHOR,
};
