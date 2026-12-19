#!/usr/bin/env node
// Builds the catalog enrichment file the app seed reads.
//
// The Leaf catalog has an English base: each work keeps its English title,
// synopsis and year (the app's interface is English), and each country edition
// keeps what a store sells there (ISBN, publisher, page count, cover).
//
// Sources, in priority order:
//   1. Open Library (CC0): the work, its English edition, synopsis, year, covers.
//   2. Google Books (only when GOOGLE_BOOKS_API_KEY is set): English synopsis
//      when Open Library has none.
//   3. CBL, the Brazilian ISBN agency, through BrasilAPI: Brazilian edition
//      page count and publisher, plus the Portuguese synopsis as a fallback.
//
// Usage: node scripts/catalog/enrich.mjs [input.json] [output.json]
// Defaults: src/data/amazon-br-bestsellers-2026-08.json -> src/data/catalog-br-enrichment.json

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const input = process.argv[2] ?? path.join(root, 'src/data/amazon-br-bestsellers-2026-08.json');
const output = process.argv[3] ?? path.join(root, 'src/data/catalog-br-enrichment.json');
const GOOGLE_KEY = process.env.GOOGLE_BOOKS_API_KEY;
const UA = 'LeafCatalog/0.1 (book catalog import script)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
      if (res.status === 404) return null;
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) return null;
      return await res.json();
    } catch (err) {
      if (i === tries - 1) {
        console.warn(`  ! ${url}: ${err.message}`);
        return null;
      }
      await sleep(1000 * 2 ** i);
    }
  }
  return null;
}

/** True when a cover exists at this Open Library URL (default=false makes missing covers 404). */
async function coverExists(url) {
  try {
    const res = await fetch(`${url}?default=false`, { method: 'HEAD', redirect: 'manual', headers: { 'User-Agent': UA } });
    return res.status === 200 || res.status === 302;
  } catch {
    return false;
  }
}

const norm = (s) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const lastName = (s) => norm(s).split(' ').pop();

/** Open Library descriptions are a string or { value }; drop the source and link notes they often end with. */
function cleanDescription(d) {
  const text = typeof d === 'string' ? d : d?.value;
  if (!text) return null;
  const cut = text.split(/\n\s*(-{3,}|\*{3,}|\(\[source\]|Source:|See also:)/i)[0];
  const paragraphs = cut.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\r/g, '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  // Drop leading marketing lines such as "The instant New York Times bestseller!".
  while (paragraphs.length > 1 && /(!|bestseller|best seller|best summer read|sensation|tiktok|as seen on)/i.test(paragraphs[0]) && paragraphs[0].length < 200) paragraphs.shift();
  const out = paragraphs.join('\n\n');
  return out.length >= 40 ? out : null;
}

/** Rough language check, enough to tell English from Portuguese and Spanish blurbs. */
function looksEnglish(text) {
  const words = norm(text).split(' ');
  const count = (list) => words.filter((w) => list.includes(w)).length;
  const en = count(['the', 'and', 'of', 'to', 'is', 'with', 'her', 'his', 'that', 'she', 'he', 'for']);
  const other = count(['de', 'que', 'e', 'o', 'a', 'do', 'da', 'em', 'um', 'uma', 'para', 'com', 'el', 'la', 'los']);
  return en > other;
}

/** Finds the Open Library work for a Brazilian edition: by ISBN first, then by title and author. */
async function findWork(book) {
  const fields = 'key,title,author_name,first_publish_year,cover_i,edition_count';
  const byIsbn = await getJson(`https://openlibrary.org/search.json?isbn=${book.isbn13}&fields=${fields}`);
  const author = lastName(book.autor);
  const matches = (d) => (d.author_name ?? []).some((a) => lastName(a) === author);
  let doc = byIsbn?.docs?.find(matches);
  if (!doc) {
    const titles = [...new Set([book.originalTitle, book.englishTitle, book.titulo].filter(Boolean))];
    for (const t of titles) {
      const q = new URLSearchParams({ title: t, author: book.autor, fields, limit: '10', sort: 'editions' });
      const res = await getJson(`https://openlibrary.org/search.json?${q}`);
      // The real work has far more editions than spin-offs that share its title.
      doc = (res?.docs ?? []).filter(matches).sort((a, b) => (b.edition_count ?? 0) - (a.edition_count ?? 0))[0];
      if (doc) break;
    }
  }
  return doc ?? null;
}

/** The English edition with the most data, for the English title, ISBN and page count. */
async function englishEdition(workKey) {
  const res = await getJson(`https://openlibrary.org${workKey}/editions.json?limit=100`);
  const eng = (res?.entries ?? []).filter((e) => (e.languages ?? []).some((l) => l.key === '/languages/eng'));
  const score = (e) => (e.isbn_13?.length ? 2 : 0) + (e.number_of_pages ? 1 : 0) + (e.covers?.length ? 1 : 0);
  eng.sort((a, b) => score(b) - score(a));
  return eng[0] ?? null;
}

async function googleSynopsis(title, author) {
  if (!GOOGLE_KEY) return null;
  const q = encodeURIComponent(`intitle:${title} inauthor:${author}`);
  const res = await getJson(`https://www.googleapis.com/books/v1/volumes?q=${q}&langRestrict=en&maxResults=5&key=${GOOGLE_KEY}`);
  for (const item of res?.items ?? []) {
    const d = item.volumeInfo?.description?.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (d && d.length >= 80 && looksEnglish(d)) return d;
  }
  return null;
}

async function enrich(book) {
  const out = { isbn13: book.isbn13, sources: [] };

  // Brazilian edition: CBL via BrasilAPI.
  const cbl = await getJson(`https://brasilapi.com.br/api/isbn/v1/${book.isbn13}`);
  if (cbl) {
    out.sources.push(`brasilapi:${cbl.provider}`);
    if (cbl.page_count > 0) out.pageCount = cbl.page_count;
    // A few CBL records carry placeholder page counts (one bestseller says 1000).
    if (out.pageCount >= 900) out.checks = [...(out.checks ?? []), `page count ${out.pageCount} looks too high; check it`];
    if (cbl.synopsis && cbl.synopsis.length >= 80) out.synopsisPt = cbl.synopsis.trim();
  }

  // Work and English edition: Open Library.
  const doc = await findWork(book);
  if (doc) {
    out.sources.push('openlibrary');
    out.openLibraryWork = doc.key.replace('/works/', '');
    if (doc.first_publish_year) out.year = doc.first_publish_year;
    const work = await getJson(`https://openlibrary.org${doc.key}.json`);
    const desc = cleanDescription(work?.description);
    if (desc && looksEnglish(desc)) out.synopsis = desc;
    const en = await englishEdition(doc.key);
    if (en) {
      out.englishTitle = en.title;
      if (en.isbn_13?.[0]) out.englishIsbn13 = en.isbn_13[0];
    }
    if (!out.pageCount) {
      const ed = await getJson(`https://openlibrary.org/isbn/${book.isbn13}.json`);
      if (ed?.number_of_pages) out.pageCount = ed.number_of_pages;
    }
  }

  if (!out.synopsis) {
    const g = await googleSynopsis(out.englishTitle ?? book.originalTitle ?? book.titulo, book.autor);
    if (g) {
      out.synopsis = g;
      out.sources.push('google-books');
    }
  }

  // Cover of the Brazilian edition, when Open Library has it.
  const brCover = `https://covers.openlibrary.org/b/isbn/${book.isbn13}-L.jpg`;
  if (await coverExists(brCover)) out.coverUrl = brCover;

  return out;
}

const data = JSON.parse(await readFile(input, 'utf8'));
const curated = JSON.parse(await readFile(path.join(root, 'src/data/br-curated.json'), 'utf8'));
const curatedByIsbn = new Map(curated.books.map((c) => [c.isbn13, c]));
const books = [];
for (const b of data.livros) {
  process.stdout.write(`${b.rank}. ${b.titulo} ... `);
  const c = curatedByIsbn.get(b.isbn13);
  const e = await enrich({ ...b, originalTitle: c?.originalTitle, englishTitle: c?.englishTitle });
  books.push(e);
  console.log([e.pageCount ? `${e.pageCount} p.` : 'no pages', e.synopsis ? 'EN synopsis' : e.synopsisPt ? 'PT synopsis only' : 'no synopsis', e.englishTitle ?? '-', e.coverUrl ? 'cover' : 'no cover'].join(' | '));
  await sleep(350); // stay well under Open Library's rate limits
}

const result = {
  meta: {
    generatedAt: new Date().toISOString().slice(0, 10),
    input: path.relative(root, input),
    sources: ['Open Library (CC0)', 'CBL via BrasilAPI', ...(GOOGLE_KEY ? ['Google Books API'] : [])],
  },
  books,
};
await writeFile(output, JSON.stringify(result, null, 2) + '\n');
console.log(`\nWrote ${path.relative(root, output)}`);
