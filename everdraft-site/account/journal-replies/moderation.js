import { getCurrentProfile, getSupabaseBrowserClient, requireSession } from '/auth.js';
import { journalElement, renderJournalReply } from '/journal/replies.js';

const PAGE_SIZE = 25;
const panel = document.getElementById('journal-moderator');
const status = document.getElementById('moderation-status');
const list = document.getElementById('moderation-list');
const more = document.getElementById('moderation-more');
const tabs = [...document.querySelectorAll('[data-queue]')];
const discussions = document.getElementById('moderation-discussions');

async function mountModeration() {
  try {
    if (!(await requireSession())) return;
    const profile = await getCurrentProfile();
    if (profile?.role !== 'admin') {
      status.textContent = 'Journal moderation is available to administrators.';
      return;
    }
    const client = await getSupabaseBrowserClient();
    const { data, error } = await client.from('journal_discussions')
      .select('entry_slug,title,replies_open').order('title');
    if (error) throw error;
    const entries = new Map(data.map((entry) => [entry.entry_slug, entry]));
    let filter = 'pending';
    let cursor;
    let busy = false;

    function setBusy(value) {
      busy = value;
      for (const button of [...tabs, more, ...list.querySelectorAll('button')]) button.disabled = value;
    }

    async function fillQueue({ reset = false, message = '' } = {}) {
      if (reset) {
        cursor = undefined;
        list.replaceChildren();
      }
      setBusy(true);
      status.textContent = message || 'Loading replies…';
      try {
        const newestFirst = filter === 'approved';
        let query = client.from('journal_replies')
          .select('id,entry_slug,author_name,body,created_at').eq('status', filter)
          .order('id', { ascending: !newestFirst }).limit(PAGE_SIZE + 1);
        if (cursor !== undefined) query = newestFirst ? query.lt('id', cursor) : query.gt('id', cursor);
        const { data, error } = await query;
        if (error) throw error;
        if (cursor === undefined && !data.length) {
          list.append(journalElement('p', filter === 'pending' ? 'No replies are waiting for approval.' : 'No approved replies.', 'muted-copy'));
        }
        const page = data.slice(0, PAGE_SIZE);
        for (const reply of page) list.append(createQueueCard(reply));
        if (page.length) cursor = page.at(-1).id;
        more.hidden = data.length <= PAGE_SIZE;
        status.textContent = message;
      } catch {
        status.textContent = 'We couldn’t load the moderation queue. Please try again.';
        more.hidden = false;
      } finally {
        setBusy(false);
      }
    }

    function createQueueCard(reply) {
      const card = renderJournalReply(reply);
      const entryLink = journalElement('a', entries.get(reply.entry_slug)?.title || 'View entry');
      entryLink.href = '/journal/' + encodeURIComponent(reply.entry_slug) + '/';
      const actions = journalElement('div', '', 'auth-actions');
      const originalStatus = filter;
      if (originalStatus === 'pending') {
        addAction('Approve', 'approved', 'Reply approved.');
        addAction('Reject', 'rejected', 'Reply rejected.');
      } else {
        addAction('Remove from Journal', 'rejected', 'Reply removed from the Journal.');
      }
      function addAction(label, nextStatus, successMessage) {
        const button = journalElement('button', label, nextStatus === 'approved' ? '' : 'secondary-button');
        button.type = 'button';
        button.addEventListener('click', async () => {
          if (busy) return;
          setBusy(true);
          status.textContent = '';
          try {
            const { data, error } = await client.from('journal_replies').update({ status: nextStatus })
              .eq('id', reply.id).eq('status', originalStatus).select('id').maybeSingle();
            if (error) throw error;
            const message = data ? successMessage : 'This reply was already updated. The queue has been refreshed.';
            await fillQueue({ reset: true, message });
            status.tabIndex = -1;
            status.focus();
          } catch {
            status.textContent = 'We couldn’t update this reply. Please try again.';
            setBusy(false);
          }
        });
        actions.append(button);
      }
      card.append(entryLink, actions);
      return card;
    }

    for (const entry of entries.values()) {
      const row = journalElement('div', '', 'journal-discussion-setting');
      const action = journalElement('button', entry.replies_open ? 'Close replies' : 'Reopen replies', 'secondary-button');
      action.type = 'button';
      action.setAttribute('aria-label', `${action.textContent} for ${entry.title}`);
      action.addEventListener('click', async () => {
        action.disabled = true;
        status.textContent = '';
        try {
          const { data, error } = await client.from('journal_discussions').update({ replies_open: !entry.replies_open })
            .eq('entry_slug', entry.entry_slug).select('replies_open').single();
          if (error) throw error;
          entry.replies_open = data.replies_open;
          action.textContent = data.replies_open ? 'Close replies' : 'Reopen replies';
          action.setAttribute('aria-label', `${action.textContent} for ${entry.title}`);
          status.textContent = data.replies_open ? 'Replies reopened.' : 'Replies closed. Approved replies remain visible.';
        } catch {
          status.textContent = 'We couldn’t change the discussion setting. Please try again.';
        } finally {
          action.disabled = false;
        }
      });
      row.append(journalElement('span', entry.title), action);
      discussions.append(row);
    }

    for (const tab of tabs) {
      tab.addEventListener('click', () => {
        if (busy) return;
        filter = tab.dataset.queue;
        for (const other of tabs) other.setAttribute('aria-pressed', String(other === tab));
        fillQueue({ reset: true });
      });
    }
    more.addEventListener('click', () => { if (!busy) fillQueue(); });
    panel.hidden = false;
    await fillQueue();
  } catch {
    status.textContent = 'Journal moderation is unavailable right now.';
  }
}

mountModeration();
