import { compareAnchors, paginateChapter } from './reading-pagination.js';

const STORAGE_KEY = 'everdraft.reading-mode.v1';
const MOBILE = '(max-width: 640px), (max-width: 960px) and (orientation: landscape) and (pointer: coarse)';
const settings = {
  theme: { label: 'Page theme', initial: 'sepia', choices: { light: 'Light', sepia: 'Sepia', dark: 'Dark' } },
  size: { label: 'Font size', initial: 'standard', choices: { small: 'Small', standard: 'Standard', large: 'Large', largest: 'Extra large' } },
  font: { label: 'Typeface', initial: 'serif', choices: { serif: 'Georgia', book: 'Book serif', sans: 'System sans', humanist: 'Humanist sans' } },
  spacing: { label: 'Line spacing', initial: 'standard', choices: { compact: 'Compact', standard: 'Standard', wide: 'Wide' } },
  margins: { label: 'Page margins', initial: 'standard', choices: { narrow: 'Narrow', standard: 'Standard', wide: 'Wide' } },
  animation: { label: 'Page turn', initial: 'slide', choices: { classic: 'Classic Book', slide: 'Slide', instant: 'Instant' } }
};

function readSettings() {
  let saved;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  } catch {
    // Storage can be disabled or cleared without affecting reading.
  }
  return Object.fromEntries(Object.entries(settings).map(([key, setting]) => [
    key, Object.hasOwn(setting.choices, saved?.[key]) ? saved[key] : setting.initial
  ]));
}

function loadStyles() {
  return new Promise((resolve, reject) => {
    const stylesheet = document.createElement('link');
    stylesheet.rel = 'stylesheet';
    stylesheet.href = new URL('./reading-mode.css', import.meta.url).href;
    stylesheet.onload = resolve;
    stylesheet.onerror = reject;
    document.head.append(stylesheet);
  });
}

function createReader() {
  const dialog = document.createElement('dialog');
  dialog.className = 'ed-reader';
  dialog.setAttribute('aria-label', 'Reading Mode');
  dialog.innerHTML = `
    <header class="ed-reader-toolbar">
      <button type="button" data-action="exit">Exit</button>
      <span class="ed-reader-title"></span>
      <button type="button" data-action="settings" aria-expanded="false" aria-controls="ed-reader-settings">Settings</button>
    </header>
    <div class="ed-reader-stage">
      <div class="ed-reader-page" role="region" aria-label="Chapter text" tabindex="0"></div>
      <div class="ed-reader-page ed-reader-probe" aria-hidden="true" inert></div>
      <p class="ed-reader-loading" role="status" hidden>Preparing pages…</p>
    </div>
    <footer class="ed-reader-pager">
      <button type="button" data-action="previous" aria-label="Previous page">‹</button>
      <button type="button" data-action="controls" aria-expanded="true">
        <span class="ed-reader-count" role="status" aria-live="polite">Preparing pages…</span>
        <span class="ed-reader-controls-label">Hide controls</span>
      </button>
      <button type="button" data-action="next" aria-label="Next page">›</button>
      <progress aria-label="Chapter reading progress" max="100" value="0"></progress>
    </footer>
    <section class="ed-reader-menu" id="ed-reader-settings" aria-label="Reading Settings" hidden>
      <div class="ed-reader-settings-head">
        <h2>Reading Settings</h2>
        <button type="button" data-action="done">Done</button>
      </div>
      <div class="ed-reader-options"></div>
      <nav class="ed-reader-chapters" aria-label="Chapter navigation"></nav>
      <div class="ed-reader-engagement">
        <button type="button" data-action="sparks">Go to Sparks</button>
        <button type="button" data-action="notes">Go to Notes</button>
      </div>
    </section>`;
  return dialog;
}

export async function mountReadingMode({ source, title, previousChapterLink, nextChapterLink, sparkControl, notePanel }) {
  const mobile = matchMedia(MOBILE);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const reader = createReader();
  if (typeof reader.showModal !== 'function') return;
  const url = new URL(location.href);
  const continueReading = url.searchParams.get('reading') === '1';
  const entry = document.createElement('button');
  entry.className = 'ed-reader-entry';
  entry.type = 'button';
  entry.setAttribute('aria-haspopup', 'dialog');
  entry.innerHTML = `<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">
    <path d="M12 6C9 3.8 5 3.8 2.5 5v14c3-1.2 6.7-1 9.5 1 2.8-2 6.5-2.2 9.5-1V5C19 3.8 15 3.8 12 6Zm0 0v14"/>
    </svg> Enter Reading Mode`;

  // The stylesheet must finish loading before the entry is exposed.
  await loadStyles();
  source.before(entry);
  document.body.append(reader);
  const find = (selector) => reader.querySelector(selector);
  const button = (action) => find(`[data-action="${action}"]`);
  const stage = find('.ed-reader-stage');
  const page = find('.ed-reader-page');
  const probe = find('.ed-reader-probe');
  const menu = find('.ed-reader-menu');
  const count = find('.ed-reader-count');
  const progress = find('progress');
  const loading = find('.ed-reader-loading');
  const preferences = readSettings();
  const announcement = document.createElement('p');
  announcement.className = 'ed-reader-fallback';
  announcement.setAttribute('role', 'status');
  announcement.hidden = true;
  entry.after(announcement);
  find('.ed-reader-title').textContent = title;
  let pages = [];
  let index = 0;
  let readingAnchor;
  let generation = 0;
  let layoutTimer;
  let dimensions;
  let turnLayers = [];
  let gesture;
  let closeTarget;
  let busy = false;

  for (const [key, setting] of Object.entries(settings)) {
    const label = document.createElement('label');
    const select = document.createElement('select');
    label.textContent = setting.label;
    for (const [value, name] of Object.entries(setting.choices)) {
      select.add(new Option(name, value));
    }
    select.value = preferences[key];
    label.append(select);
    find('.ed-reader-options').append(label);
    select.addEventListener('change', () => {
      preferences[key] = select.value;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
      } catch {
        // Preferences remain usable for the current chapter.
      }
      applyPreferences();
      if (key === 'animation') clearTurn();
      if (!['theme', 'animation'].includes(key)) queueLayout();
    });
  }

  for (const link of [previousChapterLink, nextChapterLink]) {
    if (link.hidden) continue;
    const chapterLink = document.createElement('a');
    const chapterUrl = new URL(link.href);
    chapterUrl.searchParams.set('reading', '1');
    chapterLink.href = chapterUrl.href;
    chapterLink.textContent = link.textContent;
    find('.ed-reader-chapters').append(chapterLink);
  }

  function applyPreferences() {
    for (const [key, value] of Object.entries(preferences)) reader.dataset[key] = value;
  }

  function toggleMenu(open, restoreFocus = true) {
    menu.hidden = !open;
    stage.inert = open;
    find('.ed-reader-pager').inert = open;
    button('settings').setAttribute('aria-expanded', String(open));
    if (open) button('done').focus();
    else if (restoreFocus) button('settings').focus();
  }

  function toggleControls(show) {
    if (!show && !menu.hidden) toggleMenu(false, false);
    if (!show && find('.ed-reader-toolbar').contains(document.activeElement)) {
      button('controls').focus();
    }
    find('.ed-reader-toolbar').inert = !show;
    reader.classList.toggle('ed-reader-quiet', !show);
    button('controls').setAttribute('aria-expanded', String(show));
    find('.ed-reader-controls-label').textContent = show ? 'Hide controls' : 'Show controls';
  }

  function syncPager() {
    count.textContent = pages.length ? `Page ${index + 1} of ${pages.length}` : 'Preparing pages…';
    progress.value = pages.length ? (index + 1) / pages.length * 100 : 0;
    button('previous').setAttribute('aria-disabled', String(busy || index <= 0));
    button('next').setAttribute('aria-disabled', String(busy || index >= pages.length - 1));
  }

  function showPage() {
    page.replaceChildren(pages[index].content.cloneNode(true));
    syncPager();
  }

  function clearTurn() {
    for (const layer of turnLayers) layer.remove();
    turnLayers = [];
    stage.classList.remove('ed-reader-sliding');
  }

  function turn(direction) {
    const next = index + direction;
    if (busy || !menu.hidden || next < 0 || next >= pages.length) return;
    clearTurn();
    const style = reducedMotion.matches ? 'instant' : preferences.animation;
    const outgoing = style === 'slide' ? page.cloneNode(true) : null;
    index = next;
    readingAnchor = pages[index].start;
    showPage();
    if (style === 'instant' || typeof page.animate !== 'function') return;

    function animate(layer, frames, duration) {
      layer.setAttribute('aria-hidden', 'true');
      layer.inert = true;
      layer.removeAttribute('tabindex');
      stage.append(layer);
      turnLayers.push(layer);
      const animation = layer.animate(frames, { duration, easing: 'ease-out' });
      animation.finished.catch(() => {}).finally(() => {
        layer.remove();
        turnLayers = turnLayers.filter((item) => item !== layer);
        if (!turnLayers.length) stage.classList.remove('ed-reader-sliding');
      });
    }

    try {
      if (outgoing) {
        // Animate decorative copies. The real page and its reading order are
        // committed before the transition starts.
        outgoing.classList.add('ed-reader-outgoing');
        const incoming = page.cloneNode(true);
        incoming.classList.add('ed-reader-outgoing');
        animate(outgoing, [{ transform: 'translateX(0)' }, { transform: `translateX(${-direction * 100}%)` }], 240);
        animate(incoming, [{ transform: `translateX(${direction * 100}%)` }, { transform: 'translateX(0)' }], 240);
        stage.classList.add('ed-reader-sliding');
      } else {
        const fold = document.createElement('div');
        fold.className = `ed-reader-fold${direction < 0 ? ' ed-reader-fold-back' : ''}`;
        animate(fold, [
          { transform: `perspective(540px) rotateY(${direction * -78}deg) scaleX(.12)`, opacity: 0 },
          { transform: `perspective(540px) rotateY(${direction * -38}deg) scaleX(.6)`, opacity: .9, offset: .38 },
          { transform: `perspective(540px) translateX(${direction * -70}%) rotateY(${direction * 65}deg) scaleX(.25)`, opacity: 0 }
        ], 320);
      }
    } catch {
      clearTurn();
    }
  }

  function queueLayout() {
    if (!reader.open) return;
    const job = ++generation;
    const anchor = readingAnchor;
    clearTimeout(layoutTimer);
    clearTurn();
    busy = true;
    syncPager();
    layoutTimer = setTimeout(async () => {
      const isCurrent = () => reader.open && job === generation;
      if (!isCurrent()) return;
      loading.hidden = false;
      try {
        const result = await paginateChapter(source, probe, isCurrent);
        if (!result || !isCurrent()) return;
        pages = result;
        index = anchor ? Math.max(0, pages.findLastIndex(({ start }) => compareAnchors(start, anchor) <= 0)) : 0;
        readingAnchor ??= pages[index].start;
        busy = false;
        showPage();
        loading.hidden = true;
      } catch {
        if (!isCurrent()) return;
        announcement.textContent = 'Reading Mode could not fit this chapter on your screen. You can continue in the scrolling view.';
        announcement.hidden = false;
        exit();
      }
    }, pages.length ? 80 : 0);
  }

  function open() {
    if (reader.open || !mobile.matches) return;
    announcement.hidden = true;
    applyPreferences();
    toggleControls(true);
    try {
      reader.showModal();
      document.body.classList.add('ed-reader-open');
      button('exit').focus();
      dimensions = `${probe.clientWidth}:${probe.clientHeight}`;
      queueLayout();
    } catch {
      exit();
    }
  }

  function exit(target) {
    closeTarget = target;
    if (reader.open) reader.close();
  }

  reader.addEventListener('close', () => {
    generation++;
    clearTimeout(layoutTimer);
    clearTurn();
    toggleMenu(false, false);
    pages = [];
    index = 0;
    readingAnchor = undefined;
    busy = false;
    gesture = null;
    loading.hidden = true;
    page.replaceChildren();
    probe.replaceChildren();
    document.body.classList.remove('ed-reader-open');
    if (closeTarget && !closeTarget.hidden) {
      const control = closeTarget.querySelector('button:not(:disabled), a[href], select') || closeTarget;
      if (!control.matches('button, a, select')) control.tabIndex = -1;
      control.focus({ preventScroll: true });
      closeTarget.scrollIntoView({ block: 'center' });
    } else {
      entry.focus({ preventScroll: true });
    }
    closeTarget = undefined;
  });
  reader.addEventListener('cancel', (event) => {
    if (!menu.hidden) {
      event.preventDefault();
      toggleMenu(false);
    }
  });
  entry.addEventListener('click', open);
  button('exit').addEventListener('click', () => exit());
  button('settings').addEventListener('click', () => toggleMenu(menu.hidden));
  button('done').addEventListener('click', () => toggleMenu(false));
  button('controls').addEventListener('click', () => toggleControls(reader.classList.contains('ed-reader-quiet')));
  button('previous').addEventListener('click', () => turn(-1));
  button('next').addEventListener('click', () => turn(1));
  button('sparks').addEventListener('click', () => exit(sparkControl));
  button('notes').addEventListener('click', () => exit(notePanel));
  reader.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !menu.hidden) return;
    if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) {
      event.preventDefault();
      turn(['ArrowLeft', 'PageUp'].includes(event.key) ? -1 : 1);
    }
  });
  stage.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0 || !menu.hidden) return;
    gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, time: performance.now() };
  });
  stage.addEventListener('pointercancel', () => { gesture = null; });
  stage.addEventListener('pointerup', (event) => {
    if (gesture?.id !== event.pointerId) return;
    const { x, y, time } = gesture;
    gesture = null;
    if (!menu.hidden || getSelection()?.type === 'Range') return;
    const dx = event.clientX - x;
    const dy = event.clientY - y;
    if (Math.abs(dx) > 38 && Math.abs(dx) > Math.abs(dy) * 1.4) {
      turn(dx < 0 ? 1 : -1);
    } else if (Math.hypot(dx, dy) < 12 && performance.now() - time < 500) {
      const bounds = stage.getBoundingClientRect();
      const position = (x - bounds.left) / bounds.width;
      if (position < .3) turn(-1);
      else if (position > .7) turn(1);
      else toggleControls(reader.classList.contains('ed-reader-quiet'));
    }
  });

  const resize = () => {
    if (!reader.open) return;
    const nextDimensions = `${probe.clientWidth}:${probe.clientHeight}`;
    if (nextDimensions === dimensions) return;
    dimensions = nextDimensions;
    queueLayout();
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(stage);
  window.addEventListener('resize', resize);
  reducedMotion.addEventListener?.('change', clearTurn);
  if (continueReading) {
    url.searchParams.delete('reading');
    history.replaceState(history.state, '', url);
    open();
  }
}
