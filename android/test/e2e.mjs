// Prueba en un Android virtual: la llamada debe seguir (micrófono, voz y respuestas) con la pantalla bloqueada.
// Uso: node android/test/e2e.mjs <apk> <carpeta de capturas>
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
const [apk, out] = process.argv.slice(2); mkdirSync(out, { recursive: true });
const adb = (...a) => execFileSync('adb', a, { encoding: 'utf8', maxBuffer: 1 << 26 });
const sh = c => adb('shell', c).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = t => console.log(`::notice title=e2e::${t}`);
const shot = n => writeFileSync(`${out}/${n}.png`, execFileSync('adb', ['exec-out', 'screencap', '-p'], { maxBuffer: 1 << 26 }));
const K = +(process.env.SLOW || 1); // >1 en un emulador sin aceleración
let fails = 0;
const check = (name, ok, detail = '') => { say(`${ok ? 'OK' : 'FALLO'} ${name} ${detail}`); if (!ok) fails++; };

let ws, n = 0; const wait = new Map();
async function connect() {
  let pid = ''; for (let i = 0; i < 40 * K && !pid; i++) { try { pid = sh('pidof app.klartext'); } catch { } if (!pid) await sleep(500); }
  adb('forward', 'tcp:9222', `localabstract:webview_devtools_remote_${pid}`);
  for (let i = 0; i < 60 * K; i++) {
    try {
      const t = (await (await fetch('http://localhost:9222/json')).json()).find(x => x.url.includes('appassets'));
      if (t) { ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; }); break; }
    } catch { }
    await sleep(500);
  }
  ws.onmessage = e => { const d = JSON.parse(e.data); if (wait.has(d.id)) { wait.get(d.id)(d); wait.delete(d.id); } };
}
const cdp = (method, params = {}) => new Promise((r, j) => { const id = ++n; const t = setTimeout(() => j(new Error('sin respuesta: ' + method)), 20000 * K); wait.set(id, d => { clearTimeout(t); r(d.result); }); ws.send(JSON.stringify({ id, method, params })); });
const js = async e => { const r = await cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(e + ' → ' + JSON.stringify(r.exceptionDetails.exception?.description)); return r.result.value; };
const until = async (e, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms * K) { if (await js(e)) return true; await sleep(300); } return false; };
const click = s => js(`(()=>{const e=document.querySelector(${JSON.stringify(s)}); e.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true})); e.click();})()`);

const state = { onboarded: true, goal: 'viajes', level: 'B1', daily: 10, interests: [], tutor: 'lena', done: { 'B1-0-0': { score: 90, date: '2026-12-29' }, 'B1-0-1': { score: 80, date: '2026-12-30' } }, words: [{ de: 'der Zug', es: 'el tren', box: 1, due: '2026-12-31' }], streak: 4, lastDay: '2026-12-30', xp: 120, minutes: 30, voice: true };
const prov = { id: 'x1', key: 'PRUEBA', enabled: true, label: 'Gemini' };
const settings = { llmProviders: [{ ...prov, type: 'gemini' }], ttsProviders: [{ ...prov, type: 'gemini', region: '', model: 'gemini-3.8-flash-lite-tts', voices: { lena: 'Aoede' } }], volume: 1, rate: 1 };
const packed = gzipSync(JSON.stringify({ 'klartext.v1': JSON.stringify(state), 'klartext.settings.v1': JSON.stringify(settings) })).toString('base64url');

adb('install', '-r', '-g', apk);
for (const c of ['input keyevent 224', 'wm dismiss-keyguard', 'locksettings set-disabled false', 'settings put system screen_off_timeout 1800000']) for (let i = 0; i < 5; i++) try { sh(c); break; } catch { await sleep(5000); }
sh('am start -W -n app.klartext/.MainActivity');
await connect(); await sleep(1500 * K);
check('abre en la bienvenida', await until(`!!document.querySelector('#obWeb')`)); shot('1-bienvenida');

// Traer el progreso de la web
sh(`am start -W -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d 'klartext://import#${packed}'`);
check('pregunta antes de traer el progreso', await until(`!!document.querySelector('.sheet [data-ok]')`)); shot('2-traer');
await cdp('Page.enable'); await cdp('Page.addScriptToEvaluateOnNewDocument', { source: readFileSync(new URL('./mock.js', import.meta.url), 'utf8') });
await click('.sheet [data-ok]'); await sleep(3000 * K);
check('progreso y claves llegan', await js(`JSON.parse(localStorage['klartext.v1']).xp===120 && JSON.parse(localStorage['klartext.settings.v1']).llmProviders[0].key==='PRUEBA' && !!document.querySelector('.next')`)); shot('3-ruta');

// Lo que "oye" el micrófono: 1 s de silencio, 1,2 s de voz y silencio
const pcm = Buffer.alloc(16000 * 2 * 22 / 10); for (let i = 16000; i < 35200; i++) pcm.writeInt16LE(Math.round(Math.sin(i / 6) * 5000 * (0.6 + 0.4 * Math.sin(i / 900))), i * 2);
await js(`KlartextNative.debugAudio(${JSON.stringify(pcm.toString('base64'))})`);
await click('.next [data-open]'); await until(`!!document.querySelector('#startCall')`); shot('3b-leccion'); await click('#startCall');
const turns = () => js('window.__m.llm'), info = () => js('KlartextNative.debugInfo()');
check('primer turno con la pantalla encendida', await until('window.__m.llm>=1', 30000), await info());
await until(`document.querySelector('#callStatus').dataset.s==='listening'`); shot('4-llamada');

async function phase(name, secs) {
  secs *= K;
  const a = await turns(), t0 = await js('performance.now()'), infos = new Set();
  for (let i = 0; i < secs / 2; i++) { await sleep(2000); infos.add((await info()).replace(/ms=\d+ /, '')); }
  const b = await turns(), secsPerTurn = secs / Math.max(1, b - a);
  check(name, b - a >= secs / 12 / K, `turnos=${b - a} en ${secs} s, ${secsPerTurn.toFixed(1)} s/turno, estados=${[...infos].join(' | ')}`);
  return JSON.stringify(await js(`window.__m.log.filter(x=>x[0]>${t0}).slice(0,12).map(x=>[Math.round(x[0]-${t0}),x[1]])`));
}
say('encendida ' + await phase('pantalla encendida', 20));
sh('input keyevent 223'); await sleep(1500);
const pw = sh('dumpsys power | grep mWakefulness='), kg = sh('dumpsys window | grep -m3 -iE "mDreamingLockscreen|isKeyguardShowing|showing="');
check('pantalla apagada y bloqueada', /Asleep|Dozing/.test(pw), `${pw} ${kg.replace(/\s+/g, ' ')}`);
say('bloqueada ' + await phase('pantalla bloqueada', 50));
sh('dumpsys battery unplug; dumpsys deviceidle force-idle');
say('reposo profundo ' + await phase('bloqueada y en reposo profundo', 30) + ' ' + sh('dumpsys deviceidle get deep'));
sh('dumpsys deviceidle unforce; dumpsys battery reset; input keyevent 224'); await sleep(1500); shot('5-pantalla-bloqueo');
sh('wm dismiss-keyguard'); await sleep(1500); shot('6-vuelta');

// Colgar desde la notificación
sh('am start -W -n app.klartext/.MainActivity');
await js(`window.__kl({type:'action',a:'pause'})`); check('pausa desde la notificación', await js(`document.querySelector('#callStatus').dataset.s==='paused'`));
await js(`window.__kl({type:'action',a:'hang'})`); await sleep(1500);
check('colgar libera el servicio', !(await info()).includes('service=true'), await info());
check('la transcripción de reserva funcionó', (await js('window.__m.stt')) > 0, `stt=${await js('window.__m.stt')} tts=${await js('window.__m.tts')}`);
const crash = adb('logcat', '-d', '-b', 'crash').trim(); check('sin cierres inesperados', !crash.includes('app.klartext'), crash.slice(0, 600).replace(/\n/g, ' '));
console.log(adb('logcat', '-d', '-s', 'Klartext:*', 'chromium:E').split('\n').slice(-60).join('\n'));
process.exit(fails ? 1 : 0);
