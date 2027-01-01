/**
 * Everything that gives a translated page its own locale identity: <html lang dir>,
 * canonical, hreflang, Open Graph, JSON-LD and links. Pure: the caller passes the site
 * settings in, so this is testable without a config file.
 *
 * Only values on tags the template already prints are changed. The two things that can be
 * added are `dir="rtl"` and the current-language mark on a language switcher link.
 */

import {
  rewriteTags, parseAttrs, setAttr, setRawAttr, rawAttr, removeAttr, isJsonLd, scriptSafeJson,
  ogLocaleFor,
} from './html.mjs';

/** Files and media never get a language prefix. Neither do Markdown and feeds. */
const FILE_EXT =
  /\.(xml|rss|atom|txt|md|json|csv|ico|png|jpe?g|gif|webp|avif|svg|css|js|mjs|map|woff2?|ttf|eot|pdf|docx?|xlsx?|pptx?|epub|zip|gz|dmg|exe|apk|mp3|mp4|webm|ogg|mov|vtt|webmanifest|wasm)$/i;
// Directories only: "/sitemap" is an ordinary page, and sitemap.xml is caught by its extension.
const ASSET_DIR = /^(_astro|assets|images|fonts|favicon)(\/|$)/;
const FEED = /(^|\/)feed\/?$/i;

const PAGE_TYPES = new Set([
  'WebPage', 'CollectionPage', 'ItemPage', 'AboutPage', 'FAQPage', 'ContactPage', 'ProfilePage',
]);
/** One entity in every language: never relocalised, and neither is anything inside them. */
const ENTITY_TYPES = new Set([
  'Organization', 'Corporation', 'LocalBusiness', 'OnlineBusiness', 'Brand', 'Person',
]);
const ENTITY_FRAGMENT = /^#(organization|website|person|logo)/i;

const hostOf = (url) => {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return '';
  }
};

/**
 * @param {object} site
 *   base          canonical origin, no trailing slash
 *   locales       the configured locale rows
 *   rtl           Set of right-to-left path codes
 *   sourceLocale  hreflang code of the built language ("en")
 *   trailingSlash "keep" | "never"
 *   linkParams    [{ host, param, value: "pathCode"|"hreflang" }]
 *   jsonldUrls    "page" | "all"
 *   excluded      Set of first path segments that are never localised
 *   pages         Set of slugs that get a localised page
 */
export function identityFor(site) {
  const base = site.base.replace(/\/$/, '');
  const baseHost = hostOf(base);
  const internalHosts = new Set([baseHost, ...(site.internalHosts ?? [])]);
  const localeDirs = new Set(site.locales.map((r) => r.pathCode));
  const byHreflang = new Map(site.locales.map((r) => [r.hreflang.toLowerCase(), r]));
  const sourceLocale = (site.sourceLocale ?? 'en').toLowerCase();
  const strip = site.trailingSlash === 'never';
  const excluded = site.excluded ?? new Set();
  const pages = site.pages ?? new Set();

  const localeUrl = (lang, slug) => (slug ? `${base}/${lang}/${slug}` : `${base}/${lang}`);
  const sourceUrl = (slug) => (slug ? `${base}/${slug}` : `${base}/`);

  /** "https://host/a/b/?q#h" -> { origin: "https://host", path: "a/b/", tail: "?q#h" } */
  function split(href) {
    const m = /^((?:https?:)?\/\/[^/?#]*)?([^?#]*)([?#][\s\S]*)?$/i.exec(href);
    const [, origin = '', path = '', tail = ''] = m;
    if (origin && !internalHosts.has(hostOf(origin.startsWith('//') ? `https:${origin}` : origin))) return null;
    // Relative paths ("page", "../x") are left as written.
    if (path && !path.startsWith('/')) return null;
    if (!origin && !path) return null;
    return { origin, path: path.replace(/^\//, ''), tail };
  }

  const bare = (path) => path.replace(/\/+$/, '');

  /** An internal document link with the language prefix, or the href unchanged. */
  function localizeHref(href, lang) {
    if (!href || /^(#|\?|[a-z][a-z0-9+.-]*:(?!\/\/))/i.test(href)) return href;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(href) && !/^https?:\/\//i.test(href)) return href;
    const parts = split(href);
    if (!parts) return href;
    const { origin, path, tail } = parts;

    if (ASSET_DIR.test(path) || FILE_EXT.test(path) || FEED.test(path)) return href;
    const first = path.split('/')[0];
    if (excluded.has(first)) return href;

    const trimmed = strip ? bare(path) : path;
    // Already points at a language: never prefix twice (language switchers, cross links).
    if (localeDirs.has(first)) return `${origin}/${trimmed}${tail}`;
    // The home link is "/fr", never "/fr/": the slash form redirects on most servers.
    if (trimmed === '') return `${origin}/${lang}${tail}`;
    return `${origin}/${lang}/${trimmed}${tail}`;
  }

  /** `?locale=en` on a listed host becomes the page's own language. */
  function localizeParams(raw, row) {
    let out = raw;
    for (const rule of site.linkParams ?? []) {
      if (hostOf(out.replace(/&amp;/g, '&')) !== rule.host.toLowerCase()) continue;
      const value = row.linkLocale ?? (rule.value === 'hreflang' ? row.hreflang : row.pathCode);
      const name = rule.param.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(
        new RegExp(`([?&](?:amp;)?${name}=)${sourceLocale}(?=&|#|$)`, 'i'),
        `$1${encodeURIComponent(value)}`
      );
    }
    return out;
  }

  // ── JSON-LD ────────────────────────────────────────────────────────────────

  /** The slug of an internal page URL, or null when it is not one we localise. */
  function pageSlug(url) {
    if (!/^https?:\/\//i.test(url)) return null;
    const parts = split(url);
    if (!parts || parts.tail.startsWith('?')) return null;
    const slug = bare(parts.path);
    return pages.has(slug) ? { slug, tail: parts.tail } : null;
  }

  function entityIds(data) {
    const ids = new Set();
    const walk = (node) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== 'object') return;
      const types = [].concat(node['@type'] ?? []);
      if (typeof node['@id'] === 'string' && types.some((t) => t === 'WebSite' || ENTITY_TYPES.has(t))) {
        ids.add(node['@id']);
      }
      Object.values(node).forEach(walk);
    };
    walk(data);
    return ids;
  }

  function localizeJsonLd(body, row, slug) {
    let data;
    try {
      data = JSON.parse(body);
    } catch {
      return body; // leave anything we cannot parse exactly as it was
    }
    const lang = row.pathCode;
    const url = localeUrl(lang, slug);
    const localeRoot = `${base}/${lang}`;
    const all = site.jsonldUrls === 'all';
    const globals = all ? entityIds(data) : null;

    const moved = (value) => {
      const hit = pageSlug(value);
      return hit ? localeUrl(lang, hit.slug) + hit.tail : value;
    };

    const walk = (node, inEntity) => {
      if (Array.isArray(node)) return node.forEach((n) => walk(n, inEntity));
      if (!node || typeof node !== 'object') return;
      const types = [].concat(node['@type'] ?? []);
      const entity = inEntity || types.some((t) => ENTITY_TYPES.has(t));

      if (typeof node.inLanguage === 'string') node.inLanguage = row.hreflang;
      if (typeof node['@id'] === 'string') {
        if (node['@id'].endsWith('#webpage')) {
          node['@id'] = `${url}#webpage`;
        } else if (all && !entity && !globals.has(node['@id'])) {
          const hit = pageSlug(node['@id']);
          if (hit && !ENTITY_FRAGMENT.test(hit.tail)) node['@id'] = moved(node['@id']);
        }
      }
      if (typeof node.url === 'string') {
        // WebSite describes the whole site, so it gets the language root. Organization is
        // one entity in every language and keeps its URL.
        if (types.includes('WebSite')) node.url = localeRoot;
        else if (types.some((t) => PAGE_TYPES.has(t))) node.url = url;
        else if (all && !entity) node.url = moved(node.url);
      }
      if (all && !entity) {
        for (const key of ['item', 'mainEntityOfPage']) {
          if (typeof node[key] === 'string') node[key] = moved(node[key]);
        }
      }
      for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, entity);
    };
    walk(data, false);
    return scriptSafeJson(JSON.stringify(data));
  }

  // ── The page ───────────────────────────────────────────────────────────────

  return function apply(html, lang, slug, report) {
    const row = site.locales.find((r) => r.pathCode === lang);
    const url = localeUrl(lang, slug);
    const enUrl = sourceUrl(slug);
    const dir = site.rtl.has(lang) ? 'rtl' : 'ltr';
    const seen = new Set();
    let pickerCurrent = false;
    const switcherCodes = new Set();
    const hasPicker = html.includes('data-i18n-lang=');

    /** Does this href lead to the current page in language `prefix` ("" = source)? */
    const samePage = (href, prefix) => {
      const parts = split(href);
      if (!parts) return false;
      const path = bare(parts.path);
      const want = [prefix, slug].filter(Boolean).join('/');
      return path === want || path === prefix;
    };

    const switcher = (tag, attrs, code) => {
      // A switcher link already says which language it leads to: never add this page's
      // prefix to it, only keep its form consistent.
      let out = tag;
      const raw = rawAttr(out, 'href');
      if (raw !== undefined && strip) {
        const parts = split(raw);
        const first = parts?.path.split('/')[0];
        if (parts && (localeDirs.has(first) || code === sourceLocale)) {
          const next = `${parts.origin}/${bare(parts.path)}${parts.tail}`;
          if (next !== raw) out = setRawAttr(out, 'href', next);
        }
      }
      const target = byHreflang.get(code);
      if (code === row.hreflang.toLowerCase()) {
        if (attrs['data-i18n-lang'] !== undefined || (attrs.href && samePage(attrs.href, row.pathCode))) {
          out = setAttr(out, 'aria-current', 'true');
          pickerCurrent = true;
        }
      } else if (attrs['aria-current'] && (code === sourceLocale || target)) {
        out = removeAttr(out, 'aria-current');
      }
      return out;
    };

    const onTag = (name, tag) => {
      if (name === 'html') {
        seen.add('html-lang');
        let out = setAttr(tag, 'lang', row.hreflang);
        if (dir === 'rtl' || parseAttrs(out).dir !== undefined) out = setAttr(out, 'dir', dir);
        return out;
      }

      if (name === 'link') {
        const a = parseAttrs(tag);
        if (a.rel === 'canonical') {
          seen.add('canonical');
          return setAttr(tag, 'href', url);
        }
        if (a.hreflang) {
          seen.add('any-hreflang');
          const code = a.hreflang.toLowerCase();
          // The source language and x-default must point at the ORIGINAL page, not at self.
          if (code === sourceLocale || code === 'x-default') {
            seen.add(code === 'x-default' ? 'hreflang-x-default' : 'hreflang-en');
            return setAttr(tag, 'href', enUrl);
          }
          const other = byHreflang.get(code);
          // Only rewrite a differently-written form of the same address.
          return other ? setAttr(tag, 'href', localeUrl(other.pathCode, slug)) : tag;
        }
        return tag;
      }

      if (name === 'meta') {
        const a = parseAttrs(tag);
        if (a.property === 'og:url') {
          seen.add('og-url');
          return setAttr(tag, 'content', url);
        }
        if (a.property === 'og:locale') {
          seen.add('og-locale');
          return setAttr(tag, 'content', ogLocaleFor(row, a.content));
        }
        return tag;
      }

      if (name === 'a' || name === 'area' || name === 'form') {
        const attribute = name === 'form' ? 'action' : 'href';
        const raw = rawAttr(tag, attribute);
        if (name === 'a') {
          const a = parseAttrs(tag);
          const code = (a.hreflang ?? a['data-i18n-lang'])?.toLowerCase();
          if (code) {
            switcherCodes.add(code);
            return switcher(tag, a, code);
          }
        }
        if (raw === undefined) return tag;
        const withParam = localizeParams(raw, row);
        // Forms post where they were told to; only their language parameter changes.
        const next = name === 'form' ? withParam : localizeHref(withParam, lang);
        return next === raw ? tag : setRawAttr(tag, attribute, next);
      }

      return tag;
    };

    const out = rewriteTags(html, {
      onTag,
      onScript: (open, body) => (isJsonLd(open) ? localizeJsonLd(body, row, slug) : body),
    });

    // A page that prints no alternates at all (usual for noindex) is not missing two.
    const expected = ['html-lang', 'canonical', 'og-url', 'og-locale'];
    if (seen.has('any-hreflang')) expected.push('hreflang-x-default', 'hreflang-en');
    for (const rule of expected) if (!seen.has(rule)) report.misses.add(rule);
    if (hasPicker && !pickerCurrent) report.misses.add('picker-aria-current');
    // A switcher listing several languages but not this one: the template has to add it.
    else if (switcherCodes.size > 1 && !pickerCurrent && !switcherCodes.has(row.hreflang.toLowerCase())) {
      report.misses.add('switcher-has-no-link-for-this-language');
    }

    // The trigger of a switcher shows the current language. Global: headers often mount
    // one picker for mobile and another for desktop.
    if (out.includes('data-i18n-current-lang')) {
      const labelled = out.replace(
        /(<span[^>]*\sdata-i18n-current-lang[^>]*>)[^<]*(<\/span>)/g,
        `$1${row.nativeLabel}$2`
      );
      if (labelled === out) report.misses.add('picker-current-label');
      return labelled;
    }
    return out;
  };
}
