/**
 * Fundo Real IA — camada de mídia (módulo ES).
 *
 * Abre o vídeo do avatar no PRÓPRIO navegador com o Mediabunny (vendor/, MPL-2.0, sem eval nem
 * WebAssembly) e o WebCodecs: lê a ficha (inclusive se o WebM traz transparência), entrega quadros
 * para a mesa de montagem e regrava o MP4 final (H.264 + AAC) com cada quadro montado sobre o fundo.
 * Nada sai do computador.
 *
 * Sob a CSP (worker-src 'self'), o Mediabunny recebe a URL do worker dele (vendor/mediabunny.worker.js)
 * em vez de criar um worker de blob:.
 */
import * as MB from './vendor/mediabunny.min.mjs';

globalThis[Symbol.for('mediabunny:workerUrl')] = new URL('./vendor/mediabunny.worker.js', import.meta.url).href;

function erro(codigo, msg) { const e = new Error(msg); e.codigo = codigo; return e; }
function parado() { const e = new Error('Interrompido.'); e.parado = true; return e; }

async function suporte() {
  const webcodecs = typeof VideoDecoder !== 'undefined' && typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  let webgl2 = false;
  try { const c = document.createElement('canvas'); webgl2 = !!c.getContext('webgl2'); } catch (e) { webgl2 = false; }
  let avc = false, aac = false;
  if (webcodecs) {
    try { avc = await MB.canEncodeVideo('avc', { width: 1080, height: 1920 }); } catch (e) { avc = false; }
    try { aac = await MB.canEncodeAudio('aac'); } catch (e) { aac = false; }
  }
  return { webcodecs, webgl2, avc, aac };
}

function entrada(arquivo) { return new MB.Input({ source: new MB.BlobSource(arquivo), formats: MB.ALL_FORMATS }); }
function fecha(input) { try { if (input && typeof input.dispose === 'function') input.dispose(); } catch (e) { /* já fechado */ } }

/** Abre o vídeo e devolve a sessão { input, video, audio, ficha, sink, t0 }. Lança erro com codigo. */
async function abre(arquivo) {
  const input = entrada(arquivo);
  let v, a;
  try {
    [v, a] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
  } catch (e) {
    fecha(input);
    throw erro('formato', 'Não deu para abrir este arquivo como vídeo. Use MP4, MOV ou WebM.');
  }
  if (!v) { fecha(input); throw erro('sem-video', 'Este arquivo não tem imagem de vídeo.'); }
  const duracao = await input.computeDuration().catch(() => 0);
  if (!(duracao > 0)) { fecha(input); throw erro('vazio', 'Não deu para ler a duração deste vídeo: ele parece vazio ou incompleto. Baixe de novo do HeyGen e traga o arquivo inteiro.'); }
  let fps = 0;
  try { const st = await v.computePacketStats(120); fps = st.averagePacketRate || 0; } catch (e) { fps = 0; }
  const decV = await v.canDecode().catch(() => false);
  let temAlfa = false;
  try { temAlfa = !!(await v.canBeTransparent()); } catch (e) { temAlfa = false; }
  const decA = a ? await a.canDecode().catch(() => false) : false;
  const t0 = await v.getFirstTimestamp().catch(() => 0);
  const ficha = {
    nome: arquivo.name || 'avatar', tamanho: arquivo.size || 0,
    w: v.displayWidth, h: v.displayHeight, rotacao: v.rotation || 0,
    duracao, fps: fps ? Math.round(fps * 100) / 100 : 0,
    codec: v.codec || '', temAlfa,
    temAudio: !!a, audioCodec: a ? (a.codec || '') : '', decodificaVideo: !!decV, decodificaAudio: !!decA
  };
  if (!decV) { fecha(input); throw erro('codec', 'Este navegador não decodifica o vídeo (' + (ficha.codec || 'codec desconhecido') + '). Baixe do HeyGen em MP4 (H.264) ou WebM.'); }
  const sink = new MB.VideoSampleSink(v);
  return { input, video: v, audio: a, ficha, sink, t0 };
}

// Um quadro do Mediabunny vira algo que o WebGL aceita. Com rotação gravada no arquivo, desenha girado num canvas.
let canvasGiro = null;
function paraTextura(amostra) {
  const rot = amostra.rotation || 0;
  if (!rot) {
    const f = amostra.toVideoFrame();
    return { fonte: f, w: f.displayWidth, h: f.displayHeight, solta: () => f.close() };
  }
  const w = amostra.displayWidth, h = amostra.displayHeight;
  if (!canvasGiro) canvasGiro = document.createElement('canvas');
  if (canvasGiro.width !== w) canvasGiro.width = w;
  if (canvasGiro.height !== h) canvasGiro.height = h;
  const ctx = canvasGiro.getContext('2d', { alpha: true });
  ctx.clearRect(0, 0, w, h);
  amostra.drawWithFit(ctx, { fit: 'fill' });
  return { fonte: canvasGiro, w, h, solta: () => {} };
}

/** O quadro no tempo t (s, a partir do início). Devolve { fonte, w, h, t, solta } ou null. */
async function quadro(sessao, t) {
  const amostra = await sessao.sink.getSample(sessao.t0 + Math.max(0, t));
  if (!amostra) return null;
  try {
    const q = paraTextura(amostra);
    q.t = Math.max(0, amostra.timestamp - sessao.t0);
    return q;
  } finally { amostra.close(); }
}

/** Percorre os quadros de t0 a t1 chamando cada(q) — para a prévia tocando. */
async function percorre(sessao, t0, t1, cada, parar) {
  for await (const amostra of sessao.sink.samples(sessao.t0 + t0, sessao.t0 + t1)) {
    try {
      if (parar && parar()) break;
      const q = paraTextura(amostra);
      q.t = Math.max(0, amostra.timestamp - sessao.t0);
      try { await cada(q); } finally { q.solta(); }
    } finally { amostra.close(); }
  }
}

/**
 * Regrava: cada quadro do vídeo do avatar passa por monta(q) — que desenha no canvas da mesa — e o
 * canvas vai para o codificador H.264; o áudio vira AAC. op: { canvas, W, H, onProgresso, registraCancelar }.
 * Devolve o ArrayBuffer do MP4.
 */
async function exporta(arquivo, monta, op) {
  const input = entrada(arquivo);
  try {
    const t0 = await (await input.getPrimaryVideoTrack()).getFirstTimestamp().catch(() => 0);
    const output = new MB.Output({ format: new MB.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new MB.BufferTarget() });
    let quadros = 0, semAlfa = 0;
    const conv = await MB.Conversion.init({
      input, output,
      video: {
        codec: 'avc', bitrate: MB.QUALITY_HIGH, forceTranscode: true, alpha: 'keep',
        processedWidth: op.W, processedHeight: op.H,
        process: async (amostra) => {
          const q = paraTextura(amostra);
          q.t = Math.max(0, amostra.timestamp - t0);
          try { await monta(q); } finally { q.solta(); }
          quadros++;
          return op.canvas;
        }
      },
      audio: { codec: 'aac', bitrate: MB.QUALITY_HIGH }
    });
    if (!conv.isValid) {
      const motivos = (conv.discardedTracks || []).map((d) => d.reason).join(', ');
      throw erro('regravar', 'Não deu para gravar o MP4 (' + (motivos || 'formato não aceito') + '). Use o Chrome ou o Edge num computador.');
    }
    const usados = (conv.utilizedTracks || []).map((t) => t.type);
    if (usados.indexOf('video') < 0) throw erro('regravar', 'A gravação perderia a imagem deste vídeo, então foi cancelada.');
    if (op.onProgresso) conv.onProgress = (p) => op.onProgresso(p);
    if (op.registraCancelar) op.registraCancelar(() => conv.cancel());
    await conv.execute();
    return { buffer: output.target.buffer, quadros, semAlfa, comAudio: usados.indexOf('audio') >= 0 };
  } catch (e) {
    if (e && (e.name === 'ConversionCanceledError' || /cancel/i.test(e.message || ''))) throw parado();
    throw e;
  } finally { fecha(input); }
}

/** Mede um MP4 pronto (para conferir o que foi gravado). */
async function confereSaida(buffer) {
  const input = new MB.Input({ source: new MB.BufferSource(buffer), formats: MB.ALL_FORMATS });
  try {
    const [v, a] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
    const dur = await input.computeDuration();
    return { w: v ? v.displayWidth : 0, h: v ? v.displayHeight : 0, codec: v ? v.codec : '', audio: a ? a.codec : '', duracao: dur };
  } finally { fecha(input); }
}

window.FundoMedia = { versao: 1, mediabunny: '1.66.7', suporte, abre, fecha, quadro, percorre, exporta, confereSaida };
document.dispatchEvent(new CustomEvent('fundo:media-pronta'));
