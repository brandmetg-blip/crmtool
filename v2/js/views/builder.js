// builder.js — the daily workflow, in two modes.
//
//   VIDEOS  — one card per avatar showing how many of that day's videos are
//             made. Open a card to get that avatar's sheet: a row per video
//             with the brief (concept/hook/body/reference/notes), what kind it
//             is (Growth or Product), which video editor it belongs to,
//             whether it's made
//             (+ the finished link), and whether it's posted (+ platforms).
//
//   SCRIPTS — the Prompts tab, the copy-paste workspace. See mainscripts.js.
//   LIBRARY — every script across all days. See library.js.
//
// Who can do what:
//   admin / manager  write the brief and assign editors
//   editor           read-only brief, ticks "made" and pastes the link, and
//                    only ever sees videos assigned to them
//   poster           read-only brief, ticks "posted" and the platforms

import {
  state, emit, forceEmit, uid, todayStr, shiftDate, fmtDate, byId, can,
  myAccounts, visibleEntries, builderAccounts, assignableMembers, roleLabel, canMakeThis, isPoster,
} from '../state.js';
import { el, copyText, avatar } from '../ui.js';
import { productChip, productColor, stageChip, qualityBadge, byProduct, QUALITY } from './accounts.js';
import { liveAccounts, videosOn, rampBlock, ruleType, dayNeeds } from '../stages.js';
import { nicheOf } from '../rules.js';
import { sortedConcepts, conceptById, conceptLabel, bodyLinkFor, hasBodies, accountAcceptsConcept } from '../concepts.js';
import { renderPosting, outstandingCount, postingCalendar } from './posting.js';
import { renderHooks, hooksForDate } from './hooks.js';
import { scriptsMode, addScript, scriptForVideo, ensureScript, findLabelled, labelTitle, typeName, openPrompts, promptProgress, connectVideo, scriptHasPrompts, scriptsFor } from './mainscripts.js';
import { libraryMode, scriptNumber } from './library.js';
import { guarded } from '../guard.js';
import { overlay } from './accounts.js';
import { brands, productsOf, pageBrand, brandById, brandArt } from '../brands.js';

const TYPES = ['Growth', 'Product'];
const PLATFORMS = [['facebook', 'FB', 'blue'], ['instagram', 'IG', 'pink']];

// ---------------------------------------------------------------------------
export function renderBuilder(root) {
  const u = state.user;

  // A poster's Daily Builder is its own thing: the month calendar on top, then
  // either the per-page cards (like an editor's) or the flat posting list —
  // their choice, kept in posterView so it never tangles with the editor modes.
  if (isPoster(u)) {
    root.appendChild(head(u));
    root.appendChild(postingCalendar(u));
    if (state.posterView === 'cards') videosMode(root, u);
    else renderPosting(root, u);
    return;
  }

  // some modes are gated; if the role changed under one, fall back
  if (state.builderMode === 'posting' && !can.markPosted(u)) state.builderMode = 'videos';
  if (state.builderMode === 'hooks' && !can.seeHooks(u)) state.builderMode = 'videos';
  if (state.builderMode === 'library' && !can.editScripts(u)) state.builderMode = 'videos';

  root.appendChild(head(u));
  if (state.builderMode !== 'posting' && state.builderMode !== 'library') root.appendChild(dayStrip(u));
  if (state.builderMode === 'scripts') scriptsMode(root, u);
  else if (state.builderMode === 'library') libraryMode(root);
  else if (state.builderMode === 'posting') renderPosting(root, u);
  else if (state.builderMode === 'hooks') renderHooks(root, u);
  else videosMode(root, u);
}

function head(u) {
  const scriptsOn = state.builderMode === 'scripts';
  const libraryOn = state.builderMode === 'library';   // every day at once, so no day to pick
  const wrap = el('div', { class: 'page-head' },
    el('div', null, el('h1', null, 'Daily Builder'), el('div', { class: 'sub' }, libraryOn ? 'Every script, across all days' : fmtDate(state.date))),
    libraryOn ? null : el('div', { class: 'seg' },
      el('button', { onclick: () => go(shiftDate(state.date, -1)) }, '‹'),
      el('button', { onclick: () => go(todayStr()) }, 'Today'),
      el('button', { onclick: () => go(shiftDate(state.date, 1)) }, '›')),
    libraryOn ? null : el('input', {
      class: 'input', type: 'date', style: 'width:150px', value: state.date,
      onchange: e => { if (e.target.value) go(e.target.value); }
    }),
    modeSeg(u),
    el('span', { class: 'spacer' }));

  import('../app.js').then(({ statusPill }) => wrap.appendChild(statusPill()));

  if (scriptsOn && can.editScripts(u) && !state.openScript) {
    wrap.appendChild(el('button', { class: 'btn', onclick: () => import('../promptimport.js').then(m => m.openImport()) }, 'Import'));
    wrap.appendChild(el('button', { class: 'btn violet', onclick: addScript }, '+ New script'));
  }
  // Write the brief once, drop it on as many avatars as you like.
  if (!scriptsOn && !libraryOn && can.editVideos(u) && !state.builderAvatar) {
    wrap.appendChild(el('button', { class: 'btn violet', onclick: () => openMassAdd(u) }, '+ Mass add script'));
  }
  return wrap;
}

// Videos / Posting / Prompts. Posting carries a count of what is made but
// not yet posted, so a growing backlog is visible without opening anything —
// that is the whole reason it is easy to forget.
function modeSeg(u) {
  const mode = state.builderMode;
  // A poster switches between the per-page cards and the flat posting list.
  if (isPoster(u)) {
    const v = state.posterView === 'cards' ? 'cards' : 'list';
    return el('div', { class: 'seg blue' },
      el('button', {
        class: v === 'cards' ? 'on' : '',
        onclick: () => { state.posterView = 'cards'; state.builderAvatar = null; forceEmit(); }
      }, 'Cards'),
      el('button', {
        class: v === 'list' ? 'on' : '',
        onclick: () => { state.posterView = 'list'; state.builderAvatar = null; forceEmit(); }
      }, 'To post'));
  }

  const seg = el('div', { class: 'seg blue' },
    el('button', {
      class: mode === 'videos' ? 'on' : '',
      onclick: () => { state.builderMode = 'videos'; state.openScript = null; forceEmit(); }
    }, 'Videos'));

  if (can.markPosted(u)) {
    const n = outstandingCount(u);
    seg.appendChild(el('button', {
      class: mode === 'posting' ? 'on' : '',
      onclick: () => { state.builderMode = 'posting'; state.builderAvatar = null; state.openScript = null; forceEmit(); }
    }, 'Posting', n ? el('span', { class: 'pill' }, String(n)) : null));
  }

  if (can.seeHooks(u)) {
    seg.appendChild(el('button', {
      class: mode === 'hooks' ? 'on' : '',
      onclick: () => { state.builderMode = 'hooks'; state.builderAvatar = null; state.openScript = null; forceEmit(); }
    }, 'Hooks'));
  }

  const scriptCount = scriptsFor(u).filter(s => s.date === state.date).length;
  seg.appendChild(el('button', {
    class: mode === 'scripts' ? 'on' : '',
    onclick: () => { state.builderMode = 'scripts'; state.builderAvatar = null; forceEmit(); }
  }, 'Prompts', scriptCount ? el('span', { class: 'pill' }, String(scriptCount)) : null));

  if (can.editScripts(u)) {
    seg.appendChild(el('button', {
      class: mode === 'library' ? 'on' : '',
      onclick: () => { state.builderMode = 'library'; state.builderAvatar = null; state.openScript = null; state.libraryBack = null; forceEmit(); }
    }, 'Library'));
  }
  return seg;
}

function go(date) {
  state.date = date; state.openScript = null; state.builderAvatar = null; forceEmit();
}

function dayStrip(u) {
  const dow = new Date(state.date + 'T00:00:00').getDay();
  const start = shiftDate(state.date, -dow);
  const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const T = todayStr();
  const accts = liveAccounts(builderAccounts(u, state.db));
  const scriptsOn = state.builderMode === 'scripts';
  const allowed = scriptsOn ? scriptsFor(u) : [];

  return el('div', { class: 'days' }, DOW.map((dw, i) => {
    const ds = shiftDate(start, i);
    let caption = '';
    if (state.builderMode === 'hooks') {
      const n = hooksForDate(ds).length;
      caption = n ? n + (n === 1 ? ' hook' : ' hooks') : '';
    } else if (scriptsOn) {
      const n = allowed.filter(s => s.date === ds).length;
      caption = n ? n + (n === 1 ? ' script' : ' scripts') : '';
    } else {
      const es = dayEntries(u, ds, accts);
      caption = es.length ? es.filter(e => e.done).length + '/' + es.length : '';
    }
    return el('div', {
      class: 'day' + (ds === state.date ? ' sel' : '') + (ds === T ? ' today' : ''),
      onclick: () => go(ds)
    },
      el('div', { class: 'dw' }, dw),
      el('div', { class: 'dn' }, String(+ds.slice(8))),
      el('div', { class: 'ct' }, caption));
  }));
}

// ===========================================================================
// VIDEOS MODE
// ===========================================================================
function videosMode(root, u) {
  // A dropped or banned page is out of the day's work entirely — its history
  // stays, but nobody should be handed new videos for it.
  const all = liveAccounts(builderAccounts(u, state.db));
  const day = dayEntries(u, state.date, all);

  if (state.builderAvatar) {
    const acct = byId(all, state.builderAvatar);
    if (acct) {
      // a poster only handles finished videos, so their page sheet shows the
      // made ones — there is nothing for them to do with a video not cut yet
      const rows = day.filter(e => e.accountId === acct.id && (!isPoster(u) || e.done));
      root.appendChild(sheet(acct, rows, u));
      return;
    }
    state.builderAvatar = null;   // avatar vanished (deleted, or access changed)
  }

  if (!all.length) {
    root.appendChild(el('div', { class: 'card', style: 'text-align:center;color:var(--dim);padding:34px' },
      can.seesAllAccounts(u) ? 'No avatars yet — add them under Avatars.' : 'No avatars assigned to you yet — ask an admin.'));
    return;
  }

  // narrow by editor and/or product, if either filter is set
  const accounts = filterAccounts(all);

  const main = el('div', { style: 'flex:1;min-width:0' });
  // narrowing the view is reading, not writing — managers get it too
  if (can.seesAllAccounts(u)) main.appendChild(builderFilters(all));
  main.appendChild(summary(day.filter(e => accounts.some(a => a.id === e.accountId)), u));

  if (!accounts.length) {
    main.appendChild(el('div', { class: 'card', style: 'text-align:center;color:var(--dim);padding:34px' },
      'No avatars match these filters.'));
  } else {
    main.appendChild(avatarGroups(accounts, day, u));
  }

  // The admin gets a standing overview of what each editor still owes.
  if (u.role === 'admin') {
    const aside = outstandingPanel(day, all);
    if (can.seeRules(u)) aside.insertBefore(needsPanel(all, u), aside.firstChild);
    root.appendChild(el('div', { class: 'with-aside' }, main, aside));
  } else {
    root.appendChild(main);
  }
}

// One day's videos, as everyone who looks at that day should see them: on a
// page still taking work, and visible to this person. Videos left behind on a
// page that was later dropped — or on one deleted outright — are out of this
// entirely, so the week strip, the summary and the aside cannot end up
// counting a video the grid has no room to show.
function dayEntries(u, date, accounts) {
  const ids = new Set((accounts || []).map(a => a.id));
  const onDay = state.db.dailyEntries.filter(e => e.date === date && ids.has(e.accountId));
  return visibleEntries(u, onDay, accounts);
}

// Which avatars a given editor can work on — the same rule the editor's own
// session uses, so the filter shows exactly what they would see.
function accountsForEditor(editor, all) {
  const ids = new Set(editor.assignments || []);
  state.db.dailyEntries.forEach(e => { if (e.assignedEditorId === editor.id) ids.add(e.accountId); });
  return all.filter(a => ids.has(a.id));
}

// Both filters narrow the same list and stack: "Ana's avatars promoting X".
function filterAccounts(all) {
  let out = all;

  const eid = state.builderEditor;
  if (eid && eid !== 'all') {
    const ed = byId(state.db.team, eid);
    if (!ed) state.builderEditor = 'all';
    else out = accountsForEditor(ed, out);
  }

  const pid = state.builderProduct;
  if (pid && pid !== 'all') {
    if (pid === 'none') out = out.filter(a => !a.productId);
    else if (!byId(state.db.products, pid)) state.builderProduct = 'all';
    else out = out.filter(a => a.productId === pid);
  }
  return out;
}

function builderFilters(all) {
  const editors = assignableMembers(state.db);
  const products = state.db.products.slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  if (!editors.length && !products.length) return el('span');

  const row = el('div', { class: 'row wrap', style: 'gap:9px;margin-bottom:14px' },
    el('span', { class: 'label' }, 'SHOW'));

  if (editors.length) {
    const sel = el('select', {
      class: 'input', style: 'width:auto;min-width:190px',
      onchange: e => { state.builderEditor = e.target.value; forceEmit(); }
    }, [el('option', { value: 'all' }, 'Everyone')].concat(editors.map(t => {
      const n = accountsForEditor(t, all).length;
      return el('option', { value: t.id }, memberLabel(t) + ' (' + n + ')');
    })));
    sel.value = state.builderEditor || 'all';
    row.appendChild(sel);
  }

  if (products.length) {
    const noneCount = all.filter(a => !a.productId).length;
    const sel = el('select', {
      class: 'input', style: 'width:auto;min-width:170px',
      onchange: e => { state.builderProduct = e.target.value; forceEmit(); }
    }, [el('option', { value: 'all' }, 'Any product')]
      .concat(products.map(p => {
        const n = all.filter(a => a.productId === p.id).length;
        return el('option', { value: p.id }, p.name + ' (' + n + ')');
      }))
      .concat(noneCount ? [el('option', { value: 'none' }, 'No product (' + noneCount + ')')] : []));
    sel.value = state.builderProduct || 'all';
    row.appendChild(sel);
  }

  const filtered = (state.builderEditor && state.builderEditor !== 'all')
    || (state.builderProduct && state.builderProduct !== 'all');
  if (filtered) {
    row.appendChild(el('button', {
      class: 'btn small',
      onclick: () => { state.builderEditor = 'all'; state.builderProduct = 'all'; forceEmit(); }
    }, 'Clear filters'));
  }
  return row;
}

// ---- admin-only: what each editor still has open ----------------------------
// What the day still needs, from every live page's rule: one line per niche and
// type, which is one script to write, with the pages it goes to. A button per
// brand opens Mass add already aimed at it. Admin only, like the rules.
function needsPanel(all, u) {
  const groups = new Map();
  all.forEach(a => dayNeeds(a, state.date).forEach(t => {
    const brand = pageBrand(a);
    const niche = nicheOf(a) || (brand ? brand.name : 'No brand');
    const key = niche + '|' + t;
    if (!groups.has(key)) groups.set(key, { niche, type: t, pages: [] });
    groups.get(key).pages.push(a);
  }));
  const order = { Growth: 0, Product: 1, Any: 2 };
  const list = [...groups.values()].sort((x, y) => x.niche.localeCompare(y.niche) || order[x.type] - order[y.type]);
  const word = t => (t === 'Growth' ? 'growth' : t === 'Product' ? 'CTA' : 'video, any type');

  const card = el('div', { class: 'card col needs', style: 'gap:10px;padding:12px 13px;margin-bottom:12px' },
    el('div', { class: 'row' },
      el('span', { class: 'label' }, 'STILL TO ADD'),
      el('span', { class: 'spacer' }),
      el('span', { class: 'hint' }, list.length ? list.length + (list.length === 1 ? ' script' : ' scripts') : '')));
  if (!list.length) {
    card.appendChild(el('div', { class: 'hint', style: 'text-align:center;padding:4px 0' },
      'Every live page has what its rule asks for on this day.'));
    return card;
  }
  list.forEach(g => {
    const byBrand = new Map();
    g.pages.forEach(a => { const b = pageBrand(a); const k = b ? b.id : ''; if (!byBrand.has(k)) byBrand.set(k, { b, n: 0 }); byBrand.get(k).n++; });
    card.appendChild(el('div', { class: 'col needs-line', style: 'gap:5px' },
      el('div', { class: 'row', style: 'gap:6px' },
        el('b', { style: 'font-size:12.5px' }, '1× ' + g.niche + ' ' + word(g.type)),
        el('span', { class: 'spacer' }),
        el('span', { class: 'chip ' + (g.type === 'Growth' ? 'blue' : g.type === 'Product' ? 'green' : 'gray') },
          g.pages.length + (g.pages.length === 1 ? ' page' : ' pages'))),
      el('span', { class: 'hint', style: 'font-size:11.5px' }, g.pages.map(a => a.name || 'Untitled').join(', ')),
      el('div', { class: 'row wrap', style: 'gap:5px' }, [...byBrand.values()].filter(x => x.b).map(({ b, n }) =>
        el('button', {
          class: 'btn small', title: 'Mass add for ' + b.name,
          onclick: () => openMassAdd(u, { brandId: b.id, type: g.type === 'Growth' ? 'Growth' : 'Product' }),
        }, '+ ' + b.name + (byBrand.size > 1 ? ' (' + n + ')' : ''))))));
  });
  return card;
}

function outstandingPanel(dayAll, all) {
  const editors = assignableMembers(state.db);
  const aside = el('div', { class: 'aside' },
    el('div', { class: 'row', style: 'margin-bottom:10px' },
      el('span', { class: 'label' }, 'STILL TO FINISH'),
      el('span', { class: 'spacer' }),
      el('span', { class: 'hint' }, fmtDate(state.date).split(',')[0])));

  const open = dayAll.filter(e => !e.done);
  if (!open.length) {
    aside.appendChild(el('div', { class: 'card', style: 'padding:14px;text-align:center;color:var(--dim);font-size:12px' },
      dayAll.length ? 'Everything for this day is made.' : 'Nothing planned for this day.'));
    return aside;
  }

  const block = (title, entries, tone) => {
    if (!entries.length) return null;
    // one line per avatar, however many videos are open on it
    const perAcct = new Map();
    entries.forEach(e => perAcct.set(e.accountId, (perAcct.get(e.accountId) || 0) + 1));

    const card = el('div', { class: 'card col', style: 'gap:8px;padding:12px 13px' },
      el('div', { class: 'row' },
        el('b', { style: 'font-size:12.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, title),
        el('span', { class: 'spacer' }),
        el('span', { class: 'chip ' + tone }, String(entries.length))));

    [...perAcct.entries()].forEach(([id, n]) => {
      // only pages the grid itself shows — listing one it does not would give
      // the admin a row that opens nothing when clicked
      const a = byId(all, id);
      if (!a) return;
      card.appendChild(el('div', {
        class: 'row', style: 'gap:8px;cursor:pointer',
        onclick: () => { state.builderAvatar = a.id; forceEmit(); }
      },
        avatar(a, 22),
        el('span', { style: 'flex:1;min-width:0;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, a.name || 'Untitled'),
        n > 1 ? el('span', { class: 'hint' }, '×' + n) : null));
    });
    return card;
  };

  editors.forEach(t => {
    const mine = open.filter(e => e.assignedEditorId === t.id);
    const c = block(t.name, mine, 'amber');
    if (c) aside.appendChild(c);
  });

  const unassigned = open.filter(e => !e.assignedEditorId);
  const uc = block('Unassigned', unassigned, 'gray');
  if (uc) aside.appendChild(uc);

  // an editor with nothing open is worth seeing too — it means they are clear
  const clear = editors.filter(t => !open.some(e => e.assignedEditorId === t.id));
  if (clear.length) {
    aside.appendChild(el('div', { class: 'hint', style: 'padding:2px 2px' },
      'All done: ' + clear.map(t => (t.name || '').split(/\s+/)[0]).join(', ')));
  }
  return aside;
}

function summary(day, u) {
  const bar = el('div', { class: 'row wrap', style: 'margin-bottom:16px;gap:10px' });

  // A poster's day is about posting the finished videos, so the summary counts
  // posted against made — the same figures their cards show.
  if (isPoster(u)) {
    const ready = day.filter(e => e.done);
    const posted = ready.filter(e => e.posted).length;
    const left = ready.length - posted;
    if (!ready.length) bar.appendChild(el('span', { class: 'chip gray' }, 'Nothing to post this day'));
    else if (left === 0) bar.appendChild(el('span', { class: 'chip green' }, 'All ' + ready.length + ' posted'));
    else {
      bar.appendChild(el('span', { class: 'chip amber' }, left + (left === 1 ? ' video' : ' videos') + ' still to post'));
      bar.appendChild(el('span', { class: 'chip gray' }, posted + ' / ' + ready.length + ' posted'));
    }
    return bar;
  }

  const done = day.filter(e => e.done).length;
  const left = day.length - done;
  const posted = day.filter(e => e.posted).length;

  if (!day.length) {
    bar.appendChild(el('span', { class: 'chip gray' }, 'No videos planned for this day'));
  } else if (left === 0) {
    bar.appendChild(el('span', { class: 'chip green' }, 'All ' + day.length + ' videos made'));
  } else {
    bar.appendChild(el('span', { class: 'chip amber' }, left + (left === 1 ? ' video' : ' videos') + ' still to make'));
    bar.appendChild(el('span', { class: 'chip gray' }, done + ' / ' + day.length + ' done'));
  }
  if (can.seesAllAccounts(u) && day.length) bar.appendChild(el('span', { class: 'chip blue' }, posted + ' posted'));
  return bar;
}

// Avatars grouped under the product they promote, so it is obvious at a glance
// which pages belong to which product — and each product carries its own
// progress. Falls back to one plain grid when there are no products to group
// by, rather than showing a lone "No product" heading over everything.
function avatarGroups(accounts, day, u) {
  const groups = byProduct(accounts);

  const grid = list => el('div', { class: 'grid' },
    list.map(a => avatarCard(a, day.filter(e => e.accountId === a.id), u)));

  const worthGrouping = groups.some(g => g.product);
  if (!worthGrouping) return grid(groups.flatMap(g => g.accounts));

  const poster = isPoster(u);
  return el('div', { class: 'col', style: 'gap:22px' }, groups.map(g => {
    const entries = day.filter(e => g.accounts.some(a => a.id === e.accountId));
    // the group's progress reads in the viewer's terms — posted/made for a
    // poster, made/total for everyone else
    const tally = poster
      ? (() => { const r = entries.filter(e => e.done); return { n: r.filter(e => e.posted).length, d: r.length, word: 'posted' }; })()
      : { n: entries.filter(e => e.done).length, d: entries.length, word: 'made' };
    const c = g.product ? productColor(g.product) : 'var(--dim)';
    const n = g.accounts.length;

    return el('div', null,
      el('div', { class: 'group-head' },
        el('span', { class: 'group-dot', style: 'background:' + c }),
        el('b', { style: 'font-size:13.5px;color:' + c }, g.product ? g.product.name : 'No product'),
        el('span', { class: 'hint' }, n + (n === 1 ? ' avatar' : ' avatars')),
        el('span', { class: 'spacer' }),
        tally.d
          ? el('span', { class: 'chip ' + (tally.n === tally.d ? 'green' : 'gray') }, tally.n + ' / ' + tally.d + ' ' + tally.word)
          : el('span', { class: 'hint' }, poster ? 'nothing to post' : 'nothing planned')),
      grid(g.accounts));
  }));
}

function avatarCard(a, entries, u) {
  // A poster's card measures the same shape, but on POSTED, not made: a page is
  // "all done" for them when every finished video has gone out, not when it was
  // cut. Its own progress, the way editors have theirs.
  if (isPoster(u)) return posterCard(a, entries);

  const done = entries.filter(e => e.done).length;
  const posted = entries.filter(e => e.posted).length;
  const paused = (a.status || 'Active') === 'Paused';
  const pct = entries.length ? Math.round(done / entries.length * 100) : 0;
  const allDone = entries.length > 0 && done === entries.length;
  const col = allDone ? 'var(--green)' : (entries.length ? 'var(--amber)' : 'var(--dim)');

  const status = !entries.length ? 'No videos yet'
    : allDone ? 'All done'
      : (entries.length - done) + ((entries.length - done) === 1 ? ' video to make' : ' videos to make');

  const card = el('div', {
    // The card's surface says whether this page is finished for the day.
    // Quality rides as a badge by the name instead, so the two never share a
    // surface and neither has to be guessed at.
    class: 'card col av-card' + (allDone ? ' done' : '') + (paused ? ' paused' : ' click'), style: 'gap:12px',
    onclick: paused ? null : () => { state.builderAvatar = a.id; forceEmit(); },
  },
    el('div', { class: 'row' },
      avatar(a, 42),
      el('div', { class: 'row', style: 'gap:6px;flex:1;min-width:0' },
        el('b', { style: 'min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, a.name || 'Untitled'),
        qualityBadge(a)),
      el('span', { style: 'font-size:15px;font-weight:800;color:' + col }, done + '/' + entries.length)),
    el('div', { class: 'bar' }, el('i', { style: 'width:' + pct + '%;background:' + col })),
    // one line: where the page is and how it's doing
    el('div', { class: 'row wrap', style: 'gap:8px' },
      stageChip(a),
      el('span', { style: 'font-size:11.5px;font-weight:700;color:' + col }, status),
      el('span', { class: 'spacer' }),
      can.seesAllAccounts(u) && posted ? el('span', { class: 'hint' }, posted + ' posted') : null));

  if (paused) card.appendChild(el('span', { class: 'chip gray', style: 'align-self:flex-start' }, 'Paused'));
  return card;
}

// The poster's version of the avatar card. "To post" is a finished video, so
// the denominator is the made ones — a video not yet cut is not theirs to post
// yet — and the card goes green when every one of those has been posted.
function posterCard(a, entries) {
  const ready = entries.filter(e => e.done);
  const total = ready.length;
  const posted = ready.filter(e => e.posted).length;
  const left = total - posted;
  const paused = (a.status || 'Active') === 'Paused';
  const allDone = total > 0 && left === 0;
  const pct = total ? Math.round(posted / total * 100) : 0;
  const col = allDone ? 'var(--green)' : (total ? 'var(--amber)' : 'var(--dim)');

  const status = !total ? 'Nothing to post yet'
    : allDone ? 'All posted'
      : left + (left === 1 ? ' video to post' : ' videos to post');

  const card = el('div', {
    class: 'card col av-card' + (allDone ? ' done' : '') + (paused ? ' paused' : ' click'), style: 'gap:12px',
    onclick: paused ? null : () => { state.builderAvatar = a.id; forceEmit(); },
  },
    el('div', { class: 'row' },
      avatar(a, 42),
      el('div', { class: 'row', style: 'gap:6px;flex:1;min-width:0' },
        el('b', { style: 'min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, a.name || 'Untitled'),
        qualityBadge(a)),
      el('span', { style: 'font-size:15px;font-weight:800;color:' + col }, posted + '/' + total)),
    el('div', { class: 'bar' }, el('i', { style: 'width:' + pct + '%;background:' + col })),
    el('div', { class: 'row wrap', style: 'gap:8px' },
      stageChip(a),
      el('span', { style: 'font-size:11.5px;font-weight:700;color:' + col }, status)));

  if (paused) card.appendChild(el('span', { class: 'chip gray', style: 'align-self:flex-start' }, 'Paused'));
  return card;
}

// ---------------------------------------------------------------------------
function sheet(a, entries, u) {
  const canEdit = can.editVideos(u);
  const poster = isPoster(u);
  // the header count reads in the viewer's terms: posted/made for a poster,
  // made/total for everyone else
  const ready = entries.filter(e => e.done);
  const tally = poster
    ? { n: ready.filter(e => e.posted).length, d: ready.length, word: 'posted' }
    : { n: entries.filter(e => e.done).length, d: entries.length, word: 'made' };
  const wrap = el('div', { class: 'col', style: 'gap:14px' });

  wrap.appendChild(el('div', { class: 'row wrap' },
    el('button', { class: 'btn small', onclick: () => { state.builderAvatar = null; forceEmit(); } }, '‹ All avatars'),
    avatar(a, 36),
    el('b', { style: 'font-size:15px' }, a.name || 'Untitled'),
    stageChip(a),
    productChip(a),
    el('span', { class: 'spacer' }),
    el('span', { class: 'chip ' + (tally.d && tally.n === tally.d ? 'green' : 'gray') },
      tally.n + ' / ' + tally.d + ' ' + tally.word),
    canEdit && el('button', { class: 'btn primary', onclick: () => addEntry(a) }, '+ Add video')));


  if (!entries.length) {
    wrap.appendChild(el('div', { class: 'card', style: 'text-align:center;color:var(--dim);padding:30px' },
      canEdit ? 'No videos for this avatar today — add the first one.' : 'Nothing assigned to you for this avatar today.'));
    return wrap;
  }

  entries.slice().sort((x, y) => (x.createdAt || 0) - (y.createdAt || 0))
    .forEach((en, i) => wrap.appendChild(entryRow(en, a, i + 1, u)));
  return wrap;
}

// Asks before doing something unusual, with the pages and the reasons in front
// of you, and resolves to whether the answer was yes. With no yes button it only
// tells you why something cannot happen.
function askOverride(title, pages, yes, note) {
  return new Promise(done => {
    const close = answer => {
      document.removeEventListener('keydown', onKey, true);
      box.remove();
      done(answer);
    };
    const onKey = e => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close(false);
    };
    const go = yes ? el('button', { class: 'btn primary', onclick: () => close(true) }, yes) : el('button', { class: 'btn primary', onclick: () => close(false) }, 'OK');
    const box = el('div', { class: 'overlay rule-ask', onclick: e => { if (e.target === box) close(false); } },
      el('div', { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
        el('div', { class: 'modal-head' }, title),
        el('div', { class: 'rule-list' }, pages.map(p => el('div', { class: 'rule-page' },
          avatar(p.account, 38),
          el('div', { class: 'rule-text' },
            el('b', null, p.account.name || 'Untitled'),
            p.reasons.map(r => el('span', { class: 'hint' }, r))))),
          note ? el('span', { class: 'hint' }, note) : null),
        el('div', { class: 'rule-foot' },
          yes ? el('button', { class: 'btn', onclick: () => close(false) }, 'Cancel') : null,
          go)));
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(box);
    go.focus();
  });
}

async function addEntry(a) {
  const type = ruleType(a, state.date);
  // the page's rule is a hard stop: nothing it does not allow can be added
  const why = rampBlock(a, type, state.date);
  if (why) { await askOverride('Its rule does not allow another video here', [{ account: a, reasons: [why] }], null); return; }
  const { save } = await import('../app.js');
  save('dailyEntries', {
    id: uid('de'), date: state.date, accountId: a.id,
    // the type the page's rule calls for next
    type, promptV: 1,
    assignedEditorId: '',
    concept: '',
    body: '', bodyKind: 'text', bodyLink: '',
    refVideo: '', notes: '',
    done: false, doneAt: null, doneBy: '', videoLink: '',
    posted: false, postedAt: null, postedDate: '', platforms: [],
    win: false, createdBy: state.user.name, createdAt: Date.now(),
  });
  emit();
}

// ---------------------------------------------------------------------------
// Mass add — write the brief once, create one video per selected avatar.
// ---------------------------------------------------------------------------
function openMassAdd(u, preset) {
  // Everything eligible today, and the slice of it this batch is aimed at.
  // A batch is usually meant for one kind of page — assembly work goes to the
  // low-quality pages, a new concept to the high-quality ones — so the picker
  // narrows to that kind rather than making you untick half the roster.
  const allAccounts = liveAccounts(builderAccounts(u, state.db))
    .slice().sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  let quality = 'all';
  let accounts = allAccounts;
  // the slice this batch is aimed at: by brand, then product, then quality
  const applyQuality = () => {
    accounts = allAccounts.filter(a => {
      if (quality !== 'all' && (a.quality || '') !== quality) return false;
      if (draft.productId) return a.productId === draft.productId;
      if (draft.brandId) { const b = pageBrand(a); return !!b && b.id === draft.brandId; }
      return true;
    });
  };

  const editors = assignableMembers(state.db);

  // Who a batch starts out going to: every page that is running, whose product
  // takes the chosen concept, and that its rule allows this type on. Pages the rule
  // keeps out cannot be ticked at all.
  const blocked = a => rampBlock(a, draft.type, draft.date);
  const eligible = a => {
    if (blocked(a)) return false;
    if ((a.status || 'Active') === 'Paused') return false;
    if (draft.bodyKind === 'concept' && draft.conceptId && !accountAcceptsConcept(a, draft.conceptId)) return false;
    return true;
  };
  const reselect = () => {
    picked.clear();
    accounts.filter(eligible)
      .filter(a => { const n = mixSlot(a); return !n || n === chosenVersion(); })
      .forEach(a => picked.add(a.id));
  };

  // Mixing: the day's scripts are shared out between the pages instead of every
  // page getting all of them. Each brand's running pages sit in a fixed order,
  // laid out in rows of `mix`: row q, column r. On day d a page gets script
  // (r + (q + 1) · d) mod mix + 1. Pages in one row never share a script, and
  // with 2, 3 or 5 scripts any two pages that share one today are on different
  // scripts for the next days, so the same pages don't keep posting together.
  // It depends only on the day, so the separate adds fit together.
  let mix = 0;
  try { mix = +localStorage.getItem('rc.mix') || 0; } catch (e) { mix = 0; }
  const mixHash = str => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const brandKey = a => { const b = pageBrand(a); return b ? b.id : ''; };
  const mixSlot = a => {
    if (!mix || chosenVersion() > mix) return 0;
    const group = allAccounts
      .filter(x => brandKey(x) === brandKey(a) && (x.status || 'Active') !== 'Paused')
      .sort((x, y) => mixHash(x.id) - mixHash(y.id) || (x.id < y.id ? -1 : 1));
    const i = group.findIndex(x => x.id === a.id);
    if (i < 0) return 0;
    const day = Math.round(Date.parse(draft.date + 'T00:00:00Z') / 864e5) || 0;
    const q = Math.floor(i / mix), r = i % mix;
    return ((r + (q + 1) * day) % mix + mix) % mix + 1;
  };

  const picked = new Set();
  let autoRemoved = 0;   // dropped by a type change, reported once

  const draft = {
    date: state.date, type: 'Product', assign: 'auto',
    brandId: '', productId: '',
    concept: '',
    body: '', bodyKind: 'text', bodyLink: '',
    conceptId: '', variationId: '', rotate: false,
    refVideo: '', notes: '',
  };
  // opened from Still to add: aimed at that brand and type already
  if (preset) { Object.assign(draft, preset); applyQuality(); }

  const body = el('div', { class: 'ma-left' });
  const side = el('div', { class: 'ma-right' });

  // ---- who it's for: brand, then product, with their pictures
  const brandBox = el('div', { class: 'ma-brands' });
  const productBox = el('div', { class: 'ma-products' });
  const aim = () => { draft.version = null; applyQuality(); reselect(); autoRemoved = 0; paintBrands(); buildPicker(); refresh(); };
  function paintBrands() {
    brandBox.innerHTML = '';
    brandBox.appendChild(el('button', {
      type: 'button', class: 'ma-brand all' + (draft.brandId ? '' : ' on'),
      onclick: () => { draft.brandId = ''; draft.productId = ''; aim(); }
    }, el('span', { class: 'ba-name' }, 'All brands')));
    brands().forEach(b => brandBox.appendChild(el('button', {
      type: 'button', class: 'ma-brand' + (draft.brandId === b.id ? ' on' : ''), title: b.name,
      onclick: () => { draft.brandId = b.id; draft.productId = ''; aim(); }
    }, brandArt(b))));

    productBox.innerHTML = '';
    if (!draft.brandId) return;
    const brand = brandById(draft.brandId);
    const list = productsOf(draft.brandId);
    productBox.appendChild(el('span', { class: 'label' }, 'PRODUCT'));
    if (!list.length) {
      productBox.appendChild(el('span', { class: 'hint' }, 'No products for ' + (brand ? brand.name : 'this brand') + ' yet. Add them under Settings → Brands.'));
      return;
    }
    productBox.appendChild(el('div', { class: 'ma-product-row' },
      el('button', {
        type: 'button', class: 'ma-product' + (draft.productId ? '' : ' on'),
        onclick: () => { draft.productId = ''; aim(); }
      }, el('span', { class: 'ma-product-pic' }, brand && brand.logoUrl ? el('img', { class: 'fallback', src: brand.logoUrl, alt: '' }) : null), 'All products'),
      list.map(p => el('button', {
        type: 'button', class: 'ma-product' + (draft.productId === p.id ? ' on' : ''),
        onclick: () => { draft.productId = p.id; aim(); }
      },
        el('span', { class: 'ma-product-pic' }, p.imageUrl
          ? el('img', { src: p.imageUrl, alt: '' })
          : (brand && brand.logoUrl ? el('img', { class: 'fallback', src: brand.logoUrl, alt: '' }) : null)),
        p.name || 'Untitled'))));
  }
  body.appendChild(el('div', { class: 'ma-section' }, el('span', { class: 'label' }, 'BRAND'), brandBox, productBox));

  // ---- which day these land on (defaults to the day you're looking at)
  const dayCount = el('span', { class: 'hint' });
  body.appendChild(el('div', { class: 'ma-section' },
    el('span', { class: 'label' }, 'DATE'),
    el('div', { class: 'row wrap', style: 'gap:9px' },
      el('input', {
        class: 'input', type: 'date', style: 'width:170px', value: draft.date,
        onchange: e => { if (e.target.value) { draft.date = e.target.value; refreshDate(); } }
      }),
      el('button', { class: 'btn small', onclick: () => setDate(todayStr()) }, 'Today'),
      el('button', { class: 'btn small', onclick: () => setDate(shiftDate(todayStr(), 1)) }, 'Tomorrow'),
      dayCount)));

  function setDate(d) {
    draft.date = d;
    const inp = body.querySelector('input[type=date]');
    if (inp) inp.value = d;
    refreshDate();
  }
  function refreshDate() {
    // count what the day's grid will actually show, not every row on the date —
    // videos stranded on a page that has since been dropped are in neither.
    // The whole day, not just the slice being aimed at: narrowing the picker
    // does not make the other videos stop existing.
    draft.version = null;
    const n = dayEntries(state.user, draft.date, allAccounts).length;
    dayCount.textContent = n ? n + (n === 1 ? ' video already on this day' : ' videos already on this day') : 'Nothing on this day yet';
    reselect();
    autoRemoved = 0;
    if (typeof refresh === 'function') refresh();
  }

  // ---- the brief
  body.appendChild(el('div', { class: 'ma-section row wrap', style: 'gap:18px;align-items:flex-end;flex-direction:row' },
    el('div', { class: 'col', style: 'gap:5px' }, el('span', { class: 'label' }, 'TYPE'),
      el('div', { class: 'seg mini' }, TYPES.map(t => {
        const b = el('button', {
          class: draft.type === t ? 'on' : '',
          onclick: () => {
            draft.type = t;
            draft.version = null;
            // the new-page rule depends on the type, so the selection does too
            reselect();
            autoRemoved = 0;
            repaintSegs(); refresh();
          }
        }, t);
        b.dataset.seg = 'type'; b.dataset.val = t; return b;
      })))));

  function repaintSegs() {
    body.querySelectorAll('[data-seg]').forEach(b => {
      b.classList.toggle('on', draft[b.dataset.seg] === b.dataset.val);
    });
  }

  const field = (key, label, ph, tag) => el('div', { class: 'col', style: 'gap:5px' },
    el('span', { class: 'label' }, label),
    el(tag || 'input', { class: 'input', placeholder: ph, oninput: e => draft[key] = e.target.value }));

  // One script box: hook and body used to be two. It is stored as the body, so
  // "From concept" (each avatar's own bodies folder) still works.
  const coverage = el('div');
  const bodyField = draftSource(draft, 'body', 'SCRIPT', 'The whole script…', {
    concepts: true,
    coverage: () => coverage,
    onKind: () => refresh(),
    onConcept: () => {
      // picking a concept also names the video, so the builder shows it
      const c = conceptById(draft.conceptId);
      draft.concept = c ? c.name : '';
      // and re-picks, since a product that does not take this concept is no
      // longer a page that needs the video
      const before = new Set(picked);
      reselect();
      autoRemoved = [...before].filter(id => !picked.has(id)).length;
      refresh();
    },
  });
  body.appendChild(bodyField);

  // ---- the label: finds or creates this script in Prompts, on this day
  const labelBox = el('div', { class: 'col', style: 'gap:5px' });
  body.appendChild(labelBox);
  // the lowest version no video uses yet, so a script made in advance is found
  // first and a second script that day goes to the next version
  const nextVersion = () => {
    const used = new Set((state.db.dailyEntries || []).filter(v => {
      if (v.date !== draft.date || (v.type || 'Product') !== draft.type || !v.promptV) return false;
      if (!draft.brandId) return true;
      const b = pageBrand(byId(state.db.accounts, v.accountId));
      return !!b && b.id === draft.brandId;
    }).map(v => +v.promptV));
    return [1, 2, 3, 4, 5].find(n => !used.has(n)) || 5;
  };
  const chosenVersion = () => draft.version || nextVersion();
  function paintLabel() {
    const v = chosenVersion();
    const hit = draft.brandId ? findLabelled(draft.date, draft.brandId, draft.type, v) : null;
    labelBox.innerHTML = '';
    labelBox.appendChild(el('span', { class: 'label' }, 'PROMPTS LABEL'));
    labelBox.appendChild(el('div', { class: 'row wrap', style: 'gap:8px' },
      el('span', { class: 'chip gray' }, draft.brandId ? (brandById(draft.brandId) || {}).name || 'Brand' : 'Each page’s brand'),
      el('span', { class: 'chip ' + (draft.type === 'Growth' ? 'blue' : 'green') }, typeName(draft.type)),
      el('div', { class: 'seg mini' }, [1, 2, 3, 4, 5].map(n => el('button', {
        class: v === n ? 'on' : '', onclick: () => { draft.version = n; if (mix) { reselect(); autoRemoved = 0; } refresh(); }
      }, String(n))))));
    labelBox.appendChild(el('span', { class: 'hint' }, !draft.brandId
      ? 'One script per brand in Prompts, version ' + v + ', on this day.'
      : hit ? 'Uses “' + (hit.title || 'Untitled') + '”, already in Prompts on this day.'
        : 'Creates “' + labelTitle(draft.brandId, draft.type, v) + '” in Prompts on this day.'));

    labelBox.appendChild(el('span', { class: 'label', style: 'margin-top:8px' }, 'MIX ACROSS PAGES'));
    labelBox.appendChild(el('div', { class: 'seg mini' }, [[0, 'Off'], [2, '2 scripts'], [3, '3 scripts'], [4, '4 scripts'], [5, '5 scripts']]
      .map(([n, l]) => el('button', {
        class: mix === n ? 'on' : '',
        onclick: () => {
          mix = n;
          try { localStorage.setItem('rc.mix', String(n)); } catch (e) { /* only a convenience */ }
          reselect(); autoRemoved = 0; refresh();
        }
      }, l))));
    labelBox.appendChild(el('span', { class: 'hint' }, !mix
      ? 'Off: every ticked page gets this script.'
      : v > mix
        ? 'Script ' + v + ' is past the ' + mix + ' being mixed, so every page is ticked for it.'
        : 'This day has ' + mix + ' scripts of this type. Only the pages dealt script ' + v + ' are ticked. Add scripts 1 to ' + mix
          + ' the same way and each page gets one of them. The split changes every day.'));
  }
  body.appendChild(field('refVideo', 'REFERENCE VIDEO', 'Paste the reference video link…'));
  body.appendChild(field('notes', 'NOTES', 'Anything the editors should know…', 'textarea'));

  // ---- who edits it
  const assignSel = el('select', { class: 'input', onchange: e => draft.assign = e.target.value },
    [el('option', { value: 'auto' }, 'Whoever the avatar belongs to (recommended)'),
     el('option', { value: '' }, 'Anyone')]
      .concat(editors.map(t => el('option', { value: t.id }, memberLabel(t)))));
  assignSel.value = 'auto';
  body.appendChild(el('div', { class: 'col', style: 'gap:5px' },
    el('span', { class: 'label' }, 'ASSIGN TO'), assignSel,
    el('span', { class: 'hint' }, 'Editors and managers can both be picked. “Whoever the avatar belongs to” uses the assignments set under Team; an avatar with nobody, or more than one, is left unassigned.')));

  // ---- avatar picker
  const pickWrap = el('div', { class: 'col ma-pick', style: 'gap:7px' });
  const countLabel = el('span', { class: 'hint' });
  const addBtn = el('button', { class: 'btn primary' });

  function refresh() {
    // a page its rule keeps out cannot be picked, however it was ticked
    accounts.forEach(a => { if (blocked(a)) picked.delete(a.id); });
    // ---- how many of the avatars actually have this concept set up
    paintLabel();
    const useConcept = draft.bodyKind === 'concept' && !!draft.conceptId;
    const has = a => hasBodies(a, draft.conceptId, draft.rotate ? '' : draft.variationId);
    coverage.innerHTML = '';
    if (useConcept) {
      const covered = accounts.filter(has);
      const missing = accounts.filter(a => !has(a));
      coverage.appendChild(el('div', { class: 'row wrap', style: 'gap:8px' },
        el('span', { class: 'chip ' + (missing.length ? 'amber' : 'green') },
          covered.length + ' of ' + accounts.length + ' avatars have bodies for this'),
        missing.length && covered.length
          ? el('button', {
            class: 'btn small',
            onclick: () => { picked.clear(); covered.forEach(a => picked.add(a.id)); refresh(); }
          }, 'Select only those')
          : null));
      if (missing.length) {
        coverage.appendChild(el('span', { class: 'hint' },
          'No link yet: ' + missing.map(a => a.name || 'Untitled').join(', ')
          + ' — they still get the video, just with an empty body.'));
      }
    }

    const ruled = accounts.filter(a => blocked(a) && !picked.has(a.id)).length;
    countLabel.textContent = picked.size + ' of ' + accounts.length + ' selected'
      + (ruled ? ' · ' + ruled + ' left out by their rules' : '')
      + (autoRemoved ? ' · ' + autoRemoved + ' dropped — their product does not use this concept' : '');

    // each product heading shows all / some / none of its avatars selected
    pickWrap.querySelectorAll('[data-group]').forEach(head => {
      const pid = head.dataset.group;
      const mine = pid === '__none'
        ? accounts.filter(a => !byId(state.db.products, a.productId))
        : accounts.filter(a => a.productId === pid);
      const on = mine.filter(a => picked.has(a.id)).length;
      const chk = head.querySelector('.check');
      chk.classList.toggle('on', on === mine.length && mine.length > 0);
      chk.classList.toggle('some', on > 0 && on < mine.length);
      chk.textContent = on === mine.length && mine.length ? '✓' : (on ? '–' : '');
      head.querySelector('.group-count').textContent = on + ' of ' + mine.length;
    });
    const offCount = useConcept ? accounts.filter(a => picked.has(a.id) && !accountAcceptsConcept(a, draft.conceptId)).length : 0;
    addBtn.textContent = picked.size
      ? 'Add to ' + picked.size + (picked.size === 1 ? ' avatar' : ' avatars') + (offCount ? ' · ' + offCount + ' wrong product' : '')
      : 'Pick at least one avatar';
    addBtn.classList.toggle('danger', !!offCount);
    addBtn.disabled = !picked.size;
    addBtn.style.opacity = picked.size ? '' : '.5';
    pickWrap.querySelectorAll('[data-acct]').forEach(row => {
      const id = row.dataset.acct;
      const on = picked.has(id);
      row.classList.toggle('on', on);
      const c = row.querySelector('.check');
      c.classList.toggle('on', on);
      c.textContent = on ? '✓' : '';
      // how many of this type the page already has that day — information only
      const acct = accounts.find(a => a.id === id);
      const rule = acct ? blocked(acct) : '';
      row.classList.toggle('blocked', !!rule);
      row.querySelector('.rule').textContent = rule;
      const tag = row.querySelector('.quota-tag');
      const n = acct ? videosOn(acct, draft.type, draft.date) : 0;
      tag.textContent = n ? n + ' ' + draft.type.toLowerCase() + ' already' : '';
      tag.className = 'quota-tag hint';

      // flag only the avatars MISSING bodies — a tick on all the rest is noise
      const cover = row.querySelector('.cover');
      cover.textContent = (useConcept && acct && !has(acct)) ? 'no bodies' : '';

      // with mixing on, which of the day's scripts this page is dealt
      const slot = acct ? mixSlot(acct) : 0;
      row.querySelector('.already').textContent = slot ? 'script ' + slot : '';

      // and the ones whose product does not take the chosen concept
      const off = row.querySelector('.offstage');
      const wrongProduct = acct && useConcept && !accountAcceptsConcept(acct, draft.conceptId);
      off.textContent = wrongProduct ? 'not for this product' : '';
      off.title = wrongProduct ? 'This concept is not used for what this page promotes' : '';
    });
  }

  // Rebuilt whenever the quality filter changes, because that changes which
  // avatars exist as far as this batch is concerned.
  function buildPicker() {
  pickWrap.innerHTML = '';

  const qualitySeg = el('div', { class: 'seg mini' },
    [['all', 'All pages']].concat(QUALITY.map(q => [q[0], q[1]])).map(([k, label]) =>
      el('button', {
        class: quality === k ? 'on' : '',
        onclick: () => {
          quality = k;
          applyQuality();
          // re-pick inside the new slice: this also drops anything selected
          // that is no longer on screen, so nothing invisible gets a video
          reselect();
          autoRemoved = 0;
          buildPicker();
          refresh();
        }
      }, label)));

  pickWrap.appendChild(el('div', { class: 'row wrap', style: 'gap:7px' },
    el('span', { class: 'label' }, 'GOES TO'), countLabel,
    el('span', { class: 'spacer' }),
    qualitySeg,
    // bulk selection never sweeps in a paused page, one the new-page rule is
    // holding, or one whose product does not take the concept; those are chosen
    // one at a time, on purpose
    el('button', {
      class: 'btn small',
      onclick: () => { accounts.filter(eligible).forEach(a => picked.add(a.id)); refresh(); }
    }, 'Select all'),
    el('button', { class: 'btn small', onclick: () => { picked.clear(); refresh(); } }, 'Clear')));

  // A page with no quality set belongs to neither list, so say so rather than
  // letting it quietly vanish from a filtered picker.
  if (quality !== 'all') {
    const unset = allAccounts.filter(a => !(a.quality || '')).length;
    if (unset) {
      pickWrap.appendChild(el('span', { class: 'hint' },
        unset + (unset === 1 ? ' page has' : ' pages have') + ' no quality set, so'
        + (unset === 1 ? ' it is' : ' they are') + ' in neither list. Set it on the avatar to include'
        + (unset === 1 ? ' it' : ' them') + '.'));
    }
  }

  if (!accounts.length) {
    pickWrap.appendChild(el('div', { class: 'card', style: 'text-align:center;color:var(--dim);padding:26px;font-size:12px' },
      'No pages of this kind are taking videos today.'));
    return;
  }

  // One block per product, so the list reads product by product instead of one
  // long alphabetical mix. The heading IS the select-all for that product —
  // that replaces the old row of "by product" chips rather than adding to it,
  // and the per-row product chip goes too, since the heading above says it.
  byProduct(accounts).forEach(g => {
    const c = g.product ? productColor(g.product) : 'var(--dim)';

    const head = el('div', {
      class: 'pick-group', 'data-group': (g.product ? g.product.id : '__none'),
      style: 'border-left:3px solid ' + c,
      onclick: () => {
        const ok = g.accounts.filter(eligible).map(a => a.id);
        const pool = ok.length ? ok : g.accounts.map(a => a.id);
        const allOn = pool.every(id => picked.has(id));
        pool.forEach(id => allOn ? picked.delete(id) : picked.add(id));
        refresh();
      }
    },
      el('span', { class: 'check group-check' }),
      el('b', { style: 'font-size:12.5px;color:' + c }, g.product ? g.product.name : 'No product'),
      el('span', { class: 'spacer' }),
      el('span', { class: 'hint group-count' }));
    pickWrap.appendChild(head);

    g.accounts.forEach(a => {
      const paused = (a.status || 'Active') === 'Paused';
      pickWrap.appendChild(el('div', {
        class: 'pick-row', 'data-acct': a.id,
        onclick: () => { if (blocked(a)) return; picked.has(a.id) ? picked.delete(a.id) : picked.add(a.id); refresh(); }
      },
        el('span', { class: 'check' }),
        avatar(a, 26),
        el('b', { style: 'font-size:12.5px;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, a.name || 'Untitled'),
        // which kind of page this is, so an unfiltered list still reads at a glance
        qualityBadge(a),
        el('span', { class: 'spacer' }),
        paused && el('span', { class: 'chip gray' }, 'Paused'),
        // both only flag exceptions — a badge on every healthy row is noise
        el('span', { class: 'chip gray rule' }),
        el('span', { class: 'chip red offstage' }),
        el('span', { class: 'chip amber cover' }),
        el('span', { class: 'quota-tag' }),
        el('span', { class: 'hint already' })));
    });
  });
  }

  paintBrands();
  buildPicker();
  side.appendChild(pickWrap);

  // ---- footer
  addBtn.onclick = async () => {
    const chosen = accounts.filter(a => picked.has(a.id));

    // The deliberate confirmation: a video can go to a page whose product does not use the concept, but only after
    // being told exactly which pages and why.
    const concept = draft.bodyKind === 'concept' && draft.conceptId ? conceptById(draft.conceptId) : null;
    const against = chosen.map(a => ({
      account: a,
      reasons: [
        draft.bodyKind === 'concept' && draft.conceptId && !accountAcceptsConcept(a, draft.conceptId)
          ? 'Its product does not use “' + ((concept && concept.name) || 'this concept') + '”' : '',
      ].filter(Boolean),
    })).filter(p => p.reasons.length);
    if (against.length) {
      const who = against.length === 1 ? against[0].account.name || 'this avatar' : against.length + ' avatars';
      const rest = chosen.length - against.length;
      const ok = await askOverride('Add a ' + typeName(draft.type) + ' video to ' + who + '?', against, 'Yes, add to ' + who,
        rest ? 'The other ' + (rest === 1 ? 'avatar you picked gets' : rest + ' avatars you picked get') + ' it either way.' : '');
      if (!ok) return;
    }

    const { save } = await import('../app.js');
    // rotation deals the angles out in order across the chosen avatars
    const c = conceptById(draft.conceptId);
    const vars = (c && c.variations) || [];
    const version = chosenVersion();
    const typedBody = draft.bodyKind === 'text' ? draft.body : '';
    for (const brandId of new Set(chosen.map(a => (pageBrand(a) || {}).id).filter(Boolean))) {
      await ensureScript({
        date: draft.date, brandId, type: draft.type, version,
        productId: draft.productId, body: typedBody, refVideo: draft.refVideo,
      });
    }
    chosen.forEach((a, i) => {
      const variationId = draft.rotate && vars.length
        ? vars[i % vars.length].id
        : draft.variationId;
      save('dailyEntries', {
        id: uid('de'), date: draft.date, accountId: a.id,
        type: draft.type,
        assignedEditorId: editorFor(a, draft.assign, editors),
        concept: draft.concept,
        body: draft.body, bodyKind: draft.bodyKind, bodyLink: draft.bodyLink,
        conceptId: draft.conceptId, variationId,   // link resolved from the avatar when shown
        refVideo: draft.refVideo, notes: draft.notes,
        promptV: pageBrand(a) ? version : 0,
        done: false, doneAt: null, doneBy: '', videoLink: '',
        posted: false, postedAt: null, postedDate: '', platforms: [],
        win: false, createdBy: state.user.name, createdAt: Date.now(),
      });
    });
    state.modal = null;
    state.date = draft.date;        // jump to the day you just filled, so you see it
    state.builderAvatar = null;
    forceEmit();
  };

  side.appendChild(el('div', { class: 'ma-foot' },
    el('button', { class: 'btn', onclick: () => { state.modal = null; forceEmit(); } }, 'Cancel'),
    addBtn));

  refreshDate();   // fills the day count and the per-avatar counts
  state.modal = overlay('Mass add script', el('div', { class: 'ma' }, body, side), { xl: true });
  forceEmit();
}

// Hook/body in the mass-add form, with the same Text/Link choice the manual
// row has — so a brief that lives in a Google Doc can be linked, not pasted.
// The body gets a third choice, "From concept": pick a concept once and every
// avatar receives its OWN pre-made bodies folder for it.
function draftSource(draft, key, label, ph, opts) {
  opts = opts || {};
  const kindKey = key + 'Kind', linkKey = key + 'Link';
  const kinds = opts.concepts
    ? [['text', 'Text'], ['link', 'Link'], ['concept', 'From concept']]
    : [['text', 'Text'], ['link', 'Link']];

  const seg = el('div', { class: 'seg mini' });
  const slot = el('div', { class: 'col', style: 'gap:6px' });

  const paint = () => {
    seg.innerHTML = '';
    kinds.forEach(([k, l]) => seg.appendChild(el('button', {
      class: draft[kindKey] === k ? 'on' : '',
      onclick: () => { draft[kindKey] = k; paint(); if (opts.onKind) opts.onKind(); }
    }, l)));

    slot.innerHTML = '';
    if (draft[kindKey] === 'concept') {
      const list = sortedConcepts();
      if (!list.length) {
        slot.appendChild(el('div', { class: 'hint' },
          'No concepts defined yet. Add them under Settings → Concepts.'));
        return;
      }

      const sel = el('select', {
        class: 'input',
        onchange: e => {
          draft.conceptId = e.target.value;
          draft.variationId = '';
          draft.rotate = false;
          paint();
          if (opts.onConcept) opts.onConcept();
        }
      }, [el('option', { value: '' }, 'Pick a concept…')]
        .concat(list.map(c => el('option', { value: c.id }, c.name))));
      sel.value = draft.conceptId || '';
      slot.appendChild(sel);

      // variations of the chosen concept — the angles being targeted
      const c = conceptById(draft.conceptId);
      const vars = (c && c.variations) || [];
      if (vars.length) {
        const vsel = el('select', {
          class: 'input',
          onchange: e => {
            draft.rotate = e.target.value === '__rotate';
            draft.variationId = draft.rotate ? '' : e.target.value;
            paint();                      // the explanation below depends on this choice
            if (opts.onConcept) opts.onConcept();
          }
        }, [el('option', { value: '' }, 'No particular angle')]
          .concat(vars.map(v => el('option', { value: v.id }, v.label || 'Untitled angle')))
          .concat(vars.length > 1 ? [el('option', { value: '__rotate' }, '↻ Rotate the angles across avatars')] : []));
        vsel.value = draft.rotate ? '__rotate' : (draft.variationId || '');
        slot.appendChild(vsel);
        slot.appendChild(el('div', { class: 'hint' }, draft.rotate
          ? 'Avatar 1 gets ' + (vars[0].label || 'angle 1') + ', avatar 2 the next, and so on — wrapping around once the angles run out.'
          : 'Every selected avatar gets this same angle.'));
      }

      slot.appendChild(el('div', { class: 'hint' },
        'Each avatar gets its own bodies folder. The video stores the concept, not the link, so fixing a folder later fixes every video using it.'));
      if (opts.coverage) slot.appendChild(opts.coverage());
      return;
    }

    slot.appendChild(draft[kindKey] === 'link'
      ? el('input', {
        class: 'input', placeholder: 'Paste the ' + label.toLowerCase() + ' link…', value: draft[linkKey],
        oninput: e => draft[linkKey] = e.target.value
      })
      : el('textarea', { class: 'input', placeholder: ph, oninput: e => draft[key] = e.target.value }, draft[key]));
  };
  paint();
  const wrap = el('div', { class: 'col', style: 'gap:6px' },
    el('div', { class: 'row' }, el('span', { class: 'label' }, label), el('span', { class: 'spacer' }), seg),
    slot);
  wrap.repaint = paint;
  return wrap;
}

// 'auto' = the editor this avatar belongs to, but only when it is unambiguous.
function editorFor(account, mode, editors) {
  if (mode !== 'auto') return mode;
  const owners = editors.filter(t => (t.assignments || []).includes(account.id));
  return owners.length === 1 ? owners[0].id : '';
}

async function setType(en, a, type) {
  if (type === (en.type || 'Product')) return;
  const why = rampBlock(a, type, en.date, en.id);
  if (why) { await askOverride('Its rule does not allow a ' + typeName(type) + ' video here', [{ account: a, reasons: [why] }], null); return; }
  eLoud(en.id, x => {
    x.type = type;
    delete x.ruleOverride;
  });
}

// Move one video to another day of the same avatar, with everything on it.
// A video found its prompts by the day's label (date, brand, type, version), so
// on another day it would lose them; it is tied to that script directly instead.
function movePanel(en) {
  const go = async d => {
    if (!d || d === en.date) return;
    const s = scriptForVideo(en);
    await eLoud(en.id, x => {
      x.date = d;
      if (s && x.promptV) { x.promptV = 0; x.promptId = s.id; }
    });
    forceEmit();   // the date box may still have focus, which holds a normal re-render
  };
  const input = el('input', { class: 'input', type: 'date', style: 'width:170px', value: en.date });
  const panel = el('div', { class: 'row wrap', style: 'gap:8px;padding:10px;border:1px solid var(--line);border-radius:10px' },
    el('span', { class: 'label' }, 'MOVE TO'),
    input,
    el('button', { class: 'btn small', onclick: () => { input.value = todayStr(); } }, 'Today'),
    el('button', { class: 'btn small', onclick: () => { input.value = shiftDate(todayStr(), 1); } }, 'Tomorrow'),
    el('span', { class: 'spacer' }),
    el('button', { class: 'btn small', onclick: () => { panel.hidden = true; } }, 'Cancel'),
    el('button', { class: 'btn small primary', onclick: () => go(input.value) }, 'Move'));
  panel.hidden = true;
  return panel;
}

async function eQuiet(id, fn) { const { mutateQuiet } = await import('../app.js'); mutateQuiet('dailyEntries', id, fn); }
async function eLoud(id, fn) { const { mutate } = await import('../app.js'); mutate('dailyEntries', id, fn); }

// Where a video meets the Prompts tab. Whoever makes it gets the button. The admin
// and managers choose which of the day's prompts it is connected to.
function promptsRow(en, a, u) {
  const s = scriptForVideo(en);
  const ready = !!s && (s.frames || []).length > 0;
  const p = ready ? promptProgress(en) : null;
  const open = isPoster(u) ? null
    : ready ? el('button', { class: 'btn small primary', onclick: () => openPrompts(en) }, 'Open prompts ›')
    : s ? el('span', { class: 'hint' }, 'Prompts not ready yet') : null;
  const count = p && p.total && !isPoster(u) ? el('span', { class: 'hint sc-count' }, p.done + ' of ' + p.total + ' steps') : null;
  if (!can.connectPrompts(u)) return open ? el('div', { class: 'row wrap', style: 'gap:10px' }, open, count) : null;

  return el('div', { class: 'col', style: 'gap:6px' },
    el('span', { class: 'label' }, 'PROMPTS'),
    el('div', { class: 'row wrap', style: 'gap:10px' }, promptPicker(en, a, s), open, count));
}

// The prompts made for this video's day, its own brand first, and whatever it is
// connected to now even if that is from another day or still has no prompts.
function promptPicker(en, a, current) {
  const name = s => {
    const parts = [scriptNumber(s), s.title || 'Untitled', typeName(s.type)];
    if (s.date !== en.date) parts.push(fmtDate(s.date));
    if (!scriptHasPrompts(s)) parts.push('no prompts yet');
    return parts.filter(Boolean).join(' · ');
  };
  const option = s => el('option', { value: s.id }, name(s));
  const list = state.db.scripts.filter(s => (s.date === en.date && scriptHasPrompts(s)) || (current && s.id === current.id));
  const b = pageBrand(a);
  const mine = list.filter(s => b && s.brandId === b.id);
  const others = list.filter(s => !mine.includes(s));

  const sel = el('select', {
    class: 'input prompt-pick', 'aria-label': 'Prompts for this video',
    onchange: e => connectVideo(en, e.target.value),
  },
    el('option', { value: '' }, list.length ? 'Not connected' : 'No prompts on this day yet'),
    mine.length && others.length ? el('optgroup', { label: b.name }, mine.map(option)) : mine.map(option),
    mine.length && others.length ? el('optgroup', { label: 'Other prompts' }, others.map(option)) : others.map(option));
  sel.value = current ? current.id : '';
  return sel;
}

function entryRow(en, a, num, u) {
  const canEdit = can.editVideos(u);
  const canMake = canMakeThis(u, en);
  const canPost = can.markPosted(u);
  const done = !!en.done;

  const card = el('div', {
    class: 'card col entry' + (en.win ? ' win' : done ? ' done' : ''), style: 'gap:13px',
  });

  // ---- top row: number, type, win, delete
  const top = el('div', { class: 'row wrap' },
    el('span', { class: 'num' }, String(num)),
    seg(TYPES, en.type || 'Product', canEdit, v => setType(en, a, v), en.type === 'Growth' ? 'blue' : 'green'),
    el('span', { class: 'spacer' }));

  // moving the video to another day: the date picker opens under the top row
  const move = canEdit ? movePanel(en) : null;
  if (canEdit) {
    top.appendChild(el('button', {
      class: 'btn small', title: 'Move this video, script and all, to another day',
      onclick: () => { move.hidden = !move.hidden; if (!move.hidden) move.querySelector('input').focus(); }
    }, 'Move to day…'));
    top.appendChild(el('button', {
      class: 'iconbtn' + (en.win ? ' win-on' : ''), title: en.win ? 'Winning video — click to unmark' : 'Mark as a winning video',
      onclick: () => eLoud(en.id, x => { x.win = !x.win; x.wonAt = x.win ? Date.now() : null; })
    }, '★'));
    top.appendChild(el('button', {
      class: 'iconbtn danger', title: 'Delete this video',
      onclick: async () => {
        if (!confirm('Delete video ' + num + ' for ' + (a.name || 'this avatar') + '?')) return;
        const { removeItem } = await import('../app.js');
        removeItem('dailyEntries', en.id); emit();
      }
    }, '✕'));
  } else if (en.win) {
    top.appendChild(el('span', { class: 'chip amber' }, '★ Winner'));
  }
  card.appendChild(top);
  if (move) card.appendChild(move);

  // ---- assigned editor
  card.appendChild(editorRow(en, u, canEdit));

  // ---- the brief
  // Hook and body are now one script box, stored as the body. A video written
  // before that still shows its hook, so nothing already typed disappears.
  if ((en.hook || '').trim() || (en.hookLink || '').trim()) {
    card.appendChild(sourceBlock(en, 'hook', 'HOOK (OLDER VIDEO)', 'The hook / opening line…', canEdit, a));
  }
  card.appendChild(sourceBlock(en, 'body', 'SCRIPT', 'The whole script…', canEdit, a));
  const toPrompts = promptsRow(en, a, u);
  if (toPrompts) card.appendChild(toPrompts);

  card.appendChild(linkBlock(en, 'refVideo', 'REFERENCE VIDEO', 'Paste the reference video link…', canEdit));

  card.appendChild(el('div', { class: 'col', style: 'gap:6px' },
    el('span', { class: 'label' }, 'NOTES'),
    canEdit
      ? guarded('de:' + en.id + ':notes',
          () => el('textarea', { class: 'input', style: 'min-height:56px', placeholder: 'Anything the editor should know…', oninput: e => eQuiet(en.id, x => x.notes = e.target.value) }, en.notes || ''),
          () => el('div', { class: 'ro-text' }, (en.notes || '').trim() || '—'))
      : el('div', { class: 'ro-text' }, (en.notes || '').trim() || '—')));

  // ---- status: made + link
  const made = el('div', { class: 'row wrap', style: 'gap:10px;border-top:1px solid var(--line);padding-top:12px' },
    el('button', {
      class: 'check' + (done ? ' on' : ''), disabled: !canMake,
      title: canMake ? 'Mark the video as made' : 'Only whoever this video is assigned to can tick it',
      onclick: () => canMake && eLoud(en.id, x => {
        x.done = !x.done;
        x.doneAt = x.done ? Date.now() : null;
        x.doneBy = x.done ? state.user.name : x.doneBy;
      })
    }, done ? '✓' : ''),
    el('span', { style: 'font-size:11.5px;font-weight:700;min-width:78px;color:' + (done ? '#9affc9' : 'var(--mut)') },
      done ? 'Video made' : 'Not made'));

  if (canMake) {
    made.appendChild(el('input', {
      class: 'input', style: 'flex:1;min-width:200px;height:32px;font-size:12px',
      placeholder: 'Finished video link…', value: en.videoLink || '',
      oninput: e => eQuiet(en.id, x => x.videoLink = e.target.value)
    }));
  } else if (/^https?:\/\//.test(en.videoLink || '')) {
    made.appendChild(el('a', { class: 'btn small', href: en.videoLink, target: '_blank' }, 'Video ↗'));
  } else {
    made.appendChild(el('span', { class: 'hint' }, 'No video link yet'));
  }
  if (done && en.doneBy) made.appendChild(el('span', { class: 'hint' }, 'by ' + en.doneBy));
  card.appendChild(made);

  // ---- status: posted + platforms. The admin ticks it; a manager always sees
  // it (read-only); an editor only sees it once it has actually been posted.
  if (canPost || en.posted || can.seesAllAccounts(u)) card.appendChild(postedRow(en, canPost));
  return card;
}

function editorRow(en, u, canEdit) {
  const editors = assignableMembers(state.db);
  const assigned = byId(state.db.team, en.assignedEditorId);

  if (!canEdit) {
    return el('div', { class: 'row' },
      el('span', { class: 'label' }, 'ASSIGNED TO'),
      el('span', { class: 'chip violet' }, assigned ? assigned.name : 'Anyone'));
  }
  // Managers appear here too — a video can be handed to either.
  const sel = el('select', {
    class: 'input', style: 'width:auto;min-width:190px;height:32px',
    onchange: e => eLoud(en.id, x => x.assignedEditorId = e.target.value)
  },
    [el('option', { value: '' }, 'Anyone')]
      .concat(editors.map(t => el('option', { value: t.id }, memberLabel(t)))));
  sel.value = en.assignedEditorId || '';

  const row = el('div', { class: 'row wrap', style: 'gap:9px' },
    el('span', { class: 'label' }, 'ASSIGNED TO'), sel);
  if (!editors.length) row.appendChild(el('span', { class: 'hint' }, 'Nobody to assign to yet — add editors or managers under Team.'));
  return row;
}

// "Ana Editor" for an editor, "Max Manager · Manager" for a manager, so the
// two are never confused in a dropdown.
function memberLabel(t) {
  return t.role === 'manager' ? t.name + ' · ' + roleLabel(t.role) : t.name;
}

// Hook and body can each be typed in, or given as a link to somewhere else.
function sourceBlock(en, key, label, ph, canEdit, acct) {
  const kindKey = key + 'Kind', linkKey = key + 'Link';
  const isLink = (en[kindKey] || 'text') === 'link';
  const value = isLink ? (en[linkKey] || '') : (en[key] || '');

  // The body can point at the avatar's own pre-made bodies for a concept. The
  // entry holds the concept name; the link is resolved from the avatar here, so
  // it is always current.
  const kind = en[kindKey] || 'text';
  if (key === 'body' && kind === 'concept') return conceptBody(en, acct, canEdit);

  const head = el('div', { class: 'row' }, el('span', { class: 'label' }, label));
  if (canEdit) {
    const kinds = key === 'body'
      ? [['text', 'Text'], ['link', 'Link'], ['concept', 'From concept']]
      : [['text', 'Text'], ['link', 'Link']];
    head.appendChild(el('div', { class: 'seg mini' }, kinds.map(([k, l]) =>
      el('button', { class: kind === k ? 'on' : '', onclick: () => eLoud(en.id, x => x[kindKey] = k) }, l))));
  }
  head.appendChild(el('span', { class: 'spacer' }));
  head.appendChild(el('button', { class: 'btn small', onclick: e => copyText(value, e.currentTarget) }, 'Copy'));

  const ro = () => isLink
    ? (/^https?:\/\//.test(value)
      ? el('a', { class: 'btn small', href: value, target: '_blank', style: 'align-self:flex-start' }, 'Open ' + label.toLowerCase() + ' ↗')
      : el('span', { class: 'hint' }, 'No link yet'))
    : el('div', { class: 'ro-text' }, value.trim() || '—');

  const body = canEdit
    ? guarded('de:' + en.id + ':' + key,
        () => isLink
          ? el('input', { class: 'input', placeholder: 'Paste the ' + label.toLowerCase() + ' link…', value, oninput: e => eQuiet(en.id, x => x[linkKey] = e.target.value) })
          : el('textarea', { class: 'input', placeholder: ph, oninput: e => eQuiet(en.id, x => x[key] = e.target.value) }, value),
        ro)
    : ro();

  return el('div', { class: 'col', style: 'gap:6px' }, head, body);
}

// Body = "this avatar's pre-made bodies for concept X". The link is looked up
// on the avatar every render, never copied into the entry.
function conceptBody(en, acct, canEdit) {
  const c = conceptById(en.conceptId);
  const label = conceptLabel(en.conceptId, en.variationId, en.bodyConcept);
  const url = bodyLinkFor(acct, en.conceptId, en.variationId);
  const head = el('div', { class: 'row' }, el('span', { class: 'label' }, 'SCRIPT'));

  if (canEdit) {
    head.appendChild(el('div', { class: 'seg mini' }, [['text', 'Text'], ['link', 'Link'], ['concept', 'From concept']].map(([k, l]) =>
      el('button', { class: k === 'concept' ? 'on' : '', onclick: () => eLoud(en.id, x => x.bodyKind = k) }, l))));
  }
  head.appendChild(el('span', { class: 'spacer' }));
  if (url) head.appendChild(el('button', { class: 'btn small', onclick: e => copyText(url, e.currentTarget) }, 'Copy'));

  const row = el('div', { class: 'row wrap', style: 'gap:8px' });

  if (canEdit) {
    const list = sortedConcepts();
    const sel = el('select', {
      class: 'input', style: 'width:auto;min-width:160px;height:32px',
      onchange: e => eLoud(en.id, x => { x.conceptId = e.target.value; x.variationId = ''; })
    }, [el('option', { value: '' }, 'Pick a concept…')]
      .concat(list.map(x => el('option', { value: x.id }, x.name))));
    sel.value = en.conceptId || '';
    row.appendChild(sel);

    const vars = (c && c.variations) || [];
    if (vars.length) {
      const vsel = el('select', {
        class: 'input', style: 'width:auto;min-width:150px;height:32px',
        onchange: e => eLoud(en.id, x => x.variationId = e.target.value)
      }, [el('option', { value: '' }, 'No particular angle')]
        .concat(vars.map(v => el('option', { value: v.id }, v.label || 'Untitled angle'))));
      vsel.value = en.variationId || '';
      row.appendChild(vsel);
    }
  } else {
    row.appendChild(el('span', { class: 'chip violet' }, label || 'No concept'));
  }

  if (url) {
    row.appendChild(el('a', { class: 'btn small', href: url, target: '_blank', rel: 'noopener' }, 'Open bodies ↗'));
  } else {
    row.appendChild(el('span', { class: 'hint' }, label
      ? 'No bodies folder set for “' + label + '” on this avatar — add it under Avatars.'
      : 'Pick which concept’s bodies to use.'));
  }

  return el('div', { class: 'col', style: 'gap:6px' }, head, row);
}

function linkBlock(en, key, label, ph, canEdit) {
  const value = en[key] || '';
  const open = /^https?:\/\//.test(value)
    ? el('a', { class: 'btn small', href: value, target: '_blank' }, 'Open ↗') : null;
  const body = canEdit
    ? el('div', { class: 'row wrap' },
      guarded('de:' + en.id + ':' + key,
        () => el('input', { class: 'input', style: 'flex:1;min-width:220px', placeholder: ph, value, oninput: e => eQuiet(en.id, x => x[key] = e.target.value) }),
        () => el('span', { class: 'ro-text' }, value.trim() || '—')),
      open)
    : (open || el('span', { class: 'hint' }, 'No reference video'));
  return el('div', { class: 'col', style: 'gap:6px' }, el('span', { class: 'label' }, label), body);
}

function postedRow(en, canPost) {
  const posted = !!en.posted;
  const plats = en.platforms || [];
  const row = el('div', { class: 'row wrap', style: 'gap:10px;border-top:1px solid var(--line);padding-top:12px' },
    el('button', {
      class: 'check blue' + (posted ? ' on' : ''), disabled: !canPost,
      onclick: () => canPost && eLoud(en.id, x => {
        x.posted = !x.posted;
        x.postedAt = x.posted ? Date.now() : null;
        if (x.posted) {
          // dated by the day the video belongs to, not the day it was ticked
          if (!x.postedDate) x.postedDate = x.date || todayStr();
          if (!(x.platforms || []).length) x.platforms = ['facebook'];
        }
      })
    }, posted ? '✓' : ''),
    el('span', { style: 'font-size:11.5px;font-weight:700;min-width:78px;color:' + (posted ? '#a9c6f7' : 'var(--mut)') },
      posted ? 'Posted' : 'Not posted'));

  PLATFORMS.forEach(([id, label, colour]) => {
    const on = plats.includes(id);
    if (!canPost && !on) return;
    row.appendChild(el('button', {
      class: 'chip ' + (on ? colour : 'gray') + (canPost ? ' click' : ''),
      style: canPost ? '' : 'cursor:default',
      onclick: () => canPost && eLoud(en.id, x => {
        const cur = Array.isArray(x.platforms) ? x.platforms : [];
        x.platforms = cur.includes(id) ? cur.filter(y => y !== id) : cur.concat([id]);
      })
    }, label));
  });

  if (posted && canPost) {
    row.appendChild(el('input', {
      class: 'input', type: 'date', style: 'width:145px;height:30px;font-size:11.5px',
      value: en.postedDate || en.date || todayStr(),
      onchange: e => e.target.value && eLoud(en.id, x => x.postedDate = e.target.value)
    }));
  } else if (posted && en.postedDate) {
    row.appendChild(el('span', { class: 'hint' }, 'on ' + en.postedDate));
  }
  return row;
}

// A small segmented control that renders as static chips when read-only.
function seg(options, current, canEdit, onset, colour) {
  if (!canEdit) return el('span', { class: 'chip ' + colour }, current);
  return el('div', { class: 'seg mini' }, options.map(o =>
    el('button', { class: o === current ? 'on' : '', onclick: () => onset(o) }, o)));
}
