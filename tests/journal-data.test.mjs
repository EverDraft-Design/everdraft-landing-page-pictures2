import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
}

const journalHtml = read('everdraft-site/journal/index.html');
const journalDataSource = read('everdraft-site/assets/journal-data.js');
const { featuredArticle, journalArticles } = await import('../everdraft-site/assets/journal-data.js');

assert.match(journalHtml, /id="journal-grid"/);
assert.match(journalHtml, /type="module" src="\/assets\/journal-data\.js(?:\?v=\d+)?"/);
assert.match(journalHtml, /data-filter="all"/);
assert.match(journalHtml, /data-filter="everdraft-notes"/);
assert.match(journalHtml, /data-filter="writers-lantern"/);
assert.doesNotMatch(journalHtml, /<article class="journal-card">/);

assert.match(journalDataSource, /ADD NEW JOURNAL ARTICLES BELOW THIS LINE/);
assert.match(journalDataSource, /Copy one full article block, paste it underneath/);
assert.match(journalDataSource, /VALID_CATEGORY_SLUGS/);
assert.match(journalDataSource, /isValidArticle/);

assert.equal(featuredArticle.category, 'EVERDRAFT NOTES');
assert.equal(featuredArticle.title, 'A New Way to Read on EverDraft');
assert.equal(featuredArticle.date, 'November 28, 2026');
assert.equal(featuredArticle.url, '/journal/mobile-reading-mode');
assert.ok(journalHtml.includes(`data-featured-title>${featuredArticle.title}</h2>`));
assert.ok(journalHtml.includes(`href="${featuredArticle.url}" class="button-link" data-featured-link`));

const readerNotesArticleHtml = read('everdraft-site/journal/a-direct-line-to-your-readers/index.html');
assert.match(readerNotesArticleHtml, /<h1 id="article-title">A Direct Line to Your Readers<\/h1>/);
assert.match(readerNotesArticleHtml, /<h2>What’s new\?<\/h2>/);
assert.match(readerNotesArticleHtml, /new Reader Note waiting/);

const readingModeArticleHtml = read('everdraft-site/journal/mobile-reading-mode/index.html');
assert.match(readingModeArticleHtml, /<h1 id="article-title">A New Way to Read on EverDraft<\/h1>/);
assert.match(readingModeArticleHtml, /Enter Reading Mode/);
assert.match(readingModeArticleHtml, /Carley/);

assert.equal(journalArticles.length, 7);
assert.deepEqual(
  journalArticles.map((article) => article.title),
  [
    'A Direct Line to Your Readers',
    'Write, Grow, Connect',
    'What to Do With a Story Sitting in Google Docs',
    'Where Can I Find Support as a Writer?',
    'Where Can I Share My Unfinished Story?',
    'How Do I Get Feedback on My Writing?',
    'The First Draft of EverDraft'
  ]
);

assert.deepEqual(
  journalArticles.map((article) => article.url),
  [
    '/journal/a-direct-line-to-your-readers',
    '/journal/write-grow-connect',
    '/journal/story-sitting-in-google-docs',
    '/journal/writer-support',
    '/journal/share-unfinished-story',
    '/journal/get-feedback-on-writing',
    '/journal/first-draft-of-everdraft'
  ]
);

for (const article of journalArticles) {
  assert.ok(article.category);
  assert.ok(['everdraft-notes', 'writers-lantern'].includes(article.categorySlug));
  assert.ok(article.title);
  assert.ok(article.date);
  assert.ok(article.excerpt);
  assert.ok(article.url.startsWith('/journal/'));
}

assert.deepEqual(
  journalArticles.map((article) => article.categorySlug),
  [
    'everdraft-notes',
    'everdraft-notes',
    'writers-lantern',
    'writers-lantern',
    'writers-lantern',
    'writers-lantern',
    'everdraft-notes'
  ]
);

assert.match(journalDataSource, /card\.dataset\.category\s*=\s*article\.categorySlug/);
assert.match(journalDataSource, /setupJournalFilters/);
assert.match(journalDataSource, /filterButton\.classList\.toggle\('is-active'/);
assert.match(journalDataSource, /filterButton\.classList\.toggle\('active'/);
assert.match(journalDataSource, /aria-pressed/);
assert.match(journalDataSource, /card\.hidden\s*=\s*selectedFilter !== 'all'/);

console.log('Journal data checks passed.');
