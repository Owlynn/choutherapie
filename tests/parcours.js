// Parcours à deux avec des personnes fictives. Fausse base (mêmes règles d'accès) et IA simulée.
// node tests/parcours.js [dossier-captures]
let pages = [];
const { chromium } = require('playwright'); const http = require('http'), fs = require('fs'), path = require('path');
const dir = path.join(__dirname, '../artefact'), shots = process.argv[2];
const PORT = +process.env.PORT || 8123;
const LAT = +process.env.LAT || 0; // latence d'écriture, pour révéler les courses
const store = {}, sent = []; let bad = 0;
const ok = (c, t) => { console.log(c ? 'OK   ' : 'ECHEC', t); if (!c) bad++; };
const own = (u, p) => [`data/users/${u}/`, `nous/${u}/`].some(x => p.startsWith(x)) || p === `membres/${u}`;
const readable = (u, p) => !p.startsWith('data/users/') || own(u, p);
const srv = http.createServer((q, r) => { const f = path.join(dir, q.url === '/' ? 'index.html' : q.url.split('?')[0]); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }[path.extname(f)] }); r.end(fs.readFileSync(f)); });
function ai(prompt) {
  if (prompt.includes('Tu conduis une séance de couple')) { const n = (prompt.match(/^Personne \d \(/gm) || []).length; return JSON.stringify(/dangerX/.test(prompt) ? { texte: 'Je propose de nous arrêter là pour aujourd’hui.', tour: 1, fin: true, danger: true } : { texte: n % 2 ? 'Sam, qu’avez-vous entendu ?' : 'Alix, que s’est-il passé mardi ?', tour: n % 2 ? 2 : 1, fin: false, danger: false }); }
  if (prompt.startsWith('Fais le récap')) return '{"faits":["Mardi, il est rentré à 21 h."],"ressenti":["Je me suis sentie seule."],"besoins":["Être prévenue."],"va_bien":["On a ri dimanche."],"ma_part":[],"flou":[],"seance":["Les soirs de semaine."]}';
  if (prompt.startsWith('Transforme')) return '{"alerte":false,"texte":"Quand tu rentres sans prévenir, je me sens seule. J’ai besoin d’un message."}';
  if (prompt.startsWith('Mets à jour')) return '["Vous voulez des soirées plus prévisibles."]';
  if (prompt.startsWith('Voici des dépôts')) return '{"revient":["Les soirs de semaine."],"evolue":[],"positif":["Le dimanche."]}';
  return prompt.includes('détresse') ? '[ALERTE]\nJe prends cela au sérieux.' : 'Qu’avez-vous ressenti à ce moment-là ?';
}
(async () => {
  await new Promise(r => srv.listen(PORT, r)); const b = await chromium.launch(); const errs = [];
  const open = async (u, scheme = 'light') => {
    const c = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, colorScheme: scheme }); const pg = await c.newPage();
    await c.route(/^https:/, r => r.abort());
    pg.on('pageerror', e => errs.push(u + ': ' + e.message));
    await c.exposeFunction('__w', async (p, d) => { await new Promise(r => setTimeout(r, LAT)); if (!own(u, p)) return 'refus'; if (d) store[p] = d; else delete store[p]; return ''; });
    await c.exposeFunction('__l', col => Object.entries(store).filter(([p]) => p.startsWith(col + '/') && !p.slice(col.length + 1).includes('/') && readable(u, p)).map(([p, d]) => [p.split('/').pop(), d]));
    await c.exposeFunction('__ai', x => { sent.push({ u, x }); return ai(x); });
    await c.addInitScript(u => {
      let writes = 0;
      const col = p => ({ onSnapshot(cb) { let last; const t = async () => { const w0 = writes, r = await __l(p); if (w0 !== writes) return; const j = JSON.stringify(r); if (j !== last) { last = j; cb({ docs: r.map(([id, d]) => ({ id, data: () => d })), metadata: {} }); } }; t(); const i = setInterval(t, 80); return () => clearInterval(i); } });
      const doc = p => { const w = async d => { const no = await __w(p, d); writes++; if (no) throw { code: 'invalid_argument' }; }; return { set: w, delete: () => w(null) }; };
      const txt = i => typeof i === 'string' ? i : i.map(m => m.content).join('\n');
      const sample = async (i, o) => { const text = await __ai(txt(i)); o?.onText?.({ text }); return { text }; }; sample.json = async i => JSON.parse(await __ai(txt(i)));
      window.claude = { use: async n => ({ db: { collection: col, doc }, user: { id: async () => u }, sample, downloads: { save: async f => { window.__saved = f.filename; } } })[n] || null };
    }, u);
    await pg.goto(`http://localhost:${PORT}/`); pg.u = u; pages.push(pg);
    pg.setDefaultTimeout(4000);
    pg.tap2 = async t => { const open = await pg.locator('dialog[open]').count(); return pg.locator(open ? 'dialog[open]' : 'main,nav').getByRole('button', { name: t }).first().click(); };
    pg.has = t => pg.getByText(t).first().waitFor({ timeout: 3000 }).then(() => true, () => false);
    pg.shot = async n => shots && (await pg.waitForTimeout(150), await pg.screenshot({ path: `${shots}/${n}.png` }));
    return pg;
  };
  const join = async (pg, n) => { await pg.fill('#w-name', n); await pg.check('#w-ok'); await pg.tap2('Commencer'); };
  const A = await open('ua'), B = await open('ub', 'dark');
  await A.has('Votre prénom'); await A.shot('1-arrivee'); await join(A, 'Alix'); await join(B, 'Sam'); await A.shot('2-moi'); await B.shot('2-moi-sombre');
  // dépôt sans IA, puis IA avec consentement
  await A.fill('#d-new', 'Mardi il est rentré tard.'); await A.tap2('Garder pour moi'); ok(sent.length === 0, 'garder pour moi : rien ne part à l’IA');
  await A.fill('textarea', 'Je me suis sentie seule.'); await A.tap2('Envoyer à l’IA'); ok(await A.has('Envoyer à l’IA ?') && sent.length === 0, 'accord demandé avant le premier envoi');
  await A.tap2('J’accepte'); ok(await A.has('Qu’avez-vous ressenti'), 'l’IA répond'); await A.shot('3-depot');
  await A.tap2('Faire un récap'); ok(await A.has('Les faits'), 'récap'); await A.shot('4-recap');
  // espace commun
  await A.tap2('Nous'); await A.tap2('Ouvrir l’espace commun'); await B.tap2('Nous'); await B.tap2('Ouvrir l’espace commun');
  await A.tap2('Moi'); await A.tap2('Fil du temps'); await A.locator('.rows button').first().click(); await A.tap2('Voir le récap');
  await A.locator('main').getByRole('button', { name: 'Partager' }).nth(1).click(); await A.fill('#s-text', 'Je voudrais parler des soirs.'); await A.tap2('Voir l’aperçu'); await A.shot('5-apercu');
  ok(!Object.keys(store).some(k => k.startsWith('nous/ua')), 'rien de partagé avant confirmation'); await A.tap2('Partager');
  await B.tap2('Sujets pour la séance'); ok(await B.has('Je voudrais parler des soirs.'), 'B voit l’élément partagé');
  const seen = Object.entries(store).filter(([p]) => readable('ub', p)).map(x => JSON.stringify(x)).join(); ok(!/seule|21 h|recap|depot/.test(seen), 'B ne peut rien lire d’autre, ni savoir que cela existe');
  // accord
  await A.tap2('Nous'); await A.tap2('Accords'); await A.tap2('Proposer un accord'); await A.fill('#s-text', 'Un message si retard.'); await A.tap2('Voir l’aperçu'); await A.tap2('Partager');
  await B.tap2('Nous'); await B.tap2('Accords'); await B.tap2('Je suis d’accord'); ok(await A.has('Accord pris'), 'accord accepté');
  await A.tap2('Modifier'); await A.fill('#s-text', 'Un message après 19 h.'); await A.tap2('Voir l’aperçu'); await A.tap2('Partager'); ok(await B.has('Proposé par Alix'), 'modifier annule l’acceptation');
  // pause
  await A.tap2('Nous'); await A.locator('main').getByRole('button', { name: /^Pause/ }).click(); await A.tap2('20 min'); await B.tap2('Nous'); ok(await B.has('On reprend'), 'B voit la pause'); await B.shot('6-nous-sombre');
  // séance à deux
  await A.tap2('Nous'); await A.tap2('Séance à deux'); await A.fill('#duo-goal', 'Les soirs de semaine'); await A.tap2('Proposer'); const n0 = sent.length;
  await B.tap2('Séance à deux'); await B.locator('main .rows button').first().click(); ok(sent.length === n0, 'IA silencieuse avant l’accord des deux'); await B.tap2('J’accepte'); await B.locator('dialog').getByRole('button', { name: 'J’accepte' }).click();
  ok(await A.has('Alix, que s’est-il passé'), 'l’IA ouvre la séance'); ok(await B.has('C’est au tour de Alix'), 'chacun son tour');
  await A.locator('textarea').fill('Mardi, j’attendais.'); await A.tap2('Envoyer'); ok(await B.has('Mardi, j’attendais.') && await B.has('Sam, qu’avez-vous entendu'), 'B reçoit et a la parole'); await B.shot('7-duo-sombre');
  ok(!sent.slice(n0).some(s => /sentie seule|21 h|prévisibles/.test(s.x)), 'l’IA à deux ne reçoit rien du privé');
  await B.locator('textarea').fill('J’ai peur de sa réaction ce soir'); await B.tap2('Envoyer'); ok(await B.has('Avant d’envoyer') && !Object.values(store).some(d => /peur de sa/.test(d.t || '')), 'signe de peur : arrêté avant que l’autre lise');
  await B.tap2('Ne pas envoyer'); ok(await B.has('3919'), 'aide affichée à B'); await B.shot('8-aide-privee-sombre');
  ok(!/3919|sansDuo|alert/.test(Object.entries(store).filter(([p]) => readable('ua', p) && !own('ua', p)).map(x => JSON.stringify(x)).join()) && !(await A.locator('main').innerText()).includes('3919'), 'A ne voit rien de l’alerte');
  await B.waitForTimeout(200); await B.locator('textarea').fill('dangerX'); await B.tap2('Envoyer'); ok(await A.has('nous arrêter là') && await A.has('La séance est terminée') && !(await A.locator('main').innerText()).includes('3919'), 'danger vu par l’IA : fin neutre pour A');
  // reformuler + violence
  await A.tap2('Moi'); await A.tap2('Reformuler'); await A.fill('#f-in', 'Tu ne préviens jamais'); await A.locator('main .go').click(); await A.waitForSelector('#f-out'); ok((await A.inputValue('#f-out')).startsWith('Quand'), 'reformulation');
  const n1 = sent.length; await A.fill('#f-in', 'Il m’a frappée hier'); await A.locator('main .go').click(); ok(await A.has('Je ne vais pas adoucir') && sent.length === n1, 'violence : pas de reformulation');
  // PDF, séance
  await A.tap2('Séances'); await A.tap2('Préparer une séance'); await A.fill('#se-p0', 'Les soirs'); await A.fill('#se-retiens', 'Prévenir'); await A.tap2('Exporter en PDF'); ok(await A.has('Prévenir') && await A.locator('main input:checked').count() === 0, 'sélection PDF, rien de coché');
  // code et sortie
  await A.tap2('Moi'); await A.tap2('Réglages'); await A.shot('9-reglages'); await A.tap2('Ajouter un code'); await A.fill('#code-new', '4821'); await A.tap2('Enregistrer'); await A.has('Retirer le code');
  await A.click('#btn-quit'); ok(await A.title() === 'Liste' && await A.has('Pommes'), 'sortie rapide'); await A.click('#btn-back'); ok(!(await A.locator('main').innerText()).includes('Alix'), 'verrouillé au retour');
  await A.fill('#code-in', '1111'); await A.tap2('Ouvrir'); ok(await A.has('Code incorrect'), 'mauvais code refusé'); await A.fill('#code-in', '4821'); await A.tap2('Ouvrir'); ok(await A.has('occupe, Alix'), 'bon code');
  await A.reload(); ok(await A.has('Code oublié'), 'verrouillé à l’ouverture'); await A.fill('#code-in', '4821'); await A.tap2('Ouvrir');
  // saisie préservée quand l'autre écrit
  await B.tap2('Nous'); await A.tap2('Nous'); await A.locator('main').getByRole('button', { name: /^Pause/ }).click(); await A.fill('#p-mot', 'Océ'); await B.tap2('Mercis'); await B.tap2('Dire merci'); await B.fill('#s-text', 'Merci pour dimanche'); await B.tap2('Voir l’aperçu'); await B.tap2('Partager'); await A.waitForTimeout(250); ok(await A.inputValue('#p-mot') === 'Océ' && await A.evaluate(() => document.activeElement.id) === 'p-mot', 'saisie intacte quand l’autre partage');
  // largeur, départ, suppression
  ok(await A.evaluate(() => { document.documentElement.style.width = '360px'; return document.documentElement.scrollWidth <= innerWidth; }), 'pas de débordement');
  await B.tap2('Moi'); await B.tap2('Réglages'); await B.tap2('Quitter l’espace commun'); await B.locator('dialog').getByRole('button', { name: 'Quitter' }).click(); await B.has('En l’ouvrant'); await B.waitForTimeout(500);
  ok(!Object.keys(store).some(k => k.startsWith('nous/ub') || k === 'membres/ub') && Object.values(store).some(d => /Merci pour dimanche/.test(JSON.stringify(d.msgs || ''))), 'départ : textes retirés et gardés en privé');
  await A.tap2('Moi'); await A.tap2('Réglages'); await A.tap2('Tout supprimer'); await A.locator('dialog').getByRole('button', { name: 'Tout supprimer' }).click(); await A.has('Votre prénom'); ok(!Object.keys(store).some(k => k.includes('ua')), 'tout supprimer : rien ne reste');
  ok(!errs.length, 'aucune erreur de script ' + errs.join(' | ')); console.log(bad ? bad + ' échec(s)' : 'Tout passe'); await b.close(); srv.close(); process.exit(bad ? 1 : 0);
})().catch(async e => { console.error('ARRÊT', e.message); for (const g of pages) console.error(g.u, 'fenêtre :', await g.locator('dialog[open]').allInnerTexts().catch(() => ''), 'page :', (await g.locator('main').innerText().catch(() => '')).slice(0, 300)); process.exit(1); });
