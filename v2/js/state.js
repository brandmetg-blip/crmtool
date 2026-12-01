// ============================================================================
// state.js — one shared app state + tiny pub/sub. No framework.
// Text inputs intentionally do NOT trigger re-renders (they write straight to
// state + the store), so typing is always instant and the cursor never jumps.
// ============================================================================

export const state = {
  ready: false,
  user: null,                 // logged-in team member
  db: { team: [], accounts: [], profiles: [], products: [], concepts: [], stages: [], settings: [], tasks: [], scripts: [], entries: [], dailyEntries: [], dailyHooks: [] },
  route: 'builder',           // builder | accounts | team | login | setup
  date: todayStr(),           // selected day in the builder
  builderMode: 'videos',      // videos (per-avatar cards) | posting | scripts | library
  postScope: 'day',           // posting queue range: day | week | all
  postShowPosted: false,      // include already-posted rows
  postMonth: null,            // posting calendar: YYYY-MM shown (poster)
  posterView: 'list',         // poster's builder: 'list' (rows) | 'cards'
  builderAvatar: null,        // account id whose video sheet is open
  builderEditor: 'all',       // filter the avatar cards to one editor's avatars
  builderProduct: 'all',      // ...and/or to one product ('none' = no product set)
  openScript: null,           // script id open in detail view
  scriptView: 'edit',         // prompts tab, for those who can edit: edit | va
  scriptFilter: 'All',        // prompts list: All | Growth | Product
  scriptPage: null,           // { scriptId, accountId } the page a video is being made for
  scriptBack: null,           // prompts tab: { scriptId, accountId } when opened from a video
  scriptAllPages: false,      // prompts tab: every page's progress is open
  acctView: 'roster',         // avatars tab: roster (live + setting up) | archive
  acctLayout: 'cards',        // avatars tab: cards | sheet
  acctProfile: 'all',
  acctProduct: 'all',
  capSearch: '',              // caption board: filter text
  onboardAvatar: null,        // page id whose onboarding stages are open
  settingsTab: 'brands',      // settings: brands | concepts | profiles | workspace
  settingsBrand: null,        // settings: the brand open in the Brands tab
  modal: null,                // { type, ... } | null
  loginError: null,
  authEmail: null,            // cloud mode: the signed-in Supabase Auth email
  anFrom: null, anTo: null,   // analytics date range (defaults to last 30 days)
  anAll: false,               // analytics: "All time" — range follows the earliest video
  anGroup: 'day',             // day | week | month
};

const subs = [];
export function onChange(fn) { subs.push(fn); }
export function emit() {
  // Don't yank the DOM out from under someone mid-typing: if a text field is
  // focused, hold the re-render briefly and coalesce.
  const ae = document.activeElement;
  if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA') && ae.type !== 'checkbox' && ae.type !== 'file') {
    clearTimeout(emit._t); emit._t = setTimeout(emit, 1200); return;
  }
  clearTimeout(emit._t);
  subs.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
}
export function forceEmit() { clearTimeout(emit._t); subs.forEach(fn => { try { fn(); } catch (e) { console.error(e); } }); }

export function uid(p) {
  return (p || 'x') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
export function todayStr() {
  const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function shiftDate(s, days) {
  const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + days);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
export function fmtDate(s) {
  return new Date(s + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}
export function byId(list, id) { return (list || []).find(x => x.id === id) || null; }

// ---- roles -----------------------------------------------------------------
// The admin is not in this list on purpose — there is exactly one, set in
// config.js, and it cannot be handed out from inside the app.
export const ROLES = [
  ['manager', 'Marketing Manager'],
  ['editor', 'Video Editor'],
  ['poster', 'Poster'],
];
export const ALL_ROLES = [['admin', 'Admin']].concat(ROLES);
export function roleLabel(r) { const f = ALL_ROLES.find(x => x[0] === r); return f ? f[1] : r; }

// Only the admin changes anything.
//
// A marketing manager sees the whole workspace — every avatar, every video,
// the analytics. They don't add or edit videos, but they can tick any video
// made or posted, whoever it is assigned to.
// A video editor sees only what is assigned to them, can copy any of it, and
// the single thing they may change is marking their own video made and pasting
// the finished link.
const isAdmin = u => !!u && u.role === 'admin';
const isManager = u => !!u && u.role === 'manager';
const isEditor = u => !!u && u.role === 'editor';
// The poster: sees only the pages assigned to them, marks videos posted, and
// reads the analytics for those pages. Changes nothing else.
export const isPoster = u => !!u && u.role === 'poster';
// A paused member can still sign in, but sees only the "account paused" screen.
// The admin comes from config.js and can never be paused.
export const isPaused = u => !!u && u.role !== 'admin' && !!u.paused;

// Extra permissions granted to one person on top of their role. The role is
// the sensible default; a grant is how you say "this one also does X" without
// promoting them to admin.
//
// Managing the team and changing settings are deliberately NOT here. Those two
// hand over the keys — anyone with them could grant themselves everything else
// — so they stay with the admin.
export const PERMISSIONS = [
  ['editAccounts', 'Manage pages', 'Create and edit avatars, products, concepts and profiles.'],
  ['editVideos', 'Write the daily brief', 'Add and mass add videos, assign editors, edit a video’s brief.'],
  ['markPosted', 'Mark videos posted', 'Use the posting queue and tick posted with platforms.'],
  ['editScripts', 'Write prompts', 'Create and edit scripts on the Prompts tab and their shots.'],
  ['editHooks', 'Write the day’s hooks', 'Add and edit the hooks shared across every page.'],
  ['seesAllAccounts', 'See every page', 'See all pages and the analytics, not only the ones assigned to them.'],
  ['onboarding', 'Set up new pages', 'Open the onboarding pipeline and take new pages through it.'],
];

const granted = (u, key) => !!(u && u.perms && u.perms[key]);

export const can = {
  editScripts: u => isAdmin(u) || granted(u, 'editScripts'),
  editAccounts: u => isAdmin(u) || granted(u, 'editAccounts'),
  manageTeam: isAdmin,
  manageSettings: isAdmin,
  seeStage: isAdmin,      // a page's stage is the admin's own tracking
  seeRules: isAdmin,      // which rule a page is tested on, likewise
  seesAllAccounts: u => isAdmin(u) || isManager(u) || granted(u, 'seesAllAccounts'),
  // daily builder
  editVideos: u => isAdmin(u) || granted(u, 'editVideos'),   // write the brief, assign editors
  logCompletion: u => isAdmin(u) || isEditor(u) || isManager(u),             // main-script completion
  connectPrompts: u => isAdmin(u) || isManager(u) || granted(u, 'editVideos'),   // choose a video's prompts
  markPosted: u => isAdmin(u) || isPoster(u) || isManager(u) || granted(u, 'markPosted'),   // tick "posted" + platforms
  // The day's shared hooks: a marketing manager's job by default, and
  // grantable to anyone else who writes them.
  seeHooks: u => isAdmin(u) || isManager(u) || granted(u, 'editHooks'),
  editHooks: u => isAdmin(u) || isManager(u) || granted(u, 'editHooks'),
  // Setting a page up is the admin's and the manager's work. An editor never
  // sees a page that has not finished the pipeline — the account centre is
  // finished pages, and that is the whole point of having a pipeline.
  seeOnboarding: u => isAdmin(u) || isManager(u) || granted(u, 'onboarding'),
  // The caption board is a posting tool: whoever posts needs it, and the admin
  // and manager who oversee posting see it too.
  seeCaptions: u => can.markPosted(u) || isManager(u),
  // Analytics is read-only for everyone who sees it. The admin and manager see
  // the whole roster; a poster sees it too, but scoped to their own pages.
  seeAnalytics: u => can.seesAllAccounts(u) || isPoster(u),
  seeClicks: u => can.seesAllAccounts(u),
};

// Who may tick "video made" and paste the finished link on THIS video.
// It is a per-video question, not a per-role one: a manager is view-only
// everywhere except the videos actually assigned to them.
export function canMakeThis(u, entry) {
  if (!u || !entry) return false;
  // the admin and a marketing manager can tick any video, assigned or not
  if (u.role === 'admin' || u.role === 'manager') return true;
  if (entry.assignedEditorId) return entry.assignedEditorId === u.id;
  // Unassigned: an editor may still do it (they only ever see their own
  // avatars' videos).
  return u.role === 'editor';
}

// Anyone a video can be handed to: video editors, and marketing managers who
// also take work. Sorted so the list reads the same everywhere.
export function assignableMembers(db) {
  return (db.team || [])
    .filter(t => t.role === 'editor' || t.role === 'manager')
    .sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

// Which daily-builder videos a person may see. An assigned video belongs to
// that editor alone; an unassigned one falls back to avatar access, so nothing
// silently disappears when no one has been assigned yet.
export function visibleEntries(u, list, accounts) {
  if (can.seesAllAccounts(u)) return list;
  const mine = new Set((accounts || []).map(a => a.id));
  // A poster posts whatever is on their pages, whoever made it — so they see
  // by page, not by who a video was assigned to for editing.
  if (isPoster(u)) return (list || []).filter(e => mine.has(e.accountId));
  return (list || []).filter(e => e.assignedEditorId ? e.assignedEditorId === u.id : mine.has(e.accountId));
}

// Avatars an editor should see in the builder: the ones assigned to them, plus
// any they have been given a video on directly.
export function builderAccounts(u, db) {
  if (can.seesAllAccounts(u)) return db.accounts;
  const ids = new Set((u && u.assignments) || []);
  (db.dailyEntries || []).forEach(e => { if (e.assignedEditorId === u.id) ids.add(e.accountId); });
  return db.accounts.filter(a => ids.has(a.id));
}
// Tabs follow what a person can actually do, not their role — otherwise
// granting someone a permission would leave the tab it applies to hidden.
export function tabsFor(u) {
  if (!u) return [];
  // Home first for whoever oversees every page, so it is where they land.
  const tabs = can.seesAllAccounts(u) ? ['home', 'builder'] : ['builder'];
  if (can.editAccounts(u) || can.seesAllAccounts(u)) tabs.push('accounts');
  if (can.seeOnboarding(u)) tabs.push('onboarding');
  // Assets is for whoever cuts a video, not whoever posts one — a poster never
  // needs the base images or bodies, so it stays off their (short) tab list.
  if (!isPoster(u)) tabs.push('assets');
  if (can.seeCaptions(u)) tabs.push('captions');
  if (can.seeAnalytics(u)) tabs.push('analytics');
  if (can.manageTeam(u)) tabs.push('team');
  // Brands, concepts and profiles live in Settings, so anyone allowed to manage
  // pages keeps reaching them; the workspace rules stay with the admin.
  if (can.manageSettings(u) || can.editAccounts(u)) tabs.push('settings');
  return tabs;
}
export function myAccounts(u, db) {
  if (can.seesAllAccounts(u)) return db.accounts;
  const ids = (u && u.assignments) || [];
  return db.accounts.filter(a => ids.includes(a.id));
}
