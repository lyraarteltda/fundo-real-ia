/**
 * Fundo Real IA — o Olhar da IA (opcional, chave OpenRouter do membro).
 * Para a IA vão SÓ: 3 quadros reduzidos da montagem (JPEG de no máximo 640 px no lado maior), a foto do
 * lugar reduzida e os números que a ferramenta já mediu. Nunca o vídeo, nunca o áudio, nunca a foto
 * original, nunca nome de arquivo, e-mail ou telefone. A resposta é uma segunda opinião: cada ponto tem
 * que citar um quadro enviado (a ferramenta confere) e o carimbo continua vindo só das medidas.
 * O cliente OpenRouter é o do Revisor de Vídeo IA (tempo esgotado pelo nosso relógio, espera para os
 * grátis, JSON com escada de conserto, COR-034/035/125/126).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.FundoIA = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; }
  // O modelo às vezes devolve a quebra de linha escapada duas vezes ("\\n"): vira texto cru na tela (COR-126).
  function semEscapes(s) { return String(s || '').replace(/\\r\\n|\\[nr]/g, '\n').replace(/\\t/g, ' '); }
  function limpa(v, n) { return clip(semEscapes(String(v == null ? '' : v)).replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), n); }
  function stripToObject(s) {
    s = String(s).replace(/```json/gi, '').replace(/```/g, '').trim();
    var a = s.indexOf('{'), b = s.lastIndexOf('}');
    if (a !== -1 && b !== -1 && b > a) s = s.slice(a, b + 1);
    return s;
  }
  function tryParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
  function balancedObject(s) {
    s = String(s); var start = s.indexOf('{'); if (start === -1) return null;
    var depth = 0, inStr = false, esc = false;
    for (var i = start; i < s.length; i++) {
      var ch = s.charAt(i);
      if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
      if (ch === '"') inStr = true;
      else if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') { depth--; if (depth === 0) return s.slice(start, i + 1); }
    }
    return null;
  }
  var ASPAS_D = new RegExp('[' + String.fromCharCode(0x201c, 0x201d) + ']', 'g');
  var ASPAS_S = new RegExp('[' + String.fromCharCode(0x2018, 0x2019) + ']', 'g');
  function parseJSONLadder(raw) {
    var s = stripToObject(raw), o = tryParse(s); if (o) return o;
    var b = balancedObject(String(raw).replace(/```json/gi, '').replace(/```/g, ''));
    if (b) { o = tryParse(b); if (o) return o; o = tryParse(b.replace(/,\s*([}\]])/g, '$1')); if (o) return o; }
    var s2 = s.replace(/,\s*([}\]])/g, '$1'); o = tryParse(s2); if (o) return o;
    var s3 = s2.replace(/[\x00-\x1f]+/g, ' '); o = tryParse(s3); if (o) return o;
    var s4 = s3.replace(ASPAS_D, '"').replace(ASPAS_S, "'"); o = tryParse(s4); if (o) return o;
    return null;
  }

  // ───────────────────────── o pedido
  var MAX_QUADROS = 3;
  var CONTROLES = '«Tolerância da cor», «Limpar a borda», «Suavizar a borda», «Tirar a cor da borda», «Casar a cor da luz», «Casar o brilho», «Luz do fundo na borda», «Desfoque do fundo», «Grão», «Câmera na mão», «Tamanho do avatar», «Zoom do fundo» e a marca laranja que posiciona o avatar';
  /**
   * dados: { formato: 'Reels 9:16', numeros: {...}, foto: 'data:image/jpeg;base64,...' (opcional),
   *          quadros: [{ id: 'Q1', tempo: '0:02,0', src: 'data:image/jpeg;base64,...' }] }
   */
  function olharMessages(dados) {
    var qs = (dados.quadros || []).filter(function (q) { return q && /^data:image\/jpeg;base64,/.test(q.src); }).slice(0, MAX_QUADROS);
    var temFoto = !!(dados.foto && /^data:image\/jpeg;base64,/.test(dados.foto));
    var sistema = 'Você é um diretor de fotografia brasileiro que confere montagens: um avatar de IA (HeyGen), recortado do fundo original, colocado na frente da FOTO de um lugar real. ' +
      'O objetivo é que pareça filmado ali, sem cara de montagem. Você recebe QUADROS da montagem (Q1, Q2…, com o tempo de cada um)' + (temFoto ? ', a FOTO do lugar sozinha (F), como o membro tirou: ANTES do desfoque, do grão e do zoom que a ferramenta aplica, então use a F só para ver a luz e o lugar, e julgue o foco e a textura do fundo nos quadros Q,' : '') + ' e os NÚMEROS que a ferramenta já mediu. ' +
      'Olhe o que só as imagens mostram: o contorno (cabelo serrilhado ou borrado, faixa clara ou escura em volta do corpo, cor do fundo antigo na borda), a direção da luz (o rosto iluminado de um lado e a janela ou luminária da foto do outro), a sombra e o contato (o corpo parece apoiado no lugar ou flutuando), a escala e a perspectiva (a altura da câmera da foto combina com a altura dos olhos do avatar? o tamanho do corpo combina com os móveis e portas?), o foco (o fundo nítido demais para um rosto tão perto) e a textura (avatar liso por cima de uma foto com ruído). ' +
      'Não repita o que os números já dizem e não invente números. Se não vir problema, diga que não viu: não force defeitos. Cada ponto TEM que citar os quadros em que aparece (Q1 a Q' + Math.max(1, qs.length) + (temFoto ? ' ou F' : '') + '). ' +
      'No conserto, use os controles da ferramenta pelo nome (' + CONTROLES + ') ou diga o que mudar na foto do lugar ou no HeyGen. ' +
      'A ferramenta não desenha sombra: quando faltar sombra ou contato com o lugar, o conserto é posicionar (a marca laranja, «Tamanho do avatar») ou usar outra foto do lugar, com espaço livre atrás do avatar e sem parede ou móvel colado onde a sombra cairia; nunca «adicionar sombra». ' +
      'Escreva em português do Brasil, frases curtas, sem jargão. Responda APENAS com um objeto JSON, sem markdown.';
    var texto = 'FORMATO DO VÍDEO: ' + clip(dados.formato || 'não informado', 60) + '\n' +
      'NÚMEROS MEDIDOS PELA FERRAMENTA:\n' + JSON.stringify(dados.numeros || {}) + '\n\n' +
      'As imagens vêm a seguir, cada uma com o rótulo antes.\n\n' +
      'Responda no formato:\n' +
      '{"resumo": "2 ou 3 frases: passa por filmado no lugar? o que mais denuncia a montagem",' +
      ' "pontos": [{"quadros": ["Q2"], "area": "contorno | cabelo | luz | cor | sombra | escala | perspectiva | foco | textura | outro", "gravidade": "alta | média | baixa", "o_que_se_ve": "o que aparece na imagem", "por_que_denuncia": "por que entrega que é montagem", "conserto": "o controle a mexer (e para que lado) ou o que mudar na foto ou no HeyGen"}] (de 0 a 6 pontos, do mais grave para o menos grave),' +
      ' "o_que_esta_bom": ["...", "..."] (de 1 a 4 itens)}';
    var conteudo = [{ type: 'text', text: texto }];
    qs.forEach(function (q) {
      conteudo.push({ type: 'text', text: q.id + ' · ' + clip(q.tempo || '', 16) });
      conteudo.push({ type: 'image_url', image_url: { url: q.src } });
    });
    if (temFoto) {
      conteudo.push({ type: 'text', text: 'F · a foto do lugar sem o avatar, como foi tirada (antes do desfoque, do grão e do zoom da ferramenta)' });
      conteudo.push({ type: 'image_url', image_url: { url: dados.foto } });
    }
    return [{ role: 'system', content: sistema }, { role: 'user', content: conteudo }];
  }

  var AREAS = ['contorno', 'cabelo', 'luz', 'cor', 'sombra', 'escala', 'perspectiva', 'foco', 'textura', 'outro'];
  function normId(x) {
    var s = String(x == null ? '' : x).toUpperCase().trim();
    if (/^F\b|FOTO/.test(s)) return 'F';
    var m = s.match(/Q?\s*(\d{1,2})/);
    return m ? 'Q' + Number(m[1]) : '';
  }
  function gravidade(g) {
    var s = String(g || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (/alta|grave|high/.test(s)) return 'alta';
    if (/baixa|leve|low/.test(s)) return 'baixa';
    return 'media';
  }
  function area(a) {
    var s = limpa(a, 40).toLowerCase();
    for (var i = 0; i < AREAS.length; i++) if (s.indexOf(AREAS[i]) >= 0) return AREAS[i];
    if (/borda|halo|recorte/.test(s)) return 'contorno';
    if (/ilumina|brilho|exposi/.test(s)) return 'luz';
    if (/tamanho|propor/.test(s)) return 'escala';
    if (/desfoque|nitid/.test(s)) return 'foco';
    if (/grao|ruido|liso/.test(s)) return 'textura';
    return s || 'outro';
  }
  /**
   * Normaliza a resposta e CONFERE os quadros citados: ponto que não cita nenhum quadro enviado é
   * descartado (e contado). Devolve null se não houver nada para mostrar.
   */
  function normalizaOlhar(o, idsValidos) {
    if (!o || typeof o !== 'object') return null;
    var validos = {}; (idsValidos || []).forEach(function (id) { validos[id] = true; });
    var descartados = 0, ordem = { alta: 0, media: 1, baixa: 2 };
    var pontos = (Array.isArray(o.pontos) ? o.pontos : []).map(function (p) {
      if (!p || typeof p !== 'object') return null;
      var qs = (Array.isArray(p.quadros) ? p.quadros : [p.quadros]).map(normId).filter(function (id, i, arr) { return id && validos[id] && arr.indexOf(id) === i; });
      if (!qs.length) { descartados++; return null; }
      var ver = limpa(p.o_que_se_ve || p.oQueSeVe, 360), porque = limpa(p.por_que_denuncia || p.por_que_importa || p.porQue, 360);
      if (!ver && !porque) { descartados++; return null; }
      qs.sort(function (a, b) { return a === 'F' ? 1 : b === 'F' ? -1 : Number(a.slice(1)) - Number(b.slice(1)); });
      return { quadros: qs, area: area(p.area), gravidade: gravidade(p.gravidade), oQueSeVe: ver, porQue: porque, conserto: limpa(p.conserto, 360) };
    }).filter(Boolean).slice(0, 6);
    pontos.sort(function (a, b) { return ordem[a.gravidade] - ordem[b.gravidade]; });
    var bom = (Array.isArray(o.o_que_esta_bom) ? o.o_que_esta_bom : []).map(function (x) { return limpa(x, 240); }).filter(function (x) { return x.length >= 3; }).slice(0, 4);
    var res = { resumo: limpa(o.resumo, 600), pontos: pontos, bom: bom, descartados: descartados };
    if (!res.resumo && !res.pontos.length && !res.bom.length) return null;
    return res;
  }

  // ───────────────────────── cliente OpenRouter (igual ao do Banco de Voz IA)
  var OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
  function abortError() { var e = new Error('Interrompido.'); e.aborted = true; return e; }
  function friendlyError(status, msg, model) {
    if (status === 401) return 'Chave inválida ou sem permissão. Confira a sua chave da OpenRouter.';
    if (status === 402) return 'Créditos insuficientes na sua conta da OpenRouter. Escolha um modelo grátis ou recarregue.';
    if (status === 429) return 'O modelo "' + model + '" está no limite de uso agora. Espere um pouco ou escolha outro modelo.';
    if (status === 413) return 'As imagens ficaram grandes demais para o modelo "' + model + '". Escolha outro modelo.';
    if (status === 404 || /not a valid model|model not found|no endpoints found/i.test(msg)) return 'O modelo "' + model + '" não está disponível na OpenRouter agora. Escolha outro.';
    if (status === 400 && /image|vision|multimodal|modalit/i.test(msg)) return 'O modelo "' + model + '" não aceitou as imagens. Escolha outro modelo da lista.';
    if (status === 400 && /context|too long|maximum/i.test(msg)) return 'O pedido ficou grande demais para o modelo "' + model + '". Escolha outro modelo.';
    if (status === 403) return 'A OpenRouter recusou o pedido (' + clip(msg, 120) + ').';
    return 'Erro ' + status + ' da OpenRouter' + (msg ? ': ' + clip(msg, 160) : '.');
  }
  function ehGratis(model) { return /:free$/.test(String(model)); }
  function makeOpenRouter(opts) {
    var fetchImpl = opts.fetch || (typeof fetch !== 'undefined' ? fetch.bind(root) : null);
    var limiter = opts.limiter || function (fn) { return fn(); };
    var stats = { chamadas: 0, custo: 0 };
    var waitScale = opts.waitScale == null ? 1 : opts.waitScale;
    function sleep(ms, signal) {
      return new Promise(function (resolve, reject) {
        var t = setTimeout(resolve, ms * waitScale);
        if (signal) signal.addEventListener('abort', function () { clearTimeout(t); reject(abortError()); }, { once: true });
      });
    }
    function oneCall(req, body) {
      if (req.signal && req.signal.aborted) return Promise.reject(abortError());
      var ctrl = new AbortController(), expirou = false;
      var timer = setTimeout(function () { expirou = true; ctrl.abort(); }, opts.timeoutMs || 170000);
      var onAbort = function () { ctrl.abort(); };
      if (req.signal) req.signal.addEventListener('abort', onAbort);
      var headers = { 'Authorization': 'Bearer ' + opts.key, 'Content-Type': 'application/json' };
      if (opts.referer) headers['HTTP-Referer'] = opts.referer;
      if (opts.title) headers['X-Title'] = opts.title; // só ASCII
      function done() { clearTimeout(timer); if (req.signal) req.signal.removeEventListener('abort', onAbort); }
      return fetchImpl(OPENROUTER_URL, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctrl.signal }).then(function (r) {
        return r.text().then(function (txt) { return { r: r, txt: txt }; });
      }).then(function (x) {
        done();
        var r = x.r, txt = x.txt;
        if (!r.ok) {
          var msg = ''; try { var j = JSON.parse(txt); msg = (j.error && (j.error.message || j.error)) || ''; } catch (e) {}
          var err = new Error(friendlyError(r.status, String(msg), body.model));
          err.httpStatus = r.status; err.retryable = (r.status === 429 || r.status >= 500); err.fatal = (r.status === 401 || r.status === 402 || r.status === 404);
          throw err;
        }
        var data = tryParse(txt) || {}, choice = (data.choices && data.choices[0]) || {}, content = (choice.message && choice.message.content) || '', usage = data.usage || {};
        if (data.error) { var e2 = new Error(friendlyError(data.error.code || 500, String(data.error.message || ''), body.model)); e2.retryable = true; throw e2; }
        stats.chamadas += 1;
        if (typeof usage.cost === 'number') stats.custo += usage.cost;
        return { texto: String(content || ''), custo: usage.cost || 0, fim: choice.finish_reason || '' };
      }, function (err) {
        done();
        if (req.signal && req.signal.aborted) throw abortError();
        var tempo = expirou || !!(err && err.name === 'AbortError');
        var e = new Error(tempo
          ? 'O modelo demorou demais para responder (mais de ' + Math.round((opts.timeoutMs || 170000) / 1000) + ' s). Tente de novo ou escolha outro modelo.'
          : 'Falha de rede ao falar com a OpenRouter. Verifique a sua conexão.');
        e.timeout = tempo; e.retryable = !tempo; throw e;
      });
    }
    function chat(req) {
      var body = { model: req.model, messages: req.messages, temperature: req.temperature == null ? 0.3 : req.temperature, max_tokens: req.maxTokens || 16000, usage: { include: true } };
      var isDeepSeek = String(req.model).indexOf('deepseek/') === 0;
      if (req.reasoning && !isDeepSeek && !ehGratis(req.model)) body.reasoning = { effort: req.reasoning }; // COR-034/035
      var attempt = 0, emptyRetried = false;
      function go() {
        return limiter(function () { return oneCall(req, body); }).then(function (res) {
          if (!res.texto.trim() && !emptyRetried) { emptyRetried = true; if (body.reasoning) delete body.reasoning; return go(); } // COR-035
          return res;
        }, function (e) {
          if (e && e.aborted) throw e;
          if (e && e.retryable && attempt < 2) {
            attempt += 1;
            var wait = e.httpStatus === 429 ? (attempt === 1 ? 9000 : 18000) : (attempt === 1 ? 1500 : 4000);
            if (req.onWait) req.onWait(wait, e);
            return sleep(wait, req.signal).then(go);
          }
          throw e;
        });
      }
      return go();
    }
    function chatJSON(req) {
      return chat(req).then(function (res) {
        var obj = parseJSONLadder(res.texto);
        if (obj) return { obj: obj, custo: res.custo };
        var strict = req.messages.concat([
          { role: 'assistant', content: clip(res.texto, 2000) },
          { role: 'user', content: 'Sua resposta anterior NÃO era um JSON válido. Responda novamente APENAS com o objeto JSON pedido, com aspas retas ("), sem markdown, sem comentários, sem texto antes ou depois.' }
        ]);
        return chat(Object.assign({}, req, { messages: strict, temperature: 0.1 })).then(function (res2) {
          var obj2 = parseJSONLadder(res2.texto);
          if (obj2) return { obj: obj2, custo: (res.custo || 0) + (res2.custo || 0) };
          var e = new Error('O modelo não devolveu uma resposta válida duas vezes seguidas. Tente de novo ou escolha outro modelo.');
          e.badJSON = true; throw e;
        });
      });
    }
    return { chat: chat, chatJSON: chatJSON, stats: stats };
  }

  return {
    MAX_QUADROS: MAX_QUADROS, olharMessages: olharMessages, normalizaOlhar: normalizaOlhar, normId: normId,
    parseJSONLadder: parseJSONLadder, semEscapes: semEscapes, makeOpenRouter: makeOpenRouter, friendlyError: friendlyError
  };
});
