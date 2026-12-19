// Estado guardado en el teléfono (localStorage). Nada sale del dispositivo
// salvo las peticiones a los servicios que tú configuras.

const KEY = 'klartext.v1';
const SETTINGS_KEY = 'klartext.settings.v1';
const PREP_KEY = 'klartext.prep.v1';

export const DEF = {
  onboarded: false, goal: 'viajes', level: 'B1', daily: 10, interests: [], tutor: 'lena',
  done: {}, words: [], streak: 0, lastDay: null, todayDay: null, todayCount: 0, xp: 0, minutes: 0, voice: true,
};

export const DEF_SETTINGS = {
  // Claves de la API de Claude. Se prueban en orden; si una falla por cuota o clave inválida, pasa a la siguiente.
  llmKeys: [],
  llmModel: 'claude-haiku-5-5',
  // Proveedores de voz en orden de preferencia (ver tts.js).
  ttsProviders: [],
  volume: 1,        // 0.2 a 1.5 (más de 1 amplifica)
  rate: 1,          // velocidad de la voz, multiplicador
  autoSendCall: true,
};

const clone = o => JSON.parse(JSON.stringify(o));
function read(key, def) {
  try { const r = localStorage.getItem(key); if (r) return Object.assign(clone(def), JSON.parse(r)); } catch (e) {}
  return clone(def);
}
function write(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {} }

export let S = read(KEY, DEF);
export const save = () => write(KEY, S);
export function resetState() { S = clone(DEF); save(); return S; }
export function replaceState(obj) { S = Object.assign(clone(DEF), obj); save(); return S; }

export const settings = read(SETTINGS_KEY, DEF_SETTINGS);
export const saveSettings = () => write(SETTINGS_KEY, settings);

// Fechas locales (no UTC), para que la racha cambie a medianoche de tu zona horaria.
export function localDay(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export const today = () => localDay();
export const yesterday = () => { const d = new Date(); d.setDate(d.getDate() - 1); return localDay(d); };
export const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return localDay(d); };
export const streakNow = () => (S.lastDay === today() || S.lastDay === yesterday()) ? S.streak : 0;
export const todayCount = () => S.todayDay === today() ? S.todayCount : 0;
export const dailyTarget = () => ({ 5: 1, 10: 1, 15: 2, 20: 3 }[S.daily] || 1);

// Caché de lecciones preparadas: reabrir una lección es instantáneo y no gasta llamadas.
let prepCache = (() => { try { return JSON.parse(localStorage.getItem(PREP_KEY) || '{}'); } catch (e) { return {}; } })();
export const prepKey = (l) => `${l.id}|${S.level}|${S.tutor}`;
export function getPrep(k) { return prepCache[k] || null; }
export function putPrep(k, part) {
  prepCache[k] = Object.assign(prepCache[k] || {}, part, { at: Date.now() });
  const keys = Object.keys(prepCache);
  if (keys.length > 60) keys.sort((a, b) => prepCache[a].at - prepCache[b].at).slice(0, keys.length - 60).forEach(x => delete prepCache[x]);
  write(PREP_KEY, prepCache);
}

// Diagnóstico de tiempos (Fase 1, paso 1): últimos 20 turnos.
export const diag = [];
// Se guarda el mismo objeto: los datos que llegan después (cuándo empezó a sonar la voz) se ven al abrir el panel.
export function logDiag(entry) { entry.at = new Date().toLocaleTimeString(); diag.unshift(entry); if (diag.length > 20) diag.pop(); }
