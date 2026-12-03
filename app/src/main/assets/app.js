'use strict';
/* =====================================================================
   VoleyStats — estadísticas de voleibol en directo (partido y entreno)
   Todo el estado se guarda como una lista de eventos por sesión; el
   marcador, la rotación y las estadísticas se recalculan desde ahí, así
   que "Deshacer" es siempre exacto.
   ===================================================================== */

/* ---------- Fundamentos y valoraciones ---------- */
const SKILLS = [
  { id: 'S', name: 'Saque',      g: { '#': 'Ace',      '+': 'Bueno',   '-': 'Malo',    '=': 'Error' } },
  { id: 'R', name: 'Recepción',  g: { '#': 'Perfecta', '+': 'Buena',   '-': 'Mala',    '=': 'Error' } },
  { id: 'A', name: 'Ataque',     g: { '#': 'Punto',    '+': 'Bueno',   '-': 'Malo',    '=': 'Error/Bloq' } },
  { id: 'B', name: 'Bloqueo',    g: { '#': 'Punto',    '+': 'Toque +', '-': 'Toque −', '=': 'Error' } },
  { id: 'D', name: 'Defensa',    g: { '#': 'Perfecta', '+': 'Buena',   '-': 'Mala',    '=': 'Error' } },
  { id: 'E', name: 'Colocación', g: { '#': 'Perfecta', '+': 'Buena',   '-': 'Mala',    '=': 'Error' } },
];
const SK = Object.fromEntries(SKILLS.map(s => [s.id, s]));
const GR = ['#', '+', '-', '='];
const GCLS = { '#': 'g4', '+': 'g3', '-': 'g2', '=': 'g1' };
const POS = ['Receptor', 'Colocador', 'Opuesto', 'Central', 'Líbero', 'Universal'];
const DRILLS = ['General', 'Recepción', 'Saque', 'Ataque', 'Defensa', 'Bloqueo', '6 vs 6', 'Contraataque', 'Transición'];

// ¿Quién gana el punto con esta acción? (solo en partido)
function outcome(s, g) {
  if (g === '=') return 'them';
  if (g === '#' && (s === 'S' || s === 'A' || s === 'B')) return 'us';
  return null;
}

/* ---------- Utilidades ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDate = ts => new Date(ts).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: '2-digit' });
const pctTxt = v => v == null ? '–' : Math.round(v * 100) + '%';
function vibrate(ms = 18) {
  try { if (window.AndroidBridge) AndroidBridge.vibrate(ms); else if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* sin vibración */ }
}

/* ---------- Almacenamiento ----------
   Varios equipos: 'vs_teams' guarda la lista y el equipo activo.
   Cada equipo tiene su plantilla y su lista de sesiones en su propia clave
   (el primer equipo sigue en 'vs_meta' para conservar los datos de siempre). */
const metaKey = id => id === 'main' ? 'vs_meta' : 'vs_meta_' + id;
const Store = {
  meta: null,
  teams: null,
  cache: {},
  read(key) { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } },
  load() {
    this.teams = this.read('vs_teams');
    if (!this.teams || !this.teams.list || !this.teams.list.length) {
      const m = this.read('vs_meta');
      this.teams = { cur: 'main', list: [{ id: 'main', name: (m && m.team) || 'Mi equipo' }] };
      this.write('vs_teams', this.teams);
    }
    if (!this.teams.list.some(t => t.id === this.teams.cur)) this.teams.cur = this.teams.list[0].id;
    this.loadTeam(this.teams.cur);
  },
  loadTeam(id) {
    const t = this.teams.list.find(x => x.id === id);
    this.meta = this.read(metaKey(id)) || { team: t ? t.name : 'Mi equipo', players: [], sessions: [] };
  },
  switchTeam(id) {
    this.teams.cur = id;
    this.write('vs_teams', this.teams);
    this.loadTeam(id);
  },
  addTeam(name) {
    const id = uid();
    this.teams.list.push({ id, name });
    this.write(metaKey(id), { team: name, players: [], sessions: [] });
    this.switchTeam(id);
    return id;
  },
  renameTeam(name) {
    this.meta.team = name; this.saveMeta();
  },
  deleteTeam(id) {
    const m = this.read(metaKey(id));
    for (const s of (m && m.sessions) || []) { localStorage.removeItem('vs_s_' + s.id); delete this.cache[s.id]; }
    localStorage.removeItem(metaKey(id));
    this.teams.list = this.teams.list.filter(t => t.id !== id);
    this.switchTeam(this.teams.list[0].id);
  },
  write(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); }
    catch (e) { toast('⚠ No se pudo guardar: memoria llena. Haz copia y borra sesiones antiguas.', 'bad'); }
  },
  saveMeta() {
    this.write(metaKey(this.teams.cur), this.meta);
    const t = this.teams.list.find(x => x.id === this.teams.cur);
    if (t && t.name !== this.meta.team) { t.name = this.meta.team; this.write('vs_teams', this.teams); }
  },
  get(id) {
    if (!(id in this.cache)) {
      try { this.cache[id] = JSON.parse(localStorage.getItem('vs_s_' + id)); } catch (e) { this.cache[id] = null; }
    }
    return this.cache[id];
  },
  save(s) {
    this.cache[s.id] = s;
    this.write('vs_s_' + s.id, s);
    const sum = summaryOf(s);
    const m = this.meta.sessions.find(x => x.id === s.id);
    if (m) Object.assign(m, sum); else this.meta.sessions.push(sum);
    this.saveMeta();
  },
  remove(id) {
    localStorage.removeItem('vs_s_' + id);
    delete this.cache[id];
    this.meta.sessions = this.meta.sessions.filter(x => x.id !== id);
    this.saveMeta();
  },
  player(id) { return this.meta.players.find(p => p.id === id); },
};
function activePlayers() {
  return Store.meta.players.filter(p => p.active !== false).sort((a, b) => (+a.num || 999) - (+b.num || 999));
}
function pnum(id) { const p = Store.player(id); return p ? p.num : '?'; }
function plabel(id) { const p = Store.player(id); return p ? `#${p.num} ${p.name}` : 'Jugador'; }
// Quién vino a un entreno. Los entrenos antiguos (sin lista) cuentan a los jugadores registrados.
function attendanceOf(s) { return s.attend || s.players || []; }
function summaryOf(s) {
  let result;
  if (s.type === 'match') {
    const st = replay(s);
    result = `${st.setsUs}-${st.setsThem}`;
    if (st.inSet) result += ` (${st.us}-${st.them})`;
  } else {
    result = `✅ ${attendanceOf(s).length} · ${s.events.filter(e => e.k === 'act').length} acciones`;
  }
  return { id: s.id, type: s.type, title: s.title, date: s.date, closed: !!s.closed, result };
}

/* ---------- Motor de partido (reproducción de eventos) ---------- */
function newState() {
  return { set: 0, us: 0, them: 0, setsUs: 0, setsThem: 0, lineup: null, libero: null,
    serve: null, first: null, inSet: false, sets: [], drill: null };
}
function rotate(st, d) {
  const l = st.lineup; if (!l) return;
  st.lineup = d > 0 ? [l[1], l[2], l[3], l[4], l[5], l[0]] : [l[5], l[0], l[1], l[2], l[3], l[4]];
}
function point(st, w) {
  if (w === 'us') { st.us++; if (st.serve === 'them') rotate(st, 1); st.serve = 'us'; }
  else { st.them++; st.serve = 'them'; }
}
function apply(st, e) {
  switch (e.k) {
    case 'set':
      Object.assign(st, { set: e.n, us: 0, them: 0, lineup: e.lineup.slice(), libero: e.libero || null,
        serve: e.serve, first: e.serve, inSet: true });
      break;
    case 'act': if (st.inSet) { const w = outcome(e.s, e.g); if (w) point(st, w); } break;
    case 'pt': if (st.inSet) point(st, e.w); break;
    case 'sub': {
      const L = st.lineup; if (!L) break;
      const i = L.indexOf(e.out), j = L.indexOf(e.in);
      if (i >= 0 && j >= 0) { L[i] = e.in; L[j] = e.out; }
      else if (i >= 0) { if (st.libero === e.in) st.libero = e.out; L[i] = e.in; }
      else if (st.libero === e.out) { if (j >= 0) L[j] = e.out; st.libero = e.in; }
      break;
    }
    case 'rot': rotate(st, e.d); break;
    case 'srv': st.serve = e.w; break;
    case 'endset':
      if (st.inSet) {
        st.sets.push({ n: st.set, us: st.us, them: st.them });
        if (st.us > st.them) st.setsUs++; else st.setsThem++;
        st.inSet = false;
      }
      break;
    case 'drill': st.drill = e.name; break;
  }
}
function replay(s) { const st = newState(); for (const e of s.events) apply(st, e); return st; }
function record(s, e) {
  const before = replay(s);
  e.ts = Date.now();
  if (s.type === 'match') e.set = before.set; else e.d = before.drill || 'General';
  s.events.push(e);
  Store.save(s);
  return { before, st: replay(s) };
}
function describe(e) {
  switch (e.k) {
    case 'act': return `${plabel(e.p)} · ${SK[e.s].name}: ${SK[e.s].g[e.g]}`;
    case 'pt': return e.w === 'us' ? 'Punto nuestro (error rival)' : 'Punto rival';
    case 'sub': return `Cambio: sale #${pnum(e.out)}, entra #${pnum(e.in)}`;
    case 'set': return `Inicio set ${e.n}`;
    case 'endset': return 'Fin de set';
    case 'rot': return e.d > 0 ? 'Rotación manual ⟳' : 'Rotación manual ⟲';
    case 'srv': return 'Cambio de saque';
    case 'drill': return `Ejercicio: ${e.name}`;
  }
  return '';
}

/* ---------- Estado de la interfaz ---------- */
const App = { screen: 'home', params: {}, sel: null, lock: false, subMode: null, ld: null, draft: null,
  modal: null, modalResolve: null, statsSel: null, statsF: { set: null, drill: null }, statsCtx: null };

function go(screen, params = {}) {
  App.screen = screen; App.params = params; App.sel = null; App.subMode = null; App.ld = null;
  closeModal();
  if (screen === 'live') { // si sacamos nosotros, el sacador queda listo
    const s = cur(); const st = s && s.type === 'match' ? replay(s) : null;
    if (st && st.inSet && st.serve === 'us') App.sel = st.lineup[0];
  }
  render();
  window.scrollTo(0, 0);
}
function render() {
  const fn = Screens[App.screen] || Screens.home;
  $('#app').innerHTML = fn();
}
function cur() { return Store.get(App.params.id); }

let toastT = null;
function toast(msg, kind = '') {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show ' + kind;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.className = ''; }, kind === 'bad' ? 2600 : 1400);
}

/* ---------- Modales ---------- */
function modal(html, opts = {}) {
  closeModal();
  const d = document.createElement('div');
  d.className = 'mback';
  d.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}">${html}</div>`;
  d.addEventListener('click', e => { if (e.target === d) closeModal(); });
  document.body.appendChild(d);
  App.modal = d;
}
function closeModal(val) {
  if (App.modal) { App.modal.remove(); App.modal = null; }
  if (App.modalResolve) { const r = App.modalResolve; App.modalResolve = null; r(val === undefined ? null : val); }
}
function ask(title, msg, okLabel = 'Aceptar', danger = false) {
  return new Promise(res => {
    modal(`<h2>${esc(title)}</h2><p>${msg}</p>
      <div class="mbtns"><button data-a="mCancel">Cancelar</button>
      <button class="${danger ? 'danger' : 'primary'}" data-a="mOk">${esc(okLabel)}</button></div>`);
    App.modalResolve = res;
  });
}
function askText(title, value = '', sugg = [], placeholder = '') {
  return new Promise(res => {
    modal(`<h2>${esc(title)}</h2>
      <input id="m-input" class="in" value="${esc(value)}" placeholder="${esc(placeholder)}">
      ${sugg.length ? `<div class="chips" style="margin-top:10px">${sugg.map(s => `<button class="chip" data-a="mSug" data-v="${esc(s)}">${esc(s)}</button>`).join('')}</div>` : ''}
      <div class="mbtns"><button data-a="mCancel">Cancelar</button><button class="primary" data-a="mText">Aceptar</button></div>`);
    App.modalResolve = res;
    setTimeout(() => { const i = $('#m-input'); if (i && !sugg.length) i.focus(); }, 50);
  });
}

/* =====================================================================
   PANTALLAS
   ===================================================================== */
const Screens = {};

/* ---------- Inicio ---------- */
Screens.home = () => {
  const m = Store.meta;
  const ss = [...m.sessions].sort((a, b) => b.date - a.date);
  return `
  <header class="bar"><div class="brand">🏐 VoleyStats</div><span class="grow"></span>
    <button class="teambtn" data-a="teams">👥 <b>${esc(m.team)}</b> ▾</button></header>
  <main class="pad">
    ${Store.teams.list.length > 1 ? `<div class="teamtabs">${Store.teams.list.map(t =>
      `<button class="${t.id === Store.teams.cur ? 'on' : ''}" data-a="teamSw" data-id="${t.id}">${esc(t.name)}</button>`).join('')}</div>` : ''}
    ${IS_IOS && !IS_STANDALONE ? `<div class="install"><span style="font-size:1.6rem">📲</span><div><b>Instálala en el iPad:</b> pulsa
      <b>Compartir</b> (□↑) en Safari → <b>Añadir a pantalla de inicio</b>. Así se abre a pantalla completa, funciona sin internet y los datos quedan protegidos.</div></div>` : ''}
    <div class="bigbtns">
      <button class="big match" data-a="newMatch"><span class="ic">🏆</span>Nuevo partido</button>
      <button class="big train" data-a="newTraining"><span class="ic">🎯</span>Nuevo entreno</button>
      <button class="big" data-a="go" data-to="roster"><span class="ic">👥</span>Plantilla<small>${activePlayers().length} jugadores</small></button>
      <button class="big" data-a="openStats"><span class="ic">📊</span>Estadísticas<small>por sesión</small></button>
      <button class="big" data-a="openPStats"><span class="ic">🧍</span>Por jugador<small>comparar jugadores</small></button>
    </div>
    <h2>Sesiones</h2>
    ${ss.length ? `<div class="slist">${ss.map(sessionRow).join('')}</div>`
      : '<p class="empty">Aún no hay sesiones. Empieza añadiendo tus jugadores en <b>Plantilla</b>.</p>'}
    <div class="tools">
      <button data-a="backup">💾 Copia de seguridad</button>
      <button data-a="restore">📂 Importar copia</button>
      ${m.players.length === 0 ? '<button data-a="demo">🧪 Cargar datos de ejemplo</button>' : ''}
    </div>
    <p class="hint">Los datos se guardan en esta tablet (no en internet). Haz una copia de seguridad de vez en cuando.</p>
  </main>`;
};
function sessionRow(m) {
  return `<div class="srow">
    <span class="stype">${m.type === 'match' ? '🏆' : '🎯'}</span>
    <div class="sinfo"><b>${esc(m.title)}</b>
      <small>${fmtDate(m.date)} · ${esc(m.result || '')}${m.closed ? '' : ' · <em>en curso</em>'}</small></div>
    <button data-a="openS" data-id="${m.id}">${m.closed ? 'Ver' : 'Continuar ▶'}</button>
    <button data-a="statsS" data-id="${m.id}">📊</button>
    <button class="ghost" data-a="delS" data-id="${m.id}">🗑</button>
  </div>`;
}

/* ---------- Plantilla ---------- */
Screens.roster = () => {
  const ps = activePlayers();
  return `
  <header class="bar"><button data-a="home">◀</button><h1>Plantilla</h1><span class="grow"></span>
    <button class="primary" data-a="addPlayer">＋ Añadir jugador</button></header>
  <main class="pad">
    ${ps.length ? `<table class="roster"><tr><th>Dorsal</th><th>Nombre</th><th>Posición</th><th></th></tr>
      ${ps.map(p => `<tr>
        <td><input class="in num" type="number" inputmode="numeric" value="${esc(p.num)}" data-ch="pNum" data-id="${p.id}"></td>
        <td><input class="in" value="${esc(p.name)}" data-ch="pName" data-id="${p.id}"></td>
        <td><select data-ch="pPos" data-id="${p.id}">${POS.map(o => `<option ${o === p.pos ? 'selected' : ''}>${o}</option>`).join('')}</select></td>
        <td><button class="ghost danger" data-a="delPlayer" data-id="${p.id}">🗑</button></td></tr>`).join('')}
      </table>` : '<p class="empty">No hay jugadores. Pulsa «Añadir jugador».</p>'}
  </main>`;
};
function playerForm() {
  modal(`<h2>Nuevo jugador</h2>
    <div class="form">
      <label>Dorsal<input id="np-num" class="in" type="number" inputmode="numeric"></label>
      <label>Nombre<input id="np-name" class="in" placeholder="Nombre o apodo"></label>
      <label>Posición<select id="np-pos">${POS.map(o => `<option>${o}</option>`).join('')}</select></label>
    </div>
    <div class="mbtns"><button data-a="mCancel">Cerrar</button>
      <button data-a="npSave" data-more="1">Guardar y añadir otro</button>
      <button class="primary" data-a="npSave">Guardar</button></div>`);
  setTimeout(() => $('#np-num') && $('#np-num').focus(), 50);
}

/* ---------- Configurar partido ---------- */
Screens.setupMatch = () => {
  const d = App.draft;
  return `
  <header class="bar"><button data-a="home">◀</button><h1>Nuevo partido</h1></header>
  <main class="pad form">
    <label>Rival<input id="f-opp" class="in" value="${esc(d.opp)}" placeholder="Nombre del rival"></label>
    <h3>Convocados (${d.players.length}) <button class="sm" data-a="drAll">Todos</button><button class="sm" data-a="drNone">Ninguno</button></h3>
    ${playerChips(d.players)}
    <h3>Fundamentos a registrar</h3>
    ${skillChips(d.skills)}
    <p class="hint">Consejo: si vas solo, quitar fundamentos (p. ej. Colocación o Defensa) hace los botones más grandes y el registro más rápido.</p>
    <p style="margin-top:24px"><button class="primary xl" data-a="createMatch">Empezar partido ▶</button></p>
  </main>`;
};
function playerChips(sel) {
  return `<div class="chips">${activePlayers().map(p => `<button class="chip ${sel.includes(p.id) ? 'on' : ''}" data-a="drTgl" data-id="${p.id}"><b>${esc(p.num)}</b>${esc(p.name)}</button>`).join('')}</div>`;
}
function skillChips(sel) {
  return `<div class="chips">${SKILLS.map(s => `<button class="chip ${sel.includes(s.id) ? 'on' : ''}" data-a="drSk" data-id="${s.id}">${s.name}</button>`).join('')}</div>`;
}
function syncDraft() {
  const d = App.draft; if (!d) return;
  for (const k of ['opp', 'title', 'drill']) { const el = $('#f-' + k); if (el) d[k] = el.value; }
}

/* ---------- Configurar entreno ---------- */
Screens.setupTraining = () => {
  const d = App.draft;
  return `
  <header class="bar"><button data-a="home">◀</button><h1>Nuevo entreno</h1></header>
  <main class="pad form">
    <label>Título<input id="f-title" class="in" value="${esc(d.title)}"></label>
    <h3>Modo</h3>
    <div class="seg">
      <button class="${d.mode === 'full' ? 'on' : ''}" data-a="drMode" data-m="full">🏐 Campo completo</button>
      <button class="${d.mode === 'focus' ? 'on' : ''}" data-a="drMode" data-m="focus">🔍 Foco en 1–3 jugadores</button>
    </div>
    <p class="hint">${d.mode === 'focus'
      ? 'Cada jugador tiene su propio panel: <b>un solo toque</b> por acción. Ideal para trabajo individual o por parejas.'
      : 'Toca jugador y después la valoración. Sirve para ejercicios de equipo o 6 vs 6.'}</p>
    <h3>✅ Asistencia: ${d.attend.length} de ${activePlayers().length}
      <button class="sm" data-a="drAttAll">Todos</button><button class="sm" data-a="drAttNone">Ninguno</button></h3>
    <div class="chips">${activePlayers().map(p => `<button class="chip ${d.attend.includes(p.id) ? 'on' : ''}" data-a="drAtt" data-id="${p.id}"><b>${esc(p.num)}</b>${esc(p.name)}</button>`).join('')}</div>
    <p class="hint">Toca a quien <b>no</b> ha venido. Si alguien llega tarde, lo marcas durante el entreno con el botón ✅.</p>
    ${d.mode === 'focus' ? `<h3>🔍 Jugadores en foco (${d.players.length} de máx. 3)</h3>
      <div class="chips">${activePlayers().filter(p => d.attend.includes(p.id)).map(p => `<button class="chip ${d.players.includes(p.id) ? 'on' : ''}" data-a="drTgl" data-id="${p.id}"><b>${esc(p.num)}</b>${esc(p.name)}</button>`).join('')}</div>` : ''}
    <h3>Fundamentos</h3>
    ${skillChips(d.skills)}
    <label>Ejercicio inicial<input id="f-drill" class="in" value="${esc(d.drill)}" placeholder="p. ej. Recepción en zona 5"></label>
    <div class="chips">${DRILLS.map(x => `<button class="chip sm" data-a="drDrill" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div>
    <p style="margin-top:24px"><button class="primary xl" data-a="createTraining">Empezar entreno ▶</button></p>
  </main>`;
};

/* ---------- Directo ---------- */
Screens.live = () => {
  const s = cur();
  if (!s) return '<main class="pad"><p>Sesión no encontrada.</p><button data-a="home">Inicio</button></main>';
  const st = replay(s);
  if (s.closed) return closedView(s, st);
  return s.type === 'match' ? liveMatch(s, st) : liveTraining(s, st);
};
function skillsOf(s) {
  const ids = s.skills && s.skills.length ? s.skills : SKILLS.map(x => x.id);
  return SKILLS.filter(x => ids.includes(x.id));
}
function logBar(s) {
  const last = s.events.slice(-8).reverse();
  return `<div class="log">${last.length ? last.map(e => {
    const w = e.k === 'act' ? outcome(e.s, e.g) : e.k === 'pt' ? e.w : null;
    return `<span class="${s.type === 'match' && w ? w : ''}">${esc(describe(e))}</span>`;
  }).join('') : '<small>Aquí aparecerán las últimas acciones</small>'}</div>`;
}
function actionGrid(skills, counts) {
  return `<div class="agrid" style="grid-template-rows:repeat(${skills.length},minmax(0,1fr))">
    ${skills.map(sk => `<div class="arow"><div class="sk">${sk.name}${counts ? `<small>${keyMetricTxt(sk.id, counts[sk.id])}</small>` : ''}</div>
      ${GR.map(g => `<button class="gbtn ${GCLS[g]}" data-a="act" data-s="${sk.id}" data-g="${g}">
        <span class="sym">${g}</span>${esc(sk.g[g])}${counts ? `<span class="cnt">${counts[sk.id][g]}</span>` : ''}</button>`).join('')}
    </div>`).join('')}
  </div>`;
}
function playerTile(pid, label, cls, ptsMap) {
  const p = Store.player(pid);
  const sel = App.sel === pid ? 'sel' : '';
  const so = App.subMode && App.subMode.out === pid ? 'subout' : '';
  return `<button class="tile ${cls} ${sel} ${so}" data-a="tile" data-id="${pid}">
    ${label ? `<span class="ppos">${label}</span>` : ''}
    <span class="num">${p ? esc(p.num) : '?'}</span><span class="nm">${esc(p ? p.name : '—')}</span>
    ${ptsMap ? `<span class="pp">${ptsMap[pid] || 0} pts</span>` : ''}</button>`;
}

function liveMatch(s, st) {
  if (!st.inSet) return setSetup(s, st);
  const target = st.set >= 5 ? 15 : 25;
  const setEnd = (st.us >= target || st.them >= target) && Math.abs(st.us - st.them) >= 2;
  const ptsMap = {};
  for (const e of s.events) if (e.k === 'act' && e.g === '#' && outcome(e.s, e.g) === 'us') ptsMap[e.p] = (ptsMap[e.p] || 0) + 1;
  const bench = s.players.filter(id => !st.lineup.includes(id) && id !== st.libero);
  const order = [3, 2, 1, 4, 5, 0]; // P4 P3 P2 / P5 P6 P1
  const sm = App.subMode;
  return `<div class="live">
    <div class="lhead">
      <button data-a="home">◀</button>
      <div class="setinfo"><b>Set ${st.set}</b><br>Sets ${st.setsUs}-${st.setsThem}</div>
      <div class="score">
        <span class="tm">${esc(Store.meta.team)}</span><span class="srv">${st.serve === 'us' ? '🏐' : ''}</span>
        <span class="n us">${st.us}</span><span>–</span><span class="n them">${st.them}</span>
        <span class="srv">${st.serve === 'them' ? '🏐' : ''}</span><span class="tm">${esc(s.opp)}</span>
      </div>
      <button data-a="undo">↶ Deshacer</button>
      <button data-a="liveStats">📊</button>
      <button data-a="matchMenu">☰</button>
    </div>
    <div class="banner">${setEnd ? `¿Fin del set ${st.set}? (${st.us}-${st.them})
      <button class="primary" data-a="endSet">Cerrar set</button>` : sm ? (sm.out
        ? `Cambio: sale <b>#${pnum(sm.out)}</b> → toca quién ENTRA (banquillo) <button data-a="subToggle">Cancelar</button>`
        : `Cambio: toca el jugador que SALE <button data-a="subToggle">Cancelar</button>`) : ''}</div>
    <div class="lbody">
      <div class="lleft">
        <div class="net">RED</div>
        <div class="court">${order.map(i => playerTile(st.lineup[i], 'P' + (i + 1), i === 0 && st.serve === 'us' ? 'server' : '', ptsMap)).join('')}</div>
        <div class="lrow">
          ${st.libero ? playerTile(st.libero, 'Líbero', 'lib', ptsMap) : ''}
          <div class="bench">${bench.map(id => `<button class="chip ${App.sel === id ? 'sel' : ''}" data-a="tile" data-id="${id}"><b>${esc(pnum(id))}</b>${esc((Store.player(id) || {}).name || '')}</button>`).join('')}</div>
        </div>
        <div class="ctl">
          <button class="${sm ? 'on' : ''}" data-a="subToggle">⇄ Cambio</button>
          <button class="${App.lock ? 'on' : ''}" data-a="lockToggle">📌 Fijar jugador</button>
          <button data-a="rot" data-d="1">⟳ Rotar</button>
        </div>
      </div>
      <div class="lright ${App.sel ? '' : 'nosel'}">
        ${actionGrid(skillsOf(s))}
        <div class="pts">
          <button class="ptus" data-a="pt" data-w="us">+1 ${esc(Store.meta.team)}<small>error / fallo del rival</small></button>
          <button class="ptthem" data-a="pt" data-w="them">+1 ${esc(s.opp)}<small>punto del rival</small></button>
        </div>
      </div>
    </div>
    ${logBar(s)}
  </div>`;
}

function initLd(s, st) {
  const last = [...s.events].reverse().find(e => e.k === 'set');
  App.ld = {
    forSet: st.set + 1,
    slots: last ? last.lineup.slice() : [null, null, null, null, null, null],
    libero: last ? last.libero || null : null,
    serve: last ? (last.serve === 'us' ? 'them' : 'us') : 'us',
    cur: last ? null : 0,
  };
}
function setSetup(s, st) {
  if (!App.ld || App.ld.forSet !== st.set + 1) initLd(s, st);
  const ld = App.ld;
  const used = new Set([...ld.slots, ld.libero].filter(Boolean));
  const slot = i => {
    const pid = i < 6 ? ld.slots[i] : ld.libero;
    const p = pid && Store.player(pid);
    return `<button class="tile slot ${ld.cur === i ? 'cur' : ''} ${pid ? 'full' : ''} ${i === 6 ? 'lib' : ''}" data-a="slot" data-i="${i}">
      <span class="ppos">${i < 6 ? 'P' + (i + 1) + (i === 0 ? ' · saque' : '') : 'Líbero'}</span>
      ${p ? `<span class="num">${esc(p.num)}</span><span class="nm">${esc(p.name)}</span>` : '<span class="nm">vacío</span>'}</button>`;
  };
  const avail = s.players.filter(id => !used.has(id));
  return `<div class="live" style="grid-template-rows:auto minmax(0,1fr)">
    <div class="lhead"><button data-a="home">◀</button>
      <div class="ttl">${esc(Store.meta.team)} vs ${esc(s.opp)} — Set ${st.set + 1}</div><span class="grow"></span>
      ${st.sets.length ? `<div class="setres">${st.sets.map(x => `<span class="${x.us > x.them ? 'w' : 'l'}">${x.us}-${x.them}</span>`).join('')}</div>` : ''}
      ${s.events.length ? '<button data-a="undo">↶ Deshacer</button>' : ''}
      ${st.sets.length ? '<button data-a="finish">🏁 Finalizar partido</button>' : ''}
    </div>
    <div class="setsetup">
      <div class="lleft">
        <div class="net">RED</div>
        <div class="court setcourt">${[3, 2, 1, 4, 5, 0].map(slot).join('')}</div>
        <div class="lrow">${slot(6)}<span class="hint" style="align-self:center">Líbero opcional</span></div>
      </div>
      <div>
        <h3>Alineación inicial: toca una posición y luego un jugador</h3>
        <div class="chips">${avail.map(id => `<button class="chip" data-a="pickLine" data-id="${id}"><b>${esc(pnum(id))}</b>${esc(Store.player(id).name)}</button>`).join('') || '<small>Todos asignados</small>'}</div>
        <h3>Saca primero</h3>
        <div class="seg">
          <button class="${ld.serve === 'us' ? 'on' : ''}" data-a="ldServe" data-w="us">${esc(Store.meta.team)}</button>
          <button class="${ld.serve === 'them' ? 'on' : ''}" data-a="ldServe" data-w="them">${esc(s.opp)}</button>
        </div>
        <p style="margin-top:24px"><button class="primary xl" data-a="startSet">Empezar set ${st.set + 1} ▶</button></p>
        <p class="hint">La rotación avanza sola cuando ganáis un punto en recepción. Si algo no cuadra, usa ⟳ Rotar o el menú ☰.</p>
      </div>
    </div>
  </div>`;
}

function liveTraining(s, st) {
  const skills = skillsOf(s);
  const drill = st.drill || 'General';
  const nAct = s.events.filter(e => e.k === 'act').length;
  const head = `<div class="lhead">
      <button data-a="home">◀</button>
      <div class="ttl">${esc(s.title)}</div>
      <button data-a="drill">🎯 Ejercicio: <b>${esc(drill)}</b></button>
      <button data-a="attEdit">✅ ${attendanceOf(s).length}</button>
      <span class="grow"></span><small>${nAct} acciones</small>
      <button data-a="undo">↶ Deshacer</button>
      <button data-a="liveStats">📊</button>
      <button data-a="finish">🏁 Terminar</button>
    </div>`;
  if (s.mode === 'focus') {
    // contadores del ejercicio actual por jugador
    const counts = {};
    for (const id of s.players) counts[id] = blank();
    for (const e of s.events) if (e.k === 'act' && (e.d || 'General') === drill && counts[e.p]) { counts[e.p][e.s][e.g]++; counts[e.p][e.s].n++; }
    return `<div class="live" style="grid-template-rows:auto minmax(0,1fr) auto">${head}
      <div class="focus" style="grid-template-columns:repeat(${s.players.length},minmax(0,1fr))">
        ${s.players.map(id => {
          const p = Store.player(id) || {};
          const tot = SKILLS.reduce((a, sk) => a + counts[id][sk.id].n, 0);
          return `<div class="fcol"><div class="fhead"><span class="num">#${esc(p.num)}</span>${esc(p.name)}<span class="grow"></span><small>${tot} en «${esc(drill)}»</small></div>
            ${actionGrid(skills, counts[id]).replace(/data-a="act"/g, `data-a="fact" data-p="${id}"`)}</div>`;
        }).join('')}
      </div>${logBar(s)}</div>`;
  }
  return `<div class="live" style="grid-template-rows:auto minmax(0,1fr) auto">${head}
    <div class="lbody">
      <div class="lleft">
        <div class="pgrid">${s.players.map(id => playerTile(id, '', '', null)).join('')}</div>
        <div class="ctl"><button class="${App.lock ? 'on' : ''}" data-a="lockToggle">📌 Fijar jugador</button>
          <small style="align-self:center">${App.lock ? 'El jugador queda seleccionado tras cada acción' : 'Toca jugador → valoración'}</small></div>
      </div>
      <div class="lright ${App.sel ? '' : 'nosel'}">${actionGrid(skills)}</div>
    </div>${logBar(s)}</div>`;
}

function closedView(s, st) {
  return `<header class="bar"><button data-a="home">◀</button><h1>${esc(s.title)}</h1></header>
  <main class="pad">
    <div class="card"><h2>${s.type === 'match' ? '🏆 Partido finalizado' : '🎯 Entreno terminado'}</h2>
      ${s.type === 'match' ? `<p style="font-size:2rem;font-weight:800">${esc(Store.meta.team)} ${st.setsUs} – ${st.setsThem} ${esc(s.opp)}</p>
        <div class="setres">${st.sets.map(x => `<span class="${x.us > x.them ? 'w' : 'l'}">${x.us}-${x.them}</span>`).join('')}</div>`
        : `<p>✅ ${attendanceOf(s).length} asistentes · ${s.events.filter(e => e.k === 'act').length} acciones registradas</p>`}
      <div class="mbtns" style="justify-content:flex-start">
        <button class="primary" data-a="statsS" data-id="${s.id}">📊 Ver estadísticas</button>
        ${s.type === 'training' ? '<button data-a="attEdit">✅ Asistencia</button>' : ''}
        <button data-a="reopen">↺ Reabrir</button>
      </div></div>
  </main>`;
}

/* =====================================================================
   ESTADÍSTICAS
   ===================================================================== */
function blank() { const o = {}; for (const s of SKILLS) o[s.id] = { '#': 0, '+': 0, '-': 0, '=': 0, n: 0 }; return o; }
const fPos = c => c && c.n ? (c['#'] + c['+']) / c.n : null;
const fPerf = c => c && c.n ? c['#'] / c.n : null;
const fEff = c => c && c.n ? (c['#'] - c['=']) / c.n : null;
// métrica clave de cada fundamento
const KEY = {
  S: { lbl: 'Eficacia', f: fEff, hi: .15, lo: -.05 },
  R: { lbl: 'Positiva', f: fPos, hi: .6, lo: .4 },
  A: { lbl: 'Eficacia', f: fEff, hi: .3, lo: .1 },
  B: { lbl: 'Puntos', f: c => c['#'], raw: true },
  D: { lbl: 'Positiva', f: fPos, hi: .5, lo: .3 },
  E: { lbl: 'Positiva', f: fPos, hi: .7, lo: .5 },
};
function keyMetricTxt(sid, c) {
  if (!c || !c.n) return '';
  const k = KEY[sid]; const v = k.f(c);
  return `${k.lbl} ${k.raw ? v : pctTxt(v)} · ${c.n}`;
}
function collect(sessions, f = {}) {
  const players = {}, team = blank();
  const pts = { us: { S: 0, A: 0, B: 0, OE: 0 }, them: { S: 0, R: 0, A: 0, B: 0, D: 0, E: 0, OP: 0 } };
  for (const s of sessions) {
    for (const e of s.events) {
      if (f.set && (s.type !== 'match' || e.set !== f.set)) continue;
      if (f.drill && (s.type !== 'training' || (e.d || 'General') !== f.drill)) continue;
      if (e.k === 'act') {
        const P = players[e.p] || (players[e.p] = blank());
        P[e.s][e.g]++; P[e.s].n++; team[e.s][e.g]++; team[e.s].n++;
        if (s.type === 'match') { const w = outcome(e.s, e.g); if (w) pts[w][e.s]++; }
      } else if (e.k === 'pt' && s.type === 'match') {
        if (e.w === 'us') pts.us.OE++; else pts.them.OP++;
      }
    }
  }
  return { players, team, pts };
}
// columnas de la tabla de jugadores: [cabecera, función, tipo]
const PC = (v, hi, lo) => ({ p: v, hi, lo });
const GROUPS = [
  { name: 'Saque', cols: [['Tot', c => c.S.n], ['Ace', c => c.S['#']], ['Err', c => c.S['=']], ['Efic', c => PC(fEff(c.S), .15, -.05)]] },
  { name: 'Recepción', cols: [['Tot', c => c.R.n], ['Perf', c => PC(fPerf(c.R), .35, .15)], ['Pos', c => PC(fPos(c.R), .6, .4)], ['Err', c => c.R['=']]] },
  { name: 'Ataque', cols: [['Tot', c => c.A.n], ['Pts', c => c.A['#']], ['Err', c => c.A['=']], ['%Pto', c => PC(fPerf(c.A), .45, .3)], ['Efic', c => PC(fEff(c.A), .3, .1)]] },
  { name: 'Bloqueo', cols: [['Pts', c => c.B['#']], ['Toq+', c => c.B['+']], ['Err', c => c.B['=']]] },
  { name: 'Defensa', cols: [['Tot', c => c.D.n], ['Pos', c => PC(fPos(c.D), .5, .3)], ['Err', c => c.D['=']]] },
  { name: 'Colocación', cols: [['Tot', c => c.E.n], ['Pos', c => PC(fPos(c.E), .7, .5)], ['Err', c => c.E['=']]] },
];
const totPts = c => c.S['#'] + c.A['#'] + c.B['#'];
const totErr = c => SKILLS.reduce((a, s) => a + c[s.id]['='], 0);
function cell(v, first) {
  const gs = first ? ' gs' : '';
  if (v && typeof v === 'object') {
    const cls = v.p == null ? 'z' : v.p >= v.hi ? 'hi' : v.p < v.lo ? 'lo' : '';
    return `<td class="${cls}${gs}">${pctTxt(v.p)}</td>`;
  }
  return `<td class="${v ? '' : 'z'}${gs}">${v}</td>`;
}
function cellTxt(v) { return v && typeof v === 'object' ? pctTxt(v.p) : v; }
function playerTable(data, only) {
  const ids = (only || Object.keys(data.players)).filter(id => data.players[id] || only).sort((a, b) => (+pnum(a) || 999) - (+pnum(b) || 999));
  if (!ids.length) return '<p class="empty">Sin acciones registradas con este filtro.</p>';
  const row = (c, label, cls, attrs) => `<tr class="${cls}" ${attrs}><td class="pl">${label}</td>
      <td class="gs">${totPts(c)}</td><td>${totErr(c)}</td>${cell(totPts(c) - totErr(c))}
      ${GROUPS.map(g => g.cols.map((col, i) => cell(col[1](c), i === 0)).join('')).join('')}</tr>`;
  return `<div class="tscroll"><table class="st">
    <tr><th class="pl" rowspan="2">Jugador</th><th class="grp" colspan="3">Total</th>${GROUPS.map(g => `<th class="grp" colspan="${g.cols.length}">${g.name}</th>`).join('')}</tr>
    <tr><th class="gs">Pts</th><th>Err</th><th>+/−</th>${GROUPS.map(g => g.cols.map((c, i) => `<th class="${i === 0 ? 'gs' : ''}">${c[0]}</th>`).join('')).join('')}</tr>
    ${ids.map(id => row(data.players[id] || blank(), esc(plabel(id)), 'pr', `data-a="pDetail" data-id="${id}"`)).join('')}
    ${only ? '' : row(data.team, 'EQUIPO', 'tot', '')}
  </table></div>
  <p class="hint">Toca un jugador para ver su detalle y evolución. Pos = (perfecta+buena)/total · Efic = (punto−error)/total.</p>`;
}
function teamCard(t) {
  const rows = SKILLS.filter(sk => t[sk.id].n).map(sk => {
    const c = t[sk.id], k = KEY[sk.id], v = k.f(c);
    return `<div class="dist"><div><b>${sk.name}</b> <small>${c.n}</small></div>
      <div class="sbar">${GR.map(g => c[g] ? `<i class="${GCLS[g]}" style="flex:${c[g]}" title="${sk.g[g]}">${c[g]}</i>` : '').join('')}</div>
      <div class="dm">${k.lbl} ${k.raw ? v : pctTxt(v)}</div></div>`;
  }).join('');
  return rows ? rows + `<div class="legend"><span><i class="g4"></i># perfecto / punto</span><span><i class="g3"></i>+ bueno</span><span><i class="g2"></i>− malo</span><span><i class="g1"></i>= error</span></div>`
    : '<p class="hint">Sin datos.</p>';
}
function hbars(items, color) {
  const max = Math.max(1, ...items.map(x => x[1]));
  return items.map(([l, v]) => `<div class="hb"><span>${l}</span><div class="t"><i style="width:${v * 100 / max}%;background:${color}"></i></div><b>${v}</b></div>`).join('');
}
function pointsCard(p) {
  const us = p.us, th = p.them;
  const tu = us.S + us.A + us.B + us.OE, tt = th.S + th.R + th.A + th.B + th.D + th.E + th.OP;
  return `<div class="cols2">
    <div><h3>Nuestros puntos (${tu})</h3>${hbars([['Ataque', us.A], ['Bloqueo', us.B], ['Saque (ace)', us.S], ['Error del rival', us.OE]], 'var(--us)')}</div>
    <div><h3>Puntos del rival (${tt})</h3>${hbars([['Error saque', th.S], ['Error recepción', th.R], ['Error ataque', th.A], ['Error bloqueo', th.B], ['Error defensa', th.D], ['Error colocación', th.E], ['Punto del rival', th.OP]], 'var(--them)')}</div>
  </div>`;
}
/* ---------- Asistencia a entrenos ---------- */
const shortDate = ts => new Date(ts).toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit' });
function attendanceData(sel) {
  const tr = sel.filter(s => s.type === 'training').sort((a, b) => a.date - b.date);
  const ids = activePlayers().map(p => p.id);
  tr.forEach(s => attendanceOf(s).forEach(id => { if (!ids.includes(id)) ids.push(id); }));
  const rows = ids.map(id => {
    const marks = tr.map(s => attendanceOf(s).includes(id));
    return { id, marks, n: marks.filter(Boolean).length };
  }).sort((a, b) => b.n - a.n || (+pnum(a.id) || 999) - (+pnum(b.id) || 999));
  return { tr, rows };
}
function attendanceCard(sel) {
  const { tr, rows } = attendanceData(sel);
  if (!tr.length) return '';
  const total = tr.length;
  const media = Math.round(rows.reduce((a, r) => a + r.n, 0) / total);
  return `<div class="card"><h2>✅ Asistencia a entrenos <small>${total} entreno${total > 1 ? 's' : ''} · media de ${media} jugadores</small></h2>
    <div class="tscroll"><table class="st">
      <tr><th class="pl">Jugador</th><th>Asistencias</th><th>Faltas</th><th style="min-width:150px">%</th>
        ${tr.map(s => `<th title="${esc(s.title)}">${shortDate(s.date)}</th>`).join('')}</tr>
      ${rows.map(r => {
        const p = r.n / total, cls = p >= .8 ? 'good' : p < .5 ? 'bad' : '';
        return `<tr class="pr" data-a="pDetail" data-id="${r.id}"><td class="pl">${esc(plabel(r.id))}</td>
          <td><b>${r.n}</b> / ${total}</td><td class="${total - r.n ? '' : 'z'}">${total - r.n}</td>
          <td><div class="abar ${cls}"><i style="width:${p * 100}%"></i><span>${pctTxt(p)}</span></div></td>
          ${r.marks.map(m => `<td class="${m ? 'ok' : 'no'}">${m ? '✓' : '✗'}</td>`).join('')}</tr>`;
      }).join('')}
    </table></div>
    <p class="hint">Recuento de los entrenos seleccionados a la izquierda: pulsa <b>Entrenos</b> para ver toda la temporada.</p></div>`;
}
function statsBody(sel, f) {
  App.statsCtx = { ids: sel.map(s => s.id), f: Object.assign({}, f) };
  const data = collect(sel, f);
  const matches = sel.filter(s => s.type === 'match');
  let html = `${attendanceCard(sel)}<div class="card"><h2>👥 Jugadores</h2>${playerTable(data)}</div>
    <div class="card"><h2>📈 Equipo por fundamento</h2>${teamCard(data.team)}</div>`;
  if (matches.length && !f.drill) {
    html += `<div class="card"><h2>🏆 Origen de los puntos</h2>${pointsCard(data.pts)}
      <h3>Resultados</h3>${matches.map(m => { const st = replay(m); return `<p><b>${esc(m.title)}</b> <small>${fmtDate(m.date)}</small> — ${st.setsUs}-${st.setsThem}
        <span class="setres" style="display:inline-flex">${st.sets.map(x => `<span class="${x.us > x.them ? 'w' : 'l'}">${x.us}-${x.them}</span>`).join('')}${st.inSet ? `<span>${st.us}-${st.them}…</span>` : ''}</span></p>`; }).join('')}
    </div>`;
  }
  return html;
}

Screens.stats = () => {
  const all = [...Store.meta.sessions].sort((a, b) => b.date - a.date);
  if (!App.statsSel) App.statsSel = all.length ? [all[0].id] : [];
  App.statsSel = App.statsSel.filter(id => all.some(m => m.id === id));
  const sel = App.statsSel.map(id => Store.get(id)).filter(Boolean).sort((a, b) => a.date - b.date);
  const f = App.statsF;
  const single = sel.length === 1 && sel[0].type === 'match' ? sel[0] : null;
  const drills = [...new Set(sel.filter(s => s.type === 'training').flatMap(s => s.events.filter(e => e.k === 'act').map(e => e.d || 'General')))];
  if (f.set && !single) f.set = null;
  if (f.drill && !drills.includes(f.drill)) f.drill = null;
  const nsets = single ? Math.max(0, ...single.events.filter(e => e.k === 'set').map(e => e.n)) : 0;
  return `
  <header class="bar"><button data-a="home">◀</button><h1>Estadísticas</h1><span class="grow"></span>
    <button data-a="csvAtt">⬇ CSV asistencia</button><button data-a="csvActs">⬇ CSV acciones</button><button data-a="csvSum">⬇ CSV resumen</button></header>
  <div class="stats">
    <aside class="sside">
      <div class="q"><button class="sm" data-a="sq" data-q="last">Última</button><button class="sm" data-a="sq" data-q="match">Partidos</button>
        <button class="sm" data-a="sq" data-q="training">Entrenos</button><button class="sm" data-a="sq" data-q="all">Todo</button><button class="sm" data-a="sq" data-q="none">Nada</button></div>
      ${all.map(m => `<button class="scheck ${App.statsSel.includes(m.id) ? 'on' : ''}" data-a="sTgl" data-id="${m.id}"><span class="box"></span>
        <span><b>${m.type === 'match' ? '🏆' : '🎯'} ${esc(m.title)}</b><small>${fmtDate(m.date)} · ${esc(m.result)}</small></span></button>`).join('') || '<p class="hint">No hay sesiones.</p>'}
    </aside>
    <section class="smain">
      ${single && nsets > 1 ? `<div class="fchips"><small>Set:</small><button class="chip ${!f.set ? 'on' : ''}" data-a="sf" data-k="set" data-v="">Todos</button>
        ${Array.from({ length: nsets }, (_, i) => `<button class="chip ${f.set === i + 1 ? 'on' : ''}" data-a="sf" data-k="set" data-v="${i + 1}">Set ${i + 1}</button>`).join('')}</div>` : ''}
      ${drills.length > 1 || (drills.length && sel.some(s => s.type === 'match')) ? `<div class="fchips"><small>Ejercicio:</small><button class="chip ${!f.drill ? 'on' : ''}" data-a="sf" data-k="drill" data-v="">Todos</button>
        ${drills.map(d => `<button class="chip ${f.drill === d ? 'on' : ''}" data-a="sf" data-k="drill" data-v="${esc(d)}">${esc(d)}</button>`).join('')}</div>` : ''}
      ${sel.length ? statsBody(sel, f) : '<p class="empty">Selecciona una o varias sesiones a la izquierda.</p>'}
    </section>
  </div>`;
};

function playerDetail(id) {
  const ctx = App.statsCtx; if (!ctx) return;
  const sel = ctx.ids.map(x => Store.get(x)).filter(Boolean).sort((a, b) => a.date - b.date);
  const c = collect(sel, ctx.f).players[id] || blank();
  const att = attendanceData(sel);
  const ar = att.rows.find(r => r.id === id);
  const attLine = att.tr.length ? `<p>✅ Asistencia a entrenos: <b>${ar ? ar.n : 0} de ${att.tr.length}</b> (${pctTxt((ar ? ar.n : 0) / att.tr.length)})
    ${ar && ar.n < att.tr.length ? `<br><small>Faltó: ${att.tr.filter((s, i) => !ar.marks[i]).map(s => shortDate(s.date)).join(', ')}</small>` : ''}</p>` : '';
  const mat = SKILLS.filter(sk => c[sk.id].n).map(sk => {
    const x = c[sk.id];
    return `<tr><td class="pl"><b>${sk.name}</b></td><td>${x.n}</td>${GR.map(g => `<td>${x[g]} <small>${pctTxt(x[g] / x.n)}</small></td>`).join('')}
      <td><b>${keyMetricTxt(sk.id, x).split(' · ')[0]}</b></td></tr>`;
  }).join('');
  const evo = evoTable(sel, id, ctx.f);
  modal(`<h2>${esc(plabel(id))} <small>${esc((Store.player(id) || {}).pos || '')}</small></h2>
    ${attLine}
    ${mat ? `<p>Puntos: <b>${totPts(c)}</b> · Errores: <b>${totErr(c)}</b> · Balance: <b>${totPts(c) - totErr(c)}</b></p>
    <div class="tscroll"><table class="st"><tr><th class="pl">Fundamento</th><th>Total</th>${GR.map(g => `<th>${g}</th>`).join('')}<th>Clave</th></tr>${mat}</table></div>`
      : '<p class="hint">Sin acciones registradas en la selección.</p>'}
    ${evo ? `<h3>Evolución por sesión</h3>${evo}` : '<p class="hint">Selecciona varias sesiones para ver su evolución.</p>'}
    <div class="mbtns"><button class="primary" data-a="mCancel">Cerrar</button></div>`, { wide: true });
}
// Tabla sesión a sesión con la métrica clave de cada fundamento ('' si hay menos de 2 sesiones con datos)
function evoTable(sel, id, f = {}) {
  const evo = sel.map(s => ({ s, c: collect([s], f).players[id] })).filter(x => x.c);
  if (evo.length < 2) return '';
  const used = SKILLS.filter(sk => evo.some(x => x.c[sk.id].n));
  const evoCell = (x, sid) => {
    const cc = x[sid]; if (!cc.n) return '<td class="z">–</td>';
    const k = KEY[sid], v = k.f(cc);
    if (k.raw) return `<td>${v} <small>/${cc.n}</small></td>`;
    const cls = v >= k.hi ? 'hi' : v < k.lo ? 'lo' : '';
    return `<td class="${cls}">${pctTxt(v)} <small>/${cc.n}</small></td>`;
  };
  return `<div class="tscroll"><table class="st">
    <tr><th class="pl">Sesión</th><th>Pts</th>${used.map(sk => `<th>${sk.name}<br><small>${KEY[sk.id].lbl}</small></th>`).join('')}</tr>
    ${evo.map(x => `<tr><td class="pl">${x.s.type === 'match' ? '🏆' : '🎯'} ${esc(x.s.title)} <small>${fmtDate(x.s.date)}</small></td><td>${totPts(x.c)}</td>${used.map(sk => evoCell(x.c, sk.id)).join('')}</tr>`).join('')}
  </table></div>`;
}

/* ---------- Estadísticas por jugador ---------- */
const PS_Q = [['all', 'Todo'], ['match', 'Partidos'], ['training', 'Entrenos'], ['last5', 'Últimas 5']];
function psSessions(q) {
  let all = [...Store.meta.sessions].sort((a, b) => a.date - b.date);
  if (q === 'match' || q === 'training') all = all.filter(m => m.type === q);
  if (q === 'last5') all = all.slice(-5);
  return all.map(m => Store.get(m.id)).filter(Boolean);
}
function playerCard(id, sel, data, att) {
  const c = data.players[id];
  const ar = att.rows.find(r => r.id === id);
  const p = Store.player(id) || {};
  const nses = sel.filter(s => s.events.some(e => e.k === 'act' && e.p === id)).length;
  const attTxt = att.tr.length ? (() => {
    const n = ar ? ar.n : 0, r = n / att.tr.length, cls = r >= .8 ? 'good' : r < .5 ? 'bad' : '';
    return `<div class="pcrow"><span>✅ Asistencia</span><div class="abar ${cls}"><i style="width:${r * 100}%"></i><span>${n} / ${att.tr.length} · ${pctTxt(r)}</span></div></div>`;
  })() : '';
  const evo = evoTable(sel, id);
  return `<div class="card pcard">
    <h2><span class="pnum">${esc(p.num ?? '?')}</span>${esc(p.name || 'Jugador')} <small>${esc(p.pos || '')}</small>
      <span class="grow"></span><button class="sm" data-a="psDetail" data-id="${id}">Ver detalle</button></h2>
    ${attTxt}
    ${c ? `<div class="kpis"><div><b>${nses}</b><small>sesiones con acciones</small></div><div><b>${totPts(c)}</b><small>puntos</small></div>
      <div><b>${totErr(c)}</b><small>errores</small></div><div><b>${totPts(c) - totErr(c)}</b><small>balance</small></div></div>
      ${teamCard(c)}
      ${evo ? `<details><summary>Evolución por sesión</summary>${evo}</details>` : ''}`
      : '<p class="hint">Sin acciones registradas en estas sesiones.</p>'}
  </div>`;
}
Screens.pstats = () => {
  const ps = App.ps || (App.ps = { sel: [], q: 'all' });
  const players = activePlayers();
  ps.sel = ps.sel.filter(id => Store.player(id));
  const sel = psSessions(ps.q);
  App.statsCtx = { ids: sel.map(s => s.id), f: {} };
  const data = collect(sel);
  const att = attendanceData(sel);
  const chosen = players.map(p => p.id).filter(id => ps.sel.includes(id));
  return `
  <header class="bar"><button data-a="home">◀</button><h1>Estadísticas por jugador</h1><span class="grow"></span>
    <small class="hint" style="margin:0">${esc(Store.meta.team)}</small></header>
  <div class="stats">
    <aside class="sside">
      <div class="q"><button class="sm" data-a="psAll">Todos</button><button class="sm" data-a="psNone">Ninguno</button></div>
      ${players.map(p => `<button class="scheck ${ps.sel.includes(p.id) ? 'on' : ''}" data-a="psTgl" data-id="${p.id}"><span class="box"></span>
        <span><b>#${esc(p.num)} ${esc(p.name)}</b><small>${esc(p.pos || '')}</small></span></button>`).join('') || '<p class="hint">No hay jugadores en la plantilla.</p>'}
    </aside>
    <section class="smain">
      <div class="fchips"><small>Sesiones:</small>${PS_Q.map(([k, l]) => `<button class="chip ${ps.q === k ? 'on' : ''}" data-a="psQ" data-q="${k}">${l}</button>`).join('')}
        <small>${sel.length} sesión${sel.length === 1 ? '' : 'es'}</small></div>
      ${!chosen.length ? '<p class="empty">Selecciona uno o varios jugadores a la izquierda para ver y comparar sus datos.</p>'
        : `${chosen.length > 1 ? `<div class="card"><h2>⚖️ Comparativa</h2>${playerTable(data, chosen)}</div>` : ''}
           <div class="pcards">${chosen.map(id => playerCard(id, sel, data, att)).join('')}</div>`}
    </section>
  </div>`;
};

/* ---------- Exportación ---------- */
function toCSV(rows) {
  return '﻿' + rows.map(r => r.map(v => {
    const s = String(v ?? '');
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(';')).join('\r\n');
}
const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_STANDALONE = navigator.standalone === true || (window.matchMedia && matchMedia('(display-mode: standalone)').matches);
function saveFile(name, text, mime) {
  if (window.AndroidBridge && AndroidBridge.saveFile) {
    const r = AndroidBridge.saveFile(name, text, mime);
    if (String(r).startsWith('ERROR')) toast(r, 'bad'); else toast('Guardado en ' + r, 'ok');
    return;
  }
  // iPad/iPhone: menú Compartir (Guardar en Archivos, Mail, WhatsApp, Excel...)
  if (IS_IOS && navigator.canShare) {
    const file = new File([text], name, { type: mime });
    if (navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: name }).catch(err => {
        if (err && err.name !== 'AbortError') toast('No se pudo compartir: ' + err.message, 'bad');
      });
      return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: mime }));
  a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
function stamp() { const d = new Date(); return d.toISOString().slice(0, 10) + '_' + String(d.getHours()).padStart(2, '0') + String(d.getMinutes()).padStart(2, '0'); }
function statsSessions() {
  return (App.statsSel || []).map(id => Store.get(id)).filter(Boolean).sort((a, b) => a.date - b.date);
}
function csvActions() {
  const rows = [['Fecha', 'Sesión', 'Tipo', 'Set', 'Marcador', 'Ejercicio', 'Dorsal', 'Jugador', 'Posición', 'Fundamento', 'Nota (4-1)', 'Valoración', 'Punto para']];
  const NOTE = { '#': 4, '+': 3, '-': 2, '=': 1 };
  for (const s of statsSessions()) {
    const st = newState();
    for (const e of s.events) {
      if (e.k === 'act' || e.k === 'pt') {
        const p = e.k === 'act' ? Store.player(e.p) || {} : {};
        const w = e.k === 'act' ? (s.type === 'match' ? outcome(e.s, e.g) : null) : e.w;
        rows.push([fmtDate(s.date), s.title, s.type === 'match' ? 'Partido' : 'Entreno', s.type === 'match' ? e.set : '',
          s.type === 'match' ? `${st.us}-${st.them}` : '', s.type === 'training' ? (e.d || 'General') : '',
          p.num ?? '', p.name ?? '', p.pos ?? '',
          e.k === 'act' ? SK[e.s].name : (e.w === 'us' ? 'Error rival' : 'Punto rival'), e.k === 'act' ? NOTE[e.g] : '',
          e.k === 'act' ? SK[e.s].g[e.g] : '', w === 'us' ? 'Nosotros' : w === 'them' ? 'Rival' : '']);
      }
      apply(st, e);
    }
  }
  if (rows.length === 1) return toast('No hay acciones en la selección', 'bad');
  saveFile(`voley_acciones_${stamp()}.csv`, toCSV(rows), 'text/csv');
}
function csvSummary() {
  const sel = statsSessions(); if (!sel.length) return toast('Selecciona alguna sesión', 'bad');
  const data = collect(sel, App.statsF);
  const head = ['Dorsal', 'Jugador', 'Pts', 'Err', '+/-'];
  GROUPS.forEach(g => g.cols.forEach(c => head.push(`${g.name} ${c[0]}`)));
  const rows = [head];
  const line = (c, num, name) => { const r = [num, name, totPts(c), totErr(c), totPts(c) - totErr(c)]; GROUPS.forEach(g => g.cols.forEach(col => r.push(cellTxt(col[1](c))))); return r; };
  Object.keys(data.players).sort((a, b) => (+pnum(a) || 999) - (+pnum(b) || 999))
    .forEach(id => { const p = Store.player(id) || {}; rows.push(line(data.players[id], p.num ?? '', p.name ?? '')); });
  rows.push(line(data.team, '', 'EQUIPO'));
  saveFile(`voley_resumen_${stamp()}.csv`, toCSV(rows), 'text/csv');
}
function csvAttendance() {
  const { tr, rows } = attendanceData(statsSessions());
  if (!tr.length) return toast('Selecciona algún entreno (botón «Entrenos»)', 'bad');
  const out = [['Dorsal', 'Jugador', 'Asistencias', 'Total entrenos', 'Faltas', '% asistencia', ...tr.map(s => `${fmtDate(s.date)} ${s.title}`)]];
  for (const r of rows) {
    const p = Store.player(r.id) || {};
    out.push([p.num ?? '', p.name ?? '', r.n, tr.length, tr.length - r.n, pctTxt(r.n / tr.length), ...r.marks.map(m => m ? 'Sí' : 'No')]);
  }
  saveFile(`voley_asistencia_${stamp()}.csv`, toCSV(out), 'text/csv');
}
// Copia de seguridad de TODOS los equipos (v2). Las copias antiguas (v1) traen un solo equipo.
function backup() {
  const back = Store.teams.cur;
  const teams = Store.teams.list.map(t => {
    Store.loadTeam(t.id);
    const m = Store.meta;
    return { name: m.team, players: m.players, sessions: m.sessions.map(x => Store.get(x.id)).filter(Boolean) };
  });
  Store.loadTeam(back);
  const data = { app: 'voleystats', v: 2, exported: Date.now(), teams };
  saveFile(`voleystats_copia_${stamp()}.json`, JSON.stringify(data), 'application/json');
}
function mergeTeam(t) {
  const m = Store.meta;
  if (t.name && (m.team === 'Mi equipo' || !m.team)) m.team = t.name;
  for (const p of t.players || []) { const i = m.players.findIndex(x => x.id === p.id); if (i >= 0) m.players[i] = p; else m.players.push(p); }
  Store.saveMeta();
  for (const s of t.sessions || []) Store.save(s);
}
function importData(text) {
  let d;
  try { d = JSON.parse(text); } catch (e) { return toast('El archivo no es válido', 'bad'); }
  if (!d || d.app !== 'voleystats') return toast('No es una copia de VoleyStats', 'bad');
  if (!Array.isArray(d.teams)) { // copia antigua de un solo equipo → al equipo activo
    mergeTeam({ name: d.team, players: d.players, sessions: d.sessions });
    toast(`Importado en ${Store.meta.team}: ${(d.players || []).length} jugadores, ${(d.sessions || []).length} sesiones`, 'ok');
    return render();
  }
  const back = Store.teams.cur;
  const norm = s => String(s || '').trim().toLowerCase();
  // un equipo vacío sin nombre propio (tablet recién instalada) se aprovecha para el primero que llegue
  let spare = !Store.meta.players.length && !Store.meta.sessions.length && Store.meta.team === 'Mi equipo' ? back : null;
  for (const t of d.teams) {
    // mismo nombre → se juntan; si no, equipo nuevo
    let tt = Store.teams.list.find(x => norm(x.name) === norm(t.name));
    if (!tt && spare) tt = Store.teams.list.find(x => x.id === spare);
    if (tt && tt.id === spare) spare = null;
    if (tt) Store.switchTeam(tt.id); else Store.addTeam(t.name || 'Equipo');
    mergeTeam(t);
  }
  Store.switchTeam(Store.teams.list.some(x => x.id === back) ? back : Store.teams.list[0].id);
  App.statsSel = null;
  toast(`Importado: ${d.teams.length} equipo${d.teams.length > 1 ? 's' : ''}`, 'ok');
  render();
}

/* ---------- Datos de ejemplo ---------- */
function loadDemo() {
  const names = [['1', 'Laura', 'Colocador'], ['4', 'Marta', 'Receptor'], ['7', 'Ane', 'Receptor'], ['9', 'Irene', 'Opuesto'],
    ['11', 'Nerea', 'Central'], ['14', 'Sara', 'Central'], ['5', 'Leire', 'Líbero'], ['3', 'Paula', 'Receptor'], ['12', 'Uxue', 'Central']];
  const ps = names.map(([num, name, pos]) => ({ id: uid(), num, name, pos, active: true }));
  Store.meta.players.push(...ps);
  Store.saveMeta();
  const rnd = a => a[Math.floor(Math.random() * a.length)];
  const wg = (w) => { const r = Math.random(); let acc = 0; for (let i = 0; i < 4; i++) { acc += w[i]; if (r < acc) return GR[i]; } return '-'; };
  // partido de ejemplo
  const s = { id: uid(), type: 'match', title: 'vs CV Ejemplo', opp: 'CV Ejemplo', date: Date.now() - 86400000 * 3,
    players: ps.map(p => p.id), skills: SKILLS.map(x => x.id), events: [] };
  const lineup = [ps[0].id, ps[1].id, ps[4].id, ps[3].id, ps[2].id, ps[5].id];
  let st;
  for (let set = 1; set <= 4; set++) {
    s.events.push({ k: 'set', n: set, lineup: set === 1 ? lineup : replay(s).lineup, libero: ps[6].id, serve: set % 2 ? 'us' : 'them', set: set - 1, ts: Date.now() });
    for (let guard = 0; guard < 200; guard++) {
      st = replay(s);
      const tgt = 25; if ((st.us >= tgt || st.them >= tgt) && Math.abs(st.us - st.them) >= 2) break;
      const ev = [];
      if (st.serve === 'us') ev.push({ k: 'act', p: st.lineup[0], s: 'S', g: wg([.08, .45, .35, .12]) });
      else ev.push({ k: 'act', p: rnd([st.lineup[1], st.lineup[4], st.libero]), s: 'R', g: wg([.3, .35, .27, .08]) });
      if (!ev.some(e => outcome(e.s, e.g))) {
        if (Math.random() < .7) ev.push({ k: 'act', p: rnd([st.lineup[1], st.lineup[3], st.lineup[4], st.lineup[2]]), s: 'A', g: set === 3 ? wg([.3, .25, .25, .2]) : wg([.45, .2, .2, .15]) });
        else if (Math.random() < .5) ev.push({ k: 'act', p: rnd([st.lineup[2], st.lineup[3]]), s: 'B', g: wg([.3, .4, .2, .1]) });
        else ev.push({ k: 'pt', w: Math.random() < .5 ? 'us' : 'them' });
      }
      for (const e of ev) { e.set = set; e.ts = Date.now(); s.events.push(e); if ((e.k === 'act' && outcome(e.s, e.g)) || e.k === 'pt') break; }
    }
    s.events.push({ k: 'endset', set, ts: Date.now() });
    st = replay(s); if (st.setsUs === 3 || st.setsThem === 3) break;
  }
  s.closed = true;
  Store.save(s);
  // entreno de ejemplo
  const t = { id: uid(), type: 'training', title: 'Entreno técnico', date: Date.now() - 86400000, mode: 'focus',
    players: [ps[1].id, ps[2].id], attend: ps.filter((p, i) => i !== 8).map(p => p.id), skills: ['R', 'A'], events: [] };
  // entrenos anteriores con lista de asistencia
  const rate = [.95, .9, .85, .95, .7, .9, .8, .6, .5];
  for (let k = 0; k < 7; k++) {
    const attend = ps.filter((p, i) => Math.random() < rate[i]).map(p => p.id);
    Store.save({ id: uid(), type: 'training', title: 'Entreno', date: Date.now() - 86400000 * (5 + k * 3.5), mode: 'full',
      players: attend.slice(), attend, skills: SKILLS.map(x => x.id), events: [], closed: true });
  }
  for (const d of ['Recepción', 'Ataque']) {
    t.events.push({ k: 'drill', name: d, ts: Date.now() });
    for (let i = 0; i < 40; i++) t.events.push({ k: 'act', p: rnd(t.players), s: d === 'Recepción' ? 'R' : 'A', g: wg([.3, .35, .25, .1]), d, ts: Date.now() });
  }
  t.closed = true;
  Store.save(t);
  toast('Datos de ejemplo cargados', 'ok');
  render();
}

/* =====================================================================
   ACCIONES (delegación de eventos)
   ===================================================================== */
const A = {
  go: d => go(d.to),
  home: () => go('home'),
  mOk: () => closeModal(true),
  mCancel: () => closeModal(),
  mText: () => { const v = $('#m-input').value.trim(); closeModal(v || null); },
  mSug: d => closeModal(d.v),

  // equipos
  teams() {
    const L = Store.teams.list;
    modal(`<h2>Equipos</h2>
      <p class="hint" style="margin-top:0">Cada equipo tiene su propia plantilla, sesiones y estadísticas.</p>
      <div class="tlist">${L.map(t => `<div class="trow ${t.id === Store.teams.cur ? 'on' : ''}">
        <button class="tname" data-a="teamSw" data-id="${t.id}">${t.id === Store.teams.cur ? '✔ ' : ''}${esc(t.name)}</button>
        ${t.id === Store.teams.cur ? `<button data-a="editTeam">✎ Renombrar</button>
        ${L.length > 1 ? `<button class="danger" data-a="delTeam" data-id="${t.id}">🗑</button>` : ''}` : ''}</div>`).join('')}</div>
      <div class="mbtns"><button data-a="mCancel">Cerrar</button><button class="primary" data-a="addTeam">＋ Nuevo equipo</button></div>`);
  },
  teamSw(d) {
    if (d.id !== Store.teams.cur) {
      Store.switchTeam(d.id);
      App.statsSel = null; App.statsF = { set: null, drill: null }; App.draft = null;
      toast('Equipo: ' + Store.meta.team, 'ok');
    }
    go('home');
  },
  async addTeam() {
    const v = await askText('Nombre del nuevo equipo', '', [], 'Ej.: Senior B masculino');
    if (!v) return A.teams();
    Store.addTeam(v);
    App.statsSel = null; App.statsF = { set: null, drill: null }; App.draft = null;
    toast('Equipo creado: ' + v + '. Añade sus jugadores en Plantilla.', 'ok');
    go('home');
  },
  async editTeam() {
    const v = await askText('Nombre del equipo', Store.meta.team);
    if (v) { Store.renameTeam(v); render(); }
  },
  async delTeam(d) {
    const n = Store.meta.sessions.length, p = Store.meta.players.length;
    if (!await ask('Borrar equipo', `¿Borrar <b>${esc(Store.meta.team)}</b> con sus ${p} jugadores y ${n} sesiones? No se puede deshacer (haz antes una copia de seguridad).`, 'Borrar equipo', true)) return A.teams();
    Store.deleteTeam(d.id);
    App.statsSel = null; App.draft = null;
    toast('Equipo borrado', 'ok');
    go('home');
  },
  demo: () => loadDemo(),
  backup: () => backup(),
  restore: () => { const i = $('#fileIn'); i.value = ''; i.click(); },

  // plantilla
  addPlayer: () => playerForm(),
  npSave: d => {
    const num = $('#np-num').value.trim(), name = $('#np-name').value.trim(), pos = $('#np-pos').value;
    if (!name && !num) return toast('Pon al menos dorsal o nombre', 'bad');
    if (num && activePlayers().some(p => String(p.num) === num)) return toast(`Ya existe el dorsal ${num}`, 'bad');
    Store.meta.players.push({ id: uid(), num, name: name || 'Jugador ' + num, pos, active: true });
    Store.saveMeta();
    if (d.more) { $('#np-num').value = ''; $('#np-name').value = ''; $('#np-num').focus(); toast('Añadido', 'ok'); render(); App.modal && document.body.appendChild(App.modal); }
    else { closeModal(); render(); }
  },
  async delPlayer(d) {
    const p = Store.player(d.id);
    if (await ask('Quitar jugador', `¿Quitar a <b>${esc(plabel(d.id))}</b> de la plantilla? Sus estadísticas pasadas se conservan.`, 'Quitar', true)) {
      p.active = false; Store.saveMeta(); render();
    }
  },

  // nuevas sesiones
  newMatch() {
    if (!activePlayers().length) { toast('Primero añade jugadores', 'bad'); return go('roster'); }
    App.draft = { opp: '', players: activePlayers().map(p => p.id), skills: SKILLS.map(s => s.id) };
    go('setupMatch');
  },
  newTraining() {
    if (!activePlayers().length) { toast('Primero añade jugadores', 'bad'); return go('roster'); }
    App.draft = { title: 'Entreno ' + fmtDate(Date.now()), mode: 'full', players: [], attend: activePlayers().map(p => p.id), skills: SKILLS.map(s => s.id), drill: '' };
    go('setupTraining');
  },
  drTgl: d => { syncDraft(); const l = App.draft.players; const i = l.indexOf(d.id); if (i >= 0) l.splice(i, 1); else l.push(d.id); render(); },
  drAll: () => { syncDraft(); App.draft.players = activePlayers().map(p => p.id); render(); },
  drNone: () => { syncDraft(); App.draft.players = []; render(); },
  drAtt: d => {
    syncDraft(); const d0 = App.draft, i = d0.attend.indexOf(d.id);
    if (i >= 0) { d0.attend.splice(i, 1); d0.players = d0.players.filter(x => x !== d.id); } else d0.attend.push(d.id);
    render();
  },
  drAttAll: () => { syncDraft(); App.draft.attend = activePlayers().map(p => p.id); render(); },
  drAttNone: () => { syncDraft(); App.draft.attend = []; App.draft.players = []; render(); },
  drSk: d => { syncDraft(); const l = App.draft.skills; const i = l.indexOf(d.id); if (i >= 0) { if (l.length > 1) l.splice(i, 1); } else l.push(d.id); render(); },
  drMode: d => {
    syncDraft(); App.draft.mode = d.m;
    if (d.m === 'focus' && App.draft.players.length > 3) App.draft.players = [];
    render();
  },
  drDrill: d => { syncDraft(); App.draft.drill = d.v; render(); },
  createMatch() {
    syncDraft(); const d = App.draft;
    if (d.players.length < 6) return toast('Necesitas al menos 6 convocados', 'bad');
    const opp = d.opp.trim() || 'Rival';
    const order = activePlayers().map(p => p.id).filter(id => d.players.includes(id));
    const s = { id: uid(), type: 'match', title: 'vs ' + opp, opp, date: Date.now(), players: order,
      skills: SKILLS.map(x => x.id).filter(id => d.skills.includes(id)), events: [] };
    Store.save(s); go('live', { id: s.id });
  },
  createTraining() {
    syncDraft(); const d = App.draft;
    if (!d.attend.length) return toast('Marca quién ha venido al entreno', 'bad');
    if (d.mode === 'focus' && (!d.players.length || d.players.length > 3)) return toast('En modo foco elige 1, 2 o 3 jugadores', 'bad');
    const roster = activePlayers().map(p => p.id);
    const attend = roster.filter(id => d.attend.includes(id));
    const order = d.mode === 'focus' ? roster.filter(id => d.players.includes(id)) : attend.slice();
    const s = { id: uid(), type: 'training', title: d.title.trim() || 'Entreno', date: Date.now(), mode: d.mode,
      players: order, attend, skills: SKILLS.map(x => x.id).filter(id => d.skills.includes(id)), events: [] };
    if (d.drill.trim()) s.events.push({ k: 'drill', name: d.drill.trim(), ts: Date.now() });
    Store.save(s); go('live', { id: s.id });
  },

  // sesiones
  openS: d => go('live', { id: d.id }),
  statsS: d => { App.statsSel = [d.id]; App.statsF = { set: null, drill: null }; go('stats'); },
  openStats: () => go('stats'),
  async delS(d) {
    const m = Store.meta.sessions.find(x => x.id === d.id);
    if (await ask('Borrar sesión', `¿Borrar <b>${esc(m.title)}</b> (${fmtDate(m.date)})? No se puede deshacer.`, 'Borrar', true)) {
      Store.remove(d.id); render();
    }
  },
  reopen() { const s = cur(); s.closed = false; Store.save(s); render(); },

  // asistencia de un entreno (también se puede corregir después)
  attEdit() {
    const s = cur(); const at = attendanceOf(s);
    const ids = activePlayers().map(p => p.id);
    at.forEach(id => { if (!ids.includes(id)) ids.push(id); });
    modal(`<h2>✅ Asistencia — ${esc(s.title)}</h2>
      <p class="hint">Han venido <b>${at.length}</b> de ${activePlayers().length}. Toca para marcar o desmarcar.</p>
      <div class="chips">${ids.map(id => `<button class="chip ${at.includes(id) ? 'on' : ''}" data-a="attTgl" data-id="${id}"><b>${esc(pnum(id))}</b>${esc((Store.player(id) || {}).name || '')}</button>`).join('')}</div>
      <div class="mbtns"><button class="primary" data-a="mCancel">Listo</button></div>`);
  },
  attTgl(d) {
    const s = cur();
    if (!s.attend) s.attend = attendanceOf(s).slice();
    const i = s.attend.indexOf(d.id);
    if (i >= 0) {
      s.attend.splice(i, 1);
      // en campo completo, deja de aparecer en pista si no tiene acciones
      if (s.mode !== 'focus' && !s.events.some(e => e.k === 'act' && e.p === d.id)) s.players = s.players.filter(x => x !== d.id);
    } else {
      s.attend.push(d.id);
      if (s.mode !== 'focus' && !s.players.includes(d.id)) s.players.push(d.id);
    }
    const order = activePlayers().map(p => p.id);
    const byRoster = (a, b) => (order.indexOf(a) + 1 || 999) - (order.indexOf(b) + 1 || 999);
    s.attend.sort(byRoster); s.players.sort(byRoster);
    Store.save(s); vibrate(8);
    A.attEdit(); render();
  },

  // directo: selección
  tile(d) {
    const s = cur(); const id = d.id;
    if (App.subMode) {
      const st = replay(s), sm = App.subMode;
      const onCourt = st.lineup.includes(id) || st.libero === id;
      if (!sm.out) { if (onCourt) sm.out = id; else toast('Primero el jugador que SALE (en pista)', 'bad'); }
      else if (id === sm.out) sm.out = null;
      else { record(s, { k: 'sub', out: sm.out, in: id }); App.subMode = null; App.sel = null; toast('Cambio registrado', 'ok'); }
      return render();
    }
    App.sel = App.sel === id ? null : id;
    vibrate(8);
    render();
  },
  act(d) {
    const s = cur();
    if (!App.sel) {
      toast('Toca primero un jugador', 'bad'); vibrate(80);
      const l = $('.lleft'); if (l) { l.classList.remove('shake'); void l.offsetWidth; l.classList.add('shake'); }
      return;
    }
    const pid = App.sel;
    const { before, st } = record(s, { k: 'act', p: pid, s: d.s, g: d.g });
    afterRecord(s, before, st, pid);
    toast(`✓ ${describe(s.events[s.events.length - 1])}`, 'ok');
  },
  fact(d) {
    const s = cur();
    record(s, { k: 'act', p: d.p, s: d.s, g: d.g });
    vibrate();
    toast(`✓ ${describe(s.events[s.events.length - 1])}`, 'ok');
    render();
  },
  pt(d) {
    const s = cur();
    const { before, st } = record(s, { k: 'pt', w: d.w });
    afterRecord(s, before, st, null);
  },
  undo() {
    const s = cur(); if (!s.events.length) return toast('Nada que deshacer');
    const e = s.events.pop(); Store.save(s);
    App.ld = null; App.sel = null; vibrate(30);
    toast('↶ Deshecho: ' + describe(e));
    render();
  },
  lockToggle: () => { App.lock = !App.lock; render(); },
  subToggle: () => { App.subMode = App.subMode ? null : { out: null }; App.sel = null; render(); },
  rot: d => { record(cur(), { k: 'rot', d: +d.d }); render(); },
  drill: async () => {
    const s = cur(); const st = replay(s);
    const v = await askText('Ejercicio actual', st.drill || '', DRILLS, 'Nombre del ejercicio');
    if (v && v !== st.drill) { record(s, { k: 'drill', name: v }); toast('Ejercicio: ' + v, 'ok'); }
    render();
  },
  liveStats() {
    const s = cur();
    modal(`<h2>📊 ${esc(s.title)}</h2>${statsBody([s], {})}<div class="mbtns"><button class="primary" data-a="mCancel">Cerrar</button></div>`, { wide: true });
  },
  matchMenu() {
    const s = cur(); const st = replay(s);
    modal(`<h2>Menú del partido</h2><div class="mgrid">
      <button data-a="endSet">🏁 Cerrar set ${st.set} (${st.us}-${st.them})</button>
      <button data-a="mSrv">🏐 Cambiar saque (ahora: ${st.serve === 'us' ? 'nosotros' : 'rival'})</button>
      <button data-a="mRot" data-d="1">⟳ Rotar adelante</button>
      <button data-a="mRot" data-d="-1">⟲ Rotar atrás</button>
      <button data-a="finish" class="danger">Finalizar partido</button>
      <button data-a="home">◀ Ir al inicio (se guarda)</button>
    </div><div class="mbtns"><button data-a="mCancel">Cerrar</button></div>`);
  },
  mSrv() { const s = cur(); const st = replay(s); record(s, { k: 'srv', w: st.serve === 'us' ? 'them' : 'us' }); closeModal(); render(); },
  mRot(d) { record(cur(), { k: 'rot', d: +d.d }); closeModal(); render(); },
  async endSet() {
    const s = cur(); closeModal();
    const st0 = replay(s);
    if (!st0.inSet) return;
    record(s, { k: 'endset' });
    const st = replay(s);
    App.ld = null; App.sel = null;
    render();
    if (st.setsUs === 3 || st.setsThem === 3) {
      if (await ask('Fin del partido', `Resultado ${st.setsUs}-${st.setsThem}. ¿Finalizar el partido?`, 'Finalizar')) { s.closed = true; Store.save(s); }
      render();
    }
  },
  async finish() {
    const s = cur(); closeModal();
    const st = replay(s);
    const msg = s.type === 'match'
      ? (st.inSet && st.us + st.them > 0 ? `El set ${st.set} está en curso (${st.us}-${st.them}); se cerrará con ese marcador.` : 'Se cerrará el partido.')
      : 'Podrás reabrirlo más tarde si hace falta.';
    if (!await ask(s.type === 'match' ? 'Finalizar partido' : 'Terminar entreno', msg, 'Finalizar')) return;
    if (s.type === 'match' && st.inSet && st.us + st.them > 0) record(s, { k: 'endset' });
    s.closed = true; Store.save(s);
    App.statsSel = [s.id]; App.statsF = { set: null, drill: null };
    go('stats');
  },

  // configuración de set
  slot(d) {
    const i = +d.i, ld = App.ld;
    const pid = i < 6 ? ld.slots[i] : ld.libero;
    if (ld.cur === i && pid) { if (i < 6) ld.slots[i] = null; else ld.libero = null; }
    ld.cur = i; render();
  },
  pickLine(d) {
    const ld = App.ld;
    let i = ld.cur;
    if (i == null) { i = ld.slots.findIndex(x => !x); if (i < 0) i = ld.libero ? null : 6; }
    if (i == null) return toast('Alineación completa: toca una posición para cambiarla');
    if (i < 6) ld.slots[i] = d.id; else ld.libero = d.id;
    const nx = ld.slots.findIndex(x => !x);
    ld.cur = nx >= 0 ? nx : (ld.libero ? null : 6);
    render();
  },
  ldServe: d => { App.ld.serve = d.w; render(); },
  startSet() {
    const s = cur(), st = replay(s), ld = App.ld;
    if (ld.slots.some(x => !x)) return toast('Faltan posiciones por completar', 'bad');
    record(s, { k: 'set', n: st.set + 1, lineup: ld.slots.slice(), libero: ld.libero, serve: ld.serve });
    App.ld = null;
    App.sel = ld.serve === 'us' ? ld.slots[0] : null;
    render();
  },

  // estadísticas
  sTgl: d => { const l = App.statsSel; const i = l.indexOf(d.id); if (i >= 0) l.splice(i, 1); else l.push(d.id); render(); },
  sq(d) {
    const all = [...Store.meta.sessions].sort((a, b) => b.date - a.date);
    App.statsSel = d.q === 'last' ? all.slice(0, 1).map(m => m.id)
      : d.q === 'all' ? all.map(m => m.id) : d.q === 'none' ? [] : all.filter(m => m.type === d.q).map(m => m.id);
    render();
  },
  sf: d => { App.statsF[d.k] = d.k === 'set' ? (d.v ? +d.v : null) : (d.v || null); render(); },
  pDetail: d => playerDetail(d.id),
  // estadísticas por jugador
  openPStats: () => go('pstats'),
  psTgl: d => { const l = App.ps.sel; const i = l.indexOf(d.id); if (i >= 0) l.splice(i, 1); else l.push(d.id); render(); },
  psAll: () => { App.ps.sel = activePlayers().map(p => p.id); render(); },
  psNone: () => { App.ps.sel = []; render(); },
  psQ: d => { App.ps.q = d.q; render(); },
  psDetail: d => playerDetail(d.id),
  csvActs: () => csvActions(),
  csvSum: () => csvSummary(),
  csvAtt: () => csvAttendance(),
};

function afterRecord(s, before, st, pid) {
  vibrate();
  App.sel = App.lock ? pid : null;
  const scored = (st.us + st.them) !== (before.us + before.them);
  if (s.type === 'match' && st.inSet && scored && st.serve === 'us' && !App.lock) App.sel = st.lineup[0]; // el sacador queda listo
  render();
}

const CH = {
  pNum: el => { const p = Store.player(el.dataset.id); p.num = el.value.trim(); Store.saveMeta(); },
  pName: el => { const p = Store.player(el.dataset.id); p.name = el.value.trim() || p.name; Store.saveMeta(); },
  pPos: el => { const p = Store.player(el.dataset.id); p.pos = el.value; Store.saveMeta(); },
};

document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]');
  if (!el) return;
  const fn = A[el.dataset.a];
  if (fn) fn(el.dataset, el, e);
});
document.addEventListener('change', e => {
  const el = e.target.closest('[data-ch]');
  if (el && CH[el.dataset.ch]) CH[el.dataset.ch](el);
});
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && App.modal) {
    const b = App.modal.querySelector('[data-a="mText"],[data-a="npSave"]:not([data-more])');
    if (b) { e.preventDefault(); b.click(); }
  }
});
$('#fileIn').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => importData(r.result);
  r.readAsText(f);
});

// Botón "atrás" de Android: devuelve true si la app lo ha gestionado
window.appBack = () => {
  if (App.modal) { closeModal(); return true; }
  if (App.subMode) { App.subMode = null; render(); return true; }
  if (App.screen !== 'home') { go('home'); return true; }
  return false;
};

Store.load();
render();

// App web: funcionamiento sin conexión y almacenamiento persistente
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* sin modo offline */ });
}
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* no soportado */ }
