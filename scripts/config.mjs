/**
 * Shared configuration loader. Every script reads this instead of hardcoding
 * project specifics — it is the only file that knows anything about a given site.
 *
 * Looks for i18n.config.json in the project root (or $I18N_CONFIG).
 */

import { readFileSync, existsSync, readdirSync } from 'fs';
import { join, resolve } from 'path';

import { loadGlossary } from './glossary.mjs';
import { TITLE_MAX_WIDTH, DESCRIPTION_MAX_WIDTH } from './fit.mjs';

const ROOT = process.env.I18N_ROOT ? resolve(process.env.I18N_ROOT) : process.cwd();
const CONFIG_PATH = process.env.I18N_CONFIG ? resolve(process.env.I18N_CONFIG) : join(ROOT, 'i18n.config.json');

if (!existsSync(CONFIG_PATH)) {
  console.error(`No config at ${CONFIG_PATH}.
Copy config.example.json to i18n.config.json and fill it in.`);
  process.exit(1);
}

const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8'));

/** Absolute path to the built site. */
export const BUILD_DIR = resolve(ROOT, raw.buildDir ?? 'dist');

/** Canonical origin, no trailing slash. */
export const BASE_URL = String(raw.baseUrl ?? '').replace(/\/$/, '');
if (!BASE_URL) {
  console.error('config.baseUrl is required (e.g. "https://example.com")');
  process.exit(1);
}

export const I18N_DIR = resolve(ROOT, raw.i18nDir ?? 'i18n');
export const TM_DIR = join(I18N_DIR, 'tm');
export const SEG_DIR = join(I18N_DIR, 'segments');
export const SOURCE_FILE = join(I18N_DIR, 'source.json');

/**
 * Locales: [{ hreflang, pathCode, nativeLabel }]
 *   hreflang    what goes in <link hreflang> and <html lang> — ISO 639-1,
 *               region UPPERCASE (pt-BR), script where it matters (zh-Hant)
 *   pathCode    the URL segment, e.g. /pt-br/…
 *   nativeLabel the language's name in its own language, for the picker
 */
export const LOCALES = (() => {
  const src = raw.locales;
  if (Array.isArray(src)) return src;
  if (typeof src === 'string') {
    const p = resolve(ROOT, src);
    if (!existsSync(p)) {
      console.error(`config.locales points at ${p}, which does not exist`);
      process.exit(1);
    }
    const text = readFileSync(p, 'utf8');
    // Accept JSON, or scrape a TS/JS file for the three fields (any order).
    if (p.endsWith('.json')) return JSON.parse(text);
    return text
      .split('\n')
      .map((l) => {
        const h = /hreflang:\s*'([^']+)'/.exec(l)?.[1];
        const pc = /pathCode:\s*'([^']+)'/.exec(l)?.[1];
        const nl = /nativeLabel:\s*'([^']+)'/.exec(l)?.[1];
        return h && pc ? { hreflang: h, pathCode: pc, nativeLabel: nl ?? pc } : null;
      })
      .filter(Boolean);
  }
  console.error('config.locales must be an array or a path to a file');
  process.exit(1);
})();

export const BY_PATH = Object.fromEntries(LOCALES.map((r) => [r.pathCode, r]));
export const LOCALE_DIRS = new Set(LOCALES.map((r) => r.pathCode));

/** Locales written right-to-left. Drives dir="rtl" and a prompt hint. */
export const RTL = new Set(raw.rtlLocales ?? ['ar', 'fa', 'he', 'ur', 'ps', 'sd', 'ug', 'yi']);

/**
 * Page list. Two sources:
 *   "build"   derive from the build output — every dir containing index.html
 *   <path>    a file listing slugs (JSON array, or a TS/JS array of strings)
 *
 * `exclude` drops pages that must never be localised: 404 handlers, CMS admin
 * shells, anything noindexed. Matched against the first path segment.
 */
/** First path segments never localised. */
export const EXCLUDED = new Set(raw.pages?.exclude ?? ['404']);

export function getPages() {
  const cfg = raw.pages ?? { source: 'build' };
  const exclude = EXCLUDED;

  let slugs;
  if (cfg.source === 'build' || !cfg.source) {
    slugs = readdirSync(BUILD_DIR, { recursive: true })
      .filter((p) => typeof p === 'string' && /(^|\/)index\.html$/.test(p))
      .map((p) => p.replace(/(^|\/)index\.html$/, '').replace(/\/$/, ''))
      // Never treat previously built locale output as source (see failure-modes.md).
      .filter((s) => !LOCALE_DIRS.has(s.split('/')[0]));
  } else {
    const p = resolve(ROOT, cfg.source);
    const text = readFileSync(p, 'utf8');
    if (p.endsWith('.json')) {
      slugs = JSON.parse(text);
    } else {
      // Scope to ONE exported array. Scanning the whole file sweeps up every other
      // quoted string in it — on the reference project that silently added the 55
      // language codes to the 238 page slugs and produced 294 "pages".
      const name = cfg.export ?? 'SITEMAP_SLUGS';
      const m = new RegExp(`${name}[^=]*=\\s*\\[([\\s\\S]*?)\\n\\];`).exec(text);
      if (!m) {
        console.error(`Could not find exported array "${name}" in ${p}.
Set pages.export to the correct name, or use a .json list.`);
        process.exit(1);
      }
      slugs = [...m[1].matchAll(/'([^']*)'/g)].map((x) => x[1]);
    }
  }

  return [...new Set(slugs)].filter((s) => !exclude.has(s.split('/')[0])).sort();
}

/** Strings that are correct unchanged in every language. */
export const DNT = {
  brands: raw.doNotTranslate?.brands ?? [],
  formats: raw.doNotTranslate?.formats ?? ['PDF', 'DOCX', 'XLSX', 'PPTX', 'CSV', 'TXT', 'JSON', 'HTML', 'XML'],
};

/**
 * Glossary — the term base. Array inline, or a path to a JSON file holding one.
 *
 * `doNotTranslate` is folded in as case-sensitive "keep" rules, so every existing config
 * gains word-boundary matching and, for the first time, a check that its brands actually
 * survived translation. Before 2.0 the brand list was matched against the whole trimmed
 * unit and otherwise existed only as a sentence in the prompt; nothing verified the
 * outcome. An explicit glossary entry for the same term wins, so a config can override
 * the inherited default without deleting it from doNotTranslate.
 */
export const GLOSSARY = (() => {
  const { terms, problems } = loadGlossary(raw.glossary, ROOT, resolve);

  const named = new Set(terms.map((t) => t.source));
  const inherited = loadGlossary(
    [...DNT.brands, ...DNT.formats]
      .filter((sourceText) => typeof sourceText === 'string' && sourceText.trim() && !named.has(sourceText))
      .map((sourceText) => ({ source: sourceText, rule: 'keep' })),
    ROOT,
    resolve
  ).terms;

  const all = [...terms, ...inherited].sort((a, b) => b.source.length - a.source.length);
  if (problems.length) {
    for (const p of problems.slice(0, 10)) console.warn(`  glossary: ${p}`);
    if (problems.length > 10) console.warn(`  glossary: ${problems.length - 10} more`);
  }
  return all;
})();

/**
 * Locale conventions applied to translated text at build time.
 *
 * FORMATTING ONLY. `currency: "format"` rewrites how an amount is written — symbol
 * placement, separators, spacing — and never what it is worth. There is no "convert"
 * value and there is not going to be one: converting a price at a rate baked into a
 * build is how a translation tool starts publishing wrong offers. Amounts are reported
 * to i18n/locale-format.json instead, for a human to price per market.
 *
 * `units` is reserved and unimplemented. It is accepted so a config written now keeps
 * parsing when unit conversion lands, and it does nothing today.
 */
export const LOCALE_FORMAT = (() => {
  // false or "off" switches the whole thing off: no text is rewritten.
  const raw_ =
    raw.localeFormat === false || raw.localeFormat === 'off'
      ? { numbers: false, percent: false, currency: 'off' }
      : (raw.localeFormat ?? {});
  const cfg = {
    numbers: raw_.numbers ?? true,
    percent: raw_.percent ?? true,
    currency: raw_.currency === 'off' ? 'off' : 'format',
    units: 'off',
  };
  if (raw_.currency && raw_.currency !== 'off' && raw_.currency !== 'format') {
    console.error(
      `config.localeFormat.currency must be "format" or "off" (got "${raw_.currency}"). ` +
        'Currency conversion is deliberately not supported.'
    );
    process.exit(1);
  }
  if (raw_.units && raw_.units !== 'off') {
    console.warn('  localeFormat.units is reserved and not implemented yet — ignored');
  }
  cfg.enabled = cfg.numbers || cfg.percent || cfg.currency === 'format';
  return cfg;
})();

/**
 * Model and provider.
 *
 * Both are optional and each can imply the other. `MODEL` stays undefined when the
 * config does not set one, so translate.mjs can fall back to the resolved provider's
 * own default rather than to a Gemini model id that would be wrong for Claude.
 * See scripts/providers/index.mjs for how a missing `provider` is inferred.
 */
export const MODEL = raw.model ?? null;
export const PROVIDER = raw.provider ?? null;

/**
 * Override the model API host — required for local models, Azure, and gateways.
 * The config key is `apiBaseUrl`, deliberately NOT `baseUrl`: that one is the SITE's
 * canonical origin (line 26). Sharing the key would mean pointing at a local model
 * also rewrote every canonical, hreflang and sitemap URL on the site.
 */
export const API_BASE_URL = raw.apiBaseUrl ?? null;

/** Read the key from a different environment variable than the provider's default. */
export const API_KEY_ENV = raw.apiKeyEnv ?? null;

/** OpenAI-compatible only: 'schema' | 'object' | 'none'. See providers/openai.mjs. */
export const JSON_MODE = raw.jsonMode ?? null;

/**
 * USD per million tokens, [input, output]. Set this when you want a cost estimate for a
 * provider the built-in tables do not cover — a gateway, a local model, a new tier.
 */
export const PRICING =
  raw.pricing && raw.pricing.in != null && raw.pricing.out != null
    ? [Number(raw.pricing.in), Number(raw.pricing.out)]
    : null;
export const ROOT_DIR = ROOT;

/**
 * Site identity, used to compose the translation prompt. A translator that knows what
 * kind of product it is translating makes better register and terminology choices —
 * and without these the prompt would have to describe some other company's site.
 */
export const SITE_NAME = raw.siteName ?? new URL(BASE_URL).hostname;
export const SITE_DESCRIPTION = raw.siteDescription ?? '';

/** The language the built site is written in. Also stated in the prompt. */
export const SOURCE_LANGUAGE = raw.sourceLanguage ?? 'English';

/**
 * Attribution and limit hints. See scripts/credit.mjs for what each one does and
 * why the defaults are what they are; the README documents all five openly.
 *
 *   "credit": {
 *     "generatorTag":  true,    <meta name="generator"> — same mechanism as Astro/Hugo/WP
 *     "htmlComment":   true,    one HTML comment per page, no link
 *     "visibleLink":   false,   opt-in, and you place the slot yourself
 *     "console":       true,    the sign-off line when a run finishes
 *     "upsellHints":   true     notes when this pipeline hits a real limit
 *   }
 */
export const CREDIT = {
  generatorTag: raw.credit?.generatorTag ?? true,
  htmlComment: raw.credit?.htmlComment ?? true,
  visibleLink: raw.credit?.visibleLink ?? false,
  console: raw.credit?.console ?? true,
  upsellHints: raw.credit?.upsellHints ?? true,
};

/** hreflang code of the language the site is built in. */
export const SOURCE_LOCALE = raw.sourceLocale ?? 'en';

/** "never" strips the trailing slash from internal links on localised pages. */
export const TRAILING_SLASH = raw.trailingSlash === 'never' ? 'never' : 'keep';

/** Extra hosts (besides baseUrl's) whose links count as internal. */
export const INTERNAL_HOSTS = (raw.internalHosts ?? []).map((h) => String(h).toLowerCase());

/**
 * Links to another host that carries the language in a query parameter, e.g.
 * { "host": "app.example.com", "param": "locale" } turns ?locale=en into ?locale=fr.
 */
export const LINK_PARAMS = (raw.linkParams ?? []).filter((r) => r?.host && r?.param);

/** "page": WebPage and WebSite URLs only. "all": every URL that points at a localised page. */
export const JSONLD_URLS = raw.jsonldUrls === 'all' ? 'all' : 'page';

/**
 * Classes that mark a subtree as not to be translated, in addition to translate="no".
 * "notranslate" is the convention most translation tools already honour.
 */
export const NO_TRANSLATE_CLASSES = new Set(raw.noTranslateClasses ?? ['notranslate']);

/**
 * Shorten translated titles and descriptions to search-snippet widths (see fit.mjs).
 * false (default) | true | { "title": 60, "description": 155 }
 */
export const FIT_SNIPPETS = raw.fitSnippets
  ? {
      title: Number(raw.fitSnippets.title ?? TITLE_MAX_WIDTH),
      description: Number(raw.fitSnippets.description ?? DESCRIPTION_MAX_WIDTH),
    }
  : null;

/** Settings of the `conveythis` provider. See references/providers.md. */
export const CONVEYTHIS = raw.conveythis ?? {};
