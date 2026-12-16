/**
 * Fundo Real IA — interface (Caderno de Locação).
 * O motor (fundo-engine.js) mede e decide; a mesa (fundo-gl.js, WebGL2) recorta e monta cada quadro; a
 * camada de mídia (fundo-media.js, módulo com o Mediabunny) abre o vídeo e grava o MP4; o caderno
 * (fundo-caderno.js) guarda as fotos do lugar neste navegador; o Olhar da IA (fundo-ia.js) manda só
 * quadros reduzidos e números, com a chave do membro. O vídeo não sai do navegador.
 */
(function () {
  'use strict';
  var E = window.FundoEngine, CAD = window.FundoCaderno, IA = window.FundoIA;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var PREFIXO = 'fundo-real-ia_', PREFS = PREFIXO + 'prefs', AVISO_APAGADO = PREFIXO + 'apagado';
  var SVGNS = 'http://www.w3.org/2000/svg';
  var FILA_MAX = 20;
  var FAIXAS = {
    tolerancia: [0, 100, '%'], tirarCor: [0, 100, '%'], limpar: [0, 100, '%'], suavizar: [0, 100, '%'],
    casarCor: [0, 100, '%'], casarBrilho: [0, 100, '%'], luzBorda: [0, 100, '%'],
    desfoque: [0, 100, '%'], grao: [0, 100, '%'], camera: [0, 100, '%'],
    tamanho: [40, 200, '%'], zoomFundo: [100, 300, '%']
  };
  var DO_RECORTE = { tolerancia: 1, tirarCor: 1, limpar: 1, suavizar: 1 };

  var ctl = Object.assign({}, E.PADRAO);
  var P = { fundoFixo: null };
  var S = novoEstado();
  var G = null, wired = false, toastT = null, idSeq = 0;
  var urlsProntas = [];

  function novoEstado() {
    return {
      fila: [], atual: null, sessao: null, analise: null,
      fundos: [], escolhido: null, fundoId: null, foto: null,
      t: 0, tocando: false, pararToque: false, gravando: false, cancelar: null, pararFila: false,
      split: -1, itens: null, corr: null, olhar: null, ctrlIA: null, carregando: false
    };
  }

  // ───────────────────────── utilidades
  function toast(msg, erro) {
    var t = $('#toast'); if (!t) return;
    t.textContent = msg; t.className = 'toast' + (erro ? ' is-error' : ''); t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, erro ? 7000 : 4200);
  }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function sv(tag, attrs) { var e = document.createElementNS(SVGNS, tag); Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); }); return e; }
  function icone(id) { var s = sv('svg', { 'aria-hidden': 'true' }); s.appendChild(sv('use', { href: '#' + id })); return s; }
  function status(sel, msg, tipo) { var s = $(sel); if (!s) return; s.textContent = msg || ''; s.className = 'status' + (tipo ? ' ' + tipo : ''); }
  function baixa(href, nome) { var a = document.createElement('a'); a.href = href; a.download = nome; a.rel = 'noopener'; document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 0); }
  function nomeBonito(n) { return String(n || 'foto').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 28) || 'foto'; }
  function espera(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function quadroLivre() { return new Promise(function (r) { requestAnimationFrame(function () { r(); }); }); }
  function debounce(fn, ms) { var t = 0; return function () { clearTimeout(t); t = setTimeout(fn, ms); }; }
  function erroTexto(e) { return (e && e.message) || String(e || 'erro desconhecido'); }
  function formato() { return E.FORMATOS[ctl.formato] || E.FORMATOS.reels; }

  function salvaPrefs() { try { localStorage.setItem(PREFS, JSON.stringify({ ctl: ctl, fundoFixo: P.fundoFixo })); } catch (e) { /* sem localStorage */ } }
  var salvaPrefsDepois = debounce(salvaPrefs, 400);
  function lePrefs() {
    try {
      var o = JSON.parse(localStorage.getItem(PREFS) || 'null');
      if (!o || typeof o !== 'object') return;
      var c = o.ctl || {};
      Object.keys(FAIXAS).forEach(function (k) { var v = Number(c[k]); if (isFinite(v)) ctl[k] = E.limita(v, FAIXAS[k][0], FAIXAS[k][1]); });
      if (E.FORMATOS[c.formato]) ctl.formato = c.formato;
      if (typeof c.rodizio === 'boolean') ctl.rodizio = c.rodizio;
      ['x', 'base', 'fundoX', 'fundoY'].forEach(function (k) { var v = Number(c[k]); if (isFinite(v)) ctl[k] = v; });
      var tm = Number(c.tamanhoMembro); if (isFinite(tm) && tm > 0) ctl.tamanhoMembro = E.limita(tm, 40, 200);
      ctl.x = E.limita(ctl.x, 0.05, 0.95); ctl.base = E.limita(ctl.base, 0.35, 1.3);
      if (typeof o.fundoFixo === 'string') P.fundoFixo = o.fundoFixo;
    } catch (e) { /* preferências estragadas: fica o padrão */ }
  }

  // ───────────────────────── camada de mídia (módulo)
  var mediaPronta = new Promise(function (res) {
    if (window.FundoMedia) res(window.FundoMedia);
    else document.addEventListener('fundo:media-pronta', function () { res(window.FundoMedia); }, { once: true });
  });
  function media() {
    return Promise.race([mediaPronta, new Promise(function (_, rej) {
      setTimeout(function () { rej(new Error('O leitor de vídeo não carregou. Recarregue a página no Chrome ou no Edge, num computador.')); }, 15000);
    })]);
  }

  // ───────────────────────── controles
  function montaControles() {
    $$('.controle[data-c]').forEach(function (box) {
      var c = box.getAttribute('data-c'), f = FAIXAS[c]; if (!f || box.children.length) return;
      var id = 'c-' + c;
      var topo = el('div', 'controle-topo');
      var lab = el('label', null, E.CONTROLES[c]); lab.setAttribute('for', id);
      var out = el('output', null, ''); out.id = id + '-v'; out.setAttribute('for', id);
      topo.appendChild(lab); topo.appendChild(out);
      var r = el('input'); r.type = 'range'; r.id = id; r.min = f[0]; r.max = f[1]; r.step = 1; r.value = ctl[c];
      r.addEventListener('input', function () { mudaControle(c, Number(r.value)); });
      r.addEventListener('change', function () { salvaPrefs(); });
      box.appendChild(topo); box.appendChild(r);
    });
    sincronizaControles();
  }
  function sincronizaControles() {
    Object.keys(FAIXAS).forEach(function (c) {
      var r = $('#c-' + c), o = $('#c-' + c + '-v'); if (!r) return;
      r.value = ctl[c];
      var f = FAIXAS[c]; r.style.setProperty('--p', ((ctl[c] - f[0]) / (f[1] - f[0]) * 100) + '%');
      if (o) o.textContent = ctl[c] + f[2];
    });
    $('#rodizio').checked = !!ctl.rodizio;
  }
  function mudaControle(c, v) {
    ctl[c] = v;
    if (c === 'tamanho') ctl.tamanhoMembro = v;  // o tamanho que o membro escolheu; o mínimo do quadro só sobe por cima dele
    var f = FAIXAS[c], r = $('#c-' + c), o = $('#c-' + c + '-v');
    if (r) r.style.setProperty('--p', ((v - f[0]) / (f[1] - f[0]) * 100) + '%');
    if (o) o.textContent = v + f[2];
    if (!pronto()) return;
    olharVelho();
    pedeQuadro(DO_RECORTE[c] ? 'recorte' : 'monta');
    salvaPrefsDepois();
  }
  function realcaControle(c) {
    var box = $('.controle[data-c="' + c + '"]'); if (!box) return;
    box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    box.classList.remove('piscando'); void box.offsetWidth; box.classList.add('piscando');
    var r = $('#c-' + c); if (r && !r.disabled) setTimeout(function () { r.focus({ preventScroll: true }); }, 350);
  }

  // ───────────────────────── a mesa (WebGL2)
  function mesa() {
    if (G) return G;
    G = window.FundoGL.cria($('#tela'));
    return G;
  }
  function pronto() { return !!(G && S.sessao && S.analise && S.foto); }

  var pendente = null, agendado = false;
  /** Pede um redesenho: 'quadro' (novo quadro do vídeo), 'recorte' (refaz o recorte), 'monta' (só a montagem). */
  function pedeQuadro(nivel) {
    var ordem = { monta: 1, recorte: 2, analise: 3 };
    if (!pendente || ordem[nivel] > ordem[pendente]) pendente = nivel;
    if (agendado) return;
    agendado = true;
    requestAnimationFrame(function () {
      agendado = false;
      var n = pendente; pendente = null;
      if (!pronto() || S.gravando) return;
      try {
        aplicaParametros();
        if (n !== 'monta') G.recorta();
        mede();
        G.monta({ split: S.split, seed: 7 });
        posicionaMarca();
        confereDepois(n === 'recorte' || n === 'analise');
      } catch (e) { mostraErroMesa(e); }
    });
  }
  function mostraErroMesa(e) {
    if (G && G.perdido()) toast('A placa de vídeo do navegador reiniciou. Recarregue a página para continuar.', true);
    else toast('A prévia falhou: ' + erroTexto(e), true);
  }

  /**
   * Onde o vídeo do avatar corta o corpo (cintura, mão na borda, cabelo no topo), o corte fica fora do quadro:
   * a marca só vai até aí (E.limitesDoQuadro) e, se o vídeo corta lados opostos, o tamanho sobe até o mínimo
   * que esconde os dois cortes. A nota do Enquadramento diz isso ao membro.
   */
  function ajustaAoQuadro() {
    var A = S.analise, ficha = S.sessao.ficha;
    // o tamanho vale o que o membro escolheu, ou o mínimo deste formato e deste vídeo se for maior
    // (trocar de formato ou de vídeo não deixa o tamanho preso no mínimo de antes)
    if (!ctl.tamanhoMembro) ctl.tamanhoMembro = ctl.tamanho;
    var escolhido = E.limita(ctl.tamanhoMembro, 40, 200);
    var lq0 = E.limitesDoQuadro(ctl.formato, ficha.w, ficha.h, A.corpo, Object.assign({}, ctl, { tamanho: escolhido }));
    var alvo = lq0.tamanhoMin > escolhido && lq0.tamanhoMin <= 200 ? lq0.tamanhoMin : escolhido;
    if (alvo !== ctl.tamanho) {
      if (alvo > escolhido) avisa('#enquadra-nota');
      ctl.tamanho = alvo;
      sincronizaControles();
      salvaPrefsDepois();
    }
    var lq = E.limitesDoQuadro(ctl.formato, ficha.w, ficha.h, A.corpo, ctl);
    S.lim = lq;
    S.pos = {
      x: lq.xMin <= lq.xMax ? E.limita(ctl.x, lq.xMin, lq.xMax) : (lq.xMin + lq.xMax) / 2,
      base: lq.baseMin <= lq.baseMax ? E.limita(ctl.base, lq.baseMin, lq.baseMax) : lq.baseMin
    };
    var n = $('#enquadra-nota'), txt = textoEnquadra(A.corpo, lq);
    if (n && n.textContent !== txt) { n.textContent = txt; n.hidden = !txt; }
    return S.pos;
  }
  function textoEnquadra(c, lq) {
    if (!c) return '';
    var onde = [];
    if (c.encostaBase) onde.push('embaixo');
    if (c.encostaEsq && c.encostaDir) onde.push('dos dois lados');
    else if (c.encostaEsq) onde.push('à esquerda');
    else if (c.encostaDir) onde.push('à direita');
    if (c.encostaTopo) onde.push('em cima');
    if (!onde.length) return '';
    var t = 'O vídeo corta o avatar ' + E.juntaE(onde) + '. Para a linha desse corte não aparecer, a marca só vai até onde ele fica fora do quadro';
    if (lq.tamanhoMin > 40) t += lq.tamanhoMin <= 200 ? ', e o tamanho mínimo aqui é ' + lq.tamanhoMin + '%' : ' (nem com 200% os dois cortes saem: veja a conferência)';
    return t + '.';
  }
  var avisos = {};
  function avisa(sel) {
    var d = $(sel); if (!d) return;
    d.classList.add('alerta');
    clearTimeout(avisos[sel]);
    avisos[sel] = setTimeout(function () { d.classList.remove('alerta'); }, 2600);
  }

  /** Passa tudo o que vem dos controles e das medidas para a mesa (sem desenhar). */
  function aplicaParametros() {
    var F = formato(), A = S.analise, ficha = S.sessao.ficha;
    G.tamanho(F.w, F.h);
    var lim = A.cor ? E.limitesRecorte(A.cor, ctl.tolerancia) : { dentro: 0.1, fora: 0.2 };
    var pos = ajustaAoQuadro();
    var ret = E.enquadra(ctl.formato, ficha.w, ficha.h, A.corpo, Object.assign({}, ctl, pos));
    S.ret = ret;
    var cam = E.camera(S.t, ctl.camera);
    G.parametros({
      temAlfa: ficha.temAlfa, key: A.cor ? [A.cor.cb, A.cor.cr] : [0, 0], keyRGB: A.cor ? [A.cor.r / 255, A.cor.g / 255, A.cor.b / 255] : [0, 0, 0],
      tol: [lim.dentro, lim.fora], spill: ctl.tirarCor / 100, decont: ctl.tirarCor / 100, limpar: ctl.limpar / 100, suavizar: ctl.suavizar / 100,
      rect: [ret.left, ret.top, ret.w, ret.h],
      escFoto: E.escalaFundo(ctl.formato, S.foto.w, S.foto.h, ctl), fundoX: ctl.fundoX, fundoY: ctl.fundoY,
      raioDesfoque: E.raioDesfoque(ctl.formato, ctl.desfoque), luzBorda: ctl.luzBorda / 100, grao: ctl.grao / 100,
      cam: [cam.dx, cam.dy, cam.giro, cam.zoom]
    });
  }

  /** Mede a luz do avatar (sem correção) e da foto atrás dele e ajusta a correção. */
  function mede() {
    var aw = 180, ah = Math.round(180 * formato().h / formato().w);
    var av = G.leAnalise(1, aw, ah, { neutro: true });
    var fu = G.leAnalise(2, aw, ah);
    if (!av || !fu) return;
    var luzA = E.medeLuz(av.px, aw, ah, { alfa: true }), luzF = E.medeLuz(fu.px, aw, ah);
    var corr = E.correcao(luzA, luzF, ctl.casarCor, ctl.casarBrilho);
    S.corr = corr; S.luzA = luzA; S.luzF = luzF;
    S.corpoSaida = E.caixaDoCorpo(av.px, aw, ah);
    G.parametros({ ganho: corr.ganhoRGB, expo: corr.exposicao, pretos: corr.pretos });
  }

  var confereDepois = (function () {
    var t = 0, bordaPendente = false;
    return function (refazBorda) {
      if (refazBorda) bordaPendente = true;
      clearTimeout(t);
      t = setTimeout(function () {
        if (!pronto() || S.gravando) return;
        if (bordaPendente) {
          bordaPendente = false;
          var suj = G.leSujeito();
          if (suj) S.analise.borda = E.medeBorda(suj.px, suj.w, suj.h, S.sessao.ficha.temAlfa ? null : S.analise.cor);
        }
        renderConferencia();
      }, 220);
    };
  })();

  // ───────────────────────── 1. o avatar
  function adicionaVideos(lista) {
    var erros = [];
    var novos = [];
    Array.prototype.forEach.call(lista, function (f) {
      var tipo = E.tipoVideo(f.name, f.type);
      if (!tipo.ok) { erros.push('«' + f.name + '»: ' + tipo.motivo); return; }
      if (!f.size) { erros.push('«' + f.name + '» está vazio.'); return; }
      if (f.size > E.LIMITES.tamanhoMaxMB * 1048576) { erros.push('«' + f.name + '» tem ' + E.fmtMB(f.size) + '. O limite é ' + E.fmt(E.LIMITES.tamanhoMaxMB) + ' MB por vídeo (a memória do navegador não dá conta de mais).'); return; }
      if (S.fila.length + novos.length >= FILA_MAX) { erros.push('A fila vai até ' + FILA_MAX + ' vídeos: «' + f.name + '» ficou de fora.'); return; }
      novos.push({ id: 'v' + (++idSeq), arquivo: f, nome: f.name, estado: 'na-fila', motivo: '' });
    });
    S.fila = S.fila.concat(novos);
    erroAvatar(erros.join(' '));
    renderFila();
    if (novos.length && (!S.atual || S.atual.estado === 'erro')) carrega(novos[0]);
    atualizaExportar();
  }
  function erroAvatar(msg) { var p = $('#avatar-erro'); p.textContent = msg || ''; p.hidden = !msg; }

  function renderFila() {
    var ol = $('#fila'); ol.textContent = '';
    ol.hidden = S.fila.length < 2;
    S.fila.forEach(function (v) {
      var li = el('li', v === S.atual ? 'atual' : '');
      var nome = el('span', 'fila-nome', v.nome); nome.title = v.nome;
      var est = el('span', 'fila-estado' + (v.estado === 'erro' ? ' erro' : v.estado === 'gravado' ? ' ok' : ''),
        v.estado === 'erro' ? 'não serve' : v.estado === 'gravado' ? 'gravado' : v === S.atual ? 'na mesa' : 'na fila');
      if (v.estado === 'erro' && v.motivo) est.title = v.motivo;
      var ver = el('button', 'btn-secondary', 'Ver'); ver.type = 'button';
      ver.setAttribute('aria-label', 'Pôr «' + v.nome + '» na mesa');
      ver.disabled = S.gravando || v === S.atual || v.estado === 'erro';
      ver.addEventListener('click', function () { carrega(v); });
      var tira = el('button', 'btn-icon'); tira.type = 'button'; tira.appendChild(icone('i-close'));
      tira.setAttribute('aria-label', 'Tirar «' + v.nome + '» da fila'); tira.disabled = S.gravando;
      tira.addEventListener('click', function () { tiraDaFila(v); });
      li.appendChild(nome); li.appendChild(est); li.appendChild(ver); li.appendChild(tira);
      ol.appendChild(li);
    });
  }
  function tiraDaFila(v) {
    S.fila = S.fila.filter(function (x) { return x !== v; });
    if (v === S.atual) {
      fechaSessao(); S.atual = null; S.analise = null;
      var prox = S.fila.filter(function (x) { return x.estado !== 'erro'; })[0];
      if (prox) carrega(prox); else { renderFicha(null); mostraMontagem(); }
    }
    renderFila(); atualizaExportar();
  }
  function fechaSessao() {
    paraToque();
    if (S.sessao) { var M = window.FundoMedia; if (M) M.fecha(S.sessao.input); }
    S.sessao = null;
  }

  function renderFicha(ficha, cor) {
    var box = $('#avatar-ficha'); box.textContent = '';
    if (!ficha) { box.hidden = true; return; }
    function linha(dt, dd, cls) { var d = el('div', cls || ''); d.appendChild(el('dt', null, dt)); d.appendChild(el('dd', null, dd)); box.appendChild(d); }
    linha('Arquivo', ficha.nome, 'ficha-larga');
    linha('Tamanho', ficha.w + '×' + ficha.h);
    linha('Duração', E.fmtTempo(ficha.duracao));
    linha('Quadros', ficha.fps ? E.fmt(ficha.fps, ficha.fps % 1 ? 2 : 0) + ' por segundo' : 'variável');
    linha('Áudio', ficha.temAudio ? (ficha.decodificaAudio ? 'sim, vai junto' : 'sim, mas este navegador não lê: o MP4 sai sem som') : 'sem áudio');
    if (ficha.temAlfa) linha('Fundo', 'transparente (WebM com alfa): nada a recortar', 'ficha-larga ficha-ok');
    else if (cor) linha('Fundo', cor.nome + ' (' + cor.hex + '), uma cor só: vai ser recortado', 'ficha-larga ficha-ok');
    box.hidden = false;
  }

  /** Abre um vídeo da fila e mede: cor do fundo, caixa do corpo, borda. */
  function carrega(v) {
    if (S.gravando) { toast('Espere a gravação terminar.', true); return Promise.resolve(false); }
    fechaSessao();
    S.atual = v; S.analise = null; S.olhar = null; renderOlhar();
    renderFila(); erroAvatar('');
    S.carregando = true; mostraMontagem();
    status('#exportar-status', '');
    return media().then(function (M) {
      if (!mesa()) throw Object.assign(new Error('Este navegador não tem WebGL2. Use o Chrome ou o Edge atualizados, num computador.'), { codigo: 'webgl' });
      return M.abre(v.arquivo).then(function (sessao) {
        if (S.atual !== v) { M.fecha(sessao.input); return false; }
        var ficha = sessao.ficha;
        if (ficha.duracao > E.LIMITES.duracaoMax + 0.5) {
          M.fecha(sessao.input);
          throw Object.assign(new Error('O vídeo tem ' + E.fmtTempo(ficha.duracao) + '. O limite é ' + E.fmtTempo(E.LIMITES.duracaoMax) + ' por vídeo: corte em partes no HeyGen ou no CapCut.'), { codigo: 'longo' });
        }
        S.sessao = sessao;
        return analisa(sessao, M).then(function (A) {
          if (S.atual !== v) return false;
          S.analise = A; v.estado = v.estado === 'gravado' ? 'gravado' : 'pronto'; v.ficha = ficha;
          renderFicha(ficha, A.cor);
          configuraRecorte(ficha.temAlfa);
          S.carregando = false;
          return irPara(A.tMeio).then(function () { mostraMontagem(); renderFila(); atualizaExportar(); pedeQuadro('analise'); return true; });
        });
      });
    }).catch(function (e) {
      S.carregando = false;
      if (S.atual === v) { fechaSessao(); S.atual = null; }
      v.estado = 'erro'; v.motivo = erroTexto(e);
      erroAvatar('«' + v.nome + '»: ' + v.motivo);
      renderFicha(null); renderFila(); mostraMontagem(); atualizaExportar();
      return false;
    });
  }

  function analisa(sessao, M) {
    var ficha = sessao.ficha, dur = ficha.duracao;
    var tCor = Math.min(0.5, dur / 2), tempos = [0.1, 0.25, 0.4, 0.55, 0.7, 0.85].map(function (f) { return Math.min(dur - 0.05, Math.max(0, f * dur)); });
    var A = { cor: null, corpo: null, borda: null, tMeio: Math.min(dur - 0.05, Math.max(0, dur / 2)) };
    var bordas = [];
    var G2 = mesa();
    return M.quadro(sessao, tCor).then(function (q) {
      if (!q) throw new Error('Não deu para ler os quadros deste vídeo. Baixe de novo do HeyGen.');
      G2.fonte(q.fonte, q.w, q.h); q.solta();
      if (!ficha.temAlfa) {
        var crua = G2.leFonte(240), cor = E.corDoFundo(crua.px, crua.w, crua.h);
        if (!cor || !cor.corSo) throw new Error('As bordas deste vídeo mostram um lugar, não um fundo de uma cor só. Tire o fundo no HeyGen (veja «Como tirar o fundo no HeyGen», logo abaixo) ou traga o WebM transparente.');
        if (!cor.bomParaRecorte) throw new Error('O fundo deste vídeo é ' + cor.nome + ': sem cor, o recorte come junto a pele e a roupa. No HeyGen, troque o fundo por verde (#00B140) e baixe de novo.');
        A.cor = cor;
      }
      // a caixa do corpo: a união de seis momentos (as mãos aparecem e encostam nas bordas, a cabeça mexe)
      var caixa = null, i = 0;
      function proximo() {
        if (i >= tempos.length) return Promise.resolve();
        var t = tempos[i++];
        return M.quadro(sessao, t).then(function (q2) {
          if (!q2) return proximo();
          G2.fonte(q2.fonte, q2.w, q2.h); q2.solta();
          aplicaRecorteSo(A, ficha);
          G2.recorta();
          var suj = G2.leSujeito(), cx = suj ? E.caixaDoCorpo(suj.px, suj.w, suj.h) : null;
          if (cx) {
            if (!caixa) caixa = cx;
            else caixa = { x0: Math.min(caixa.x0, cx.x0), y0: Math.min(caixa.y0, cx.y0), x1: Math.max(caixa.x1, cx.x1), y1: Math.max(caixa.y1, cx.y1), area: Math.max(caixa.area, cx.area),
              encostaBase: caixa.encostaBase || cx.encostaBase, encostaTopo: caixa.encostaTopo || cx.encostaTopo, encostaEsq: caixa.encostaEsq || cx.encostaEsq, encostaDir: caixa.encostaDir || cx.encostaDir };
            bordas.push(E.medeBorda(suj.px, suj.w, suj.h, ficha.temAlfa ? null : A.cor));
          }
          return proximo();
        });
      }
      return proximo().then(function () {
        if (!caixa) throw new Error(ficha.temAlfa ? 'Este WebM veio todo transparente: não há avatar nele.' : 'O recorte apagou o quadro inteiro: a cor do fundo é parecida demais com a do avatar. No HeyGen, troque o fundo por verde (#00B140).');
        if (caixa.area < 0.01) throw new Error('Quase nada sobrou depois do recorte. Confira se é o vídeo do avatar com o fundo de uma cor só.');
        A.corpo = caixa;
        // a borda de cada momento; vale a mediana (um quadro com a mão borrada não decide sozinho)
        var med = function (k) { var v = bordas.map(function (b) { return b[k]; }).sort(function (a, b) { return a - b; }); return v.length ? v[Math.floor((v.length - 1) / 2)] : 0; };
        if (bordas.length) A.borda = { pixels: med('pixels'), corSobrando: med('corSobrando'), halo: med('halo') };
        return A;
      });
    });
  }
  function aplicaRecorteSo(A, ficha) {
    var lim = A.cor ? E.limitesRecorte(A.cor, ctl.tolerancia) : { dentro: 0.1, fora: 0.2 };
    G.parametros({ temAlfa: ficha.temAlfa, key: A.cor ? [A.cor.cb, A.cor.cr] : [0, 0], keyRGB: A.cor ? [A.cor.r / 255, A.cor.g / 255, A.cor.b / 255] : [0, 0, 0], tol: [lim.dentro, lim.fora], spill: ctl.tirarCor / 100, decont: ctl.tirarCor / 100, limpar: ctl.limpar / 100, suavizar: ctl.suavizar / 100 });
  }
  function configuraRecorte(temAlfa) {
    var r = $('#c-tolerancia'); if (r) r.disabled = !!temAlfa;
    var n = $('#recorte-nota');
    n.hidden = !temAlfa;
    n.textContent = temAlfa ? 'O vídeo já veio transparente: não há cor para recortar («Tolerância da cor» fica parada). «Tirar a cor da borda», «Limpar a borda» e «Suavizar a borda» ainda acertam o contorno.' : '';
  }

  /** Leva a prévia ao tempo t (decodifica o quadro). */
  function irPara(t) {
    if (!S.sessao) return Promise.resolve();
    var dur = S.sessao.ficha.duracao;
    S.t = E.limita(t, 0, Math.max(0, dur - 0.04));
    var M = window.FundoMedia;
    return M.quadro(S.sessao, S.t).then(function (q) {
      if (!q) return;
      mesa().fonte(q.fonte, q.w, q.h); q.solta();
      atualizaTempo();
      pedeQuadro('recorte');
    }).catch(function (e) { toast('Não deu para ler este momento do vídeo: ' + erroTexto(e), true); });
  }
  var irParaDepois = (function () {
    var t = 0, ultimo = null;
    return function (tempo) { ultimo = tempo; clearTimeout(t); t = setTimeout(function () { if (!S.tocando) irPara(ultimo); }, 70); };
  })();
  function atualizaTempo() {
    if (!S.sessao) return;
    var dur = S.sessao.ficha.duracao, r = $('#tempo');
    r.max = Math.max(1, Math.round(dur * 10)); r.value = Math.round(S.t * 10);
    r.style.setProperty('--p', (S.t / Math.max(0.1, dur) * 100) + '%');
    $('#tempo-rotulo').textContent = E.fmtTempo(S.t);
  }

  function tocar() {
    if (S.tocando) { paraToque(); return; }
    if (!pronto() || S.gravando) return;
    var M = window.FundoMedia, dur = S.sessao.ficha.duracao;
    var t0 = S.t >= dur - 0.2 ? 0 : S.t, t1 = Math.min(dur, t0 + 3);
    S.tocando = true; S.pararToque = false; botaoTocar();
    var inicio = 0;
    M.percorre(S.sessao, t0, t1, function (q) {
      if (!inicio) inicio = performance.now() - 1;
      var alvo = (q.t - t0) * 1000, agora = performance.now() - inicio;
      return (alvo > agora ? espera(alvo - agora) : Promise.resolve()).then(function () {
        if (S.pararToque || !pronto()) return;
        G.fonte(q.fonte, q.w, q.h);
        S.t = q.t;
        var cam = E.camera(S.t, ctl.camera);
        G.parametros({ cam: [cam.dx, cam.dy, cam.giro, cam.zoom] });
        G.recorta();
        G.monta({ split: S.split, seed: Math.round(q.t * 30) % 997 });
        atualizaTempo();
        return quadroLivre();
      });
    }, function () { return S.pararToque; }).catch(function (e) { toast('A prévia parou: ' + erroTexto(e), true); }).then(function () {
      S.tocando = false; botaoTocar();
      pedeQuadro('recorte');
    });
  }
  function paraToque() { if (S.tocando) S.pararToque = true; }
  function botaoTocar() {
    var b = $('#tocar'); if (!b) return;
    b.textContent = '';
    b.appendChild(icone(S.tocando ? 'i-stop' : 'i-play'));
    b.appendChild(el('span', null, S.tocando ? 'Parar' : 'Tocar 3 s'));
  }

  // ───────────────────────── 2. os fundos (caderno)
  function carregaCaderno() {
    return CAD.lista().then(function (l) {
      S.fundos = l;
      return CAD.soNaMemoria().then(function (mem) { $('#caderno-memoria').hidden = !mem; });
    }).then(function () { escolheFundo(); renderCaderno(); });
  }
  function historico() { return CAD.historico(); }
  function fundoPorId(id) { return S.fundos.filter(function (f) { return f.id === id; })[0] || null; }

  /** Decide o fundo da montagem: escolha do membro > fundo do dia (rodízio) > foto fixa > a primeira. */
  function escolheFundo() {
    var id = null;
    if (S.escolhido && fundoPorId(S.escolhido)) id = S.escolhido;
    else if (ctl.rodizio) id = E.fundoDoDia(S.fundos, historico());
    else if (P.fundoFixo && fundoPorId(P.fundoFixo)) id = P.fundoFixo;
    else id = S.fundos.length ? S.fundos[0].id : null;
    if (id !== S.fundoId) { S.fundoId = id; carregaFoto(id); }
    renderRodizio();
  }
  function renderRodizio() {
    var n = $('#rodizio-nota'), f = fundoPorId(S.fundoId);
    if (!S.fundos.length) { n.textContent = 'Coloque pelo menos uma foto do lugar.'; return; }
    if (ctl.rodizio && S.escolhido) n.textContent = 'Hoje: «' + nomeBonito(f && f.nome) + '», escolhida por você. Amanhã o rodízio segue sozinho.';
    else if (ctl.rodizio) {
      var hist = historico(), hoje = E.hoje();
      var usada = hist.some(function (h) { return S.fundos.some(function (x) { return x.id === h.fundo; }); });
      var hojeN = hist.filter(function (h) { return h.data === hoje && h.fundo === S.fundoId; }).length;
      var porque = hojeN ? 'já saiu em ' + E.plural(hojeN, 'vídeo', 'vídeos') + ' hoje; amanhã vem o próximo' : usada ? 'é a que não sai há mais tempo' : 'a primeira do caderno; a cada dia vem a próxima';
      n.textContent = 'Hoje: «' + nomeBonito(f && f.nome) + '», o fundo do dia pelo rodízio (' + porque + '). Clique em outra foto para trocar.';
    }
    else n.textContent = 'Rodízio desligado: vale a foto que você clicar' + (f ? ' (agora: «' + nomeBonito(f.nome) + '»).' : '.');
  }
  function carregaFoto(id) {
    if (!id) { S.foto = null; mostraMontagem(); return Promise.resolve(); }
    return CAD.pega(id).then(function (reg) {
      if (!reg || S.fundoId !== id) return;
      return createImageBitmap(reg.blob).then(function (bmp) {
        if (S.fundoId !== id) { bmp.close(); return; }
        if (S.foto && S.foto.bmp) S.foto.bmp.close();
        S.foto = { id: id, nome: reg.nome, w: bmp.width, h: bmp.height, bmp: bmp, luz: reg.luz };
        if (mesa()) G.foto(bmp, bmp.width, bmp.height);
        S.olhar = null; renderOlhar();
        mostraMontagem(); atualizaExportar(); renderCaderno();
        pedeQuadro('recorte');
      });
    }).catch(function (e) { toast('Não deu para abrir a foto: ' + erroTexto(e), true); });
  }

  var giros = [-2.2, 1.4, -0.8, 2, -1.5, 0.6];
  function renderCaderno() {
    var ul = $('#caderno'); ul.textContent = '';
    $('#caderno-vazio').hidden = S.fundos.length > 0;
    var hist = historico(), hoje = E.hoje(), diaId = ctl.rodizio ? S.fundoId : null;
    S.fundos.forEach(function (f, i) {
      var li = el('li', 'foto-item' + (f.id === S.fundoId ? ' escolhida' : ''));
      li.style.setProperty('--giro', giros[i % giros.length] + 'deg');
      li.appendChild(el('span', 'fita fita-tl')); li.appendChild(el('span', 'fita fita-tr'));
      var b = el('button', 'foto-btn'); b.type = 'button';
      b.setAttribute('aria-pressed', f.id === S.fundoId ? 'true' : 'false');
      b.setAttribute('aria-label', 'Usar a foto «' + nomeBonito(f.nome) + '» como fundo');
      var img = el('img'); img.alt = ''; img.src = f.miniatura; img.width = 360; img.height = 480; img.decoding = 'async';
      b.appendChild(img);
      var leg = el('span', 'foto-legenda');
      leg.appendChild(el('span', 'mao', nomeBonito(f.nome)));
      if (f.luz && f.luz.kelvin) { leg.appendChild(el('span', 'leitura', '~' + E.fmt(f.luz.kelvin) + ' K')); leg.appendChild(el('span', 'usos', E.nomeKelvin(f.luz.kelvin))); }
      var usos = E.usosRecentes(hist, f.id, hoje);
      leg.appendChild(el('span', 'usos', usos ? 'saiu em ' + E.plural(usos, 'vídeo', 'vídeos') + ' na semana' : 'ainda não saiu esta semana'));
      b.appendChild(leg);
      b.addEventListener('click', function () { usaFoto(f.id); });
      li.appendChild(b);
      if (diaId === f.id) li.appendChild(el('span', 'carimbo-hoje', 'hoje'));
      var ap = el('button', 'foto-apagar'); ap.type = 'button'; ap.appendChild(icone('i-trash'));
      ap.setAttribute('aria-label', 'Apagar a foto «' + nomeBonito(f.nome) + '» do caderno');
      ap.title = 'Apagar esta foto';
      ap.disabled = S.gravando;
      ap.addEventListener('click', function () { apagaFoto(f, ap); });
      li.appendChild(ap);
      ul.appendChild(li);
    });
    renderRodizio();
  }
  function usaFoto(id) {
    if (S.gravando) { toast('Espere a gravação terminar.', true); return; }
    if (ctl.rodizio) S.escolhido = id; else { P.fundoFixo = id; salvaPrefs(); }
    escolheFundo(); renderCaderno();
  }
  function apagaFoto(f, botao) {
    if (!botao.classList.contains('armado')) {
      botao.classList.add('armado'); botao.title = 'Toque de novo para apagar';
      toast('Toque de novo na lixeira para apagar «' + nomeBonito(f.nome) + '».');
      setTimeout(function () { botao.classList.remove('armado'); botao.title = 'Apagar esta foto'; }, 4000);
      return;
    }
    CAD.apaga(f.id).then(function () {
      CAD.esqueceFundo(f.id);
      if (S.escolhido === f.id) S.escolhido = null;
      if (P.fundoFixo === f.id) { P.fundoFixo = null; salvaPrefs(); }
      if (S.fundoId === f.id) { S.fundoId = null; if (S.foto && S.foto.bmp) S.foto.bmp.close(); S.foto = null; }
      return carregaCaderno();
    }).then(function () { toast('Foto apagada do caderno.'); atualizaExportar(); }).catch(function (e) { toast('Não deu para apagar: ' + erroTexto(e), true); });
  }

  function adicionaFotos(lista) {
    var arquivos = Array.prototype.slice.call(lista), erros = [];
    var p = Promise.resolve(), novas = 0;
    arquivos.forEach(function (f) {
      p = p.then(function () {
        var tipo = E.tipoFoto(f.name, f.type);
        if (!tipo.ok) { erros.push('«' + f.name + '»: ' + tipo.motivo); return; }
        if (S.fundos.length + novas >= E.LIMITES.fotosMax) { erros.push('O caderno guarda até ' + E.LIMITES.fotosMax + ' fotos: «' + f.name + '» ficou de fora. Apague uma para entrar outra.'); return; }
        return preparaFoto(f).then(function (reg) { return CAD.salva(reg).then(function () { novas++; }); })
          .catch(function (e) { erros.push('«' + f.name + '»: ' + erroTexto(e)); });
      });
    });
    var dz = $('#dz-fotos'); dz.setAttribute('aria-busy', 'true');
    return p.then(function () {
      dz.removeAttribute('aria-busy');
      var pe = $('#fotos-erro'); pe.textContent = erros.join(' '); pe.hidden = !erros.length;
      if (novas) toast(E.plural(novas, 'foto guardada', 'fotos guardadas') + ' no caderno deste navegador.');
      return carregaCaderno();
    });
  }
  function preparaFoto(f) {
    return createImageBitmap(f, { imageOrientation: 'from-image' }).catch(function () {
      throw new Error('não deu para abrir esta imagem (arquivo estragado ou formato que o navegador não lê).');
    }).then(function (bmp) {
      var w = bmp.width, h = bmp.height;
      if (Math.min(w, h) < E.LIMITES.fotoLadoMin) { bmp.close(); throw new Error('a foto tem ' + w + '×' + h + ' px; precisa de pelo menos ' + E.LIMITES.fotoLadoMin + ' px no lado menor. Use a foto original do celular (a do WhatsApp chega reduzida).'); }
      var esc = Math.min(1, E.LIMITES.fotoLadoGuardado / Math.max(w, h));
      var W = Math.round(w * esc), H = Math.round(h * esc);
      var c = document.createElement('canvas'); c.width = W; c.height = H;
      c.getContext('2d').drawImage(bmp, 0, 0, W, H);
      var mW = Math.round(W * Math.min(1, 360 / Math.max(W, H))), mH = Math.round(H * Math.min(1, 360 / Math.max(W, H)));
      var m = document.createElement('canvas'); m.width = mW; m.height = mH;
      m.getContext('2d').drawImage(bmp, 0, 0, mW, mH);
      var lW = Math.round(W * Math.min(1, 240 / Math.max(W, H))), lH = Math.round(H * Math.min(1, 240 / Math.max(W, H)));
      var l = document.createElement('canvas'); l.width = lW; l.height = lH;
      var lc = l.getContext('2d', { willReadFrequently: true }); lc.drawImage(bmp, 0, 0, lW, lH);
      var luz = E.medeLuz(lc.getImageData(0, 0, lW, lH).data, lW, lH);
      bmp.close();
      return new Promise(function (res, rej) {
        c.toBlob(function (blob) {
          if (!blob) { rej(new Error('o navegador não conseguiu guardar a foto.')); return; }
          res({ id: 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), nome: f.name, w: W, h: H, criado: Date.now(), luz: luz, blob: blob, miniatura: m.toDataURL('image/jpeg', 0.8) });
        }, 'image/jpeg', 0.92);
      });
    });
  }

  // ───────────────────────── 3. a montagem
  function mostraMontagem() {
    var temVideo = !!(S.sessao && S.analise), temFoto = !!S.foto;
    var vazio = $('#montagem-vazia');
    if (S.carregando) vazio.textContent = 'Abrindo o vídeo e medindo o recorte…';
    else if (!temVideo && !temFoto) vazio.textContent = 'A montagem aparece aqui quando houver um vídeo no passo 1 e uma foto no passo 2.';
    else if (!temVideo) vazio.textContent = 'Falta o vídeo do avatar (passo 1).';
    else vazio.textContent = 'Falta uma foto do lugar (passo 2).';
    var ok = temVideo && temFoto && !S.carregando;
    vazio.hidden = ok; $('#montagem-corpo').hidden = !ok;
    $('#ia-pedir').disabled = !ok || S.gravando;
    if (ok) {
      var F = formato();
      $('#monitor').style.setProperty('--razao', String(F.w / F.h));
      $('#monitor-info').textContent = F.proporcao + ' · ' + F.w + '×' + F.h;
      $('#fundo-atual').textContent = S.foto ? nomeBonito(S.foto.nome) : '';
      $('#zona-btn').hidden = ctl.formato !== 'reels';
      if (ctl.formato !== 'reels') { $('#zona-reels').hidden = true; $('#zona-btn').setAttribute('aria-pressed', 'false'); }
      $$('.formato').forEach(function (b) { b.setAttribute('aria-checked', b.getAttribute('data-formato') === ctl.formato ? 'true' : 'false'); });
      botaoTocar(); atualizaTempo();
    }
  }
  function mudaFormato(id) {
    if (!E.FORMATOS[id] || id === ctl.formato) return;
    if (S.gravando) { toast('Espere a gravação terminar.', true); return; }
    ctl.formato = id; salvaPrefs();
    mostraMontagem(); atualizaExportar();
    S.olhar = null; renderOlhar();
    pedeQuadro('recorte');
  }

  function posicionaMarca() {
    var m = $('#marca'); if (!m || !S.ret) return;
    var pos = S.pos || { x: ctl.x, base: ctl.base };
    m.style.left = (E.limita(pos.x, 0.02, 0.98) * 100) + '%';
    m.style.top = (Math.min(1, pos.base) * 100) + '%';
    m.setAttribute('aria-valuetext', 'horizontal ' + Math.round(pos.x * 100) + '%, base ' + Math.round(Math.min(1, pos.base) * 100) + '%');
    var presa = !!(S.lim && S.lim.baseMin >= 1);
    var dica = presa
      ? 'Arraste a marca laranja para os lados. A base fica na borda de baixo porque o vídeo corta o avatar na cintura: mais alto, ele flutuaria. Para subir a cabeça, aumente «Tamanho do avatar».'
      : 'Arraste a marca laranja até onde os pés do avatar tocam o chão da foto (ou selecione a marca e use as setas).';
    var t = $('#marca-dica-texto'); if (t && t.textContent !== dica) t.textContent = dica;
    var d = $('#divisoria'); if (d && S.split >= 0) d.style.left = (S.split * 100) + '%';
  }
  function ligaMarca() {
    var m = $('#marca'), tela = $('#monitor-tela'), arrasta = false;
    function move(e) {
      var r = tela.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height, L = S.lim;
      ctl.x = L ? E.limita(x, Math.min(L.xMin, L.xMax), Math.max(L.xMin, L.xMax)) : E.limita(x, 0.05, 0.95);
      ctl.base = L ? E.limita(y, Math.min(L.baseMin, L.baseMax), Math.max(L.baseMin, L.baseMax)) : E.limita(y, 0.35, 1.3);
      if (L && (y < L.baseMin - 0.04 || x < L.xMin - 0.04 || x > L.xMax + 0.04)) { avisa('#marca-dica'); avisa('#enquadra-nota'); }
      olharVelho();
      pedeQuadro('monta');
    }
    m.addEventListener('pointerdown', function (e) { if (!pronto() || S.gravando) return; arrasta = true; m.setPointerCapture(e.pointerId); e.preventDefault(); });
    m.addEventListener('pointermove', function (e) { if (arrasta) move(e); });
    function solta() { if (!arrasta) return; arrasta = false; salvaPrefs(); confereDepois(false); }
    m.addEventListener('pointerup', solta); m.addEventListener('pointercancel', solta);
    m.addEventListener('keydown', function (e) {
      if (!pronto() || S.gravando) return;
      var p = e.shiftKey ? 0.05 : 0.01, mexeu = true, L = S.lim || { xMin: 0.05, xMax: 0.95, baseMin: 0.35, baseMax: 1.3 }, pos = S.pos || ctl;
      var nx = pos.x, nb = pos.base;
      if (e.key === 'ArrowLeft') nx -= p; else if (e.key === 'ArrowRight') nx += p;
      else if (e.key === 'ArrowUp') nb -= p; else if (e.key === 'ArrowDown') nb += p;
      else mexeu = false;
      if (mexeu) {
        if (nx < L.xMin - 1e-6 || nx > L.xMax + 1e-6 || nb < L.baseMin - 1e-6 || nb > L.baseMax + 1e-6) { avisa('#marca-dica'); avisa('#enquadra-nota'); }
        ctl.x = E.limita(nx, Math.min(L.xMin, L.xMax), Math.max(L.xMin, L.xMax));
        ctl.base = E.limita(nb, Math.min(L.baseMin, L.baseMax), Math.max(L.baseMin, L.baseMax));
      }
      if (mexeu) { e.preventDefault(); olharVelho(); pedeQuadro('monta'); salvaPrefsDepois(); }
    });
    var alca = $('#divisoria-alca'), puxa = false;
    alca.addEventListener('pointerdown', function (e) { puxa = true; alca.setPointerCapture(e.pointerId); e.preventDefault(); });
    alca.addEventListener('pointermove', function (e) {
      if (!puxa) return;
      var r = tela.getBoundingClientRect();
      S.split = E.limita((e.clientX - r.left) / r.width, 0.02, 0.98); pedeQuadro('monta');
    });
    alca.addEventListener('pointerup', function () { puxa = false; });
    alca.addEventListener('pointercancel', function () { puxa = false; });
    alca.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); S.split = E.limita(S.split + (e.key === 'ArrowLeft' ? -0.05 : 0.05), 0.02, 0.98); pedeQuadro('monta'); }
    });
  }
  function alternaComparar() {
    var b = $('#comparar'), liga = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', liga ? 'true' : 'false');
    S.split = liga ? 0.5 : -1;
    $('#divisoria').hidden = !liga;
    pedeQuadro('monta');
  }

  // conferência + régua
  function renderConferencia() {
    var A = S.analise, ficha = S.sessao.ficha, F = formato();
    var itens = E.confere({
      ctl: ctl, borda: A.borda, fonteCor: ficha.temAlfa ? null : (A.cor && A.cor.nome), corr: S.corr,
      corpoSaida: S.corpoSaida, corpoOrigem: A.corpo, escalaAvatar: S.ret ? S.ret.escala : null, srcW: ficha.w, srcH: ficha.h,
      cortesVisiveis: S.ret ? E.cortesVisiveis(S.ret, A.corpo) : [], tamanhoMin: S.lim ? S.lim.tamanhoMin : 0,
      W: F.w, H: F.h, escalaFoto: S.foto ? E.escalaFundo(ctl.formato, S.foto.w, S.foto.h, ctl) : null, fotoW: S.foto && S.foto.w, fotoH: S.foto && S.foto.h,
      diasRecentes: S.fundoId ? E.diasRecentes(historico(), S.fundoId) : 0
    });
    S.itens = itens;
    var v = E.veredito(itens), vp = $('#veredito');
    vp.textContent = v.texto; vp.className = 'veredito ' + v.id;
    var ul = $('#conferencia'); ul.textContent = '';
    var bons = [];
    itens.forEach(function (i) {
      if (i.nivel === 'ok') { bons.push(i); return; }
      var li = el('li', 'item ' + i.nivel);
      var topo = el('div', 'item-topo');
      topo.appendChild(el('span', 'nivel', i.nivel === 'refazer' ? 'denuncia' : i.nivel === 'ajustar' ? 'ajustar' : 'nota'));
      topo.appendChild(el('span', 'item-titulo', i.titulo));
      li.appendChild(topo);
      li.appendChild(el('p', 'medida', i.medida));
      if (i.conserto) li.appendChild(el('p', null, i.conserto));
      if (i.controle && $('#c-' + i.controle) && !$('#c-' + i.controle).disabled) {
        var b = el('button', 'btn-toggle', 'Ir para «' + E.CONTROLES[i.controle] + '»'); b.type = 'button';
        b.addEventListener('click', function () { realcaControle(i.controle); });
        li.appendChild(b);
      }
      ul.appendChild(li);
    });
    if (!ul.children.length) ul.appendChild(el('li', 'item', 'Nada denuncia a montagem nas medidas. Confira com os olhos tocando 3 segundos.'));
    var bom = $('#bom'); bom.textContent = '';
    bons.forEach(function (i) { var li = el('li'); var d = el('div'); d.appendChild(el('strong', null, i.titulo)); d.appendChild(el('div', 'medida', i.medida)); li.appendChild(d); bom.appendChild(li); });
    $('#bom-caixa').hidden = !bons.length;
    $('#bom-titulo').textContent = 'O que já está bom (' + bons.length + ')';
    renderRegua();
  }
  function posK(k) { return E.limita((k - 2700) / (7500 - 2700), 0, 1) * 100 + '%'; }
  function renderRegua() {
    var c = S.corr; if (!c) return;
    $('#r-fundo').style.left = posK(c.kelvinFundo);
    $('#r-antes').style.left = posK(c.kelvinAvatar);
    $('#r-depois').style.left = posK(c.kelvinDepois);
    $('#r-antes').hidden = Math.abs(c.kelvinAvatar - c.kelvinDepois) < 60;
    var txt = 'Foto ~' + E.fmt(c.kelvinFundo) + ' K (' + E.nomeKelvin(c.kelvinFundo) + ') · avatar ' +
      (Math.abs(c.kelvinAvatar - c.kelvinDepois) < 60 ? '~' + E.fmt(c.kelvinDepois) + ' K' : '~' + E.fmt(c.kelvinAvatar) + ' K antes → ~' + E.fmt(c.kelvinDepois) + ' K depois') +
      (c.avatarEstimado ? ' (estimado)' : '') + '. Traço: a foto; bolinha laranja: o avatar' + (Math.abs(c.kelvinAvatar - c.kelvinDepois) < 60 ? '.' : '; bolinha vazia: o avatar antes.');
    $('#regua-legenda').textContent = txt;
  }

  // ───────────────────────── 4. exportar
  function videosParaGravar() { return S.fila.filter(function (v) { return v.estado !== 'erro'; }); }
  function atualizaExportar() {
    var ok = !!(S.sessao && S.analise && S.foto);
    $('#exportar-vazio').hidden = ok; $('#exportar-corpo').hidden = !ok;
    if (!ok) return;
    var vs = videosParaGravar(), F = formato(), n = vs.length;
    var plano = $('#exportar-plano');
    if (n <= 1) {
      plano.textContent = '1 vídeo · fundo «' + nomeBonito(S.foto.nome) + '» · ' + F.proporcao + ' (' + F.w + '×' + F.h + ') · ' + E.fmtTempo(S.sessao.ficha.duracao) + '.';
      $('#gravar-rotulo').textContent = 'Gravar o MP4';
    } else {
      var ordem = planoDaFila(vs);
      plano.textContent = E.plural(n, 'vídeo', 'vídeos') + ' na fila · ' + F.proporcao + ' · ' + (ctl.rodizio ? 'cada um com um fundo do rodízio: ' : 'todos com o fundo «' + nomeBonito(S.foto.nome) + '»: ') +
        ordem.map(function (o, i) { return (i + 1) + ') ' + nomeBonito(fundoPorId(o) && fundoPorId(o).nome); }).join(', ') + '. Os ajustes desta mesa valem para todos; a cor do fundo, o corpo e a luz de cada vídeo são medidos de novo.';
      $('#gravar-rotulo').textContent = 'Gravar os ' + n + ' vídeos';
    }
  }
  /** Fundos da fila: o 1º é o da mesa (o do dia ou o que o membro escolheu); os outros seguem o rodízio sem repetir até a volta. */
  function planoDaFila(vs) {
    if (!ctl.rodizio) return vs.map(function () { return S.fundoId; });
    var primeiro = S.fundoId;
    var outros = S.fundos.filter(function (f) { return f.id !== primeiro; });
    var ciclo = [primeiro].concat(outros.length ? E.rodizio(outros, historico(), outros.length) : []);
    return vs.map(function (_, i) { return ciclo[i % ciclo.length]; });
  }

  function travaTudo(sim) {
    S.gravando = sim;
    $$('#ajustes input, #ajustes button, .formato, #tocar, #tempo, #comparar, #zona-btn, #avatar-input, #fotos-input, #rodizio, #capa, #ia-pedir').forEach(function (x) { x.disabled = !!(sim || (x.id === 'c-tolerancia' && S.sessao && S.sessao.ficha.temAlfa)); });
    $('#dz-avatar').setAttribute('aria-disabled', sim ? 'true' : 'false');
    $('#dz-fotos').setAttribute('aria-disabled', sim ? 'true' : 'false');
    $('#gravar').hidden = sim; $('#parar').hidden = !sim; $('#barra').hidden = !sim;
    $('#tela-ocupada').hidden = !sim;
    renderFila(); renderCaderno();
  }

  function gravar() {
    if (!pronto() || S.gravando) return;
    paraToque();
    var vs = videosParaGravar();
    if (!vs.length) return;
    var ordem = planoDaFila(vs), mesaAntes = S.atual;
    S.pararFila = false;
    travaTudo(true);
    var falhas = $('#falhas');
    var i = 0, feitos = 0;
    function proximo() {
      if (i >= vs.length || S.pararFila) return Promise.resolve();
      var v = vs[i], fundoId = ordem[i] || S.fundoId, n = i + 1;
      i++;
      status('#exportar-status', (vs.length > 1 ? 'Vídeo ' + n + ' de ' + vs.length + ': ' : '') + 'preparando «' + v.nome + '»…');
      return preparaGravacao(v, fundoId).then(function () {
        return gravaUm(v, n, vs.length);
      }).then(function () { feitos++; }).catch(function (e) {
        if (e && e.parado) { S.pararFila = true; return; }
        var li = el('li', 'falha'); li.appendChild(el('strong', null, v.nome)); li.appendChild(document.createTextNode(': ' + erroTexto(e)));
        falhas.appendChild(li);
      }).then(proximo);
    }
    return proximo().then(function () {
      travaTudo(false);
      $('#barra').value = 0;
      if (S.pararFila) status('#exportar-status', 'Parado. ' + (feitos ? E.plural(feitos, 'vídeo gravado', 'vídeos gravados') + ' antes de parar.' : 'Nenhum vídeo foi gravado.'));
      else status('#exportar-status', feitos ? (feitos === vs.length ? 'Pronto: ' + E.plural(feitos, 'vídeo gravado', 'vídeos gravados') + '. Baixe abaixo.' : E.plural(feitos, 'vídeo gravado', 'vídeos gravados') + ' de ' + vs.length + '. Veja abaixo o que não gravou e por quê.') : 'Nenhum vídeo gravou. Veja o motivo abaixo.', feitos ? 'ok' : 'erro');
      escolheFundo(); renderCaderno();
      // a mesa volta ao vídeo que estava nela antes de gravar (a fila passou por outros, e o último pode ter falhado)
      if (mesaAntes && mesaAntes.estado !== 'erro' && S.fila.indexOf(mesaAntes) >= 0 && (S.atual !== mesaAntes || !S.analise)) {
        var st = $('#exportar-status').textContent, cls = $('#exportar-status').className;
        return carrega(mesaAntes).then(function () { $('#exportar-status').textContent = st; $('#exportar-status').className = cls; });
      }
      mostraMontagem(); atualizaExportar();
      if (S.sessao) pedeQuadro('recorte');
    });
  }

  /** Põe na mesa o vídeo v (se não for o atual) e o fundo da vez. */
  function preparaGravacao(v, fundoId) {
    var p = Promise.resolve();
    if (fundoId && fundoId !== S.fundoId) {
      p = p.then(function () { S.fundoId = fundoId; return carregaFotoDireto(fundoId); });
    }
    if (v !== S.atual || !S.analise) {
      p = p.then(function () {
        S.gravando = false;
        return carrega(v).then(function (ok) { S.gravando = true; if (!ok) throw new Error(v.motivo || 'não deu para abrir este vídeo.'); });
      });
    }
    return p.then(function () { aplicaParametros(); G.recorta(); mede(); });
  }
  function carregaFotoDireto(id) {
    return CAD.pega(id).then(function (reg) {
      if (!reg) throw new Error('a foto do rodízio foi apagada do caderno.');
      return createImageBitmap(reg.blob).then(function (bmp) {
        if (S.foto && S.foto.bmp) S.foto.bmp.close();
        S.foto = { id: id, nome: reg.nome, w: bmp.width, h: bmp.height, bmp: bmp, luz: reg.luz };
        G.foto(bmp, bmp.width, bmp.height);
      });
    });
  }

  function gravaUm(v, n, total) {
    var M = window.FundoMedia, F = formato(), canvas = $('#tela');
    var prefixo = total > 1 ? 'Vídeo ' + n + ' de ' + total + ': ' : '';
    var fundoNome = S.foto ? S.foto.nome : 'fundo', fundoId = S.fundoId;
    var veredito = E.veredito(S.itens || []).texto;
    status('#exportar-status', prefixo + 'gravando «' + v.nome + '»…');
    var t0 = performance.now();
    return M.exporta(v.arquivo, function (q) {
      G.fonte(q.fonte, q.w, q.h);
      var cam = E.camera(q.t, ctl.camera);
      G.parametros({ cam: [cam.dx, cam.dy, cam.giro, cam.zoom] });
      G.recorta();
      G.monta({ split: -1, seed: Math.round(q.t * 30) % 997 });
    }, {
      canvas: canvas, W: F.w, H: F.h,
      onProgresso: function (p) { $('#barra').value = Math.round(p * 100); status('#exportar-status', prefixo + 'gravando «' + v.nome + '»… ' + Math.round(p * 100) + '%'); },
      registraCancelar: function (fn) { S.cancelar = fn; }
    }).then(function (res) {
      S.cancelar = null;
      status('#exportar-status', prefixo + 'conferindo o arquivo gravado…');
      return M.confereSaida(res.buffer).then(function (info) {
        var blob = new Blob([res.buffer], { type: 'video/mp4' }), url = URL.createObjectURL(blob);
        urlsProntas.push(url);
        var nome = E.nomeSaida(v.nome, fundoNome, ctl.formato);
        CAD.registraUso(fundoId, E.hoje());
        v.estado = 'gravado';
        mostraPronto({ url: url, nome: nome, bytes: blob.size, info: info, fundo: fundoNome, veredito: veredito, segundos: (performance.now() - t0) / 1000, comAudio: res.comAudio, temAudio: v.ficha && v.ficha.temAudio });
      });
    }, function (e) { S.cancelar = null; throw e; });
  }
  function mostraPronto(r) {
    var li = el('li', 'pronto');
    var vid = el('video'); vid.src = r.url; vid.controls = true; vid.preload = 'metadata'; vid.setAttribute('playsinline', '');
    li.appendChild(vid);
    var info = el('div');
    info.appendChild(el('p', 'pronto-nome', r.nome));
    var dur = Math.abs(r.info.duracao - (S.sessao ? S.sessao.ficha.duracao : r.info.duracao)) < 0.5;
    info.appendChild(el('p', null, r.info.w + '×' + r.info.h + ' · ' + E.fmtTempo(r.info.duracao) + ' · ' + E.fmtMB(r.bytes) + ' · ' + (r.info.audio ? 'com áudio (AAC)' : 'sem áudio') + ' · gravado em ' + E.fmt(r.segundos, 1) + ' s.'));
    info.appendChild(el('p', 'hint', 'Fundo «' + nomeBonito(r.fundo) + '» · conferência na hora de gravar: ' + r.veredito + '.' + (r.temAudio && !r.info.audio ? ' Atenção: o vídeo tinha áudio e este navegador não conseguiu regravá-lo.' : '') + (dur ? '' : ' Atenção: a duração mudou na gravação.')));
    var a = el('a', 'btn-primary'); a.href = r.url; a.download = r.nome; a.appendChild(icone('i-download')); a.appendChild(el('span', null, 'Baixar o MP4'));
    info.appendChild(a);
    li.appendChild(info);
    $('#prontos').insertBefore(li, $('#prontos').firstChild);
  }
  function baixaCapa() {
    if (!pronto() || S.gravando) return;
    try { aplicaParametros(); G.recorta(); mede(); G.monta({ split: -1, seed: 7 }); } catch (e) { toast('A capa falhou: ' + erroTexto(e), true); return; }
    $('#tela').toBlob(function (b) {
      if (!b) { toast('O navegador não conseguiu gerar a capa.', true); return; }
      var url = URL.createObjectURL(b);
      baixa(url, E.nomeSaida(S.atual.nome, S.foto.nome, ctl.formato, 'png').replace(/\.png$/, '-capa.png'));
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      pedeQuadro('monta');
    }, 'image/png');
  }

  // ───────────────────────── Olhar da IA
  function temChave() { return !!(window.ApiKeyManager && ApiKeyManager.hasKey()); }
  function atualizaChip() {
    var lab = $('#key-chip-label'); if (lab) lab.textContent = temChave() ? ApiKeyManager.modelName(ApiKeyManager.getModel()) : 'Sem chave · colocar';
    var m = $('#ia-modelo'); if (m) m.textContent = temChave() ? ApiKeyManager.modelName(ApiKeyManager.getModel()) : '(sem chave: coloque em «Chave e modelo»)';
    var av = $('#ia-aviso-gratis'); if (av) av.hidden = !(temChave() && /:free$/.test(ApiKeyManager.getModel()));
  }
  function pedeChave(motivo) { toast(motivo || 'O olhar da IA usa a sua chave da OpenRouter: cole em «Chave e modelo».', true); var b = $('#manage-keys-btn'); if (b) b.click(); }
  function cliente() {
    var active = ApiKeyManager.getActiveKey();
    return IA.makeOpenRouter({
      key: active.key, referer: location.origin, title: 'Fundo Real IA - Maestros da IA', timeoutMs: 170000,
      limiter: function (fn) {
        return RateLimiter.executeWithLimit('openrouter', fn).then(function (r) {
          if (r === null) throw Object.assign(new Error('Muitas chamadas em pouco tempo. Espere um minuto e tente de novo.'), { fatal: true });
          return r;
        });
      }
    });
  }
  function reduz(fonte, w, h, lado) {
    var f = Math.min(1, lado / Math.max(w, h)), c = document.createElement('canvas');
    c.width = Math.round(w * f); c.height = Math.round(h * f);
    c.getContext('2d').drawImage(fonte, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.82);
  }
  function quadrosParaIA() {
    var M = window.FundoMedia, dur = S.sessao.ficha.duracao, F = formato();
    var tempos = [0.2, 0.5, 0.8].map(function (x) { return Math.min(dur - 0.05, x * dur); });
    var out = [], i = 0;
    function prox() {
      if (i >= tempos.length) return Promise.resolve(out);
      var t = tempos[i++];
      return M.quadro(S.sessao, t).then(function (q) {
        if (!q) return prox();
        G.fonte(q.fonte, q.w, q.h); q.solta();
        var cam = E.camera(t, ctl.camera);
        G.parametros({ cam: [cam.dx, cam.dy, cam.giro, cam.zoom] });
        G.recorta(); G.monta({ split: -1, seed: i * 13 });
        out.push({ id: 'Q' + (out.length + 1), t: t, tempo: E.fmtTempo(t), src: reduz($('#tela'), F.w, F.h, 640) });
        return prox();
      });
    }
    return prox();
  }
  function numerosIA() {
    var c = S.corr || {}, b = (S.analise && S.analise.borda) || {};
    return {
      formato: formato().proporcao, avatar_px: S.sessao.ficha.w + 'x' + S.sessao.ficha.h, fundo_original: S.sessao.ficha.temAlfa ? 'transparente' : (S.analise.cor && S.analise.cor.nome),
      luz_foto_k: c.kelvinFundo, luz_avatar_antes_k: c.kelvinAvatar, luz_avatar_depois_k: c.kelvinDepois, luz_avatar_estimada: !!c.avatarEstimado,
      brilho_avatar_sobre_fundo: c.razaoDepois, borda_com_cor_antiga_pct: Math.round((b.corSobrando || 0) * 100), halo_pontos: Math.round((b.halo || 0) * 100),
      desfoque_pct: ctl.desfoque, grao_pct: ctl.grao, luz_na_borda_pct: ctl.luzBorda, camera_na_mao_pct: ctl.camera,
      problemas_ja_medidos: (S.itens || []).filter(function (i) { return i.nivel === 'ajustar' || i.nivel === 'refazer'; }).map(function (i) { return i.titulo; })
    };
  }
  function pedirOlhar() {
    if (!pronto() || S.gravando) return;
    if (!temChave()) { pedeChave(); return; }
    paraToque();
    var btn = $('#ia-pedir'), pb = $('#ia-parar'), modelo = ApiKeyManager.getModel(), tVolta = S.t;
    btn.disabled = true; pb.hidden = false;
    S.ctrlIA = new AbortController();
    status('#ia-status', 'Separando 3 quadros da montagem…');
    var quadros, foto;
    return quadrosParaIA().then(function (qs) {
      quadros = qs;
      foto = S.foto ? reduz(S.foto.bmp, S.foto.w, S.foto.h, 640) : null;
      renderQuadrosIA(null);
      status('#ia-status', 'O modelo ' + ApiKeyManager.modelName(modelo) + ' está olhando a montagem…');
      var msgs = IA.olharMessages({ formato: formato().nome + ' ' + formato().proporcao, numeros: numerosIA(), foto: foto, quadros: quadros });
      return cliente().chatJSON({ model: modelo, messages: msgs, maxTokens: 16000, temperature: 0.3, signal: S.ctrlIA.signal, onWait: function (ms) { status('#ia-status', 'O modelo está no limite de uso; tentando de novo em ' + Math.round(ms / 1000) + ' s…'); } });
    }).then(function (r) {
      var ids = quadros.map(function (q) { return q.id; }); if (foto) ids.push('F');
      var o = IA.normalizaOlhar(r.obj, ids);
      if (!o) throw new Error('O modelo respondeu sem nada aproveitável. Tente de novo ou escolha outro modelo.');
      S.olhar = { res: o, modelo: modelo, custo: r.custo, quadros: quadros };
      renderOlhar();
      status('#ia-status', '');
    }).catch(function (e) {
      if (e && e.aborted) status('#ia-status', 'Interrompido.');
      else { status('#ia-status', erroTexto(e), 'erro'); if (e && e.httpStatus === 401) pedeChave('A chave foi recusada. Confira a chave da OpenRouter.'); }
    }).then(function () {
      S.ctrlIA = null; btn.disabled = !pronto(); pb.hidden = true;
      irPara(tVolta);
    });
  }
  function renderQuadrosIA(citados) {
    var box = $('#ia-quadros'); box.textContent = '';
    var qs = S.olhar ? S.olhar.quadros : null;
    if (!qs) return;
    qs.forEach(function (q) {
      var f = el('figure', 'ia-q' + (citados && citados.indexOf(q.id) >= 0 ? ' citado' : ''));
      var img = el('img'); img.src = q.src; img.alt = q.id + ' em ' + q.tempo;
      f.appendChild(img); f.appendChild(el('figcaption', null, q.id + ' ' + q.tempo)); box.appendChild(f);
    });
  }
  /** A leitura da IA foi feita na montagem de antes de um ajuste: fica como lista, marcada como antiga (COR-129). */
  function olharVelho() {
    if (!S.olhar || S.olhar.velho) return;
    S.olhar.velho = true; renderOlhar();
  }
  function renderOlhar() {
    var box = $('#ia-resultado'); box.textContent = '';
    if (!S.olhar) { box.hidden = true; $('#ia-quadros').textContent = ''; return; }
    var o = S.olhar.res, citados = [];
    o.pontos.forEach(function (p) { p.quadros.forEach(function (q) { if (citados.indexOf(q) < 0) citados.push(q); }); });
    renderQuadrosIA(citados);
    if (S.olhar.velho) box.appendChild(el('p', 'ia-velho', 'Esta leitura é da montagem de antes dos seus últimos ajustes (os quadros acima). Use os pontos como lista e peça o olhar da IA de novo para conferir a montagem de agora.'));
    if (o.resumo) box.appendChild(el('p', 'ia-resumo', o.resumo));
    if (o.pontos.length) {
      var ul = el('ul', 'ia-pontos');
      o.pontos.forEach(function (p) {
        var li = el('li', 'ia-ponto ' + p.gravidade);
        li.appendChild(el('span', 'ia-tag', p.area + ' · ' + (p.gravidade === 'media' ? 'média' : p.gravidade) + ' · ' + p.quadros.join(', ')));
        if (p.oQueSeVe) li.appendChild(el('p', null, p.oQueSeVe));
        if (p.porQue) li.appendChild(el('p', 'medida', p.porQue));
        if (p.conserto) { var c = el('p'); c.appendChild(el('strong', null, 'Conserto: ')); c.appendChild(document.createTextNode(p.conserto)); li.appendChild(c); }
        ul.appendChild(li);
      });
      box.appendChild(ul);
    } else box.appendChild(el('p', null, 'O modelo não apontou nada que denuncie a montagem.'));
    if (o.bom.length) {
      box.appendChild(el('h3', null, 'O que está bom'));
      var b = el('ul', 'bom'); o.bom.forEach(function (x) { b.appendChild(el('li', null, x)); }); box.appendChild(b);
    }
    var rod = 'Modelo: ' + ApiKeyManager.modelName(S.olhar.modelo) + ' · custo: ' + (typeof S.olhar.custo === 'number' ? 'US$ ' + S.olhar.custo.toFixed(4).replace('.', ',') : 'não informado') + '.' +
      (o.descartados ? ' ' + E.plural(o.descartados, 'ponto descartado', 'pontos descartados') + ' por não citar um quadro enviado.' : '') + ' É uma segunda opinião: o carimbo da conferência vem só das medidas.';
    box.appendChild(el('p', 'ia-custo', rod));
    box.hidden = false;
  }

  // ───────────────────────── apagar dados e sair
  var wipeArmed = 0;
  function liberaTudo() {
    paraToque();
    if (S.cancelar) { try { S.cancelar(); } catch (e) {} }
    if (S.ctrlIA) S.ctrlIA.abort();
    fechaSessao();
    if (S.foto && S.foto.bmp) S.foto.bmp.close();
    urlsProntas.forEach(function (u) { URL.revokeObjectURL(u); }); urlsProntas = [];
    S = novoEstado();
    var pr = $('#prontos'); if (pr) pr.textContent = '';
    var fa = $('#falhas'); if (fa) fa.textContent = '';
  }
  function apagaTudo() {
    var btn = $('#wipe-btn');
    if (!wipeArmed) { btn.textContent = 'Toque de novo para apagar'; wipeArmed = setTimeout(function () { wipeArmed = 0; btn.textContent = 'Apagar meus dados deste navegador'; }, 4000); return; }
    clearTimeout(wipeArmed); wipeArmed = 0;
    liberaTudo();
    CAD.apagaTudo().then(function () {
      try { Object.keys(localStorage).forEach(function (k) { if (k.indexOf(PREFIXO) === 0 || k === 'maestria_member_session' || k === 'maestria_rate_counts') localStorage.removeItem(k); }); } catch (e) {}
      try { ApiKeyManager.clearAllKeys(); } catch (e) {}
      // Recarregar leva junto a tela e a memória: quem entrar depois, na mesma aba, não vê nada de quem apagou (COR-118).
      try { sessionStorage.setItem(AVISO_APAGADO, '1'); } catch (e) {}
      var lo = $('#logout-btn'); if (lo) lo.click();
      location.reload();
    });
  }

  // ───────────────────────── ligações
  function soltaArquivos(dz, input, fn) {
    dz.addEventListener('dragover', function (e) { e.preventDefault(); if (!S.gravando) dz.classList.add('is-over'); });
    dz.addEventListener('dragleave', function () { dz.classList.remove('is-over'); });
    dz.addEventListener('drop', function (e) {
      e.preventDefault(); dz.classList.remove('is-over');
      if (S.gravando) { toast('Espere a gravação terminar.', true); return; }
      var fs = e.dataTransfer && e.dataTransfer.files; if (fs && fs.length) fn(fs);
    });
    dz.addEventListener('click', function (e) { if (S.gravando || e.target.closest('label, input')) return; input.click(); });
    dz.addEventListener('keydown', function (e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === dz && !S.gravando) { e.preventDefault(); input.click(); } });
    input.addEventListener('change', function (e) { var fs = e.target.files; var copia = fs ? Array.prototype.slice.call(fs) : []; e.target.value = ''; if (copia.length) fn(copia); });
  }

  function verificaSuporte() {
    return media().then(function (M) { return M.suporte(); }).then(function (s) {
      var faltas = [];
      if (!s.webgl2) faltas.push('WebGL2 (a montagem)');
      if (!s.webcodecs) faltas.push('WebCodecs (abrir e gravar o vídeo)');
      else if (!s.avc) faltas.push('o gravador de H.264');
      var av = $('#sem-suporte');
      if (faltas.length) {
        av.textContent = 'Este navegador não tem ' + faltas.join(', ') + '. Use o Chrome ou o Edge atualizados, num computador.';
        av.hidden = false;
        $('#gravar').disabled = true;
      } else if (!s.aac) {
        av.textContent = 'Este navegador não grava áudio AAC: os vídeos vão sair sem som. No Chrome ou no Edge de computador o som vai junto.';
        av.hidden = false;
      }
    }).catch(function (e) { var av = $('#sem-suporte'); av.textContent = erroTexto(e); av.hidden = false; });
  }

  function wire() {
    if (wired) return; wired = true;
    lePrefs();
    montaControles();
    soltaArquivos($('#dz-avatar'), $('#avatar-input'), adicionaVideos);
    soltaArquivos($('#dz-fotos'), $('#fotos-input'), adicionaFotos);
    $('#rodizio').addEventListener('change', function () {
      ctl.rodizio = this.checked; S.escolhido = null; salvaPrefs();
      escolheFundo(); renderCaderno(); atualizaExportar();
    });
    $$('.formato').forEach(function (b) { b.addEventListener('click', function () { mudaFormato(b.getAttribute('data-formato')); }); });
    $('.formatos').addEventListener('keydown', function (e) {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      var ids = ['reels', 'feed', 'youtube'], i = ids.indexOf(ctl.formato), j = (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
      e.preventDefault(); mudaFormato(ids[j]); var b = $('.formato[data-formato="' + ids[j] + '"]'); if (b) b.focus();
    });
    ligaMarca();
    $('#tocar').addEventListener('click', tocar);
    $('#tempo').addEventListener('input', function () { if (!S.sessao) return; paraToque(); var t = Number(this.value) / 10; S.t = t; $('#tempo-rotulo').textContent = E.fmtTempo(t); this.style.setProperty('--p', (t / Math.max(0.1, S.sessao.ficha.duracao) * 100) + '%'); irParaDepois(t); });
    $('#comparar').addEventListener('click', alternaComparar);
    $('#zona-btn').addEventListener('click', function () { var liga = this.getAttribute('aria-pressed') !== 'true'; this.setAttribute('aria-pressed', liga ? 'true' : 'false'); $('#zona-reels').hidden = !liga; });
    $('#centralizar').addEventListener('click', function () { ctl.x = 0.5; olharVelho(); pedeQuadro('monta'); salvaPrefs(); });
    $('#na-base').addEventListener('click', function () { ctl.base = 1; olharVelho(); pedeQuadro('monta'); salvaPrefs(); });
    $('#padrao').addEventListener('click', function () {
      var manter = { formato: ctl.formato, rodizio: ctl.rodizio };
      ctl = Object.assign({}, E.PADRAO, manter);
      sincronizaControles(); salvaPrefs();
      if (pronto()) { olharVelho(); pedeQuadro('recorte'); }
      toast('Ajustes de volta ao padrão.');
    });
    $('#ajustes').addEventListener('submit', function (e) { e.preventDefault(); });
    $('#gravar').addEventListener('click', gravar);
    $('#parar').addEventListener('click', function () { S.pararFila = true; if (S.cancelar) S.cancelar(); status('#exportar-status', 'Parando…'); });
    $('#capa').addEventListener('click', baixaCapa);
    $('#ia-pedir').addEventListener('click', pedirOlhar);
    $('#ia-parar').addEventListener('click', function () { if (S.ctrlIA) S.ctrlIA.abort(); });
    $('#ia-trocar').addEventListener('click', function () { $('#manage-keys-btn').click(); });
    $('#wipe-btn').addEventListener('click', apagaTudo);
    document.addEventListener('fundo:keys-changed', atualizaChip);
    document.addEventListener('fundo:model-changed', atualizaChip);
    var km = $('#key-modal');
    if (km && window.MutationObserver) new MutationObserver(function () { if (km.hidden) atualizaChip(); }).observe(km, { attributes: true, attributeFilter: ['hidden'] });
    atualizaChip();
    verificaSuporte();
    carregaCaderno().catch(function (e) { toast('Não deu para abrir o caderno de fotos: ' + erroTexto(e), true); });
    mostraMontagem(); atualizaExportar();
  }

  // Sair: o login não tem senha, então os campos do formulário saem junto (COR-062); vídeo e prévia saem da memória.
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('#logout-btn') : null;
    if (!t) return;
    liberaTudo();
    ['#gate-email', '#gate-phone'].forEach(function (s) { var i = $(s); if (i) i.value = ''; });
    var ge = $('#gate-error'); if (ge) { ge.textContent = ''; ge.style.display = 'none'; }
    if (wired) { renderFila(); renderFicha(null); erroAvatar(''); mostraMontagem(); atualizaExportar(); renderOlhar(); travaTudo(false); }
  }, true);

  // Liga quando a tela do app aparece, por qualquer caminho (COR-008/COR-044).
  function quandoApp() { var app = $('#app-screen'); if (app && app.classList.contains('active')) { wire(); if (wired && !S.fundos.length) carregaCaderno().catch(function () {}); } }
  window.addEventListener('maestria:app-ready', wire);
  document.addEventListener('DOMContentLoaded', function () {
    try { if (sessionStorage.getItem(AVISO_APAGADO)) { sessionStorage.removeItem(AVISO_APAGADO); toast('Tudo apagado deste navegador: fotos, chave, modelo, preferências e sessão.'); } } catch (e) {}
    quandoApp();
    var app = $('#app-screen');
    if (app && window.MutationObserver) new MutationObserver(quandoApp).observe(app, { attributes: true, attributeFilter: ['class'] });
  });
})();
