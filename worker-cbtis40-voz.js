// Cloudflare Worker "cbtis40-voz" (versión 2, 15 dic 2026).
// 1) GET  /          → permiso temporal (10 min) de Azure Speech, como antes.
// 2) POST /evaluar   → recibe la grabación completa (WAV 16 kHz) del alumno,
//    la manda a Azure con la llave y regresa la calificación de pronunciación.
//    ?ref=texto esperado. Sin ref (preguntas abiertas): primero transcribe y
//    luego califica contra lo que dijo.
// La llave se guarda en Cloudflare como secreto AZURE_SPEECH_KEY
// (Settings → Variables and Secrets). Nunca va en este código.
const REGION = 'eastus';
const ALLOWED_ORIGINS = ['https://jorgesand1.github.io', 'https://cbtis40-ingles.pages.dev'];
const STT = `https://${REGION}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US&format=detailed`;

function pronHeader(ref) {
  const json = JSON.stringify({ ReferenceText: ref, GradingSystem: 'HundredMark', Granularity: 'Phoneme',
    Dimension: 'Comprehensive', EnableMiscue: true, PhonemeAlphabet: 'IPA', EnableProsodyAssessment: true });
  let bin = '';
  new TextEncoder().encode(json).forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin);
}

async function recognize(env, audio, ref) {
  const headers = {
    'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY,
    'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000',
    'Accept': 'application/json'
  };
  if (ref) headers['Pronunciation-Assessment'] = pronHeader(ref);
  const r = await fetch(STT, { method: 'POST', headers, body: audio });
  return { status: r.status, text: await r.text() };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = ALLOWED_ORIGINS.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': allowed ? origin : ALLOWED_ORIGINS[0],
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Vary': 'Origin'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (!allowed) return new Response('No permitido', { status: 403, headers: cors });

    const url = new URL(request.url);
    if (request.method === 'POST' && url.pathname === '/evaluar') {
      const audio = await request.arrayBuffer();
      if (audio.byteLength < 1000 || audio.byteLength > 1500000)
        return new Response('{"RecognitionStatus":"AudioInvalido"}', { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } });
      const ref = (url.searchParams.get('ref') || '').slice(0, 300);
      let res = await recognize(env, audio, ref);
      if (!ref && res.status === 200) {
        try {
          const j = JSON.parse(res.text);
          if (j.RecognitionStatus === 'Success' && /[a-z]/i.test(j.DisplayText || '')) res = await recognize(env, audio, j.DisplayText);
        } catch (e) {}
      }
      return new Response(res.text, { status: res.status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
    }

    const r = await fetch(`https://${REGION}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, {
      method: 'POST',
      headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY, 'Content-Length': '0' }
    });
    if (!r.ok) return new Response('Azure no respondió', { status: 502, headers: cors });
    const token = await r.text();
    return new Response(JSON.stringify({ token, region: REGION }), {
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
    });
  }
};
