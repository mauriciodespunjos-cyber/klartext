// Sustituye a Gemini durante la prueba: respuestas, voz y transcripción falsas (ninguna clave real).
(() => {
  const m = window.__m = { llm: 0, tts: 0, stt: 0, log: [] };
  const json = o => new Response(JSON.stringify(o), { headers: { 'Content-Type': 'application/json' } });
  const real = window.fetch.bind(window), enc = new TextEncoder(), wait = ms => new Promise(r => setTimeout(r, ms));
  const fake = s => s.type === 'object' ? Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, fake(v)])) : s.type === 'array' ? [fake(s.items)] : 'Hallo, wie geht es dir?';
  const sse = (parts, gap) => new Response(new ReadableStream({ async start(c) { for (const p of parts) { await wait(gap); c.enqueue(enc.encode('data: ' + JSON.stringify({ candidates: [{ content: { parts: [p] } }] }) + '\n\n')); } c.close(); } }));
  const tone = () => { const b = new Uint8Array(4800), d = new DataView(b.buffer); for (let i = 0; i < 2400; i++) d.setInt16(i * 2, Math.sin(i / 8) * 6000, true); return btoa(String.fromCharCode(...b)); };
  window.fetch = async (u, o) => {
    if (!String(u).includes('generativelanguage')) return real(u, o);
    const b = JSON.parse(o.body), gen = b.generationConfig, at = Math.round(performance.now());
    if (gen.responseModalities) { m.tts++; m.log.push([at, 'tts']); return sse(Array(15).fill({ inlineData: { mimeType: 'audio/l16; rate=24000', data: tone() } }), 25); }
    if (JSON.stringify(b.contents).includes('audio/wav')) { m.stt++; m.log.push([at, 'stt']); await wait(200); return json({ candidates: [{ content: { parts: [{ text: 'Ich habe gestern einen Freund besucht.' }] } }] }); }
    if (gen.responseJsonSchema) return json({ candidates: [{ content: { parts: [{ text: JSON.stringify(fake(gen.responseJsonSchema)) }] } }] });
    m.llm++; m.log.push([at, 'llm']);
    return sse([{ text: 'Das klingt schön! ' }, { text: 'Was hast du danach gemacht?' }, { text: '\n§ES: ¡Qué bien!\n§HINT: Ich war müde.\n§FIN: no\n§EVAL: ok\n§COR:\n§NOTA: Muy bien.' }], 60);
  };
})();
