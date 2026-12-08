/** Shared text analysis for the lexical retrieval channel. */

/**
 * Stopwords. Deliberately short: policy language leans on words a generic
 * stoplist would discard ("must", "not", "unless", "either"), and those words
 * carry the conditional logic we care about most.
 */
const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "by", "for", "from",
  "had", "has", "have", "he", "her", "his", "i", "in", "into", "is", "it", "its",
  "of", "on", "or", "our", "she", "that", "the", "their", "them", "there", "these",
  "they", "this", "those", "to", "was", "were", "will", "with", "you", "your",
]);

/**
 * Light suffix stripping. A full Porter stemmer is overkill here and conflates
 * terms that matter in policy text; this handles the plural/gerund variation
 * that actually causes misses ("scholarships" vs "scholarship").
 */
export function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith("sses")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) {
    w = w.slice(0, -1);
  }
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 6 && w.endsWith("ment")) return w.slice(0, -4);
  return w;
}

/** Splits text into normalised, stemmed terms. Numbers and decimals survive. */
export function tokenize(text: string): string[] {
  const raw = text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .match(/[a-z][a-z'-]*|\d+(?:\.\d+)?%?/g);
  if (!raw) return [];

  const out: string[] = [];
  for (const token of raw) {
    const t = token.replace(/^'+|'+$/g, "");
    if (!t || t.length < 2) {
      // Keep single digits — "year 2" is meaningful.
      if (/^\d$/.test(t)) out.push(t);
      continue;
    }
    if (STOPWORDS.has(t)) continue;
    out.push(stem(t));
  }
  return out;
}

/** Adjacent-term bigrams, so phrases like "merit scholarship" score higher. */
export function bigrams(terms: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < terms.length; i += 1) out.push(`${terms[i]}_${terms[i + 1]}`);
  return out;
}

/**
 * Interrogatives, pronouns and auxiliaries.
 *
 * These are kept by `tokenize` because BM25 benefits from them (and because
 * policy text leans on modals), but they carry no topical information. They are
 * excluded when measuring how much of a question's CONTENT the retrieved
 * evidence actually covers — otherwise "what is the ...?" scores partial credit
 * on every question ever asked.
 */
const NON_CONTENT = new Set([
  "what", "which", "who", "whom", "whose", "when", "where", "why", "how",
  "do", "doe", "did", "does", "can", "could", "should", "would", "will", "shall",
  "may", "might", "must", "am", "i", "me", "my", "mine", "we", "us", "our",
  "i'm", "i've", "i'd", "i'll", "it'", "don't", "doesn't", "isn't",
  "any", "some", "more", "most", "much", "many", "other", "same", "such",
  "get", "got", "need", "want", "know", "tell", "say", "give", "take", "make",
  "please", "thank", "thanks", "hi", "hello", "hey", "ok", "okay", "yes", "no",
  "about", "also", "just", "very", "really", "still", "then", "than", "if",
  "one", "two", "ha", "wa", "doing", "being", "like", "use", "used",
]);

/**
 * Content-bearing terms only — the topical words that say what a question is
 * actually about. Used by the groundedness estimate.
 */
export function contentTerms(text: string): string[] {
  return [...new Set(tokenize(text))].filter((t) => !NON_CONTENT.has(t) && t.length > 1);
}

/** Character trigrams over a normalised string — used by the fuzzy channel. */
export function charTrigrams(text: string): string[] {
  const s = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim()} `;
  if (s.length < 3) return [];
  const out: string[] = [];
  for (let i = 0; i + 3 <= s.length; i += 1) out.push(s.slice(i, i + 3));
  return out;
}
