export interface PageContext {
  description: string;
  h1: string;
  excerpt: string;
}

export interface VisualHeadingMetrics {
  text: string;
  fontSize: number;
  fontWeight: number;
  top: number;
  left: number;
  viewportWidth: number;
}

export function scoreVisualHeadingCandidate(m: VisualHeadingMetrics): number {
  const len = m.text.trim().length;
  if (len < 2 || len > 60) return -1;
  if (m.top < 36 || m.top > 380) return -1;
  if (m.fontSize < 14.5) return -1;
  if (m.fontSize < 16 && m.fontWeight < 600) return -1;

  let score = m.fontSize * 2;
  if (m.fontWeight >= 600) score += 8;
  if (m.viewportWidth >= 900 && m.left >= 150 && m.left <= m.viewportWidth * 0.72) score += 10;
  if (m.top >= 52 && m.top <= 240) score += 8;
  if (m.top < 52) score -= 22;
  if (len > 36) score -= 4;
  return score;
}

const EMPTY_CTX: PageContext = { description: '', h1: '', excerpt: '' };

function scrapeActivePage(): PageContext {
  const clean = (s: string | null | undefined, max: number) =>
    String(s || '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, max);

  const metaSel = [
    'meta[name="description"]',
    'meta[property="og:description"]',
    'meta[name="twitter:description"]',
  ];
  let description = '';
  for (const sel of metaSel) {
    const el = document.querySelector(sel);
    const val = clean(el?.getAttribute('content'), 220);
    if (val) {
      description = val;
      break;
    }
  }

  let h1 = '';
  for (const el of document.querySelectorAll('h1')) {
    const val = clean(el.textContent, 100);
    const rect = el.getBoundingClientRect();
    const inHeaderChrome = Boolean(el.closest('header, nav')) || rect.top < 52;
    if (val && rect.width > 0 && rect.height > 0 && !inHeaderChrome) {
      h1 = val;
      break;
    }
  }
  if (!h1 && document.body) {
    // Universal visual-salience heading scan: pick the largest, boldest short text in the upper-center viewport.
    const SKIP_HEADING_PARENTS = 'nav, header, footer, aside, script, style, noscript, svg, template';
    const vw = window.innerWidth || 1280;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let bestScore = -1;
    let bestText = '';
    let checked = 0;
    while (checked < 600) {
      const node = walker.nextNode();
      if (!node) break;
      const text = clean(node.nodeValue, 80);
      if (text.length < 2 || text.length > 60) continue;
      const el = node.parentElement;
      if (!el || el.closest(SKIP_HEADING_PARENTS)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0 || rect.top < 36 || rect.top > 380) continue;
      checked += 1;

      const style = window.getComputedStyle(el);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      const fontSize = parseFloat(style.fontSize) || 14;
      const rawWeight = style.fontWeight;
      const fontWeight = parseInt(rawWeight, 10) || (rawWeight === 'bold' ? 700 : 400);
      if (fontSize < 14.5 || (fontSize < 16 && fontWeight < 600)) continue;

      // Mirrors scoreVisualHeadingCandidate; must stay inline because executeScript serializes this function without module closures.
      let score = fontSize * 2;
      if (fontWeight >= 600) score += 8;
      if (vw >= 900 && rect.left >= 150 && rect.left <= vw * 0.72) score += 10;
      if (rect.top >= 52 && rect.top <= 240) score += 8;
      if (rect.top < 52) score -= 22;
      if (text.length > 36) score -= 4;

      if (score > bestScore) {
        bestScore = score;
        bestText = text;
      }
    }
    if (bestText) h1 = bestText;
  }

  const extractFromRoot = (
    target: Element | null,
    skipChrome: boolean,
    centerOnly = false,
  ): string => {
    if (!target) return '';
    const SKIP_TAGS = new Set(
      skipChrome
        ? ['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'NAV', 'HEADER', 'FOOTER', 'ASIDE', 'INPUT', 'TEXTAREA', 'SELECT', 'TEMPLATE']
        : ['SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'INPUT', 'TEXTAREA', 'SELECT', 'TEMPLATE'],
    );
    const minLeft = window.innerWidth >= 900 ? 160 : 0;
    const maxRight = window.innerWidth >= 1100 ? window.innerWidth - 100 : window.innerWidth;
    const chunks: string[] = [];
    let total = 0;
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        let p = node.parentElement;
        while (p && p !== target) {
          if (SKIP_TAGS.has(p.tagName) || p.hidden || p.getAttribute('aria-hidden') === 'true') {
            return NodeFilter.FILTER_REJECT;
          }
          p = p.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (total < 1200) {
      const next = walker.nextNode();
      if (!next) break;
      const text = (next.nodeValue || '').replace(/\s+/g, ' ').trim();
      if (text.length < 2) continue;
      if (centerOnly && next.parentElement) {
        const rect = next.parentElement.getBoundingClientRect();
        if (
          rect.width <= 0 ||
          rect.height <= 0 ||
          rect.top < 44 ||
          rect.left < minLeft ||
          rect.left > maxRight
        ) {
          continue;
        }
      }
      chunks.push(text);
      total += text.length + 1;
    }
    return chunks.join(' ').slice(0, 1200).trim();
  };

  const mainRoot = document.querySelector('main, article, [role="main"]');
  let excerpt = extractFromRoot(mainRoot, true);
  if (excerpt.length < 120 && window.innerWidth >= 900) {
    excerpt = extractFromRoot(document.body, true, true);
  }
  if (excerpt.length < 120) {
    excerpt = extractFromRoot(document.body, true);
  }
  if (excerpt.length < 120) {
    excerpt = extractFromRoot(document.body, false);
  }
  if (excerpt.length < 120 && document.body) {
    const inner = clean(document.body.innerText, 1200);
    if (inner.length > excerpt.length) excerpt = inner;
  }

  return { description, h1, excerpt };
}

export async function extractActiveTabContext(tabId: number | undefined): Promise<PageContext> {
  if (tabId == null || typeof chrome === 'undefined' || !chrome.scripting?.executeScript) {
    return EMPTY_CTX;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<PageContext>((resolve) => {
    timer = setTimeout(() => resolve(EMPTY_CTX), 1500);
  });

  const run = chrome.scripting
    .executeScript({
      target: { tabId, allFrames: true },
      func: scrapeActivePage,
    })
    .catch(() =>
      chrome.scripting.executeScript({
        target: { tabId },
        func: scrapeActivePage,
      }),
    )
    .then((results) => {
      if (!Array.isArray(results) || results.length === 0) return EMPTY_CTX;
      const top = (results[0]?.result as PageContext | undefined) || EMPTY_CTX;
      const subHeadings = results
        .slice(1)
        .map((r) => String((r?.result as PageContext | undefined)?.h1 || '').trim())
        .filter((s) => s.length >= 2);
      const subExcerpts = results
        .slice(1)
        .map((r) => String((r?.result as PageContext | undefined)?.excerpt || '').trim())
        .filter((s) => s.length >= 20);
      const mergedExcerpt = [...subExcerpts, String(top.excerpt || '').trim()]
        .filter(Boolean)
        .join(' | ')
        .slice(0, 1400)
        .trim();
      return {
        description: String(top.description || ''),
        h1: String(top.h1 || subHeadings[0] || ''),
        excerpt: mergedExcerpt,
      };
    })
    .catch(() => EMPTY_CTX);

  try {
    return await Promise.race([run, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
