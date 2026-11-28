// All ranges refer to the sanitized scrolling reader. Each page owns a
// contiguous span, with adjacent pages sharing exactly one boundary.
function textBoundaries(block) {
  const cuts = [];
  const segmenter = typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let node = block.nodeType === Node.TEXT_NODE ? block : walker.nextNode();

  while (node) {
    // Older engines can split at whitespace and fall back to scrolling for
    // unbreakable runs without risking a split inside a grapheme.
    const segments = segmenter?.segment(node.data) ?? node.data.match(/\S+\s*|\s+/gu) ?? [];
    let offset = 0;
    for (const part of segments) {
      const value = part.segment ?? part;
      offset += value.length;
      cuts.push({ node, offset, wordEnd: /\s$/u.test(value) });
    }
    node = walker.nextNode();
  }
  return cuts;
}

function fragmentOf(block, start, end) {
  if (!start && !end) return block.cloneNode(true);
  const range = document.createRange();
  if (start) range.setStart(start.node, start.offset);
  else range.setStartBefore(block);
  if (end) range.setEnd(end.node, end.offset);
  else range.setEndAfter(block);

  const fragment = range.cloneContents();
  // cloneContents omits common ancestors, including inline emphasis when an
  // entire continuation lies inside one formatted run.
  let ancestor = range.commonAncestorContainer;
  if (ancestor.nodeType === Node.TEXT_NODE) ancestor = ancestor.parentNode;
  let content = fragment;
  while (block.contains(ancestor)) {
    const wrapper = ancestor.cloneNode(false);
    wrapper.append(content);
    content = wrapper;
    ancestor = ancestor.parentNode;
  }
  return content;
}

function fits(probe) {
  return probe.clientHeight > 0 && probe.clientWidth > 0
    && probe.scrollHeight <= probe.clientHeight && probe.scrollWidth <= probe.clientWidth;
}

function fittingCut(probe, slot, block, cuts, startIndex) {
  function fitsAt(index) {
    slot.replaceChildren(fragmentOf(block, cuts[startIndex], cuts[index]));
    return fits(probe);
  }

  // Find a failed probe near the next page boundary before refining it.
  // This keeps later pages of an oversized paragraph from measuring its
  // entire remaining text on every iteration.
  let best = startIndex;
  let step = 32;
  let limit = Math.min(startIndex + step, cuts.length);
  while (fitsAt(limit)) {
    if (limit === cuts.length) return limit;
    best = limit;
    step *= 2;
    limit = Math.min(startIndex + step, cuts.length);
  }

  let low = best + 1;
  let high = limit - 1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (fitsAt(mid)) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  // Prefer a word boundary near the measured limit, but allow long words
  // and scripts without spaces to continue across pages.
  for (let index = best; index > startIndex && index > best - 32; index--) {
    if (cuts[index].wordEnd) return index;
  }
  return best;
}

export function compareAnchors(left, right) {
  return left.block - right.block || left.cut - right.cut;
}

export async function paginateChapter(source, probe, isCurrent) {
  const blocks = Array.from(source.childNodes).filter((node) =>
    node.nodeType === Node.ELEMENT_NODE || (node.nodeType === Node.TEXT_NODE && node.data.length)
  );
  const pages = [];
  let pageStart = { block: 0, cut: -1 };
  let lastYield = performance.now();

  function finishPage(nextStart) {
    const content = document.createDocumentFragment();
    content.append(...probe.childNodes);
    pages.push({ start: pageStart, content });
    pageStart = nextStart;
  }

  probe.replaceChildren();
  for (const [blockIndex, block] of blocks.entries()) {
    let cuts;
    let startIndex = -1;
    while (true) {
      if (performance.now() - lastYield > 12) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        lastYield = performance.now();
      }
      if (!isCurrent()) return null;

      const slot = document.createElement('div');
      slot.className = 'ed-reader-piece';
      if (startIndex >= 0) slot.classList.add('ed-reader-continuation');
      probe.append(slot);
      if (!cuts) {
        slot.append(block.cloneNode(true));
        if (fits(probe)) break;
      }

      cuts ??= textBoundaries(block);
      const cut = fittingCut(probe, slot, block, cuts, startIndex);
      if (cut === cuts.length) break;
      if (cut > startIndex) {
        slot.replaceChildren(fragmentOf(block, cuts[startIndex], cuts[cut]));
        if (!fits(probe)) throw new Error('Page fragment overflowed');
        startIndex = cut;
        finishPage({ block: blockIndex, cut });
      } else {
        slot.remove();
        if (!probe.childNodes.length) {
          throw new Error('Chapter content could not fit in the reading viewport');
        }
        finishPage({ block: blockIndex, cut: startIndex });
      }
    }
  }
  if (probe.childNodes.length) finishPage();
  if (!pages.length) throw new Error('No reading pages were produced');
  // Guard against boundary mistakes before replacing the visible page.
  const expected = blocks.map((block) => block.textContent).join('');
  if (pages.map(({ content }) => content.textContent).join('') !== expected) {
    throw new Error('Pagination changed chapter text');
  }
  return pages;
}
