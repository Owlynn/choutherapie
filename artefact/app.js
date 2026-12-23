{
const $ = id => document.getElementById(id);
const main = $('main'), sheetEl = $('sheet');
let db, user, sample, downloads, dictation, me;
let mine = {}, common = {}, members = {}, otherId = null, unsubOther = null;
let wiping = false, ready = false, failed = '', locked = false, membersReady = false;
let route = ['moi'], drafts = {}, busy = '', live = '', alerted = {}, lastHidden = 0;

// ---------- Petits outils ----------
function h(tag, props, ...kids) {
  const ns = ['svg', 'circle', 'path', 'rect'].includes(tag);
  const el = ns ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el[k] = v;
    else if (['value', 'checked', 'disabled'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter(x => x != null && x !== false));
  return el;
}
const btn = (label, onclick, cls = '', more) => h('button', { class: cls, onclick, type: 'button', ...more }, label);
const p = (t, cls) => h('p', { class: cls }, t);
const go = (...r) => { route = r; render(); scrollTo(0, 0); };
const back = (...r) => btn('‹ Retour', () => go(...r), '', { style: 'padding-inline:0' });
const day = t => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
const hour = t => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const localDate = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let toastT;
function toast(t) { $('toast').textContent = t; $('toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => $('toast').className = '', 4000); }
const list = (src, k) => Object.entries(src).map(([id, d]) => ({ id, ...d })).filter(d => d.k === k).sort((a, b) => b.at - a.at);
const prof = () => mine.profil || {};
const shared = k => [me, otherId].filter(Boolean).flatMap(o => list(common[o] || {}, k).map(d => ({ ...d, by: o }))).sort((a, b) => b.at - a.at);
const nameOf = id => id === me ? 'Moi' : (members[id]?.name || 'L’autre');
const first = t => String(t || '').split('\n')[0].slice(0, 90);

function field(id, props = {}) {
  const el = h(props.type ? 'input' : 'textarea', { id, ...props, value: drafts[id] ?? props.value ?? '' });
  el.oninput = e => { drafts[id] = el.value; props.oninput?.(e); };
  return el;
}
const val = id => (drafts[id] ?? $(id)?.value ?? '').trim();
function clear(id) { delete drafts[id]; if ($(id)) $(id).value = ''; }

// ---------- Enregistrement ----------
const queue = {}, pending = {};
function write(path, data) { // une écriture à la fois par document
  const run = () => data ? db.doc(path).set(data) : db.doc(path).delete();
  const w = (queue[path] || Promise.resolve()).catch(() => {}).then(run);
  queue[path] = w; pending[path] = (pending[path] || 0) + 1;
  const free = () => { if (!--pending[path]) delete pending[path]; }; w.then(free, free);
  w.catch(e => toast(e.code === 'invalid_argument' ? 'Enregistrement refusé. Il faut un accès « Contributeur ».' : 'Pas enregistré. Vérifiez la connexion.'));
  return w;
}
function save(id, patch) { mine[id] = { ...mine[id], ...patch }; return write(`data/users/${me}/${id}`, mine[id]); }
function drop(id) { delete mine[id]; return write(`data/users/${me}/${id}`, null); }
function put(id, data) { (common[me] ||= {})[id] = data; return write(`nous/${me}/items/${id}`, data); }
function unput(id) { delete common[me]?.[id]; return write(`nous/${me}/items/${id}`, null); }

// ---------- Fenêtres ----------
function sheet(...kids) { sheetEl.replaceChildren(...kids.flat().filter(Boolean)); if (!sheetEl.open) sheetEl.showModal(); sheetEl.scrollTop = 0; }
const closeSheet = () => { if (sheetEl.open) sheetEl.close(); };
function ask(title, text, yes, no = 'Annuler') {
  return new Promise(res => {
    let ok = false;
    sheetEl.addEventListener('close', () => res(ok), { once: true });
    sheet(h('h1', null, title), [text].flat().map(t => p(t)), h('div', { class: 'acts' },
      btn(yes, () => { ok = true; closeSheet(); }, 'go'), btn(no, closeSheet, 'alt')));
  });
}

// ---------- Aide ----------
const NUMS = [
  ['17', 'Danger immédiat : police, gendarmerie'],
  ['114', 'Urgence par SMS, si parler est impossible', 'sms:114'],
  ['3919', 'Violences faites aux femmes : écoute, gratuit, 24 h/24'],
  ['116 006', 'Toute personne victime : écoute, gratuit'],
  ['3114', 'Idées suicidaires : écoute, gratuit, 24 h/24']
];
const nums = () => h('div', { class: 'nums' }, NUMS.map(([n, t, link]) => h('a', { href: link || 'tel:' + n.replace(' ', '') }, h('b', null, n), h('span', null, t))));
const helpCard = () => h('div', { class: 'help' },
  p('Ce que vous décrivez mérite l’aide d’une vraie personne, pour vous seul·e. Pas un exercice à deux.'), nums(),
  p('Un appel ou un SMS laisse une trace dans le téléphone. Ce message n’est visible que par vous.'));
function openHelp() {
  sheet(h('h1', null, 'Parler à quelqu’un'), nums(),
    p('Vous pouvez aussi demander un rendez-vous individuel à un médecin ou un·e psychologue.'),
    p('Un appel ou un SMS laisse une trace dans le téléphone.', 'soft'), btn('Fermer', closeSheet, 'alt'));
}
function alertPrivate(key) { alerted[key] = true; if (!prof().sansDuo) save('profil', { sansDuo: true }); }

// ---------- IA ----------
const ERR = { rate_limited: 'L’IA est très sollicitée. Réessayez un peu plus tard.', not_granted: 'L’IA n’est pas autorisée sur cette page. Tout le reste fonctionne.', refused: 'L’IA n’a pas pu répondre à ce texte.', cancelled: '' };
const aiError = e => { const t = ERR[e?.code] ?? 'La réponse n’est pas arrivée. Vous pouvez réessayer.'; if (t) toast(t); };
async function okAI() {
  if (!sample) { toast('L’IA n’est pas disponible ici. Tout le reste fonctionne.'); return false; }
  if (prof().ia) return true;
  const ok = await ask('Envoyer à l’IA ?', [
    'Votre texte sera transmis à Claude, depuis votre propre compte, pour obtenir une réponse. Sans votre accord, rien n’est envoyé.',
    'L’autre personne n’en sait rien. Vous pouvez retirer cet accord dans Réglages.'], 'J’accepte', 'Non');
  if (ok) await save('profil', { ia: Date.now() });
  return ok;
}
async function withBusy(name, fn) {
  if (busy) return; busy = name; live = ''; render();
  try { return await fn(); } catch (e) { aiError(e); } finally { busy = ''; live = ''; refresh(); }
}
const memo = () => (prof().memoire || []).join('\n');
const strings = a => Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim()) : [];
const entryText = d => (d.msgs || []).map(m => (m.r === 'u' ? 'Moi : ' : 'IA : ') + m.t).join('\n\n');

async function answer(id) {
  const d = mine[id]; if (!d) return;
  if (!await okAI()) return;
  await withBusy(id, async () => {
    const turns = d.msgs.slice(-40).map(m => ({ role: m.r === 'u' ? 'user' : 'assistant', content: m.t }));
    const { text } = await sample([{ role: 'user', content: promptSolo(d.mode, prof().name, memo()) }, ...turns], {
      cache: false,
      onText: ({ text }) => {
        if ('[ALERTE]'.startsWith(text.trim())) return;
        live = text.replace('[ALERTE]', '').trim(); const el = $('live'); if (el) el.textContent = live;
      }
    });
    if (text.includes('[ALERTE]')) alertPrivate(id);
    if (mine[id]) save(id, { msgs: [...mine[id].msgs, { r: 'a', t: text.replace('[ALERTE]', '').trim(), at: Date.now() }] });
  });
}
function newEntry(text, mode = 'libre') {
  const id = 'd' + uid();
  save(id, { k: 'depot', mode, at: Date.now(), msgs: text ? [{ r: 'u', t: text, at: Date.now() }] : [] });
  if (repere(text)) alertPrivate(id);
  return id;
}

// ---------- Dictée ----------
let micTo = '', micOn = false;
function mic(id) {
  if (!dictation) return null;
  return btn(micOn && micTo === id ? 'Arrêter la dictée' : 'Dicter', () => {
    if (micOn) { dictation.stop(); return; }
    micTo = id;
    dictation.start().catch(e => { if (e.code !== 'dismissed') { dictation = null; toast('Dictée indisponible. Le micro de votre clavier fonctionne aussi.'); render(); } });
  }, 'alt', { id: 'mic-' + id });
}
function setupMic() {
  dictation?.onFinal(({ text }) => { const v = (drafts[micTo] || '').trimEnd(); drafts[micTo] = (v ? v + ' ' : '') + text.trim(); if ($(micTo)) $(micTo).value = drafts[micTo]; });
  dictation?.onState(({ state }) => { micOn = state === 'listening'; const b = $('mic-' + micTo); if (b) b.textContent = micOn ? 'Arrêter la dictée' : 'Dicter'; });
}

// ---------- Partager : toujours aperçu puis confirmation ----------
const KINDS = { sujet: 'Un sujet pour la séance', accord: 'Une proposition d’accord', merci: 'Un merci' };
function share({ kind = 'sujet', text = '', id = null, date = '', done } = {}) {
  if (!members[me]) { closeSheet(); toast('Ouvrez d’abord l’espace commun, dans Nous.'); return; }
  drafts['s-text'] = text; drafts['s-kind'] = kind; drafts['s-date'] = date || localDate(Date.now() + 14 * 864e5);
  const form = () => {
    const sel = h('select', { id: 's-kind', disabled: !!id, onchange: e => { drafts['s-kind'] = e.target.value; dateBox.hidden = e.target.value !== 'accord'; } },
      Object.entries(KINDS).map(([k, t]) => h('option', { value: k, selected: k === drafts['s-kind'] }, t)));
    const dateBox = h('div', { hidden: drafts['s-kind'] !== 'accord' }, h('label', { for: 's-date' }, 'Date du bilan'), field('s-date', { type: 'date' }));
    sheet(h('h1', null, id ? 'Modifier' : 'Partager'), h('label', { for: 's-kind' }, 'Comme'), sel,
      h('label', { for: 's-text' }, 'Texte'), field('s-text'), dateBox,
      h('div', { class: 'acts' }, btn('Voir l’aperçu', preview, 'go'), btn('Annuler', closeSheet, 'alt')));
  };
  const preview = () => {
    const t = val('s-text'), k = drafts['s-kind'], d = val('s-date'); if (!t) return;
    if (k === 'accord' && !d) { toast('Choisissez une date de bilan.'); return; }
    sheet(h('h1', null, 'Voici ce que l’autre verra'),
      h('div', { class: 'card' }, h('p', { class: 'txt' }, t), p([KINDS[k], prof().name, k === 'accord' ? 'bilan le ' + day(d + 'T12:00') : ''].filter(Boolean).join(' · '), 'soft')),
      p('Rien d’autre n’est transmis. Vous pourrez le retirer, mais pas faire oublier ce qui a été lu.'),
      h('div', { class: 'acts' }, btn('Partager', async () => {
        const old = id ? common[me]?.[id] : null;
        await put(id || uid(), { k, t, at: old?.at || Date.now(), ...(k === 'accord' ? { date: d, rev: (old?.rev || 0) + 1 } : {}), ...(old?.fait ? { fait: true } : {}) });
        closeSheet(); toast('Partagé.'); done?.(); refresh();
      }, 'go'), btn('Corriger', form, 'alt'), btn('Annuler', closeSheet)));
  };
  form();
}

// ---------- MOI ----------
const views = {};
views.moi = () => {
  const deps = list(mine, 'depot');
  const start = async ai => {
    const t = val('d-new'); if (!t) { $('d-new').focus(); return; }
    if (ai && !await okAI()) return;
    const id = newEntry(t); clear('d-new'); go('depot', id); if (ai) answer(id); else toast('Gardé. Vous seul·e pouvez le lire.');
  };
  return [
    h('svg', { class: 'hero', viewBox: '0 0 400 150', preserveAspectRatio: 'xMidYMax slice', 'aria-hidden': true },
      h('circle', { cx: 145, cy: 150, r: 112, fill: 'var(--peach)' }), h('circle', { cx: 265, cy: 165, r: 100, fill: 'var(--main)', opacity: .82 })),
    h('h1', null, `Qu’est-ce qui vous occupe, ${prof().name} ?`),
    field('d-new', { 'aria-label': 'Votre texte', placeholder: 'Écrivez comme ça vient.' }),
    h('div', { class: 'acts' }, btn('Garder pour moi', () => start(false), 'alt'), btn('Envoyer à l’IA', () => start(true), 'go'), mic('d-new')),
    h('ul', { class: 'rows' },
      row('Séance guidée', 'L’IA mène, une question à la fois', startGuided),
      row('Reformuler un reproche', 'Quand… je ressens… j’ai besoin de…', () => go('reformuler')),
      row('Fil du temps', deps.length ? `${deps.length} dépôt${deps.length > 1 ? 's' : ''}` : 'Vos dépôts apparaîtront ici', () => go('fil')),
      row('Réglages', 'Code, IA, données', () => go('reglages')))
  ];
};
const row = (t, s, fn) => h('li', null, h('button', { onclick: fn, type: 'button' }, t, s && h('small', null, s)));
async function startGuided() {
  if (!await okAI()) return;
  const id = newEntry('', 'guidee');
  mine[id].msgs.push({ r: 'a', t: `Bonjour ${prof().name}. Je suis une IA, et je vais mener cette séance avec vous. Je n’aurai que votre version, et c’est normal.\n\nQu’aimeriez-vous avoir éclairci en repartant ?`, at: Date.now() });
  go('depot', id);
}
views.depot = id => {
  const d = mine[id]; if (!d) return views.fil();
  const send = async ai => {
    const t = val('d-' + id);
    if (t) {
      if (ai && !await okAI()) return;
      if (repere(t)) alertPrivate(id);
      save(id, { msgs: [...d.msgs, { r: 'u', t, at: Date.now() }] }); clear('d-' + id);
    }
    if (ai && mine[id].msgs.at(-1)?.r === 'u') answer(id); else render();
  };
  const spoke = d.msgs.some(m => m.r === 'u');
  return [back('fil'), p(`${d.mode === 'guidee' ? 'Séance guidée' : 'Dépôt'} du ${day(d.at)}`, 'soft'),
    h('div', { 'data-live': 'msgs' }, d.msgs.map(m => h('div', { class: 'msg ' + (m.r === 'u' ? 'me' : '') }, m.t)),
      busy === id && h('div', { class: 'msg', id: 'live' }, live || 'L’IA réfléchit…')),
    h('div', { 'data-live': 'help' }, alerted[id] && helpCard()),
    field('d-' + id, { 'aria-label': 'Votre message', placeholder: 'Continuer…' }),
    h('div', { class: 'acts', 'data-live': 'send' }, btn('Garder pour moi', () => send(false), 'alt'), btn('Envoyer à l’IA', () => send(true), 'go', { disabled: !!busy }), mic('d-' + id)),
    h('ul', { class: 'rows', 'data-live': 'more' },
      spoke && busy !== id && row(d.recap ? 'Voir le récap' : 'Faire un récap', 'Tout sera modifiable', () => d.recap ? go('recap', id) : makeRecap(id)),
      spoke && busy !== id && row('Terminer et garder l’essentiel', 'Pour que l’IA s’en souvienne la prochaine fois', () => finish(id)),
      row('Supprimer', '', async () => { if (await ask('Supprimer ce dépôt ?', 'C’est définitif.', 'Supprimer')) { drop(id); go('fil'); } }))];
};
async function finish(id) {
  if (!await okAI()) return;
  const m = await withBusy(id, () => sample.json(promptMemoire(memo(), entryText(mine[id])), { cache: false }));
  if (m) { await save('profil', { memoire: strings(m).slice(0, 10) }); go('memoire'); }
}
const SECT = { faits: 'Les faits', ressenti: 'Mon ressenti', besoins: 'Mes besoins', va_bien: 'Ce qui va bien', ma_part: 'Ma part', flou: 'Encore flou', seance: 'À apporter en séance' };
async function makeRecap(id) {
  if (!await okAI()) return;
  const src = mine[id].msgs.filter(m => m.r === 'u').map(m => m.t).join('\n\n');
  const r = await withBusy(id, () => sample.json(promptRecap(src), { cache: false }));
  if (r) { await save(id, { recap: Object.fromEntries(Object.keys(SECT).map(k => [k, strings(r[k])])) }); go('recap', id); }
}
views.recap = id => {
  const d = mine[id]; if (!d?.recap) return views.fil();
  const set = (k, arr) => save(id, { recap: { ...mine[id].recap, [k]: arr } });
  return [back('depot', id), h('h1', null, 'Récap'), p('Corrigez librement. Rien n’est partagé.', 'soft'),
    Object.entries(SECT).map(([k, title]) => [h('h2', null, title),
      (d.recap[k] || []).map((t, i) => h('div', null,
        h('textarea', { 'aria-label': title, value: t, id: `r-${k}-${i}`, style: 'min-height:56px', onchange: e => set(k, mine[id].recap[k].map((x, j) => j === i ? e.target.value : x)) }),
        h('div', { class: 'acts tight' }, btn('Partager', () => share({ text: mine[id].recap[k][i] })), btn('Vers une séance', () => toSession(mine[id].recap[k][i])),
          btn('Retirer', () => { set(k, mine[id].recap[k].filter((_, j) => j !== i)); render(); })))),
      btn('+ Ajouter', () => { set(k, [...(mine[id].recap[k] || []), '']); render(); $(`r-${k}-${mine[id].recap[k].length - 1}`)?.focus(); }, '', { style: 'padding-inline:0' })])];
};
views.reformuler = () => [back('moi'), h('h1', null, 'Reformuler'),
  h('label', { for: 'f-in' }, 'Le reproche, tel quel'), field('f-in', { placeholder: 'Tu ne m’écoutes jamais…' }),
  h('div', { class: 'acts' }, btn(busy === 'f' ? 'Un instant…' : 'Reformuler', async () => {
    const t = val('f-in'); if (!t) return;
    alerted.f = false;
    if (repere(t)) { alertPrivate('f'); render(); return; }
    if (!await okAI()) return;
    const r = await withBusy('f', () => sample.json(promptReformuler(t), { cache: false }));
    if (r?.alerte) { alertPrivate('f'); render(); } else if (typeof r?.texte === 'string') { drafts['f-out'] = r.texte; render(); }
  }, 'go', { disabled: !!busy }), mic('f-in')),
  alerted.f && [p('Je ne vais pas adoucir cela en reformulation : c’est grave, et ce n’est pas une question de formulation.'), helpCard()],
  !alerted.f && drafts['f-out'] && [h('label', { for: 'f-out' }, 'Une autre façon de le dire'), field('f-out'),
    h('div', { class: 'acts' }, btn('Garder pour moi', () => { const id = newEntry(val('f-out')); clear('f-out'); clear('f-in'); go('depot', id); }, 'alt'), btn('Partager', () => share({ text: val('f-out') })))]];
views.fil = () => {
  const deps = list(mine, 'depot'), f = mine.fil;
  return [back('moi'), h('h1', null, 'Fil du temps'),
    f && h('div', { class: 'card' }, [['revient', 'Ce qui revient'], ['evolue', 'Ce qui évolue'], ['positif', 'Ce qui va bien']].map(([k, t]) => f[k]?.length ? [h('b', null, t), f[k].map(x => p(x))] : null), p('Écrit par l’IA le ' + day(f.at), 'soft')),
    deps.length > 1 && btn(busy === 'fil' ? 'L’IA relit…' : f ? 'Relire à nouveau' : 'Demander à l’IA de relier les dépôts', async () => {
      if (!await okAI()) return;
      const txt = deps.slice(0, 25).reverse().map(d => day(d.at) + ' :\n' + d.msgs.filter(m => m.r === 'u').map(m => m.t).join('\n').slice(0, 3000)).join('\n\n');
      const r = await withBusy('fil', () => sample.json(promptFil(txt), { cache: false }));
      if (r) { await save('fil', { k: 'fil', at: Date.now(), revient: strings(r.revient), evolue: strings(r.evolue), positif: strings(r.positif) }); render(); }
    }, 'alt', { disabled: !!busy }),
    deps.length ? h('ul', { class: 'rows' }, deps.map(d => row(day(d.at), first(d.msgs.find(m => m.r === 'u')?.t) || 'Séance guidée', () => go('depot', d.id)))) : p('Rien pour l’instant.', 'soft')];
};
views.memoire = () => [back('reglages'), h('h1', null, 'Ce que l’IA retient'), p('Une phrase par ligne. Corrigez ou effacez.', 'soft'),
  field('m-txt', { value: memo(), 'aria-label': 'Mémoire' }),
  h('div', { class: 'acts' }, btn('Enregistrer', () => { save('profil', { memoire: val('m-txt').split('\n').map(x => x.trim()).filter(Boolean) }); clear('m-txt'); toast('Enregistré.'); render(); }, 'go'),
    btn('Tout effacer', () => { save('profil', { memoire: [] }); drafts['m-txt'] = ''; clear('m-txt'); render(); }, 'alt'))];

// ---------- NOUS ----------
const inside = () => !!members[me];
const full = () => !inside() && Object.keys(members).length >= 2;
views.nous = () => {
  if (full()) return [h('h1', null, 'Nous'), p('Cet espace commun compte déjà deux personnes.')];
  if (!inside()) return [h('h1', null, 'L’espace commun'), p('Des sujets pour la séance, vos accords, un signal de pause, des mercis.'),
    p('En l’ouvrant, l’autre verra votre prénom et saura que vous utilisez ce carnet. Rien de votre espace privé n’y apparaît.'),
    btn('Ouvrir l’espace commun', () => { members[me] = { name: prof().name, at: Date.now() }; write('membres/' + me, members[me]); render(); }, 'go')];
  const pz = activePause(), due = shared('accord').filter(a => a.date <= localDate(Date.now()) && !bilanDe(a, me)).length;
  const inv = shared('duo').find(d => d.by !== me && !duoState(d).ok && !duoState(d).end);
  return [h('h1', null, 'Nous'), !otherId && p('Vous êtes seul·e ici pour le moment.', 'soft'), pz && pauseCard(pz),
    h('ul', { class: 'rows' },
      row('Pause', word() ? `Mot convenu : ${word().t}` : 'Choisir un mot ensemble', () => go('pause')),
      row('Sujets pour la séance', count(shared('sujet').filter(s => !s.fait).length, 'sujet'), () => go('sujets')),
      row('Accords', due ? 'Un bilan est à faire' : count(shared('accord').length, 'accord'), () => go('accords')),
      row('Mercis', first(shared('merci')[0]?.t), () => go('mercis')),
      row('Séance à deux', inv ? 'Une proposition vous attend' : 'Menée par l’IA, chacun son téléphone', () => go('duos')))];
};
const count = (n, w) => n ? `${n} ${w}${n > 1 ? 's' : ''}` : 'Rien pour l’instant';
const mineActs = (d, ...more) => d.by === me && h('div', { class: 'acts', style: 'margin-bottom:0' }, ...more,
  btn('Modifier', () => share({ kind: d.k, text: d.t, id: d.id, date: d.date })), btn('Retirer', () => { unput(d.id); render(); }));
views.sujets = () => [back('nous'), h('h1', null, 'Sujets'), btn('Proposer un sujet', () => share({ kind: 'sujet' }), 'go'),
  h('div', { 'data-live': 'l' }, shared('sujet').sort((a, b) => !!a.fait - !!b.fait).map(d => h('div', { class: 'card' }, h('p', { class: 'txt' }, d.t), p(nameOf(d.by) + (d.fait ? ' · abordé' : ''), 'soft'),
    mineActs(d, btn(d.fait ? 'À revoir' : 'Abordé', () => { const { id, by, ...x } = d; put(id, { ...x, fait: !d.fait }); render(); })))))];
views.mercis = () => [back('nous'), h('h1', null, 'Mercis'), btn('Dire merci', () => share({ kind: 'merci' }), 'go'),
  h('div', { 'data-live': 'l' }, shared('merci').map(d => h('div', { class: 'card' }, h('p', { class: 'txt' }, d.t), p(`${nameOf(d.by)} · ${day(d.at)}`, 'soft'), mineActs(d))))];
const bilanDe = (a, who) => shared('bilan').find(b => b.by === who && b.ref === a.id && b.rev === a.rev);
const BIL = { garder: 'à garder', ajuster: 'à ajuster', arreter: 'à arrêter' };
views.accords = () => [back('nous'), h('h1', null, 'Accords'), btn('Proposer un accord', () => share({ kind: 'accord' }), 'go'),
  h('div', { 'data-live': 'l' }, shared('accord').map(a => {
    const taken = shared('oui').some(o => o.ref === a.id && o.rev === a.rev && o.by !== a.by), due = a.date <= localDate(Date.now());
    return h('div', { class: 'card' }, h('p', { class: 'txt' }, a.t), p(`${taken ? 'Accord pris' : 'Proposé par ' + (a.by === me ? 'moi' : nameOf(a.by))} · bilan le ${day(a.date + 'T12:00')}`, 'soft'),
      [me, otherId].map(w => { const b = w && bilanDe(a, w); return b && p(`${nameOf(w)} : ${BIL[b.o]}`, 'soft'); }),
      !taken && a.by !== me && btn('Je suis d’accord', () => { put(uid(), { k: 'oui', ref: a.id, rev: a.rev, at: Date.now() }); render(); }, 'go'),
      taken && due && !bilanDe(a, me) && [p('C’est le moment du bilan.'), h('div', { class: 'acts' }, Object.entries({ garder: 'Garder', ajuster: 'Ajuster', arreter: 'Arrêter' }).map(([o, t]) => btn(t, () => { put(uid(), { k: 'bilan', ref: a.id, rev: a.rev, o, at: Date.now() }); render(); }, 'alt')))],
      mineActs(a));
  }))];
const word = () => shared('mot')[0];
const activePause = () => shared('pause').find(x => x.until > Date.now());
const pauseCard = x => h('div', { class: 'pause' }, h('b', null, word()?.t || 'Pause'), p(`On reprend ${localDate(x.until) === localDate(Date.now()) ? '' : 'demain '}à ${hour(x.until)}.`), x.by === me && btn('Reprendre maintenant', () => { unput(x.id); render(); }, 'alt'));
views.pause = () => {
  const x = activePause();
  return [back('nous'), h('h1', null, 'Pause'), p('S’arrêter pour mieux reprendre. L’heure de retour fait partie de la pause.'),
    h('div', { 'data-live': 'pz' }, x ? pauseCard(x) : [h('h2', null, 'On s’arrête pendant'), h('div', { class: 'acts' }, [[20, '20 min'], [60, '1 h'], [180, '3 h'], [1440, '24 h']].map(([m, t]) =>
      btn(t, () => { put(uid(), { k: 'pause', at: Date.now(), until: Date.now() + m * 6e4 }); render(); toast('L’autre le verra en ouvrant le carnet.'); }, 'alt')))]),
    h('h2', null, 'Notre mot'), field('p-mot', { type: 'text', value: word()?.t || '', maxlength: 40, placeholder: 'Un mot simple, choisi ensemble', 'aria-label': 'Mot convenu' }),
    h('div', { class: 'acts' }, btn('Partager ce mot', async () => {
      const t = val('p-mot'); if (!t || !await ask('Partager ce mot ?', `L’autre verra : « ${t} »`, 'Partager')) return;
      list(common[me] || {}, 'mot').forEach(o => unput(o.id)); put(uid(), { k: 'mot', t, at: Date.now() }); clear('p-mot'); render();
    }, 'alt'))];
};

// ---------- SÉANCE À DEUX ----------
function duoState(d) {
  const has = k => shared(k).filter(x => x.ref === d.id);
  const msgs = [...has('msg'), ...has('ia')].sort((a, b) => a.at - b.at), ia = msgs.filter(m => m.k === 'ia').at(-1);
  return { ok: has('duook').some(x => x.by !== d.by), end: has('duofin').length > 0 || !!ia?.fin, msgs, turn: ia?.tour };
}
views.duos = () => [back('nous'), h('h1', null, 'Séance à deux'),
  prof().sansDuo ? p('Aucune séance à deux ne vous est proposée pour le moment. Vous pouvez changer cela dans Réglages.', 'soft')
    : otherId ? [h('label', { for: 'duo-goal' }, 'De quoi aimeriez-vous parler ?'), field('duo-goal', { type: 'text', maxlength: 160 }),
      p('L’autre verra cette phrase et pourra accepter ou non. Tout ce qui s’écrit en séance est lu par vous deux et par l’IA. Elle ne sait rien de vos espaces privés.', 'soft'),
      btn('Proposer', () => { const t = val('duo-goal'); if (!t) return; const id = uid(); put(id, { k: 'duo', t, at: Date.now() }); clear('duo-goal'); go('duo', id); }, 'go')]
      : p('Il faut que l’autre ait ouvert l’espace commun.', 'soft'),
  h('ul', { class: 'rows', 'data-live': 'l' }, shared('duo').map(d => { const s = duoState(d); return row(d.t, `${day(d.at)} · ${s.end ? 'terminée' : s.ok ? 'en cours' : d.by === me ? 'proposée' : 'on vous la propose'}`, () => go('duo', d.id)); }))];
async function duoAnswer(id) {
  const d = shared('duo').find(x => x.id === id); if (!d || !await okAI()) return;
  const [a, b] = d.by === me ? [me, otherId] : [otherId, me], nm = x => x === me ? prof().name : nameOf(x);
  const fil = duoState(d).msgs.map(m => `${m.k === 'ia' ? 'IA' : `Personne ${m.by === a ? 1 : 2} (${nm(m.by)})`} : ${m.t}`).join('\n\n');
  await withBusy(id, async () => {
    const r = await sample.json(promptDuo(d.t, nm(a), nm(b), fil), { cache: false });
    if (typeof r?.texte !== 'string' || !r.texte.trim()) throw {};
    if (duoState(d).end) return;
    if (r.danger) alertPrivate(id); // reste sur cet appareil : rien n'est écrit dans l'espace commun
    await put(uid(), { k: 'ia', ref: id, t: r.texte.trim(), tour: Number(r.tour) === 2 ? b : a, fin: !!(r.fin || r.danger), at: Date.now() });
  });
}
views.duo = id => {
  const d = shared('duo').find(x => x.id === id); if (!d) return views.duos();
  const s = duoState(d), last = s.msgs.at(-1), end = () => { put(uid(), { k: 'duofin', ref: id, at: Date.now() }); render(); };
  const head = [back('duos'), h('h1', null, d.t)];
  if (!s.ok && !s.end) return d.by === me ? [...head, p('Proposée. L’autre répondra quand il ou elle le souhaite.'), btn('Retirer la proposition', () => { unput(id); go('duos'); }, 'alt')]
    : [...head, p('Tout ce qui s’écrit ici est lu par vous deux et envoyé à l’IA. Chacun peut arrêter à tout moment, sans se justifier.'), p('Vous n’avez pas à accepter.', 'soft'),
      h('div', { class: 'acts' }, btn('J’accepte', async () => { if (!await okAI()) return; await put(uid(), { k: 'duook', ref: id, at: Date.now() }); await duoAnswer(id); }, 'go'), btn('Pas maintenant', () => go('nous'), 'alt'))];
  const myTurn = !s.end && last?.k === 'ia' && s.turn === me, stuck = !s.end && last?.k !== 'ia' && (last ? last.by === me : d.by !== me) && busy !== id;
  const send = async () => {
    const t = val('duo-' + id); if (!t) return;
    if (repere(t)) {
      alertPrivate(id);
      if (!await ask('Avant d’envoyer', ['L’autre personne lira ce message. Si vous avez peur de sa réaction, gardez-le pour vous.', 'Le bouton Aide, en haut, donne des numéros où parler seul·e à quelqu’un.'], 'Envoyer quand même', 'Ne pas envoyer')) { render(); return; }
    }
    clear('duo-' + id); await put(uid(), { k: 'msg', ref: id, t, at: Date.now() }); await duoAnswer(id);
  };
  return [...head,
    h('div', { 'data-live': 'msgs' }, s.msgs.map(m => h('div', { class: 'msg ' + (m.k === 'msg' ? 'me' : '') }, m.k === 'msg' && h('small', null, nameOf(m.by)), m.t)), busy === id && p('L’IA réfléchit…', 'soft')),
    h('div', { 'data-live': 'help' }, alerted[id] && helpCard()),
    s.end ? [p('La séance est terminée.', 'soft'), h('div', { class: 'acts' }, btn('Proposer un accord', () => share({ kind: 'accord' }), 'go'),
        btn('Effacer mes messages', () => { Object.entries(common[me] || {}).forEach(([k, x]) => { if (x.ref === id && x.k === 'msg') unput(k); }); render(); }, 'alt'))]
      : [myTurn ? [field('duo-' + id, { 'aria-label': 'Votre réponse', placeholder: 'À vous…' }), h('div', { class: 'acts' }, btn('Envoyer', send, 'go', { disabled: !!busy }), mic('duo-' + id))]
          : !busy && p(stuck ? 'La réponse de l’IA n’est pas arrivée.' : last?.k === 'ia' ? `C’est au tour de ${nameOf(s.turn)}.` : 'L’IA prépare la suite.', 'soft'),
        h('div', { class: 'acts' }, stuck && btn('Relancer l’IA', () => duoAnswer(id), 'go'), btn('Arrêter la séance', end, 'alt'))]];
};

// ---------- SÉANCES AVEC UN·E PRO ----------
const sName = s => (s.type === 'seul' ? 'Séance individuelle' : 'Séance de couple');
views.seances = () => [h('h1', null, 'Séances'), p('Vos rendez-vous avec un·e professionnel·le. Privé.', 'soft'),
  btn('Préparer une séance', () => { const id = 's' + uid(); save(id, { k: 'seance', at: Date.now(), type: 'couple', date: '', points: [], retiens: '', essaie: '' }); go('seance', id); }, 'go'),
  h('ul', { class: 'rows' }, list(mine, 'seance').map(s => row(s.date ? day(s.date + 'T12:00') : 'Sans date', `${sName(s)} · ${count((s.points || []).filter(Boolean).length, 'point')}`, () => go('seance', s.id))))];
function toSession(t) {
  const s = list(mine, 'seance')[0], pts = (s?.points || []).filter(Boolean);
  if (s && pts.length >= 3) { toast('Trois points au maximum. Retirez-en un d’abord.'); go('seance', s.id); return; }
  if (s) save(s.id, { points: [...pts, t] }); else save('s' + uid(), { k: 'seance', at: Date.now(), type: 'couple', date: '', points: [t], retiens: '', essaie: '' });
  toast('Ajouté à votre prochaine séance.');
}
views.seance = id => {
  const s = mine[id]; if (!s) return views.seances();
  const area = (k, l) => [h('label', { for: 'se-' + k }, l), h('textarea', { id: 'se-' + k, value: s[k] || '', onchange: e => save(id, { [k]: e.target.value }) })];
  return [back('seances'), h('h1', null, sName(s)),
    h('label', { for: 'se-type' }, 'Type'), h('select', { id: 'se-type', onchange: e => { save(id, { type: e.target.value }); render(); } }, h('option', { value: 'couple', selected: s.type !== 'seul' }, 'En couple'), h('option', { value: 'seul', selected: s.type === 'seul' }, 'Seul·e')),
    h('label', { for: 'se-date' }, 'Date'), h('input', { id: 'se-date', type: 'date', value: s.date, onchange: e => save(id, { date: e.target.value }) }),
    h('h2', null, 'Avant : trois points au plus'), [0, 1, 2].map(i => h('textarea', { id: 'se-p' + i, 'aria-label': 'Point ' + (i + 1), style: 'min-height:56px;margin-bottom:8px', value: s.points?.[i] || '', onchange: e => { const a = [0, 1, 2].map(j => mine[id].points?.[j] || ''); a[i] = e.target.value; save(id, { points: a }); } })),
    h('h2', null, 'Après'), area('retiens', 'Ce que je retiens'), area('essaie', 'Ce qu’on essaie'),
    h('div', { class: 'acts' }, downloads && btn('Exporter en PDF', () => go('pdf', id), 'go'), btn('Supprimer', async () => { if (await ask('Supprimer cette séance ?', 'C’est définitif.', 'Supprimer')) { drop(id); go('seances'); } }, 'alt'))];
};
let picks = {};
views.pdf = id => {
  const s = mine[id]; if (!s) return views.seances();
  const rec = list(mine, 'depot').flatMap(d => (d.recap?.seance || []).map(t => ['À apporter', t]));
  const items = [...(s.points || []).map(t => ['À aborder', t]), ['Ce que je retiens', s.retiens], ['Ce qu’on essaie', s.essaie], ...rec, ...shared('sujet').filter(x => !x.fait).map(x => ['Sujet commun', x.t]), ...shared('accord').map(x => ['Accord', x.t])].filter(x => x[1]?.trim());
  return [back('seance', id), h('h1', null, 'Que mettre dans le PDF ?'), p('Rien n’est coché d’avance.', 'soft'),
    items.map(([k, t]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!picks[k + t], onchange: e => { picks[k + t] = e.target.checked; } }), h('span', null, h('small', { class: 'soft' }, k), h('br'), t))),
    items.length ? btn('Créer le PDF', () => pdf(s, items.filter(([k, t]) => picks[k + t])), 'go') : p('Il n’y a encore rien à exporter.'),
    p('Le fichier ira dans vos téléchargements, où d’autres peuvent le voir.', 'soft')];
};
const loadPdf = () => window.jspdf ? Promise.resolve() : new Promise((ok, ko) => { document.head.append(h('script', { src: 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js', onload: ok, onerror: ko })); });
async function pdf(s, items) {
  if (!items.length) { toast('Cochez au moins un élément.'); return; }
  try {
    await loadPdf();
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' }); let y = 24;
    const clean = t => t.replace(/[\u202f\u00a0]/g, ' ').replace(/[^\u0000-\u00ff’‘“”–—…œŒ€•\n]/g, '');
    const put = (t, size, gap) => { doc.setFontSize(size); for (const l of doc.splitTextToSize(clean(t), 170)) { if (y > 280) { doc.addPage(); y = 20; } doc.text(l, 20, y); y += size * .5; } y += gap; };
    put(s.date ? 'Notes du ' + day(s.date + 'T12:00') : 'Notes', 18, 8);
    let prev = ''; for (const [k, t] of items) { if (k !== prev) { y += 3; doc.setTextColor(110); put(k, 10, 1); doc.setTextColor(20); prev = k; } put(t, 12, 3); }
    await downloads.save({ filename: 'notes.pdf', data: doc.output('blob') });
  } catch (e) { if (e?.code !== 'declined') toast('Le PDF n’a pas pu être créé.'); }
}

// ---------- RÉGLAGES ----------
const hache = async (t, s) => { const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(t), 'PBKDF2', false, ['deriveBits']); const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(s), iterations: 2e5 }, k, 256); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); };
views.reglages = () => {
  const c = prof();
  return [back('moi'), h('h1', null, 'Réglages'),
    h('label', { for: 'g-name' }, 'Prénom'), h('input', { id: 'g-name', value: c.name, maxlength: 40, onchange: e => { const n = e.target.value.trim(); if (!n) return; save('profil', { name: n }); if (members[me]) { members[me] = { ...members[me], name: n }; write('membres/' + me, members[me]); } } }),
    h('ul', { class: 'rows' },
      row(c.code ? 'Retirer le code' : 'Ajouter un code', 'Demandé à chaque ouverture', () => c.code ? save('profil', { code: null, sel: null }).then(render) : go('code')),
      row('Ce que l’IA retient', count((c.memoire || []).length, 'phrase'), () => go('memoire')),
      row(c.ia ? 'Retirer mon accord pour l’IA' : 'IA : aucun envoi autorisé', c.ia ? 'Donné le ' + day(c.ia) : 'L’accord vous sera demandé au premier envoi', () => { if (c.ia) { save('profil', { ia: null }); render(); } }),
      c.sansDuo && row('Reprendre les séances à deux', 'Mieux vaut en parler d’abord à un·e pro, seul·e', () => { save('profil', { sansDuo: false }); render(); }),
      row('Qui peut voir quoi', '', () => go('qui')),
      downloads && row('Exporter mes données', 'Fichier JSON', () => downloads.save({ filename: 'carnet.json', data: JSON.stringify({ prive: { ...mine, profil: { ...c, code: undefined, sel: undefined } }, partage_par_moi: common[me] || {} }, null, 2) }).catch(e => { if (e.code !== 'declined') toast('Export impossible ici.'); })),
      members[me] && row('Quitter l’espace commun', 'Ce que vous y avez écrit revient chez vous', leave),
      row('Tout supprimer', 'Définitif', wipe)),
    h('claude-share')];
};
views.qui = () => [back('reglages'), h('h1', null, 'Qui peut voir quoi'),
  p('Votre espace privé : vous seul·e. Les autres personnes de l’équipe n’y ont pas accès, même la personne qui a créé ce carnet.'),
  p('L’espace commun : toute personne à qui le carnet est partagé en « Contributeur ». Il doit donc être partagé avec une seule personne, pas avec toute l’équipe.'),
  p('La personne qui a créé le carnet peut en modifier le fonctionnement. Elle peut aussi voir qui l’a ouvert et quand. Il faut lui faire confiance.'),
  p('Vos textes sont hébergés par Claude. Ils ne sont pas chiffrés de bout en bout. Le code protège d’un regard sur votre écran, pas de quelqu’un qui utilise votre compte Claude.'),
  p('« Quitter » cache l’écran mais n’efface pas l’historique du navigateur.')];
views.code = () => [back('reglages'), h('h1', null, 'Votre code'), p('4 à 8 chiffres. En cas d’oubli, il faudra attendre 24 heures pour le retirer.'),
  h('input', { id: 'code-new', type: 'password', inputmode: 'numeric', maxlength: 8, autocomplete: 'off', 'aria-label': 'Nouveau code' }),
  h('div', { class: 'acts' }, btn('Enregistrer', async () => { const v = $('code-new').value; if (!/^\d{4,8}$/.test(v)) { toast('Entre 4 et 8 chiffres.'); return; } const sel = uid() + uid(), code = await hache(v, sel); await save('profil', { code, sel, oubli: null }); toast('Code ajouté.'); go('reglages'); }, 'go'))];
let tries = 0, waitUntil = 0;
function lockView() {
  const o = prof().oubli, open = () => { locked = false; tries = 0; render(); };
  const check = async e => { e?.preventDefault(); if (Date.now() < waitUntil) { toast('Patientez une minute.'); return; }
    if (await hache($('code-in').value, prof().sel) === prof().code) { if (o) save('profil', { oubli: null }); open(); } else { $('code-in').value = ''; if (++tries >= 5) { waitUntil = Date.now() + 6e4; tries = 0; } toast('Code incorrect.'); } };
  return [h('h1', null, 'Code'), h('form', { onsubmit: check }, h('input', { id: 'code-in', type: 'password', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Code' }), h('div', { class: 'acts' }, h('button', { class: 'go' }, 'Ouvrir'))),
    !o ? btn('Code oublié', () => { save('profil', { oubli: Date.now() }); render(); }, '', { style: 'padding-inline:0' })
      : Date.now() - o > 864e5 ? btn('Retirer le code', () => { save('profil', { code: null, sel: null, oubli: null }); open(); }, 'alt') : p(`Vous pourrez retirer le code ${day(o + 864e5)} à ${hour(o + 864e5)}.`, 'soft')];
}
async function leave() {
  if (!await ask('Quitter l’espace commun ?', ['Vos textes partagés seront retirés et gardés dans votre espace privé. L’autre ne les verra plus.', 'L’autre verra seulement que vous n’y êtes plus.'], 'Quitter')) return;
  await takeBack(true); go('nous');
}
async function takeBack(keep) {
  const items = { ...(common[me] || {}) };
  const texts = Object.values(items).filter(x => x.t && x.k !== 'ia').sort((a, b) => a.at - b.at);
  if (keep && texts.length) await save('d' + uid(), { k: 'depot', mode: 'libre', at: Date.now(), msgs: [{ r: 'u', at: Date.now(), t: 'Ce que j’avais partagé :\n\n' + texts.map(x => x.t).join('\n\n') }] });
  delete members[me]; await write('membres/' + me, null);
  for (const id of Object.keys(items)) await unput(id);
}
async function wipe() {
  if (!await ask('Tout supprimer ?', 'Votre espace privé et tout ce que vous avez partagé seront effacés. C’est définitif.', 'Tout supprimer')) return;
  wiping = true; render();
  try { await takeBack(false); for (const id of Object.keys(mine).sort(x => x === 'profil' ? 1 : -1)) await drop(id); wiping = false; drafts = {}; alerted = {}; route = ['moi']; render(); toast('Tout est supprimé.'); }
  catch { wiping = false; render(); toast('Suppression incomplète. Réessayez.'); }
}

// ---------- ARRIVÉE ----------
const welcome = () => [h('h1', null, 'Un carnet pour vous, et pour vous deux'),
  p('Une IA mène des séances avec vous, seul·e ou à deux. Ce n’est pas un·e professionnel·le de santé, et elle ne pose pas de diagnostic.'),
  p('Tout est privé par défaut. Vous choisissez ce que vous partagez, un élément à la fois.'),
  h('label', { for: 'w-name' }, 'Votre prénom'), field('w-name', { type: 'text', maxlength: 40, autocomplete: 'off' }),
  h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'w-ok' }), h('span', null, 'J’accepte que ce carnet enregistre ce que j’y écris, y compris des choses intimes. Je pourrai tout supprimer.')),
  h('div', { class: 'acts' }, btn('Commencer', () => { const n = val('w-name'); if (!n) { $('w-name').focus(); return; } if (!$('w-ok').checked) { toast('Il faut votre accord pour enregistrer vos textes.'); return; } save('profil', { k: 'profil', name: n, accord: Date.now(), at: Date.now() }); render(); }, 'go'))];

// ---------- AFFICHAGE ----------
const TABS = { moi: ['Moi', ['moi', 'depot', 'recap', 'reformuler', 'fil', 'memoire', 'reglages', 'qui', 'code']], nous: ['Nous', ['nous', 'sujets', 'accords', 'mercis', 'pause', 'duos', 'duo']], seances: ['Séances', ['seances', 'seance', 'pdf']] };
function build() {
  if (failed) return [h('h1', null, 'Carnet'), p(failed)];
  if (!ready) return [p('Ouverture…', 'soft')];
  if (wiping) return [p('Suppression en cours…')];
  if (locked) return lockView();
  if (!prof().name) return welcome();
  if (TABS.nous[1].includes(route[0]) && !inside()) return views.nous();
  return (views[route[0]] || views.moi)(...route.slice(1));
}
function render() {
  const act = document.activeElement, id = main.contains(act) && act.id, pos = id && act.selectionStart;
  main.replaceChildren(...build().flat(9).filter(Boolean));
  if (id && $(id)) { $(id).focus({ preventScroll: true }); try { $(id).setSelectionRange(pos, pos); } catch {} }
  const nav = $('nav'); nav.hidden = !ready || wiping || locked || !prof().name || !!failed;
  nav.replaceChildren(...Object.entries(TABS).map(([k, [t, vs]]) => btn(t, () => go(k), '', { 'aria-current': vs.includes(route[0]) ? 'page' : null })));
}
// Quand quelque chose arrive pendant la saisie, on ne touche pas au champ en cours
function refresh() {
  const act = document.activeElement;
  if (!(main.contains(act) && /TEXTAREA|INPUT|SELECT/.test(act.tagName))) return render();
  const next = h('div', null, ...build().flat(9));
  for (const el of main.querySelectorAll('[data-live]')) { const n = next.querySelector(`[data-live="${el.dataset.live}"]`); if (n && !el.contains(act)) el.replaceWith(n); }
  if (!next.querySelector('#' + CSS.escape(act.id || 'x'))) render();
}
function quit() {
  if (ready && prof().name && !locked && val('d-new')) { newEntry(val('d-new')); clear('d-new'); }
  if (micOn) dictation?.stop();
  closeSheet(); $('toast').className = ''; route = ['moi']; locked = !!prof().code; render(); $('decoy').hidden = false; document.title = 'Liste';
}
$('btn-aide').onclick = openHelp; $('btn-quit').onclick = quit;
$('btn-back').onclick = () => { $('decoy').hidden = true; document.title = 'Carnet'; render(); };
document.addEventListener('visibilitychange', () => { if (document.hidden) lastHidden = Date.now(); else if (prof().code && !locked && Date.now() - lastHidden > 3e5) { locked = true; closeSheet(); render(); } });
setInterval(() => { if (['nous', 'pause'].includes(route[0]) && ready && !locked) refresh(); }, 3e4);

// ---------- DÉMARRAGE ----------
// Un document dont l'enregistrement est en cours garde sa version locale : une réponse plus ancienne ne l'écrase pas
function toMap(s, base, local = {}) {
  const m = Object.fromEntries(s.docs.map(d => [d.id, d.data()]));
  for (const path of Object.keys(pending)) if (path.startsWith(base + '/')) { const id = path.slice(base.length + 1); if (local[id]) m[id] = local[id]; else delete m[id]; }
  return m;
}
const lost = e => { failed = e.code === 'revoked' ? 'Ce carnet n’est plus accessible pour le moment.' : 'Le carnet ne répond pas. Rouvrez la page.'; render(); };
async function start(kept) {
  drafts = kept?.drafts || {}; route = kept?.route || ['moi'];
  if (!window.claude?.use) { failed = 'Ouvrez cette page depuis Claude pour l’utiliser.'; render(); return; }
  const slow = setTimeout(() => { if (!ready && !failed) main.replaceChildren(p('La connexion prend du temps…', 'soft')); }, 1e4);
  [db, user] = await Promise.all([claude.use('db'), claude.use('user')]);
  me = await user?.id();
  if (!db || !me) { clearTimeout(slow); failed = 'Connectez-vous à Claude pour ouvrir ce carnet.'; render(); return; }
  Promise.all(['sample', 'downloads', 'dictation'].map(n => claude.use(n))).then(([a, b, c]) => { sample = a; downloads = b; dictation = c; setupMic(); if (ready) refresh(); });
  db.collection('data/users/' + me).onSnapshot(s => {
    if (s.metadata.fromCache && !ready) return;
    mine = toMap(s, 'data/users/' + me, mine);
    if (!ready) { ready = true; clearTimeout(slow); locked = !!prof().code; render(); } else refresh();
  }, lost);
  db.collection('membres').onSnapshot(s => {
    if (s.metadata.fromCache && !membersReady) return;
    membersReady = true;
    members = Object.fromEntries(Object.entries(toMap(s, 'membres', members)).sort((a, b) => a[1].at - b[1].at).slice(0, 2));
    const o = members[me] ? Object.keys(members).find(x => x !== me) || null : null;
    if (o !== otherId) {
      unsubOther?.(); unsubOther = null; if (otherId) delete common[otherId]; otherId = o;
      if (o) unsubOther = db.collection(`nous/${o}/items`).onSnapshot(q => { common[o] = toMap(q, `nous/${o}/items`); if (ready) refresh(); }, lost);
    }
    if (ready) refresh();
  }, lost);
  db.collection(`nous/${me}/items`).onSnapshot(s => { common[me] = toMap(s, `nous/${me}/items`, common[me]); if (ready) refresh(); }, lost);
}
const hot = window.claude?.hot;
hot?.snapshot(() => ({ drafts, route }));
hot?.ready ? hot.ready(start) : start(hot?.data);
}
