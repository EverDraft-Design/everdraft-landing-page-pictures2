import { getCurrentProfile, getCurrentSession, getSupabaseBrowserClient } from '/auth.js';

const PAGE_SIZE = 20;
const replyDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function journalElement(tag, text, className) {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function renderJournalReply(reply) {
  const card = journalElement('article', '', 'journal-reply');
  const byline = journalElement('p', '', 'journal-reply-byline');
  const date = journalElement('time', replyDate.format(new Date(reply.created_at)));
  date.dateTime = reply.created_at;
  byline.append(journalElement('strong', reply.author_name), ' · ', date);
  card.append(byline, journalElement('p', reply.body, 'journal-reply-body'));
  return card;
}

function getSubmissionError(error) {
  switch (error?.message) {
    case 'journal_profile_required': return 'Complete your account profile before replying.';
    case 'journal_reply_length': return 'Write a reply between 1 and 2,000 characters.';
    case 'journal_replies_closed': return 'Replies are closed for this entry.';
    case 'journal_reply_already_pending': return 'You already have a reply awaiting approval on this entry.';
    case 'journal_reply_rate_limit': return 'You’ve sent several replies recently. Please try again later.';
    default: return 'We couldn’t submit your reply. Please try again.';
  }
}

async function mountReplies(section) {
  const slug = section.dataset.journalEntry;
  const list = journalElement('div', '', 'journal-reply-list');
  const status = journalElement('p', 'Loading replies…', 'form-status');
  status.setAttribute('role', 'status');
  const more = journalElement('button', 'Load more replies', 'secondary-button');
  more.type = 'button';
  more.hidden = true;
  section.append(list, more, status);

  try {
    const client = await getSupabaseBrowserClient();
    const { data: discussion, error } = await client.from('journal_discussions')
      .select('replies_open').eq('entry_slug', slug).single();
    if (error) throw error;

    let after = 0;
    async function loadReplies() {
      more.disabled = true;
      status.textContent = '';
      const query = client.from('journal_replies').select('id,author_name,body,created_at')
        .eq('entry_slug', slug).eq('status', 'approved').gt('id', after)
        .order('id').limit(PAGE_SIZE + 1);
      try {
        const { data, error } = await query;
        if (error) throw error;
        if (!after && !data.length) list.append(journalElement('p', 'No replies yet.', 'muted-copy'));
        const page = data.slice(0, PAGE_SIZE);
        for (const reply of page) list.append(renderJournalReply(reply));
        if (page.length) after = page.at(-1).id;
        more.hidden = data.length <= PAGE_SIZE;
      } catch {
        status.textContent = 'We couldn’t load replies. Please try again.';
        more.hidden = false;
      } finally {
        more.disabled = false;
      }
    }
    more.addEventListener('click', loadReplies);
    await loadReplies();

    if (!discussion.replies_open) {
      section.append(journalElement('p', 'Replies are closed for this entry.', 'muted-copy'));
      return;
    }

    const session = await getCurrentSession();
    if (!session) {
      const signIn = journalElement('a', 'Sign in to reply', 'button-link secondary-link');
      signIn.href = '/login/?redirect=' + encodeURIComponent(location.pathname + '#journal-replies');
      section.append(signIn);
      return;
    }
    const profile = await getCurrentProfile();
    if (!profile) {
      const account = journalElement('a', 'Complete your profile to reply', 'button-link secondary-link');
      account.href = '/account/';
      section.append(account);
      return;
    }

    const form = journalElement('form', '', 'auth-form journal-reply-form');
    const label = journalElement('label', 'Write a reply');
    label.htmlFor = 'journal-reply-body';
    const field = journalElement('textarea');
    field.id = label.htmlFor;
    field.required = true;
    field.maxLength = 2000;
    field.rows = 4;
    const note = journalElement('p', 'If approved, your reply and display name will be public.', 'field-note');
    note.id = 'journal-reply-privacy';
    field.setAttribute('aria-describedby', note.id);
    const send = journalElement('button', 'Submit for approval');
    send.type = 'submit';
    const result = journalElement('p', '', 'form-status');
    result.setAttribute('role', 'status');
    form.append(label, field, note, send, result);
    section.append(form);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (send.disabled) return;
      const body = field.value.trim();
      if (!body) {
        result.textContent = getSubmissionError({ message: 'journal_reply_length' });
        return;
      }
      send.disabled = true;
      field.readOnly = true;
      result.textContent = '';
      try {
        const { error } = await client.rpc('submit_journal_reply', { p_entry_slug: slug, p_body: body });
        if (error) throw error;
        form.reset();
        result.textContent = 'Your reply was sent for approval.';
      } catch (error) {
        result.textContent = getSubmissionError(error);
      } finally {
        send.disabled = false;
        field.readOnly = false;
      }
    });
  } catch {
    status.textContent = 'Replies are unavailable right now.';
  }
}

const discussion = document.querySelector('[data-journal-entry]');
if (discussion) mountReplies(discussion);
