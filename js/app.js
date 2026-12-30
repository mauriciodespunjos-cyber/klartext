// Klartext: app principal (rutas, lecciones, chat, modo llamada, ajustes).
import { TUTORS, GOALS, TYPE_LABEL, LEVELS, CURRICULUM, DAILY, INTERESTS, SCENARIOS } from './data.js';
import { S, save, resetState, replaceState, settings, saveSettings, today, yesterday, addDays, streakNow, todayCount, dailyTarget, prepKey, getPrep, putPrep, diag, logDiag } from './store.js';
import { streamText, askJSON, errorText, warmUp, nextReadyIn, llmStatus, resetLlmStatus, hasLlm, LLM_TYPES, newLlmProvider, testLlm } from './llm.js';
import { PROVIDER_TYPES, newProvider, providerStatus, resetProvider, testProvider, createSpeaker, sayText, prefetch, hasNaturalVoice, detectKeyType, findAzureRegion, probeUnknownKey } from './tts.js';
import { unlockAudio, applyVolume, stopSpeaking, isSpeaking, resumeAudio } from './audio.js';
import { listen, stopListening, sttSupported, isListening } from './stt.js';
import { APP_VERSION } from './version.js';
import { isNative, native, onNative, askMic } from './native.js';
import { packAll, unpack, applyAll, appLink, WEB_URL } from './transfer.js';
import { $, esc, toast, confirmDialog, ICON, avatar, wordify } from './ui.js';

let st = S; // referencia viva al estado (se reemplaza al borrar el progreso)
// Niveles disponibles: B1, B2 y C1. Quien venía de A1/A2 empieza en B1.
if (!CURRICULUM[st.level]) { st.level = 'B1'; save(); }
const tutor = () => TUTORS[st.tutor] || TUTORS.lena;
const app = $('#app');

// El primer toque en cualquier parte desbloquea el audio (requisito de los navegadores).
document.addEventListener('pointerdown', unlockAudio, { once: false, passive: true });

// Hablar con la voz del tutor (natural si hay proveedor, si no la del navegador).
let currentSpeaker = null;
function speak(text, force = false, hooks = {}) {
  if (!text || (!st.voice && !force)) return null;
  stopSpeech();
  const t = tutor();
  currentSpeaker = sayText(text, t, st.level, {
    onStart: () => { setSpeakingUI(true); hooks.onStart && hooks.onStart(); },
    onEnd: () => { setSpeakingUI(false); hooks.onEnd && hooks.onEnd(); },
  });
  return currentSpeaker;
}
function stopSpeech() { if (currentSpeaker) currentSpeaker.stop(); currentSpeaker = null; stopSpeaking(); setSpeakingUI(false); }
function setSpeakingUI(on) { document.querySelectorAll('.stage .av, .call .av').forEach(a => a.classList.toggle('speaking', on)); }

/* ============ ONBOARDING ============ */
let ob = { step: 0, goal: null, level: null, daily: 10, interests: [], tutor: 'lena' };
function renderOnboarding() {
  const s = ob.step, total = 6;
  const steps = `<div class="ob-steps">${Array.from({ length: total }, (_, i) => `<i class="${i <= s ? 'on' : ''}"></i>`).join('')}</div>`;
  let body = '', canNext = true, nextLabel = 'Continuar';
  if (s === 0) {
    body = `<div class="hero-word"><span>Sprich</span><span>Deutsch.</span></div>
      <p class="lead" style="font-size:19px">Aprende alemán hablando con un tutor IA: lecciones guiadas, role-plays, modo llamada y correcciones en cada frase.</p>
      <p class="muted small">Primero, unas preguntas para crear tu ruta de aprendizaje.</p>`;
    nextLabel = 'Empezar';
  } else if (s === 1) {
    body = `<h1>¿Para qué quieres el alemán?</h1><p class="lead">Tu ruta de lecciones se construye alrededor de esta meta.</p>
      <div class="choices">${Object.entries(GOALS).map(([k, g]) => `<button class="choice" data-goal="${k}" aria-pressed="${ob.goal === k}"><span class="em">${g.em}</span><span><b>${g.label}</b><span class="d">${g.d}</span></span></button>`).join('')}</div>`;
    canNext = !!ob.goal;
  } else if (s === 2) {
    body = `<h1>¿Cuál es tu nivel?</h1><p class="lead">El tutor adapta su alemán y la ayuda en español a tu nivel.</p>
      <div class="choices">${LEVELS.map(([k, n, d]) => `<button class="choice" data-level="${k}" aria-pressed="${ob.level === k}"><span class="em lvl-k">${k}</span><span><b>${n}</b><span class="d">${d}</span></span></button>`).join('')}</div>`;
    canNext = !!ob.level;
  } else if (s === 3) {
    body = `<h1>¿Cuánto tiempo al día?</h1><p class="lead">Marca tu meta diaria. Puedes cambiarla cuando quieras.</p>
      <div class="choices">${DAILY.map(([m, l, d]) => `<button class="choice" data-daily="${m}" aria-pressed="${ob.daily === m}"><span class="em">⏱️</span><span><b>${l}</b><span class="d">${d}</span></span></button>`).join('')}</div>`;
  } else if (s === 4) {
    body = `<h1>¿Qué te interesa?</h1><p class="lead">El tutor usará tus temas en las conversaciones. Elige los que quieras.</p>
      <div class="chips">${INTERESTS.map(i => `<button class="chip" data-int="${esc(i)}" aria-pressed="${ob.interests.includes(i)}">${esc(i)}</button>`).join('')}</div>`;
  } else if (s === 5) {
    body = `<h1>Elige tu tutor</h1><p class="lead">Cada tutor tiene su voz y su forma de enseñar.</p>
      <div class="choices">${Object.values(TUTORS).map(t => `<button class="choice" data-tutor="${t.id}" aria-pressed="${ob.tutor === t.id}">${avatar(t, 48)}<span><b>${t.name} <span class="muted small" style="font-weight:400">de ${t.city}</span></b><span class="d">${t.persona}</span></span></button>`).join('')}</div>`;
    nextLabel = 'Crear mi ruta';
  }
  app.innerHTML = `<main><div class="ob">${steps}${body}<div class="ob-foot">
    <button class="btn" id="obNext" ${canNext ? '' : 'disabled'}>${nextLabel}</button>
    ${s === 0 && isNative ? `<button class="btn ghost" id="obWeb" style="margin-top:8px">Traer mi progreso de la web</button><button class="btn ghost" id="obPaste" style="margin-top:8px">Pegar una copia de mi progreso</button>` : ''}${s > 0 ? `<button class="btn ghost" id="obBack" style="margin-top:8px">Atrás</button>` : ''}</div></div></main>`;
  app.querySelectorAll('[data-goal]').forEach(b => b.onclick = () => { ob.goal = b.dataset.goal; renderOnboarding(); });
  app.querySelectorAll('[data-level]').forEach(b => b.onclick = () => { ob.level = b.dataset.level; renderOnboarding(); });
  app.querySelectorAll('[data-daily]').forEach(b => b.onclick = () => { ob.daily = +b.dataset.daily; renderOnboarding(); });
  app.querySelectorAll('[data-int]').forEach(b => b.onclick = () => { const i = b.dataset.int; ob.interests = ob.interests.includes(i) ? ob.interests.filter(x => x !== i) : [...ob.interests, i]; b.setAttribute('aria-pressed', ob.interests.includes(i)); });
  app.querySelectorAll('[data-tutor]').forEach(b => b.onclick = () => { ob.tutor = b.dataset.tutor; renderOnboarding(); const prev = st.tutor; st.tutor = ob.tutor; speak('Hallo! Ich bin ' + TUTORS[ob.tutor].name + '.', true); st.tutor = prev; });
  const op = $('#obPaste'); if (op) op.onclick = pasteBackup;
  const ow = $('#obWeb'); if (ow) ow.onclick = () => native.browse(WEB_URL + '#exportar');
  $('#obNext').onclick = () => {
    if (s < 5) { ob.step++; renderOnboarding(); return; }
    Object.assign(st, { goal: ob.goal, level: ob.level, daily: ob.daily, interests: ob.interests, tutor: ob.tutor, onboarded: true }); save();
    tab = 'path'; render();
  };
  const bk = $('#obBack'); if (bk) bk.onclick = () => { ob.step--; renderOnboarding(); };
}

/* ============ SHELL ============ */
let tab = (() => { try { return localStorage.getItem('klartext.tab') || 'path'; } catch (e) { return 'path'; } })();
function render() {
  if (!st.onboarded) { renderOnboarding(); return; }
  const tabs = [['path', 'Ruta', ICON.path], ['practice', 'Práctica', ICON.chat], ['vocab', 'Vocabulario', ICON.book], ['me', 'Perfil', ICON.user]];
  app.innerHTML = `<main id="main"></main><nav class="tabs" aria-label="Secciones"><div class="tabs-in">${tabs.map(([k, l, i]) => `<button class="tab" data-tab="${k}" ${tab === k ? 'aria-current="page"' : ''}>${i}<span>${l}</span></button>`).join('')}</div></nav>`;
  app.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; try { localStorage.setItem('klartext.tab', tab); } catch (e) {} render(); });
  ({ path: renderPath, practice: renderPractice, vocab: renderVocab, me: renderMe })[tab]();
}
function keysBanner() {
  if (hasLlm()) return '';
  return `<div class="notice"><b>Falta conectar la IA.</b> Pega tus claves en Perfil › Voces y APIs para hablar con tu tutor. <button class="mini" id="goKeys" style="margin-top:6px">Ir a ajustes</button></div>`;
}
function bindKeysBanner() { const g = $('#goKeys'); if (g) g.onclick = openSettings; }

function lessonsFlat(level = st.level) {
  const out = [];
  (CURRICULUM[level] || CURRICULUM.B1).forEach(([ut, ls], ui) => ls.forEach(([t, ty], li) => out.push({ id: `${level}-${ui}-${li}`, title: t, type: ty, unit: ut, ui, li })));
  return out;
}
const TYPE_EM = { vocab: '📚', talk: '💬', role: '🎭', grammar: '🧩', free: '☕' };
function renderPath() {
  const g = GOALS[st.goal], all = lessonsFlat(), t = tutor(), units = CURRICULUM[st.level];
  const next = all.find(l => !st.done[l.id]);
  const doneN = all.filter(l => st.done[l.id]).length;
  const tc = todayCount(), tg = dailyTarget();
  const curWeek = next ? next.ui : units.length - 1;
  const lvlInfo = LEVELS.find(x => x[0] === st.level);
  $('#main').innerHTML = `
    <div class="top"><div><p class="eyebrow">Guten Tag</p><h1>Hallo!</h1></div>
      <div class="stat" title="Racha de días">🔥 ${streakNow()}</div></div>
    ${keysBanner()}
    ${installEvt ? installCard() : ''}
    <div class="seg" role="tablist" aria-label="Nivel">${LEVELS.map(([k, n]) => `<button role="tab" class="seg-b" data-lvl="${k}" aria-selected="${st.level === k}"><b>${k}</b><span>${n}</span></button>`).join('')}</div>
    ${next ? `<div class="next">${avatar(t, 60)}<div style="flex:1;min-width:0"><p>Semana ${next.ui + 1} · ${TYPE_LABEL[next.type]}</p><h2>${esc(next.title)}</h2><button class="btn" data-open="${next.id}">Empezar con ${t.name}</button></div></div>`
      : `<div class="next"><div><h2>¡Nivel ${st.level} completado!</h2><p>Terminaste las ${all.length} lecciones. Pasa al siguiente nivel o sigue en Práctica.</p></div></div>`}
    <div class="stats2">
      <div class="daily"><span>Hoy</span><div class="bar"><i style="width:${Math.min(100, tc / tg * 100)}%"></i></div><b>${Math.min(tc, tg)}/${tg}</b></div>
      <div class="daily"><span>${st.level}</span><div class="bar"><i style="width:${doneN / all.length * 100}%"></i></div><b>${doneN}/${all.length}</b></div>
    </div>
    <p class="muted small path-note">${esc(lvlInfo ? lvlInfo[2] : '')}. Ruta de ${units.length} semanas con ejemplos de ${g.em} ${esc(g.label)}. Puedes abrir cualquier lección.</p>
    ${units.map(([ut, ls], ui) => {
      const ud = ls.filter((_, li) => st.done[`${st.level}-${ui}-${li}`]).length;
      return `<details class="unit" ${ui === curWeek ? 'open' : ''}><summary class="unit-h"><span class="wk ${ud === ls.length ? 'full' : ''}">${ud === ls.length ? '✓' : ui + 1}</span><span class="unit-t"><small>Semana ${ui + 1} · ${ud}/${ls.length}</small><b>${esc(ut)}</b></span><span class="chev" aria-hidden="true">›</span></summary><div class="lessons">
      ${ls.map(([lt, ty], li) => {
        const id = `${st.level}-${ui}-${li}`, d = st.done[id], cur = next && next.id === id;
        return `<button class="lesson ${d ? 'done' : ''} ${cur ? 'cur' : ''}" data-open="${id}"><span class="dot">${d ? '✓' : TYPE_EM[ty]}</span><span class="lt"><b>${esc(lt)}</b><span class="ty">${TYPE_LABEL[ty]}${d ? ` · ${d.score}%` : ''}</span></span><span class="go">›</span></button>`;
      }).join('')}
    </div></details>`;
    }).join('')}`;
  bindKeysBanner(); bindInstall();
  $('#main').querySelectorAll('[data-lvl]').forEach(b => b.onclick = () => { if (st.level === b.dataset.lvl) return; st.level = b.dataset.lvl; save(); renderPath(); $('#main').scrollTop = 0; });
  $('#main').querySelectorAll('[data-open]').forEach(b => b.onclick = () => { const l = all.find(x => x.id === b.dataset.open); openLesson({ ...l, goalLabel: g.label }); });
  // Prepara en segundo plano la apertura de la siguiente lección, para que abrirla sea instantáneo.
  if (next && hasLlm() && !getPrep(prepKey(next))) setTimeout(() => loadOpening({ ...next }, null).catch(() => {}), 1500);
}

/* ============ LESSON INTRO ============ */
let lesson = null;
function screen(html) {
  closeScreen();
  const d = document.createElement('div'); d.className = 'screen'; d.id = 'screen';
  d.innerHTML = `<div class="screen-in">${html}</div>`;
  document.body.appendChild(d); return d;
}
function closeScreen() {
  const s = $('#screen'); if (s) s.remove();
  const p = $('.pop'); if (p) p.remove();
  document.querySelectorAll('.sheet-bg').forEach(x => x.remove());
  if (chat) { chat.closed = true; if (chat.abort) chat.abort.abort(); clearSession(); }
  if (call.active && isNative) native.endCall();
  call.active = false; clearInterval(call.watch); keepScreenOn(false);
  stopListening(); stopSpeech();
}

const S_OPENING = {
  type: 'object', additionalProperties: false, required: ['objective_es', 'scene_es', 'opening'],
  properties: {
    objective_es: { type: 'string' }, scene_es: { type: 'string' },
    opening: { type: 'object', additionalProperties: false, required: ['de', 'es', 'hint_de'], properties: { de: { type: 'string' }, es: { type: 'string' }, hint_de: { type: 'string' } } },
  },
};
const S_DETAILS = {
  type: 'object', additionalProperties: false, required: ['vocab', 'grammar_rule_es', 'grammar_examples'],
  properties: {
    vocab: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['de', 'es', 'ex_de', 'ex_es'], properties: { de: { type: 'string' }, es: { type: 'string' }, ex_de: { type: 'string' }, ex_es: { type: 'string' } } } },
    grammar_rule_es: { type: 'string' },
    grammar_examples: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['de', 'es'], properties: { de: { type: 'string' }, es: { type: 'string' } } } },
  },
};
function lessonContext(l) {
  const t = tutor();
  return `Alumno hispanohablante de nivel ${st.level} (MCER). Meta: ${GOALS[st.goal].label}. Intereses: ${st.interests.join(', ') || 'generales'}.
Lección: "${l.title}"${l.unit ? ` (semana ${l.ui + 1}: ${l.unit})` : ''}. Tipo: ${l.type} (${TYPE_LABEL[l.type]}).${l.topic ? ` Situación: ${l.topic}.` : ''}
Tutor: ${t.name}, de ${t.city}, personalidad: ${t.persona}.`;
}
// Parte rápida: objetivo y primer mensaje del tutor. Con esto ya se puede empezar a hablar.
async function loadOpening(l, signal) {
  const k = prepKey(l);
  const c = getPrep(k); if (c && c.opening) return c;
  const p = await askJSON({
    prompt: `${lessonContext(l)}
Prepara el arranque de la lección en JSON:
- objective_es: objetivo concreto en 1 frase, en español.
- scene_es: ${l.type === 'role' ? 'papel del tutor y situación, en 1 frase en español' : 'cadena vacía'}.
- opening.de: primer mensaje del tutor en alemán: saluda${l.type === 'role' ? ', entra en su papel' : ''} y hace UNA pregunta. Nivel ${st.level}, máximo 2 frases.
- opening.es: traducción al español. opening.hint_de: respuesta modelo corta del alumno.
Todo el alemán debe ser correcto y natural.`,
    schema: S_OPENING, maxTokens: 500, signal,
  });
  if (!p || !p.opening || !p.opening.de) throw { code: 'invalid_json' };
  putPrep(k, p);
  return getPrep(k);
}
// Parte lenta: vocabulario y gramática. Se carga detrás, sin bloquear.
async function loadDetails(l, signal) {
  const k = prepKey(l);
  const c = getPrep(k); if (c && c.vocab) return c;
  const n = l.id.startsWith('p-') ? 4 : 6;
  const p = await askJSON({
    prompt: `${lessonContext(l)}
Devuelve JSON con:
- vocab: ${n} palabras o expresiones clave (sustantivos con artículo), cada una con traducción, una frase de ejemplo corta de nivel ${st.level} y su traducción.
- grammar_rule_es: ${l.type === 'grammar' ? 'explicación clara y breve en español de la estructura de la lección (máx 60 palabras)' : 'cadena vacía'}.
- grammar_examples: ${l.type === 'grammar' ? '3 ejemplos' : 'lista vacía'}.
Todo el alemán debe ser correcto y natural.`,
    schema: S_DETAILS, maxTokens: 1200, signal,
  });
  putPrep(k, { vocab: p.vocab || [], grammar: p.grammar_rule_es ? { rule_es: p.grammar_rule_es, examples: p.grammar_examples || [] } : null });
  return getPrep(k);
}

function openLesson(l) {
  lesson = { ...l, prep: null };
  const t = tutor();
  screen(`<div class="s-head"><button class="icon-btn" id="xBack" aria-label="Cerrar">${ICON.x}</button><div class="t"><b>${esc(l.title)}</b><span>${TYPE_LABEL[l.type]} · ${t.name}</span></div></div>
    <div class="s-body" id="introBody"><div class="loading"><div class="spinner"></div>${t.name} está preparando tu lección…</div></div>
    <div class="s-foot" id="introFoot"></div>`);
  $('#xBack').onclick = () => { closeScreen(); render(); };
  if (!hasLlm()) {
    $('#introBody').innerHTML = `<div class="notice">Para hablar con ${t.name} necesitas al menos una clave de IA (por ejemplo, la de Google AI Studio).</div>`;
    $('#introFoot').innerHTML = `<button class="btn" id="goSet">Configurar claves</button>`;
    $('#goSet').onclick = () => { closeScreen(); openSettings(); };
    return;
  }
  prepLesson();
}
async function prepLesson() {
  const l = lesson, t0 = performance.now();
  try {
    lesson.prep = await loadOpening(l);
    logDiag({ what: 'Preparar lección', ms: Math.round(performance.now() - t0) });
    if (lesson !== l) return;
    renderIntro();
    prefetch([lesson.prep.opening.de], tutor());
    if (!lesson.prep.vocab) {
      loadDetails(l).then(p => { if (lesson === l) { lesson.prep = p; renderIntro(); prefetch((p.vocab || []).map(v => v.de), tutor()); } })
        .catch(() => { const v = $('#vocabBox'); if (v) v.innerHTML = '<p class="muted small">No se pudo cargar el vocabulario. Puedes empezar igual.</p>'; });
    } else prefetch((lesson.prep.vocab || []).map(v => v.de), tutor());
  } catch (e) {
    const body = $('#introBody'); if (!body) return;
    body.innerHTML = `<div class="notice">${esc(errorText(e))}</div>`;
    $('#introFoot').innerHTML = `<button class="btn" id="retry">Reintentar</button>`;
    $('#retry').onclick = () => { body.innerHTML = `<div class="loading"><div class="spinner"></div>Preparando…</div>`; $('#introFoot').innerHTML = ''; prepLesson(); };
  }
}
function saveWord(de, es, ex) {
  if (!de) return false;
  if (st.words.some(w => w.de.toLowerCase() === de.toLowerCase())) { toast('Ya está en tu vocabulario'); return false; }
  st.words.unshift({ de, es, ex: ex || '', box: 0, due: today(), added: today() }); save(); toast('Guardada en tu vocabulario'); return true;
}
function renderIntro() {
  const p = lesson.prep, t = tutor();
  const body = $('#introBody'); if (!body) return;
  const vocab = (p.vocab || []).map((v, i) => `<div class="vw"><button class="icon-btn" data-say="${esc(v.de)}" aria-label="Escuchar">${ICON.spk}</button>
      <div class="txt"><div class="de">${esc(v.de)}</div><div class="es">${esc(v.es)}</div>${v.ex_de ? `<div class="ex">${esc(v.ex_de)} <span class="muted">— ${esc(v.ex_es)}</span></div>` : ''}</div>
      <button class="icon-btn" data-save="${i}" aria-label="Guardar palabra">☆</button></div>`).join('');
  const gr = p.grammar ? `<div class="card"><h3>La regla</h3><p style="margin:0 0 8px">${esc(p.grammar.rule_es)}</p>${(p.grammar.examples || []).map(x => `<div class="ex-row"><b>${esc(x.de)}</b><div class="muted small">${esc(x.es)}</div></div>`).join('')}</div>` : '';
  body.innerHTML = `
    <div class="goal-box"><small>Objetivo</small><p>${esc(p.objective_es)}</p></div>
    ${p.scene_es ? `<div class="card"><h3>La situación</h3><p style="margin:0">${esc(p.scene_es)}</p></div>` : ''}
    ${gr}
    <div class="card" id="vocabBox"><h3>Palabras clave</h3>${p.vocab ? `<p class="muted small" style="margin:0 0 4px">Escúchalas y guarda las que quieras repasar.</p><div class="vocab">${vocab}</div>` : '<p class="muted small"><span class="spinner inline"></span> Cargando vocabulario… puedes empezar ya.</p>'}</div>
    <p class="muted small">Durante la conversación, toca cualquier palabra alemana para ver su traducción y guardarla.</p>`;
  $('#introFoot').innerHTML = `<div class="row2" style="margin:0"><button class="btn ghost" id="startCall">${ICON.phone} Modo llamada</button><button class="btn" id="startChat">Hablar con ${t.name}</button></div>`;
  body.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say, true));
  body.querySelectorAll('[data-save]').forEach(b => b.onclick = () => { const v = p.vocab[+b.dataset.save]; if (saveWord(v.de, v.es, v.ex_de)) b.textContent = '★'; });
  $('#startChat').onclick = () => startChat(false);
  $('#startCall').onclick = () => startChat(true);
}

/* ============ CHAT ============ */
let chat = null;
const target = () => ({ B1: 8, B2: 9, C1: 10 }[st.level] || 8);

function startChat(callMode, restored = null) {
  if (!restored) unlockAudio();
  const p = lesson.prep, t = tutor();
  closeScreen(); // cierra la pantalla anterior antes de crear la conversación nueva
  const newChat = restored || {
    turns: [{ role: 'user', content: '[Empieza la clase]' }, { role: 'assistant', content: p.opening.de }],
    items: [{ kind: 'tut', de: p.opening.de, es: p.opening.es, showTr: st.level === 'A1' }],
    hint: p.opening.hint_de, userN: 0, busy: false, done: false, started: Date.now(), feedback: [], lastTutor: p.opening.de,
  };
  chat = null;
  screen(`<div class="stage">${avatar(t, 60)}<div class="meta"><b>${t.name}</b><span>${esc(lesson.title)}</span><div class="prog"><i id="prog" style="width:0%"></i></div></div>
      <button class="icon-btn" id="callBtn" aria-label="Modo llamada">${ICON.phone}</button>
      <button class="icon-btn" id="xChat" aria-label="Salir">${ICON.x}</button></div>
    <div class="msgs" id="msgs" aria-live="polite"></div>
    <div id="hintBox"></div>
    <div class="tools"><button class="mini" id="hintBtn">💡 Pista</button><button class="mini" id="helpBtn">🆘 No sé qué decir</button><button class="mini" id="endBtn" style="margin-left:auto">Terminar</button></div>
    <div id="listenBox"></div>
    <div class="composer"><button class="mic" id="mic" aria-label="Responder con la voz">${ICON.mic}</button>
      <textarea id="inp" rows="1" placeholder="Auf Deutsch…" aria-label="Tu respuesta"></textarea>
      <button class="send" id="send" aria-label="Enviar" disabled>${ICON.send}</button></div>`);
  chat = newChat;
  $('#xChat').onclick = async () => {
    if (chat.userN === 0 || await confirmDialog({ title: '¿Salir de la lección?', text: 'Perderás esta conversación.', ok: 'Salir', cancel: 'Seguir', danger: true })) { closeScreen(); render(); }
  };
  const inp = $('#inp');
  inp.oninput = () => { $('#send').disabled = !inp.value.trim() || chat.busy; inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, 120) + 'px'; };
  inp.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!$('#send').disabled) sendText(inp.value); } };
  $('#send').onclick = () => sendText(inp.value);
  $('#hintBtn').onclick = () => {
    $('#hintBox').innerHTML = chat.hint ? `<div class="hint">Podrías decir: <b>${esc(chat.hint)}</b> <button class="mini" id="useHint">Usar</button></div>` : '';
    const u = $('#useHint'); if (u) u.onclick = () => { inp.value = chat.hint; inp.oninput(); inp.focus(); };
  };
  $('#helpBtn').onclick = askHelp;
  $('#endBtn').onclick = () => { if (chat.userN === 0) { toast('Responde al menos una vez para terminar la lección'); return; } finishLesson(); };
  $('#callBtn').onclick = () => openCall();
  $('#mic').onclick = micTap;
  drawChat(true);
  if (restored) showResume(restored.inCall);
  else if (callMode) openCall(true);
  else speak(p.opening.de);
}

/* ============ SEGUIR DONDE LO DEJASTE ============ */
// Android puede cerrar la app al pasar a otra. La lección en curso se guarda en el teléfono
// y, al volver, la conversación aparece tal como estaba.
const SESSION_KEY = 'klartext.session.v1';
function saveSession() {
  if (!chat || chat.closed || !lesson || !lesson.prep) return;
  try {
    const c = { ...chat, inCall: !!(call.active), items: chat.items.filter(i => i.kind !== 'err').map(({ node, dirty, ...rest }) => ({ ...rest, streaming: false })) };
    delete c.abort; delete c.closed; c.busy = false;
    localStorage.setItem(SESSION_KEY, JSON.stringify({ at: Date.now(), tab, lesson, chat: c }));
  } catch (e) {}
}
function clearSession() { try { localStorage.removeItem(SESSION_KEY); } catch (e) {} }
function restoreSession() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch (e) {}
  if (!s || !s.lesson || !s.chat || Date.now() - s.at > 6 * 3600e3) { clearSession(); return false; }
  // Quita una respuesta del alumno que quedó sin contestar, para poder repetirla.
  const items = s.chat.items.filter(i => i.kind !== 'me' || i.text).map(i => ({ ...i, fbPending: false, fbReq: false }));
  lesson = s.lesson; if (s.tab) tab = s.tab;
  startChat(false, { ...s.chat, items });
  return true;
}
function showResume(wasCall) {
  const box = $('#hintBox'); if (!box) return;
  box.innerHTML = `<div class="resume"><span>Seguimos donde lo dejaste.</span>${wasCall ? `<button class="mini yellow" id="resCall">${ICON.phone} Volver a la llamada</button>` : ''}<button class="mini" id="resX" aria-label="Cerrar aviso">${ICON.x}</button></div>`;
  const rc = $('#resCall'); if (rc) rc.onclick = () => { box.innerHTML = ''; unlockAudio(); openCall(); };
  $('#resX').onclick = () => { box.innerHTML = ''; };
  // Si el último mensaje fue tuyo y no llegó respuesta, se vuelve a pedir.
  const last = chat.turns[chat.turns.length - 1];
  if (last && last.role === 'user' && chat.userN > 0) callTutor();
}

// Dibuja solo lo nuevo o lo que cambió (cada item guarda su propio nodo).
function itemHTML(it, i) {
  if (it.kind === 'tut') return `<div class="m tut"><div class="de">${wordify(it.de || '')}${it.streaming ? '<span class="caret"></span>' : ''}</div>${it.showTr && it.es ? `<div class="tr">${esc(it.es)}</div>` : ''}
      ${it.streaming ? '' : `<div class="acts"><button class="mini" data-play="${i}">${ICON.spk} Escuchar</button>${it.es ? `<button class="mini" data-tr="${i}">${it.showTr ? 'Ocultar' : 'Traducir'}</button>` : ''}</div>`}</div>`;
  if (it.kind === 'me') {
    const f = it.fb; let fb = '';
    if (f) {
      const lab = { ok: '✓ Correcto', fix: 'Corrección', tip: 'Más natural' }[f.status] || 'Feedback';
      fb = `<div class="fb"><button class="fb-chip ${f.status}" data-fb="${i}">${lab}${f.status !== 'ok' ? ' ▾' : ''}</button>${it.openFb && f.status !== 'ok' ? `<div class="fb-body">${f.corrected ? `<div class="cor">${esc(f.corrected)}</div>` : ''}<div class="muted">${esc(f.note_es)}</div></div>` : ''}</div>`;
    } else if (it.fbPending) fb = `<div class="fb"><span class="fb-chip pending">Revisando…</span></div>`;
    return `<div class="m me">${esc(it.text)}</div>${fb}`;
  }
  if (it.kind === 'help') return `<div class="sys">🆘 Pediste ayuda</div>`;
  if (it.kind === 'err') return `<div class="notice">${esc(it.text)} <button class="mini" data-retry="1">Reintentar</button></div>`;
  return '';
}
function bindItem(node, it, i) {
  node.querySelectorAll('[data-play]').forEach(b => b.onclick = () => speak(it.de, true));
  node.querySelectorAll('[data-tr]').forEach(b => b.onclick = () => { it.showTr = !it.showTr; it.dirty = true; drawChat(); });
  node.querySelectorAll('[data-fb]').forEach(b => b.onclick = () => { it.openFb = !it.openFb; it.dirty = true; drawChat(); });
  node.querySelectorAll('.w').forEach(w => w.onclick = () => lookup(w.dataset.w, w.closest('.de').textContent));
  node.querySelectorAll('[data-retry]').forEach(b => b.onclick = () => { chat.items = chat.items.filter(x => x.kind !== 'err'); node.remove(); callTutor(); });
}
function drawChat(full = false) {
  const box = $('#msgs'); if (!box || !chat) return;
  if (full) { box.innerHTML = ''; chat.items.forEach(it => { it.node = null; }); }
  // quita nodos de items eliminados
  [...box.children].forEach(n => { if (n.classList.contains('typing')) n.remove(); else if (!chat.items.some(it => it.node === n)) n.remove(); });
  chat.items.forEach((it, i) => {
    if (it.node && !it.dirty) return;
    const wrap = document.createElement('div'); wrap.className = 'item';
    wrap.innerHTML = itemHTML(it, i);
    bindItem(wrap, it, i);
    if (it.node) it.node.replaceWith(wrap); else box.appendChild(wrap);
    it.node = wrap; it.dirty = false;
  });
  if (chat.busy && !chat.items.some(x => x.streaming)) { const d = document.createElement('div'); d.className = 'typing'; d.textContent = `${tutor().name} está pensando…`; box.appendChild(d); }
  const pr = $('#prog'); if (pr) pr.style.width = Math.min(100, chat.userN / target() * 100) + '%';
  box.scrollTop = box.scrollHeight;
  saveSession();
}
function rules() {
  const t = tutor(), p = lesson.prep, l = lesson;
  const lvl = { A1: 'frases muy cortas (3-8 palabras), presente, vocabulario básico', A2: 'frases simples y cortas, presente y Perfekt', B1: 'alemán natural y claro de nivel B1', B2: 'alemán natural y fluido de nivel B2, con expresiones idiomáticas', C1: 'alemán rico y preciso de nivel C1: registro adecuado, matices, expresiones idiomáticas y estructuras complejas' }[st.level] || 'alemán natural de nivel B1';
  return `Eres ${t.name}, tutor/a de alemán de ${t.city}. Personalidad: ${t.persona}. Das una clase de conversación a un hispanohablante de nivel ${st.level}.
Lección: "${l.title}" (${TYPE_LABEL[l.type]}). Objetivo: ${p.objective_es}
${p.scene_es ? `Role-play: ${p.scene_es}. Mantente en tu papel.` : ''}
${p.vocab ? `Vocabulario objetivo: ${p.vocab.map(v => v.de).join(', ')}.` : ''}
${p.grammar ? `Estructura objetivo: ${p.grammar.rule_es} Haz preguntas que obliguen al alumno a usarla.` : ''}
Intereses del alumno: ${st.interests.join(', ') || 'generales'}.
REGLAS:
- Responde SOLO en alemán, ${lvl}. Texto plano: sin Markdown, sin asteriscos, sin emojis.
- Usa el vocabulario objetivo con la declinación correcta según la frase (no lo copies en nominativo).
- No repitas una pregunta que ya hiciste: si el alumno ya respondió, avanza a otro aspecto del objetivo. Reacciona brevemente a lo que dijo el alumno y haz UNA pregunta que avance hacia el objetivo. Máximo 2-3 frases.
- Nunca escribas frases en nombre del alumno ni des por hecho algo que no dijo. Si su mensaje está vacío, es ruido o no tiene sentido, pídele con amabilidad que lo repita.
- Si el alumno se sale del tema, responde brevemente y vuelve a la lección.
- Si el alumno pide ayuda, dale en alemán sencillo un ejemplo de respuesta y repite tu pregunta.
- Cuando el alumno llegue a la intervención ${target()}, despídete y resume en una frase lo que practicó.
FORMATO EXACTO (sin nada más):
<tu respuesta en alemán>
§ES: <traducción al español de tu respuesta>
§HINT: <respuesta modelo corta que el alumno podría dar>
§FIN: <sí si te despediste y la lección terminó, si no: no>
§EVAL: <evalúa SOLO el idioma de la última frase del alumno, sin juzgar el contenido: ok si es correcta y natural; fix si tiene errores; tip si es correcta pero hay una forma más natural; ninguno si pidió ayuda>
§COR: <su frase completa corregida o mejorada, conservando lo que quiso decir; vacío si ok>
§NOTA: <explicación breve en español, máximo 20 palabras; si ok, un elogio corto>`;
}
const S_FEEDBACK = {
  type: 'object', additionalProperties: false, required: ['status', 'corrected', 'note_es'],
  properties: { status: { type: 'string', enum: ['ok', 'fix', 'tip'] }, corrected: { type: 'string' }, note_es: { type: 'string' } },
};
// La corrección va en una llamada aparte y en paralelo: no frena la respuesta del tutor.
function requestFeedback(item, prevTutor) {
  item.fbPending = true; item.fbReq = true; item.dirty = true;
  askJSON({
    prompt: `Alumno hispanohablante de nivel ${st.level} aprende alemán. El tutor dijo: "${prevTutor}". El alumno respondió: "${item.text}".
Evalúa SOLO el idioma de la frase del alumno (gramática, vocabulario, orden, mayúsculas, naturalidad). No juzgues el contenido ni si responde a la pregunta, y conserva siempre lo que quiso decir: nunca cambies su significado.
status "ok" si es correcta y natural; "fix" si tiene errores (gramática, vocabulario, orden, mayúsculas de sustantivos); "tip" si es correcta pero hay una forma más natural.
corrected: la frase completa corregida o mejorada ("" si ok). note_es: explicación breve en español (máx 20 palabras; si ok, un elogio corto).`,
    schema: S_FEEDBACK, maxTokens: 300, timeoutMs: 15000,
  }).then(f => {
    item.fb = f; item.fbPending = false; item.dirty = true;
    if (chat) { chat.feedback.push({ said: item.text, ...f }); drawChat(); }
  }).catch(() => { item.fbPending = false; item.dirty = true; if (chat) drawChat(); });
}
const plain = t => t.replace(/\*\*?|__|`|#+\s/g, '');
function parseTutor(text) {
  const i = text.indexOf('§');
  let de = plain(i >= 0 ? text.slice(0, i) : text).trim();
  // Si el modelo empezó por los campos (§...) o puso una etiqueta, se rescata el alemán en vez de dar error.
  if (!de) de = plain(text.replace(/§[A-Z]+:[^\n]*/g, '')).replace(/^(DE|Deutsch|Tutor)\s*:\s*/i, '').trim();
  const get = k => { const m = text.match(new RegExp('§' + k + ':\\s*([^\\n§]*)')); return m ? plain(m[1]).trim() : ''; };
  const ev = get('EVAL').toLowerCase().match(/^(ok|fix|tip)/);
  return { de, es: get('ES'), hint: get('HINT'), fin: /^s[ií]/i.test(get('FIN')), fb: ev ? { status: ev[1], corrected: ev[1] === 'ok' ? '' : get('COR'), note_es: get('NOTA') } : null };
}
function sendText(raw) {
  const text = (raw || '').trim();
  if (!text || !chat || chat.busy) return;
  const inp = $('#inp'); if (inp) { inp.value = ''; inp.oninput(); }
  $('#hintBox').innerHTML = '';
  stopSpeech();
  chat.userN++;
  chat.turns.push({ role: 'user', content: `${text}\n\n[Intervención ${chat.userN} de ${target()}]` });
  // La corrección llega dentro de la misma respuesta del tutor (una sola petición por turno: más rápido
  // y menos riesgo de agotar el cupo por minuto). Si no viene, se pide aparte.
  const item = { kind: 'me', text, fbPending: true, prevTutor: chat.lastTutor };
  chat.items.push(item);
  callTutor();
}
function askHelp() {
  if (!chat || chat.busy) return;
  stopSpeech();
  chat.turns.push({ role: 'user', content: '[El alumno pide ayuda: no sabe qué decir. No cuenta como intervención.]' });
  chat.items.push({ kind: 'help' });
  callTutor();
}
// Solo los últimos turnos viajan en cada llamada (la conversación no crece sin límite).
function trimmedTurns() {
  let t = chat.turns.slice(-8);
  while (t.length && t[0].role !== 'user') t = t.slice(1);
  return t;
}
async function callTutor(attempt = 0) {
  if (!chat) return;
  const myChat = chat;
  chat.busy = true; chat.abort = new AbortController();
  const item = { kind: 'tut', de: '', es: '', streaming: true, showTr: st.level === 'A1' };
  let added = false;
  drawChat(); const sb = $('#send'); if (sb) sb.disabled = true;
  setCallStatus('thinking');
  const t0 = performance.now(); let tFirst = 0, tAudio = 0;
  const entry = { what: 'Turno', primeraPalabra: null, vozSonando: null, total: null };
  const speaker = st.voice ? createSpeaker({
    tutor: tutor(), level: st.level,
    onStart: () => { tAudio = performance.now() - t0; entry.vozSonando = Math.round(tAudio); setSpeakingUI(true); setCallStatus('speaking'); },
    onEnd: () => { setSpeakingUI(false); afterTutorSpoke(myChat); },
  }) : null;
  currentSpeaker = speaker;
  try {
    const full = await streamText({
      system: rules(), messages: trimmedTurns(), maxTokens: 500, signal: chat.abort.signal,
      onText: (snap) => {
        if (myChat.closed) return;
        if (!tFirst) tFirst = performance.now() - t0;
        const de = parseTutor(snap).de;
        if (!added) { myChat.items.push(item); added = true; }
        item.de = de; item.dirty = true; drawChat();
        if (speaker) speaker.feed(de);
        setCallText(de);
      },
    });
    if (myChat.closed) return;
    const r = parseTutor(full);
    if (!r.de) throw { code: 'invalid_json' };
    if (!added) { myChat.items.push(item); added = true; }
    Object.assign(item, { de: r.de, es: r.es, streaming: false, dirty: true });
    myChat.turns.push({ role: 'assistant', content: r.de });
    const me = [...myChat.items].reverse().find(i => i.kind === 'me');
    if (me && me.fbPending && !me.fb) {
      if (r.fb) { me.fb = r.fb; me.fbPending = false; me.dirty = true; myChat.feedback.push({ said: me.text, ...r.fb }); }
      else requestFeedback(me, me.prevTutor);
    }
    myChat.lastTutor = r.de;
    myChat.hint = r.hint || '';
    myChat.busy = false; drawChat();
    if (speaker) speaker.finish(r.de); else afterTutorSpoke(myChat);
    entry.primeraPalabra = Math.round(tFirst); entry.total = Math.round(performance.now() - t0); if (tAudio) entry.vozSonando = Math.round(tAudio);
    logDiag(entry);
    if (r.fin || myChat.userN >= target() + 2) { myChat.done = true; showFinishBtn(); }
  } catch (e) {
    if (speaker) speaker.stop();
    if (myChat.closed) return;
    myChat.busy = false;
    if (added) myChat.items.splice(myChat.items.indexOf(item), 1);
    // Deshacer en la llamada: se canceló a propósito, no es un error.
    if (myChat.undone) { myChat.undone = false; drawChat(true); return; }
    // Respuesta incompleta o vacía: se repite sola una vez antes de mostrar el aviso.
    if (attempt === 0 && e && e.code !== 'no_key' && e.code !== 'aborted') {
      drawChat(true);
      // Cupo por minuto agotado: se espera a que el servicio vuelva (unos segundos) y se repite solo.
      const wait = e.code === 'all_keys_exhausted' ? nextReadyIn() : 0;
      if (e.code === 'all_keys_exhausted' && wait == null) { /* nada vuelve pronto: se muestra el aviso */ }
      else { myChat.busy = true; setCallStatus('thinking'); await new Promise(r => setTimeout(r, (wait || 0) + 300)); myChat.busy = false; if (myChat.closed) return; return callTutor(1); }
    }
    const me = [...myChat.items].reverse().find(i => i.kind === 'me');
    if (me && me.fbPending && !me.fb && !me.fbReq) requestFeedback(me, me.prevTutor);
    myChat.items.push({ kind: 'err', text: errorText(e) });
    drawChat();
    setCallStatus('error', errorText(e));
    const u = $('#callUndo');
    if (u && call.active) { u.innerHTML = `<button class="mini" id="callRetry">Reintentar</button>`; $('#callRetry').onclick = () => { u.innerHTML = ''; myChat.items = myChat.items.filter(x => x.kind !== 'err'); drawChat(true); callTutor(); }; }
  }
  const inp = $('#inp'); if (inp) inp.oninput();
}
function showFinishBtn() {
  const tools = $('.tools'); if (!tools || $('#finBtn')) return;
  tools.insertAdjacentHTML('afterend', `<div class="fin-row"><button class="btn yellow" id="finBtn">Ver resultados</button></div>`);
  $('#finBtn').onclick = finishLesson;
  if (call.active) { const cf = $('#callFin'); if (cf) cf.hidden = false; }
}

/* ============ MICRÓFONO (modo chat) ============ */
function micTap() {
  if (!sttSupported) { toast('Este navegador no reconoce voz. Usa el dictado del teclado (🎤 de Gboard).'); return; }
  if (isListening()) { stopListening(); return; }
  stopSpeech();
  const mic = $('#mic'), inp = $('#inp');
  const base = inp.value.trim() ? inp.value.trim() + ' ' : '';
  const box = $('#listenBox');
  listen({
    lastTutor: chat && chat.lastTutor,
    onStart: () => { mic.classList.add('rec'); box.innerHTML = `<div class="listen"><i class="dotrec"></i><span id="lsTxt">Escuchando… habla en alemán</span><button class="mini" id="stopRec">Parar</button></div>`; $('#stopRec').onclick = () => stopListening(); },
    onInterim: (t) => { const s = $('#lsTxt'); if (s) s.textContent = t; },
    onFinal: (t) => { inp.value = (base + t).trim(); inp.oninput(); inp.focus(); toast('Revisa el texto y pulsa enviar'); },
    onReject: (why) => toast(why === 'vacío' ? 'No te he oído. Prueba otra vez.' : `Descartado: ${why}. Prueba otra vez.`),
    onError: (c) => {
      if (c === 'not-allowed' || c === 'service-not-allowed') toast('Permite el micrófono para Klartext en los ajustes del navegador.', 4000);
      else if (c === 'no-speech') toast('No te he oído. Pulsa el micrófono y habla cerca del teléfono.');
      else if (c === 'network') toast('El reconocimiento de voz necesita conexión a internet.');
    },
    onEnd: () => { mic.classList.remove('rec'); box.innerHTML = ''; },
  });
}

/* ============ MODO LLAMADA ============ */
// Bucle manos libres: habla el tutor → se abre el micrófono → silencio → se envía → responde el tutor.
const call = { active: false, paused: false, status: 'idle', rejects: 0, undoTimer: null };
function openCall(fromStart = false) {
  if (!chat) return;
  if ($('#call')) { restoreCall(); return; }
  if (!sttSupported) { toast('El modo llamada necesita reconocimiento de voz (Chrome en Android).', 4000); return; }
  unlockAudio();
  const micReady = primeMic();
  keepScreenOn(true);
  call.active = true; call.paused = false; call.rejects = 0; call.noSpeech = 0; call.sending = false;
  const t = tutor();
  const el = document.createElement('div');
  el.className = 'call'; el.id = 'call';
  el.innerHTML = `<div class="call-top"><span class="muted small">${esc(lesson.title)}</span></div>
    <div class="call-mid">${avatar(t, 150)}<h2>${t.name}</h2><p id="callStatus" class="call-status">Conectando…</p>
      <p id="callText" class="call-text"></p><div id="callUndo"></div></div>
    <div class="call-vol"><span aria-hidden="true">🔈</span><input type="range" id="callVol" min="0.2" max="1.5" step="0.05" value="${settings.volume}" aria-label="Volumen del tutor"><span aria-hidden="true">🔊</span></div>
    <div class="call-btns">
      <button class="cbtn" id="cRepeat" aria-label="Repetir">${ICON.repeat}<span>Repetir</span></button>
      <button class="cbtn" id="cSlow" aria-label="Más despacio" aria-pressed="${settings.rate < 1}">${ICON.slow}<span>Despacio</span></button>
      <button class="cbtn" id="cPause" aria-label="Pausa">${ICON.pause}<span>Pausa</span></button>
      <button class="cbtn" id="cHelp" aria-label="Ayuda">🆘<span>Ayuda</span></button>
      <button class="cbtn" id="cChat" aria-label="Ver el chat">${ICON.chat}<span>Chat</span></button>
    </div>
    <button class="btn yellow" id="callFin" hidden style="margin:0 0 10px">Ver resultados</button>
    <button class="hang" id="cHang" aria-label="Colgar">${ICON.phone}</button>`;
  $('#screen').appendChild(el);
  $('#callVol').oninput = e => { settings.volume = +e.target.value; applyVolume(); saveSettings(); };
  $('#cRepeat').onclick = () => { stopListening(); if (chat.lastTutor) { setCallStatus('speaking'); speak(chat.lastTutor, true, { onEnd: () => afterTutorSpoke(chat) }); } };
  $('#cSlow').onclick = e => { settings.rate = settings.rate < 1 ? 1 : 0.8; saveSettings(); e.currentTarget.setAttribute('aria-pressed', settings.rate < 1); toast(settings.rate < 1 ? 'Voz más despacio' : 'Velocidad normal'); };
  $('#cPause').onclick = togglePause;
  $('#cHelp').onclick = () => { stopListening(); askHelp(); };
  $('#callFin').onclick = finishLesson;
  $('#callFin').hidden = !chat.done;
  $('#cHang').onclick = closeCall;
  $('#cChat').onclick = minimizeCall;
  if (fromStart) {
    setCallText(chat.lastTutor);
    setCallStatus('speaking');
    speak(chat.lastTutor, true, { onEnd: () => micReady.then(() => afterTutorSpoke(chat)) });
  } else if (chat.busy) setCallStatus('thinking');
  else {
    // Si el tutor estaba hablando fuera de la llamada, se corta y se abre el micrófono.
    if (isSpeaking()) stopSpeech();
    setCallText(chat.lastTutor);
    // Espera a soltar el micrófono de la prueba de permiso: si no, Android da "micrófono ocupado".
    micReady.then(() => setTimeout(startCallListening, 250));
  }
  micReady.then(startWatchdog);
}
// Pantalla encendida durante la llamada (Wake Lock): con la pantalla bloqueada, Android no deja
// que una app web use el micrófono, así que se evita que se apague sola.
let wakeLock = null;
async function keepScreenOn(on) {
  if (isNative) return; // la app Android sigue escuchando con la pantalla bloqueada
  try {
    if (!on) { if (wakeLock) await wakeLock.release(); wakeLock = null; return; }
    if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
  } catch (e) { wakeLock = null; }
}
// Pide el permiso del micrófono con el toque del usuario (en Android, el primer permiso necesita un toque)
// y lo suelta enseguida, para que el audio siga sonando como multimedia y no como llamada.
async function primeMic() {
  if (isNative) {
    if (await askMic()) { if (call.active) native.startCall(`En clase con ${tutor().name}`); }
    else setCallStatus('error', 'Klartext no tiene permiso para el micrófono. Actívalo en Ajustes del teléfono › Aplicaciones › Klartext › Permisos.');
    return;
  }
  if (call.micOk || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  if (navigator.permissions) { try { const q = await navigator.permissions.query({ name: 'microphone' }); if (q.state === 'granted') { call.micOk = true; return; } } catch (e) {} }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach(t => t.stop());
    call.micOk = true;
  } catch (e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) setCallStatus('error', 'Klartext no tiene permiso para el micrófono. Toca el candado junto a la dirección › Permisos › Micrófono › Permitir.');
  }
}
// Vigilante: si la llamada queda quieta (ni hablando, ni pensando, ni escuchando), vuelve a abrir el micrófono.
function startWatchdog() {
  clearInterval(call.watch);
  let idle = 0;
  call.watch = setInterval(() => {
    if (!call.active) { clearInterval(call.watch); return; }
    const el = $('#call');
    const quiet = !call.paused && !call.sending && chat && !chat.busy && !isSpeaking() && !isListening() && document.visibilityState === 'visible';
    const st8 = $('#callStatus') && $('#callStatus').dataset.s;
    idle = quiet && st8 !== 'error' && el ? idle + 1 : 0;
    if (idle >= 2) { idle = 0; startCallListening(); }
  }, 1500);
}
function closeCall() {
  if (isNative) native.endCall();
  keepScreenOn(false);
  call.active = false; clearTimeout(call.undoTimer); clearInterval(call.watch); call.sending = false;
  stopListening();
  const el = $('#call'); if (el) el.remove();
  const pill = $('#callPill'); if (pill) pill.remove();
}
// Ver el chat sin colgar: la llamada sigue y una barra arriba permite volver.
// En el chat se puede tocar cualquier palabra del tutor para ver qué significa.
function minimizeCall() {
  const el = $('#call'); if (!el) return;
  el.hidden = true;
  let pill = $('#callPill');
  if (!pill) {
    pill = document.createElement('button');
    pill.id = 'callPill'; pill.className = 'call-pill';
    pill.innerHTML = `<span class="live" aria-hidden="true"></span><span>En llamada con ${esc(tutor().name)} · toca una palabra para ver su significado</span><b>Volver</b>`;
    pill.onclick = restoreCall;
    $('#screen .screen-in').prepend(pill);
  }
  drawChat();
  const box = $('#msgs'); if (box) box.scrollTop = box.scrollHeight;
}
function restoreCall() {
  const el = $('#call'); if (el) el.hidden = false;
  const pill = $('#callPill'); if (pill) pill.remove();
}
function togglePause() {
  call.paused = !call.paused;
  const b = $('#cPause');
  if (b) b.innerHTML = call.paused ? `${ICON.play}<span>Seguir</span>` : `${ICON.pause}<span>Pausa</span>`;
  if (call.paused) { stopListening(); stopSpeech(); setCallStatus('paused'); }
  else startCallListening();
}
function pauseCall(text) {
  call.paused = true; call.rejects = 0;
  stopListening();
  const b = $('#cPause'); if (b) b.innerHTML = `${ICON.play}<span>Seguir</span>`;
  setCallStatus('paused'); setCallText(text || '');
}
// Quita tu última frase y la respuesta en curso, y vuelve a escuchar.
function undoLast() {
  if (!chat) return;
  stopSpeech();
  if (chat.busy && chat.abort) { chat.undone = true; chat.abort.abort(); }
  const k = chat.items.map(i => i.kind).lastIndexOf('me');
  if (k < 0) return;
  const removed = chat.items.splice(k);
  if (removed.some(i => i.kind === 'tut') && chat.turns[chat.turns.length - 1]?.role === 'assistant') chat.turns.pop();
  if (chat.turns[chat.turns.length - 1]?.role === 'user') chat.turns.pop();
  chat.userN = Math.max(0, chat.userN - 1);
  const lt = [...chat.items].reverse().find(i => i.kind === 'tut'); if (lt) chat.lastTutor = lt.de;
  drawChat(true); setCallText(''); call.sending = false;
  setTimeout(startCallListening, 300);
}
function setCallStatus(s, extra) {
  call.status = s;
  const el = $('#callStatus'); if (!el) return;
  const was = el.textContent;
  el.textContent = { thinking: `${tutor().name} está pensando…`, speaking: `${tutor().name} está hablando`, listening: 'Te escucho… habla en alemán', paused: 'En pausa. Toca Seguir cuando quieras.', error: extra || 'Algo falló.', idle: '' }[s] || '';
  el.dataset.s = s;
  if (isNative && call.active && el.textContent !== was) native.callState(el.textContent, call.paused);
}
function setCallText(t) { const el = $('#callText'); if (el && call.active) el.textContent = t || ''; }
function afterTutorSpoke(c) {
  if (!call.active || call.paused || c !== chat || chat.busy) return;
  setTimeout(() => { if (call.active && !call.paused && !chat.busy && !isSpeaking()) startCallListening(); }, 350);
}
function startCallListening() {
  if (!call.active || call.paused || !chat || chat.busy) return;
  listen({
    lastTutor: chat.lastTutor,
    onStart: () => { call.startFails = 0; call.capFails = 0; setCallStatus('listening'); setCallText(''); const u = $('#callUndo'); if (u) u.innerHTML = ''; },
    onInterim: (t) => setCallText(t),
    onFinal: (t) => {
      call.rejects = 0; call.noSpeech = 0;
      setCallText(t);
      // Se envía al instante (sin esperar). Durante unos segundos, Deshacer cancela el envío
      // si el reconocimiento escribió algo que no dijiste.
      sendText(t);
      const u = $('#callUndo');
      if (u) {
        u.innerHTML = `<button class="mini" id="undoBtn">Deshacer</button>`;
        clearTimeout(call.undoTimer); call.undoTimer = setTimeout(() => { u.innerHTML = ''; }, 4000);
        $('#undoBtn').onclick = () => { clearTimeout(call.undoTimer); u.innerHTML = ''; undoLast(); };
      }
    },
    onReject: (why) => {
      call.rejects++;
      setCallText(why === 'vacío' ? 'No te he oído.' : `No lo envío: ${why}.`);
      if (call.rejects >= 3) { pauseCall('No te entiendo bien. Toca Seguir para intentarlo otra vez.'); return; }
      setTimeout(startCallListening, 700);
    },
    onError: (c) => {
      // Silencio: se vuelve a escuchar dos veces (para pensar la respuesta) antes de pausar.
      if (c === 'no-speech') {
        call.noSpeech = (call.noSpeech || 0) + 1;
        // Con la pantalla bloqueada no ves los avisos: el tutor repite su pregunta en voz alta antes de rendirse.
        if (isNative && call.noSpeech === 2 && chat.lastTutor) { setCallStatus('speaking'); const c0 = chat; speak(chat.lastTutor, true, { onEnd: () => afterTutorSpoke(c0) }); }
        else if (call.noSpeech <= (isNative ? 5 : 2)) setTimeout(startCallListening, 300); else { call.noSpeech = 0; pauseCall('¿Sigues ahí? Toca Seguir cuando quieras hablar.'); } }
      else if (c === 'network') setCallStatus('error', 'El reconocimiento de voz necesita internet. Revisa la conexión y toca Pausa › Seguir.');
      else if (c === 'audio-capture' && (call.capFails = (call.capFails || 0) + 1) <= 2) setTimeout(startCallListening, 1000);
      else if (c === 'audio-capture') setCallStatus('error', 'Otra app está usando el micrófono. Ciérrala y toca Pausa › Seguir.');
      else if (c === 'not-allowed' || c === 'service-not-allowed') setCallStatus('error', 'Permite el micrófono para Klartext en los ajustes del navegador.');
      else if (c === 'speaking') setTimeout(startCallListening, 600);
      else if (c === 'start-timeout' || c === 'start-failed') { if ((call.startFails = (call.startFails || 0) + 1) <= 2) setTimeout(startCallListening, 800); else { call.startFails = 0; setCallStatus('error', 'El micrófono no arranca. Comprueba que Chrome tiene permiso de micrófono y que la app de Google está instalada; luego toca Pausa › Seguir.'); } }
      else setCallStatus('error', 'El micrófono falló. Toca Pausa y luego Seguir.');
    },
  });
}

/* ============ BUSCAR PALABRA ============ */
async function lookup(word, sentence) {
  const old = $('.pop'); if (old) old.remove();
  const pop = document.createElement('div'); pop.className = 'pop';
  pop.innerHTML = `<div class="de">${esc(word)}</div><div>Buscando…</div>`;
  document.body.appendChild(pop);
  const close = () => pop.remove();
  try {
    const r = await askJSON({
      prompt: `Palabra alemana "${word}" en la frase: "${sentence}". Devuelve JSON con de (forma base: sustantivos con artículo, verbos en infinitivo) y es (traducción breve al español en este contexto).`,
      schema: { type: 'object', additionalProperties: false, required: ['de', 'es'], properties: { de: { type: 'string' }, es: { type: 'string' } } },
      maxTokens: 120, timeoutMs: 10000,
    });
    pop.innerHTML = `<div class="de">${esc(r.de || word)}</div><div>${esc(r.es || '')}</div><div class="row"><button id="pSay">🔊 Escuchar</button><button id="pSave">☆ Guardar</button><button id="pX" style="margin-left:auto">Cerrar</button></div>`;
    pop.querySelector('#pSay').onclick = () => speak(r.de || word, true);
    pop.querySelector('#pSave').onclick = () => { saveWord(r.de || word, r.es || '', sentence); close(); };
    pop.querySelector('#pX').onclick = close;
  } catch (e) { pop.innerHTML = `<div>${esc(errorText(e))}</div><div class="row"><button id="pX">Cerrar</button></div>`; pop.querySelector('#pX').onclick = close; }
}

/* ============ RESUMEN ============ */
function finishLesson() {
  const fb = chat.feedback, n = fb.length || 1;
  const okN = fb.filter(f => f.status === 'ok').length + fb.filter(f => f.status === 'tip').length * 0.5;
  const score = Math.round(okN / n * 100);
  const mins = Math.max(1, Math.round((Date.now() - chat.started) / 60000));
  const xp = 10 + fb.length * 5 + (score >= 80 ? 10 : 0);
  const prev = st.done[lesson.id];
  st.done[lesson.id] = { score: Math.max(score, prev ? prev.score : 0), date: today() };
  if (st.lastDay !== today()) { st.streak = st.lastDay === yesterday() ? st.streak + 1 : 1; st.lastDay = today(); }
  if (st.todayDay !== today()) { st.todayDay = today(); st.todayCount = 0; }
  st.todayCount++; st.xp += xp; st.minutes += mins; save();
  const errs = fb.filter(f => f.status !== 'ok');
  const t = tutor(), p = lesson.prep;
  closeScreen();
  screen(`<div class="s-head"><div class="t"><b>Lección completada</b><span>${esc(lesson.title)}</span></div></div>
    <div class="s-body">
      <div style="display:flex;align-items:center;gap:16px;margin-bottom:6px">${avatar(t, 64)}<div><div class="score">${score}%</div><div class="muted small">frases correctas</div></div></div>
      <div class="sum-grid"><div><b>+${xp}</b><span>XP</span></div><div><b>🔥 ${st.streak}</b><span>días de racha</span></div><div><b>${mins}′</b><span>minutos</span></div></div>
      <div class="card"><h3>Tus correcciones</h3>${errs.length ? errs.map(e => `<div class="err"><div><s>${esc(e.said)}</s></div>${e.corrected ? `<div class="ok">${esc(e.corrected)}</div>` : ''}<div class="muted small">${esc(e.note_es)}</div></div>`).join('') : '<p class="muted" style="margin:0">Sin errores en esta lección. Sehr gut!</p>'}</div>
      ${(p.vocab || []).length ? `<div class="card"><h3>Palabras de la lección</h3>${p.vocab.map((v, i) => `<div class="vw"><div class="txt"><div class="de">${esc(v.de)}</div><div class="es">${esc(v.es)}</div></div><button class="icon-btn" data-save="${i}" aria-label="Guardar">${st.words.some(w => w.de === v.de) ? '★' : '☆'}</button></div>`).join('')}</div>` : ''}
    </div>
    <div class="s-foot"><button class="btn" id="contBtn">Continuar</button></div>`);
  document.querySelectorAll('#screen [data-save]').forEach(b => b.onclick = () => { const v = p.vocab[+b.dataset.save]; if (saveWord(v.de, v.es, v.ex_de)) b.textContent = '★'; });
  $('#contBtn').onclick = () => { closeScreen(); render(); };
  chat = null;
}

/* ============ PRÁCTICA ============ */
function renderPractice() {
  const t = tutor();
  $('#main').innerHTML = `<div class="top"><h1>Práctica</h1></div>${keysBanner()}
    <button class="free" id="freeTalk">${avatar(t, 56)}<span><b>Charla libre con ${t.name}</b><span class="small">Habla de lo que quieras, a tu nivel</span></span></button>
    <h2 class="section-t">Situaciones</h2>
    <div class="grid2">${SCENARIOS.map((s, i) => `<button class="sc" data-sc="${i}"><span class="em">${s[0]}</span><b>${esc(s[1])}</b><span class="muted small">${TYPE_LABEL[s[2]]}</span></button>`).join('')}</div>`;
  bindKeysBanner();
  $('#freeTalk').onclick = () => openLesson({ id: 'p-free', title: 'Charla libre', type: 'free', topic: `Conversación libre y amistosa sobre los intereses del alumno (${st.interests.join(', ') || 'temas cotidianos'}); el tutor propone temas` });
  $('#main').querySelectorAll('[data-sc]').forEach(b => b.onclick = () => { const s = SCENARIOS[+b.dataset.sc]; openLesson({ id: 'p-' + b.dataset.sc, title: s[1], type: s[2], topic: s[3] }); });
}

/* ============ VOCABULARIO ============ */
const INTERVALS = [0, 1, 3, 7, 14, 30];
const dueWords = () => { const d = today(); return st.words.filter(w => w.due <= d); };
function renderVocab() {
  const due = dueWords();
  $('#main').innerHTML = `<div class="top"><h1>Vocabulario</h1><div class="stat">${st.words.length} palabras</div></div>
    ${st.words.length ? `<button class="btn ${due.length ? '' : 'ghost'}" id="revBtn" ${due.length ? '' : 'disabled'} style="margin-bottom:18px">${due.length ? `Repasar ahora (${due.length})` : 'Nada que repasar hoy'}</button>
      <div class="card">${st.words.map((w, i) => `<div class="word-row"><button class="icon-btn" data-say="${i}" aria-label="Escuchar">${ICON.spk}</button><div class="txt"><b>${esc(w.de)}</b><div class="muted small">${esc(w.es)}</div></div>
        <span class="lvl" title="Nivel de memoria">${[1, 2, 3, 4, 5].map(k => `<i class="${w.box >= k ? 'on' : ''}"></i>`).join('')}</span><button class="icon-btn" data-del="${i}" aria-label="Eliminar">${ICON.x}</button></div>`).join('')}</div>`
      : `<div class="empty"><p style="font-size:40px;margin:0">📘</p><p>Aún no has guardado palabras.<br>En las lecciones, toca cualquier palabra alemana y pulsa Guardar.</p></div>`}`;
  const rb = $('#revBtn'); if (rb) rb.onclick = startReview;
  $('#main').querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(st.words[+b.dataset.say].de, true));
  $('#main').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { st.words.splice(+b.dataset.del, 1); save(); renderVocab(); });
}
function startReview() {
  const queue = dueWords().slice(0, 20); let i = 0, shown = false, known = 0;
  screen(`<div class="s-head"><button class="icon-btn" id="xRev" aria-label="Cerrar">${ICON.x}</button><div class="t"><b>Repaso</b><span id="revCount"></span></div></div><div class="s-body" id="revBody"></div>`);
  $('#xRev').onclick = () => { closeScreen(); render(); };
  prefetch(queue.map(w => w.de), tutor());
  const draw = () => {
    if (i >= queue.length) { $('#revBody').innerHTML = `<div class="empty"><div class="score">${known}/${queue.length}</div><p>Repaso terminado. Las palabras que fallaste volverán mañana.</p><button class="btn" id="revDone">Volver</button></div>`; $('#revDone').onclick = () => { closeScreen(); render(); }; $('#revCount').textContent = ''; return; }
    const w = queue[i]; $('#revCount').textContent = `${i + 1} de ${queue.length}`;
    $('#revBody').innerHTML = `<div class="flash"><div class="muted small">¿Qué significa?</div><div class="big">${esc(w.de)}</div><button class="mini" id="rSay">${ICON.spk} Escuchar</button>
      ${shown ? `<div style="font-size:20px;font-weight:700">${esc(w.es)}</div>${w.ex ? `<div class="muted small">${esc(w.ex)}</div>` : ''}` : ''}</div>
      ${shown ? `<div class="row2"><button class="btn ghost" id="rNo">Repasar otra vez</button><button class="btn" id="rYes">Lo sabía</button></div>` : `<button class="btn" id="rShow" style="margin-top:14px">Mostrar respuesta</button>`}`;
    $('#rSay').onclick = () => speak(w.de, true);
    if (!shown) { $('#rShow').onclick = () => { shown = true; draw(); }; speak(w.de); }
    else {
      const next = ok => { const real = st.words.find(x => x.de === w.de); if (real) { real.box = ok ? Math.min(5, real.box + 1) : 0; real.due = addDays(ok ? INTERVALS[real.box] : 1); save(); } if (ok) known++; i++; shown = false; draw(); };
      $('#rYes').onclick = () => next(true); $('#rNo').onclick = () => next(false);
    }
  };
  draw();
}

/* ============ PERFIL ============ */
function renderMe() {
  const all = lessonsFlat(), doneN = all.filter(l => st.done[l.id]).length;
  const opt = (arr, cur) => arr.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
  $('#main').innerHTML = `<div class="top"><h1>Perfil</h1></div>
    <div class="sum-grid"><div><b>🔥 ${streakNow()}</b><span>racha</span></div><div><b>${st.xp}</b><span>XP total</span></div><div><b>${st.minutes}′</b><span>hablando</span></div></div>
    ${installCard()}
    <button class="btn yellow" id="openSet" style="margin-bottom:14px">🔑 Voces y APIs</button>
    <div class="card"><h3>Tu progreso</h3><div class="daily" style="margin:0;border:0;padding:0"><span>Nivel ${st.level}</span><div class="bar"><i style="width:${doneN / all.length * 100}%"></i></div><b>${doneN}/${all.length}</b></div></div>
    <div class="card"><h3>Ajustes de aprendizaje</h3>
      <div class="field"><label for="sGoal">Meta</label><select id="sGoal">${opt(Object.entries(GOALS).map(([k, g]) => [k, g.label]), st.goal)}</select></div>
      <div class="field"><label for="sLevel">Nivel</label><select id="sLevel">${opt(LEVELS.map(([k, n]) => [k, `${k} ${n}`]), st.level)}</select></div>
      <div class="field"><label for="sTutor">Tutor</label><select id="sTutor">${opt(Object.values(TUTORS).map(x => [x.id, x.name]), st.tutor)}</select></div>
      <div class="field"><label for="sDaily">Meta diaria</label><select id="sDaily">${opt(DAILY.map(([m, l]) => [m, l]), st.daily)}</select></div>
      <div class="field"><span>Voz del tutor</span><button class="switch" id="sVoice" role="switch" aria-checked="${st.voice}" aria-label="Voz del tutor"></button></div>
      <div class="field"><label for="sVol">Volumen</label><input type="range" id="sVol" min="0.2" max="1.5" step="0.05" value="${settings.volume}"></div>
      <div class="field"><label for="sRate">Velocidad de la voz</label><select id="sRate">${opt([[0.8, 'Despacio'], [0.9, 'Algo despacio'], [1, 'Normal'], [1.1, 'Rápida']], settings.rate)}</select></div>
      <p class="muted small" style="margin:8px 0 0">Cambiar de meta no borra tu progreso: cada ruta guarda sus lecciones completadas.</p>
    </div>
    <div class="card"><h3>Intereses</h3><div class="chips">${INTERESTS.map(i => `<button class="chip" data-int="${esc(i)}" aria-pressed="${st.interests.includes(i)}">${esc(i)}</button>`).join('')}</div></div>
    <div class="card"><h3>Copia de seguridad</h3><p class="muted small" style="margin:0 0 10px">Copia tu progreso para llevarlo a otro teléfono, o pega una copia para recuperarlo.</p>
      <div class="row2" style="margin:0"><button class="btn ghost" id="bkCopy">Copiar progreso</button><button class="btn ghost" id="bkPaste">Pegar progreso</button></div></div>
    <button class="btn ghost" id="reset" style="color:var(--red)">Borrar todo mi progreso</button>
    <p class="ver">Klartext · versión ${APP_VERSION}</p>`;
  $('#openSet').onclick = openSettings; bindInstall();
  $('#sGoal').onchange = e => { st.goal = e.target.value; save(); toast('Meta actualizada'); };
  $('#sLevel').onchange = e => { st.level = e.target.value; save(); toast('Nivel actualizado'); };
  $('#sTutor').onchange = e => { st.tutor = e.target.value; save(); speak('Hallo! Ich bin ' + tutor().name + '.', true); };
  $('#sDaily').onchange = e => { st.daily = +e.target.value; save(); };
  $('#sVoice').onclick = e => { st.voice = !st.voice; save(); e.target.setAttribute('aria-checked', st.voice); };
  $('#sVol').oninput = e => { settings.volume = +e.target.value; applyVolume(); saveSettings(); };
  $('#sVol').onchange = () => speak('So klinge ich jetzt.', true);
  $('#sRate').onchange = e => { settings.rate = +e.target.value; saveSettings(); speak('So schnell spreche ich jetzt.', true); };
  $('#main').querySelectorAll('[data-int]').forEach(b => b.onclick = () => { const i = b.dataset.int; st.interests = st.interests.includes(i) ? st.interests.filter(x => x !== i) : [...st.interests, i]; save(); b.setAttribute('aria-pressed', st.interests.includes(i)); });
  $('#bkCopy').onclick = async () => { try { if (isNative) native.copy(JSON.stringify(st)); else await navigator.clipboard.writeText(JSON.stringify(st)); toast('Progreso copiado'); } catch (e) { toast('No se pudo copiar'); } };
  $('#bkPaste').onclick = () => pasteBackup();
  $('#reset').onclick = async () => {
    if (await confirmDialog({ title: '¿Borrar todo tu progreso?', text: 'Se borran racha, lecciones, vocabulario y ajustes de aprendizaje. Tus claves se mantienen.', ok: 'Borrar todo', danger: true })) {
      st = resetState(); ob = { step: 0, goal: null, level: null, daily: 10, interests: [], tutor: 'lena' }; render();
    }
  };
}
function pasteBackup() {
  const bg = document.createElement('div'); bg.className = 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-label="Pegar progreso"><h3>Pegar progreso</h3>
    <textarea id="bkTxt" class="field-in" rows="5" placeholder="Pega aquí la copia"></textarea>
    <button class="btn" id="bkOk" style="margin-top:10px">Recuperar</button><button class="btn ghost" id="bkNo" style="margin-top:8px">Cancelar</button></div>`;
  document.body.appendChild(bg);
  bg.querySelector('#bkNo').onclick = () => bg.remove();
  bg.querySelector('#bkOk').onclick = () => {
    try { const o = JSON.parse(bg.querySelector('#bkTxt').value); if (!o || typeof o !== 'object' || !('done' in o)) throw 0; st = replaceState(o); bg.remove(); toast('Progreso recuperado'); render(); }
    catch (e) { toast('La copia no es válida'); }
  };
}

/* ============ AJUSTES: VOCES Y APIs ============ */
const fmtTime = ms => (ms - Date.now() > 20 * 36e5) ? fmtDate(ms) : new Date(ms).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
const fmtDate = ms => new Date(ms).toLocaleDateString('es', { day: 'numeric', month: 'short' });
function openSettings() {
  screen(`<div class="s-head"><button class="icon-btn" id="xSet" aria-label="Cerrar">${ICON.back}</button><div class="t"><b>Voces y APIs</b><span>Tus claves se guardan solo en este teléfono</span></div></div>
    <div class="s-body" id="setBody"></div>`);
  $('#xSet').onclick = () => { closeScreen(); render(); };
  drawSettings();
}
function drawSettings() {
  const b = $('#setBody'); if (!b) return;
  b.innerHTML = `
    <div class="card">${hasLlm()
      ? `<h3 class="good">✓ Tus claves ya están instaladas</h3><p class="muted small" style="margin:0">No tienes que pegar nada. Abajo ves cada servicio y si funciona.</p><details style="margin-top:10px"><summary class="small">Añadir otra clave (opcional)</summary>`
      : `<h3>Añadir una clave</h3>`}
      <p class="muted small" style="margin:8px 0">Pega una o varias claves a la vez (una por línea): la app reconoce de qué servicio es cada una y la prueba. Solo hace falta hacerlo una vez; quedan guardadas en este teléfono.</p>
      <textarea id="newKey" class="field-in keys" rows="4" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Pega aquí tus claves o el enlace de configuración"></textarea>
      <button class="btn" id="addKey" style="margin-top:10px">Añadir y probar</button>${hasLlm() ? '</details>' : ''}
      <p id="addMsg" class="small" style="margin:8px 0 0" role="status"></p></div>

    <div class="card"><h3>IA del tutor</h3>
      <p class="muted small" style="margin:0 0 8px">Se usan en este orden. Si una se agota o no responde, pasa sola a la siguiente.</p>
      ${settings.llmProviders.length ? settings.llmProviders.map((p, i) => {
        const s = llmStatus(p);
        return `<div class="prov"><div class="txt"><b>${i + 1}. ${esc(p.label)}</b> <span class="muted small">…${esc((p.key || '').slice(-4))}</span>
          <div class="small ${!p.enabled ? 'muted' : s.exhausted ? 'bad' : 'good'}">${!p.enabled ? 'Desactivada' : s.exhausted ? `En pausa hasta ${fmtTime(s.until)}: ${esc(s.reason)}` : 'Activa'} · ${esc(s.model)}${s.lastMs ? ` · ${s.lastMs} ms` : ''}</div>
          ${p.type === 'cloudflare' ? `<label class="small">ID de cuenta <input class="field-in sm" data-acct="${i}" value="${esc(p.accountId)}" placeholder="32 caracteres"></label>` : ''}</div>
          <div class="prov-btns"><button class="icon-btn" data-lup="${i}" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="icon-btn" data-ltest="${i}" aria-label="Probar">✓</button>
          <button class="switch sm" data-len="${i}" role="switch" aria-checked="${p.enabled}" aria-label="Activar ${esc(p.label)}"></button>
          <button class="icon-btn" data-ldel="${i}" aria-label="Quitar">${ICON.x}</button></div></div>`;
      }).join('') : '<p class="muted small" style="margin:0">Aún no hay ninguna clave de IA. Sin ella el tutor no puede responder.</p>'}
      ${settings.llmProviders.some(p => llmStatus(p).exhausted) ? '<button class="mini" id="llmReset">Reactivar las que están en pausa</button>' : ''}</div>

    <div class="card"><h3>Voces naturales</h3>
      <p class="muted small" style="margin:0 0 8px">Se usan en este orden. Si una se queda sin cuota, pasa sola a la siguiente. Si fallan todas, suena la voz del teléfono.</p>
      ${settings.ttsProviders.length ? settings.ttsProviders.map((p, i) => {
        const s = providerStatus(p);
        return `<div class="prov"><div class="txt"><b>${i + 1}. ${esc(p.label)}</b> <span class="muted small">…${esc((p.key || '').slice(-4))}${p.region ? ' · ' + esc(p.region) : ''}</span>
          <div class="small ${!p.enabled ? 'muted' : s.exhausted ? 'bad' : 'good'}">${!p.enabled ? 'Desactivada' : s.exhausted ? `En pausa hasta ${fmtTime(s.until)}: ${esc(s.reason)}` : 'Activa'} · ${s.chars.toLocaleString('es')} caracteres este mes${s.lastMs ? ` · ${s.lastMs} ms` : ''}</div>
          ${p.type === 'azure' ? `<label class="small">Región <input class="field-in sm" data-region="${i}" value="${esc(p.region)}" placeholder="westeurope"></label>` : ''}</div>
          <div class="prov-btns"><button class="icon-btn" data-up="${i}" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="icon-btn" data-test="${i}" aria-label="Probar">${ICON.spk}</button>
          <button class="switch sm" data-en="${i}" role="switch" aria-checked="${p.enabled}" aria-label="Activar ${esc(p.label)}"></button>
          <button class="icon-btn" data-del="${i}" aria-label="Quitar">${ICON.x}</button></div></div>`;
      }).join('') : '<p class="muted small" style="margin:0">Aún no hay voces naturales. Mientras tanto suena la voz del teléfono.</p>'}</div>

    <div class="card"><h3>Modo llamada</h3>
      <p class="muted small" style="margin:0">Lo que dices se envía en cuanto terminas de hablar. Si el reconocimiento entendió algo que no dijiste, pulsa Deshacer en los 4 segundos siguientes. ${isNative ? 'Puedes bloquear la pantalla: la llamada sigue, y desde la notificación puedes pausar o colgar.' : 'La pantalla se mantiene encendida durante la llamada.'}</p>${isNative && !native.batteryOk() ? '<button class="mini" id="batt" style="margin-top:10px">Evitar que Android corte la llamada</button>' : ''}</div>

    <details class="card"><summary><b>Diagnóstico de velocidad</b></summary>
      ${diag.length ? `<table class="diag"><tr><th>Hora</th><th>Qué</th><th>1ª palabra</th><th>Voz</th><th>Total</th></tr>${diag.map(d => `<tr><td>${esc(d.at)}</td><td>${esc(d.what)}</td><td>${d.primeraPalabra ?? '—'}</td><td>${d.vozSonando ?? '—'}</td><td>${d.total ?? d.ms ?? '—'}</td></tr>`).join('')}</table><p class="muted small">Milisegundos. Meta: primera palabra &lt; 1500 y voz &lt; 2500.</p>` : '<p class="muted small">Aún no hay datos. Haz una lección y vuelve aquí.</p>'}
    </details>`;

  $('#addKey').onclick = addKeyFlow;
  const bt = $('#batt'); if (bt) bt.onclick = () => native.askBattery();
  const L = settings.llmProviders;
  b.querySelectorAll('[data-lup]').forEach(x => x.onclick = () => { const i = +x.dataset.lup; [L[i - 1], L[i]] = [L[i], L[i - 1]]; saveSettings(); drawSettings(); });
  b.querySelectorAll('[data-len]').forEach(x => x.onclick = () => { const p = L[+x.dataset.len]; p.enabled = !p.enabled; saveSettings(); drawSettings(); });
  b.querySelectorAll('[data-ldel]').forEach(x => x.onclick = async () => { if (await confirmDialog({ title: '¿Quitar esta clave?', ok: 'Quitar', danger: true })) { L.splice(+x.dataset.ldel, 1); saveSettings(); drawSettings(); } });
  b.querySelectorAll('[data-ltest]').forEach(x => x.onclick = async () => { const p = L[+x.dataset.ltest]; toast(`Probando ${p.label}…`); const r = await testLlm(p); toast(r.ok ? `${p.label} funciona (${r.ms} ms)` : `${p.label} falló: ${llmStatus(p).reason}`, 4000); drawSettings(); });
  b.querySelectorAll('[data-acct]').forEach(x => x.onchange = () => { const p = L[+x.dataset.acct]; p.accountId = x.value.trim(); saveSettings(); toast('ID guardado. Pulsa ✓ para probar.'); });
  const lr = $('#llmReset'); if (lr) lr.onclick = () => { resetLlmStatus(); drawSettings(); };
  b.querySelectorAll('[data-up]').forEach(x => x.onclick = () => { const i = +x.dataset.up; const a = settings.ttsProviders; [a[i - 1], a[i]] = [a[i], a[i - 1]]; saveSettings(); drawSettings(); });
  b.querySelectorAll('[data-en]').forEach(x => x.onclick = () => { const p = settings.ttsProviders[+x.dataset.en]; p.enabled = !p.enabled; if (p.enabled) resetProvider(p); saveSettings(); drawSettings(); });
  b.querySelectorAll('[data-del]').forEach(x => x.onclick = async () => { if (await confirmDialog({ title: '¿Quitar esta voz?', ok: 'Quitar', danger: true })) { settings.ttsProviders.splice(+x.dataset.del, 1); saveSettings(); drawSettings(); } });
  b.querySelectorAll('[data-test]').forEach(x => x.onclick = async () => {
    unlockAudio();
    const p = settings.ttsProviders[+x.dataset.test];
    toast(`Probando ${p.label}…`);
    const r = await testProvider(p, tutor());
    if (r.ok) { toast(`${p.label} funciona (${r.ms} ms)`); const a = new Audio(r.url); a.play().catch(() => {}); }
    else toast(`${p.label} falló: ${{ quota: 'cuota agotada', auth: 'clave inválida', rate: 'demasiadas peticiones' }[r.kind] || 'no responde'}`, 4000);
    drawSettings();
  });
  b.querySelectorAll('[data-region]').forEach(x => x.onchange = () => { const p = settings.ttsProviders[+x.dataset.region]; p.region = x.value.trim(); resetProvider(p); saveSettings(); toast('Región guardada. Pulsa 🔊 para probar.'); });
}
// Acepta varias claves pegadas juntas (separadas por líneas, espacios o comas) y las añade una a una.
async function addKeyFlow() {
  const inp = $('#newKey');
  // También acepta el enlace privado de configuración pegado entero (aunque venga partido en varias líneas).
  const fromLink = decodeSetup(inp.value);
  if (fromLink) inp.value = (fromLink.k || []).join('\n');
  const keys = [...new Set(inp.value.split(/[\s,;]+/).map(k => k.trim().replace(/^["']|["']$/g, '')).filter(k => k.length >= 20))];
  if (!keys.length) { $('#addMsg').textContent = 'No encuentro ninguna clave en el texto pegado.'; return; }
  const results = [];
  for (const k of keys) { await addOneKey(k); const m = $('#addMsg'); results.push({ text: m.textContent.startsWith('…') ? m.textContent : `…${k.slice(-4)}: ${m.textContent}`, cls: m.className }); }
  inp.value = '';
  drawSettings();
  const m2 = $('#addMsg');
  if (m2) { m2.innerHTML = results.map(r => `<span class="${r.cls.replace('small', '').trim()}">${esc(r.text)}</span>`).join('<br>'); m2.className = 'small'; }
}
const LLM_ONLY = ['anthropic', 'nvidia', 'zai', 'cloudflare'];
const kindText = k => ({ quota: 'cuota agotada', auth: 'clave inválida o sin permiso', rate: 'demasiadas peticiones', credit: 'sin saldo', unreachable: 'el navegador no puede conectar con este servicio', config: 'falta configuración' }[k] || 'no responde');
async function addOneKey(key, quiet = false) {
  const msg = $('#addMsg') || { textContent: '', className: '' }, btn = $('#addKey');
  if (!quiet) unlockAudio();
  if (settings.llmProviders.some(p => p.key === key) || settings.ttsProviders.some(p => p.key === key)) { msg.className = 'small'; msg.textContent = `…${key.slice(-4)}: ya estaba añadida.`; return msg; }
  if (btn) btn.disabled = true;
  msg.className = 'small'; msg.textContent = 'Reconociendo la clave…';
  try {
    let type = detectKeyType(key);
    if (!type) { msg.textContent = 'Formato desconocido. Probando en cada servicio de voz…'; type = await probeUnknownKey(key, tutor()); }
    if (!type) { msg.className = 'small bad'; msg.textContent = 'No reconozco esta clave. Revisa que esté completa.'; return msg; }
    const parts = [];
    // Servicios de texto (tutor). Gemini sirve para las dos cosas: texto y voz.
    if (LLM_ONLY.includes(type) || type === 'gemini') {
      const lp = newLlmProvider(type, key);
      settings.llmProviders.push(lp); saveSettings();
      if (type === 'cloudflare') parts.push({ ok: false, t: `${lp.label}: añadida; falta su ID de cuenta (escríbelo en la lista de IA)` });
      else { msg.textContent = `Es de ${lp.label}. Probando la IA…`; const r = await testLlm(lp); parts.push({ ok: r.ok, t: r.ok ? `${lp.label} (tutor) funciona, ${r.ms} ms` : `${lp.label} (tutor) añadida, pero ahora falla: ${kindText(r.kind)}` }); }
    }
    // Servicios de voz.
    if (!LLM_ONLY.includes(type)) {
      const p = newProvider(type); p.key = key;
      if (type === 'azure') { msg.textContent = 'Clave de Azure: buscando su región…'; p.region = await findAzureRegion(key) || ''; }
      msg.textContent = `Probando la voz de ${p.label}…`;
      const r = await testProvider(p, tutor());
      settings.ttsProviders.push(p); saveSettings();
      parts.push({ ok: r.ok, t: r.ok ? `${p.label} (voz) funciona, ${r.ms} ms` : `${p.label} (voz) añadida, pero ahora falla: ${kindText(r.kind)}` });
      if (r.ok && !quiet) { const a = new Audio(r.url); a.play().catch(() => {}); }
    }
    msg.className = 'small ' + (parts.every(x => x.ok) ? 'good' : 'bad');
    msg.textContent = parts.map(x => x.t).join('. ') + '.';
    warmUp();
    return msg;
  } finally { const b2 = $('#addKey'); if (b2) b2.disabled = false; }
}

// Enlace privado de configuración: …/#setup=<datos>. Lo que va tras "#" nunca llega al servidor.
// Instala las claves en este teléfono y borra el enlace de la barra de direcciones.
function decodeSetup(text) {
  const i = text.indexOf('setup=');
  if (i < 0) return null;
  const b64 = text.slice(i + 6).replace(/\s+/g, '').match(/^[A-Za-z0-9_-]+/);
  if (!b64) return null;
  try { return JSON.parse(decodeURIComponent(escape(atob(b64[0].replace(/-/g, '+').replace(/_/g, '/'))))); } catch (e) { return null; }
}
async function setupFromLink() {
  const h = location.hash;
  if (!h.startsWith('#setup=')) return;
  history.replaceState(null, '', location.pathname + location.search);
  const data = decodeSetup(h);
  if (!data) { toast('El enlace de configuración no es válido.'); return; }
  const keys = (data.k || []).filter(Boolean);
  // Primero se guardan todas (instantáneo); las pruebas de velocidad van después, sin bloquear.
  const known = keys.filter(k => detectKeyType(k));
  for (const k of known) {
    const type = detectKeyType(k);
    if ((LLM_ONLY.includes(type) || type === 'gemini') && !settings.llmProviders.some(p => p.key === k)) settings.llmProviders.push(newLlmProvider(type, k));
    if (!LLM_ONLY.includes(type) && !settings.ttsProviders.some(p => p.key === k)) { const p = newProvider(type); p.key = k; settings.ttsProviders.push(p); }
  }
  if (data.cf) settings.llmProviders.filter(p => p.type === 'cloudflare').forEach(p => { p.accountId = data.cf; });
  saveSettings();
  closeScreen(); render();
  toast(`✓ ${known.length === 1 ? 'Clave instalada' : known.length + ' claves instaladas'}. Ya puedes empezar.`, 5000);
  settings.llmProviders.filter(p => p.enabled && p.key && p.type !== 'cloudflare').forEach(p => testLlm(p).then(() => { saveSettings(); drawSettings(); }).catch(() => {}));
}

/* ============ INSTALAR EN ANDROID ============ */
// Chrome ofrece instalar la app (icono propio, pantalla completa, sin barra del navegador).
let installEvt = null;
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (tab === 'path' || tab === 'me') render(); });
window.addEventListener('appinstalled', () => { installEvt = null; toast('✓ Klartext instalada. Ábrela desde tu pantalla de inicio.', 5000); render(); });
function installCard() {
  if (isNative) return `<button class="install" id="fromWeb"><span class="ic">⬇️</span><span><b>Traer mi progreso de la web</b><span>Lecciones, racha, vocabulario y claves</span></span><span class="go">›</span></button>`;
  if (/Android/i.test(navigator.userAgent)) return `<button class="install" id="toApp"><span class="ic">📲</span><span><b>Pasar todo a la app Android</b><span>Con la app instalada, lleva tu progreso y tus claves</span></span><span class="go">›</span></button>` + webInstallCard();
  return webInstallCard();
}
function webInstallCard() {
  if (isInstalled()) return '';
  return `<button class="install" id="installBtn"><span class="ic">📲</span><span><b>Instalar en Android</b><span>Icono en tu pantalla de inicio, a pantalla completa</span></span><span class="go">›</span></button>`;
}
async function doInstall() {
  if (installEvt) {
    installEvt.prompt();
    const r = await installEvt.userChoice.catch(() => null);
    if (r && r.outcome === 'accepted') installEvt = null;
    return;
  }
  confirmDialog({ title: 'Instalar Klartext', text: 'En Chrome toca el menú ⋮ (arriba a la derecha) y elige «Instalar aplicación» o «Añadir a pantalla de inicio». Después la abres desde el icono, como cualquier app.', ok: 'Entendido', cancel: null });
}
// Web → app Android. El enlace lo abre la app instalada en este mismo teléfono; no pasa por ningún servidor.
async function sendToApp() { saveSession(); location.href = appLink(await packAll()); }
function exportSheet() {
  confirmDialog({ title: 'Pasar todo a la app Android', text: 'Se copian tu progreso, tu vocabulario y tus claves a la app Klartext instalada en este teléfono. Aquí no se borra nada.', ok: 'Pasar ahora' }).then(ok => { if (ok) sendToApp(); });
}
function exportFromLink() { if (!isNative && location.hash === '#exportar') { history.replaceState(null, '', location.pathname); exportSheet(); } }
async function importFromWeb() {
  const packed = native.takeImport(); if (!packed) return;
  const data = await unpack(packed);
  if (!data) { toast('No se pudo leer el progreso de la web. Vuelve a intentarlo.', 5000); return; }
  const n = Object.keys(JSON.parse(data['klartext.v1']).done || {}).length;
  if (!await confirmDialog({ title: 'Traer tu progreso', text: `Llegan ${n} ${n === 1 ? 'lección completada' : 'lecciones completadas'}, tu vocabulario y tus claves.${st.onboarded ? ' Sustituye lo que haya ahora en esta app.' : ''}`, ok: 'Traer' })) return;
  applyAll(data); clearSession(); location.reload();
}
// Botón Atrás de Android: cierra lo que esté encima. Devuelve false cuando ya no queda nada que cerrar.
function goBack() {
  const top = [...document.querySelectorAll('.sheet-bg, .pop')].pop();
  if (top) { top.remove(); return true; }
  const el = $('#call'); if (el && !el.hidden) { minimizeCall(); return true; }
  if (call.active) return false; // en llamada, Atrás deja la app en segundo plano y la clase sigue
  if (!$('#screen')) return false;
  const x = $('#screen .s-head .icon-btn'); if (x) x.click(); else { closeScreen(); render(); }
  return true;
}
if (isNative) {
  window.__klBack = goBack;
  onNative('import', importFromWeb);
  onNative('background', saveSession);
  onNative('resume', resumeAudio);
  onNative('action', o => {
    if (!call.active) return;
    if (o.a === 'hang') { stopSpeech(); closeCall(); }
    else if (o.a === 'pause' || !call.paused) togglePause();
  });
}
function bindInstall() {
  const f = $('#fromWeb'); if (f) f.onclick = () => native.browse(WEB_URL + '#exportar');
  const a = $('#toApp'); if (a) a.onclick = exportSheet;
  const b = $('#installBtn'); if (b) b.onclick = doInstall;
}

/* ============ ARRANQUE ============ */
warmUp();
render();
restoreSession();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { saveSession(); try { localStorage.setItem('klartext.tab', tab); } catch (e) {} }
  else { resumeAudio(); if (call.active) keepScreenOn(true); }
});
window.addEventListener('pagehide', saveSession);
setupFromLink(); exportFromLink();
window.addEventListener('hashchange', () => { setupFromLink(); exportFromLink(); });
if (isNative) importFromWeb();
else if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
