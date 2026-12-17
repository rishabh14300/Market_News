import Parser from "rss-parser";
import { FEEDS, URGENT_KEYWORDS, URGENT_SCORE } from "./config.js";

const parser = new Parser({
  timeout: 15000,
  headers: { "User-Agent": "Mozilla/5.0 (market-news-bot)" },
});

const clean = (s = "") =>
  s.replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

// Key used to drop the same story reported by several sites.
export const storyKey = (title) =>
  title.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").filter((w) => w.length > 3).slice(0, 7).join(" ");

async function fetchFeed(feed, category) {
  try {
    const response = await fetch(feed.url, { headers: { "User-Agent": "Mozilla/5.0 (market-news-bot)" }, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // Bound feed size before parsing untrusted XML.
    const reader = response.body.getReader();
    const chunks = []; let bytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 512 * 1024) { await reader.cancel(); throw new Error("feed too large"); }
      chunks.push(value);
    }
    const buffer = new Uint8Array(bytes); let offset = 0;
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
    const data = await parser.parseString(new TextDecoder().decode(buffer));
    return (data.items || []).map((it) => {
      let title = clean(it.title);
      let source = feed.name;
      // Google News titles look like "Headline - Publisher"
      if (feed.name === "Google News") {
        const i = title.lastIndexOf(" - ");
        if (i > 20) {
          source = title.slice(i + 3);
          title = title.slice(0, i);
        }
      }
      return {
        category,
        source,
        title,
        summary: clean(it.contentSnippet || it.content || "").slice(0, 300),
        link: it.link,
        published: it.isoDate ? new Date(it.isoDate) : null,
      };
    });
  } catch (err) {
    console.warn(`  ! feed failed (${feed.name}): ${err.message}`);
    return [];
  }
}

/**
 * Fetch all feeds and return de-duplicated news published after `since`.
 * Items without a date are kept only if `keepUndated` is true.
 */
export async function fetchNews({ since, keepUndated = false, perCategory = 30 } = {}) {
  const jobs = [];
  for (const [category, feeds] of Object.entries(FEEDS)) {
    for (const feed of feeds) jobs.push(fetchFeed(feed, category));
  }
  const all = (await Promise.all(jobs)).flat();

  const seen = new Set();
  const result = {};
  all
    .filter((n) => n.title)
    .filter((n) => (n.published ? !since || n.published >= since : keepUndated))
    .sort((a, b) => (b.published?.getTime() || 0) - (a.published?.getTime() || 0))
    .forEach((n) => {
      const key = storyKey(n.title);
      if (seen.has(key)) return;
      seen.add(key);
      (result[n.category] ||= []).push(n);
    });

  for (const cat of Object.keys(result)) result[cat] = result[cat].slice(0, perCategory);
  return result;
}

/** Google News headlines for one search (e.g. a stock name), newest first. */
export async function searchNews(query, { since } = {}) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(`${query} when:1d`)}&hl=en-IN&gl=IN&ceid=IN:en`;
  const items = await fetchFeed({ name: "Google News", url }, "search");
  return items.filter(n => n.title && (!since || (n.published && n.published >= since)))
    .sort((a, b) => (b.published?.getTime() || 0) - (a.published?.getTime() || 0));
}

export function urgencyScore(item) {
  const text = `${item.title} ${item.summary}`;
  return URGENT_KEYWORDS.reduce((s, [re, w]) => (re.test(text) ? s + w : s), 0);
}

export const isUrgentCandidate = (item) => urgencyScore(item) >= URGENT_SCORE;
