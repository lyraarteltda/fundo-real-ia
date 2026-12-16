/**
 * Fundo Real IA — motor (sem DOM).
 *
 * Tudo o que é conta e decisão mora aqui, para ser testado no Node: a cor do fundo do vídeo do avatar
 * (e se ela é mesmo uma cor só), a luz medida da foto e do avatar (temperatura de cor e brilho), a
 * correção que aproxima uma da outra, o enquadramento (tamanho e posição a partir da caixa do corpo),
 * as conferências do que ainda denuncia a montagem, o rodízio do "fundo do dia" e os textos em pt-BR.
 *
 * As imagens chegam como RGBA 8 bits (Uint8Array/Uint8ClampedArray), linha 0 = topo.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FundoEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VERSAO = 1;

  /* ---------- formatos de saída ---------- */
  const FORMATOS = {
    reels: { id: 'reels', w: 1080, h: 1920, nome: 'Reels, TikTok e Shorts', proporcao: '9:16', alvoAltura: 0.8 },
    feed: { id: 'feed', w: 1080, h: 1350, nome: 'Feed do Instagram', proporcao: '4:5', alvoAltura: 0.82 },
    youtube: { id: 'youtube', w: 1920, h: 1080, nome: 'YouTube e LinkedIn', proporcao: '16:9', alvoAltura: 0.86 }
  };

  const LIMITES = {
    duracaoMax: 180,        // s por vídeo (memória do navegador)
    tamanhoMaxMB: 1500,     // MB por vídeo
    fotoLadoMin: 480,       // px — abaixo disso a foto não serve de fundo
    fotosMax: 24,           // fotos guardadas no caderno
    fotoLadoGuardado: 3200  // px — fotos maiores são reduzidas antes de guardar
  };

  const PADRAO = {
    formato: 'reels',
    tolerancia: 45, limpar: 25, suavizar: 30, tirarCor: 70,
    casarCor: 70, casarBrilho: 50, luzBorda: 40,
    desfoque: 35, grao: 25, camera: 20,
    tamanho: 100, x: 0.5, base: 1.0,
    zoomFundo: 100, fundoX: 0.5, fundoY: 0.5,
    rodizio: true
  };

  const CONTROLES = {
    tolerancia: 'Tolerância da cor', limpar: 'Limpar a borda', suavizar: 'Suavizar a borda', tirarCor: 'Tirar a cor da borda',
    casarCor: 'Casar a cor da luz', casarBrilho: 'Casar o brilho', luzBorda: 'Luz do fundo na borda',
    desfoque: 'Desfoque do fundo', grao: 'Grão', camera: 'Câmera na mão', tamanho: 'Tamanho do avatar',
    zoomFundo: 'Zoom do fundo'
  };

  /* ---------- números e textos ---------- */
  function arred(x, n) { const p = Math.pow(10, n || 0); return Math.round(x * p) / p; }
  function limita(x, a, b) { return x < a ? a : (x > b ? b : x); }
  function fmt(x, casas) {
    const c = casas || 0;
    const neg = x < 0; const v = Math.abs(x);
    const fixo = v.toFixed(c);
    const partes = fixo.split('.');
    partes[0] = partes[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return (neg ? '−' : '') + partes.join(',');
  }
  function plural(n, um, varios) { return fmt(n) + ' ' + (n === 1 ? um : varios); }
  function fmtTempo(s) {
    s = Math.max(0, Math.round(s));
    const m = Math.floor(s / 60), r = s % 60;
    return m ? m + ' min' + (r ? ' ' + r + ' s' : '') : r + ' s';
  }
  function fmtMB(bytes) { return fmt(bytes / 1048576, bytes < 10485760 ? 1 : 0) + ' MB'; }
  function slug(txt) {
    return String(txt || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'arquivo';
  }

  /* ---------- cor ---------- */
  function linear(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) LIN[i] = linear(i);

  function ycbcr(r, g, b) { // 0..255 → y 0..1, cb/cr −0.5..0.5 (BT.601)
    const y = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return { y, cb: (b / 255 - y) * 0.564, cr: (r / 255 - y) * 0.713 };
  }

  /** Temperatura de cor (K) de uma cor em RGB linear, pela fórmula de McCamy. */
  function cctDeLinear(r, g, b) {
    const X = 0.4124 * r + 0.3576 * g + 0.1805 * b;
    const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const Z = 0.0193 * r + 0.1192 * g + 0.9505 * b;
    const s = X + Y + Z;
    if (!(s > 1e-6)) return null;
    const x = X / s, y = Y / s;
    const n = (x - 0.332) / (0.1858 - y);
    const k = 449 * n * n * n + 3525 * n * n + 6823.3 * n + 5520.33;
    return limita(k, 1800, 12000);
  }

  /** Cor (RGB linear normalizado no verde) da luz de um corpo negro em K — aproximação de Tanner Helland. */
  function rgbDoKelvin(k) {
    const t = limita(k, 1000, 40000) / 100;
    let r, g, b;
    if (t <= 66) r = 255; else r = limita(329.698727446 * Math.pow(t - 60, -0.1332047592), 0, 255);
    if (t <= 66) g = limita(99.4708025861 * Math.log(t) - 161.1195681661, 0, 255);
    else g = limita(288.1221695283 * Math.pow(t - 60, -0.0755148492), 0, 255);
    if (t >= 66) b = 255; else if (t <= 19) b = 0; else b = limita(138.5177312231 * Math.log(t - 10) - 305.0447927307, 0, 255);
    const R = linear(r), G = linear(g), B = linear(b);
    return [R / G, 1, B / G];
  }

  /* ---------- 1. o fundo do vídeo do avatar ---------- */
  /**
   * Lê a moldura do quadro (topo e laterais; a base fica de fora porque o corpo encosta nela) e decide
   * se o fundo é uma cor só. Devolve a cor (mediana), o quanto a moldura é uniforme e os limites do recorte.
   */
  function corDoFundo(px, w, h) {
    const topo = [], lados = [];
    const faixa = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    const passo = Math.max(1, Math.round(Math.max(w, h) / 220));
    function pega(lista, x, y) { const i = (y * w + x) * 4; lista.push([px[i], px[i + 1], px[i + 2]]); }
    for (let y = 0; y < faixa; y++) for (let x = 0; x < w; x += passo) pega(topo, x, y);
    // laterais só até a altura dos ombros: abaixo disso, num close, o corpo encosta nas bordas
    const ate = Math.round(h * 0.45);
    for (let y = faixa; y < ate; y += passo) {
      for (let x = 0; x < faixa; x++) pega(lados, x, y);
      for (let x = w - faixa; x < w; x++) pega(lados, x, y);
    }
    const todas = topo.concat(lados);
    if (!todas.length) return null;
    // a faixa de cima é a mais confiável (num close o corpo encosta nas laterais, raramente no topo inteiro)
    const base = topo.length >= 20 ? topo : todas;
    const med = [0, 1, 2].map((c) => { const v = base.map((a) => a[c]).sort((p, q) => p - q); return v[v.length >> 1]; });
    const k = ycbcr(med[0], med[1], med[2]);
    const dist = (a) => { const q = ycbcr(a[0], a[1], a[2]); return Math.hypot(q.cb - k.cb, q.cr - k.cr) + Math.abs(q.y - k.y) * 0.35; };
    const dT = topo.map(dist), dL = lados.map(dist), dA = dT.concat(dL);
    const frac = (l) => l.length ? l.filter((d) => d < 0.08).length / l.length : 0;
    const inTopo = frac(dT.length ? dT : dA), inLados = dL.length ? frac(dL) : inTopo, inTodas = frac(dA);
    const dentro = dA.filter((d) => d < 0.08).sort((p, q) => p - q);
    const espalhamento = dentro.length ? dentro[Math.min(dentro.length - 1, Math.floor(dentro.length * 0.95))] : 1;
    const saturacao = Math.hypot(k.cb, k.cr);
    return {
      r: med[0], g: med[1], b: med[2], hex: '#' + med.map((c) => c.toString(16).padStart(2, '0')).join(''),
      cb: k.cb, cr: k.cr, y: k.y, saturacao: arred(saturacao, 3),
      uniformidade: arred(inTodas, 3), uniformidadeTopo: arred(inTopo, 3), uniformidadeLados: arred(inLados, 3), espalhamento: arred(espalhamento, 4),
      nome: nomeDaCor(med[0], med[1], med[2]),
      corSo: inTopo >= 0.85 && inLados >= 0.8 && espalhamento < 0.07,
      // cores sem croma (branco, cinza, preto) recortam mal: a pele e a roupa têm o mesmo "não-croma"
      bomParaRecorte: saturacao >= 0.12
    };
  }

  function nomeDaCor(r, g, b) {
    const k = ycbcr(r, g, b), sat = Math.hypot(k.cb, k.cr);
    if (sat < 0.08) return k.y > 0.8 ? 'branco' : (k.y < 0.2 ? 'preto' : 'cinza');
    const ang = Math.atan2(k.cr, k.cb) * 180 / Math.PI; // cb eixo x, cr eixo y (ref.: azul −9°, magenta 52°, vermelho 109°, laranja 139°, amarelo 171°, verde −128°, ciano −71°)
    if (ang > -159 && ang <= -100) return 'verde';
    if (ang > -100 && ang <= -40) return 'ciano';
    if (ang > -40 && ang <= 21) return 'azul';
    if (ang > 21 && ang <= 80) return 'magenta';
    if (ang > 80 && ang <= 124) return 'vermelho';
    if (ang > 124 && ang <= 155) return 'laranja';
    return 'amarelo';
  }

  /** Limites do recorte (raio interno e externo em CbCr) a partir da tolerância 0..100 e do espalhamento medido. */
  function limitesRecorte(cor, tolerancia) {
    const t = limita(tolerancia, 0, 100) / 100;
    const base = Math.max(0.035, (cor.espalhamento || 0.02) * 1.5 + 0.015);
    const dentro = base * (0.7 + t * 0.8);
    // a rampa até o opaco acompanha a força da cor-chave: borda meio a meio fica meio transparente
    const fora = dentro + Math.max(0.06, cor.saturacao) * (0.35 + t * 0.4);
    return { dentro: arred(dentro, 4), fora: arred(fora, 4) };
  }

  /* ---------- 2. medidas de luz ---------- */
  /**
   * Luz de uma imagem (opcionalmente só onde alfa > 0.5): brilho médio (luma linear), pretos (p3) e
   * temperatura de cor estimada pelos pixels quase neutros e claros (parede branca, camisa, dentes).
   * Sem neutros suficientes, usa a média do quadro inteiro ("estimado").
   */
  function medeLuz(px, w, h, opcoes) {
    const op = opcoes || {};
    const usaAlfa = !!op.alfa;
    let n = 0, sY = 0, nN = 0, nR = 0, nG = 0, nB = 0, mR = 0, mG = 0, mB = 0;
    const hist = new Uint32Array(64);
    const passo = Math.max(1, Math.floor(Math.sqrt((w * h) / 90000)));
    for (let y = 0; y < h; y += passo) {
      for (let x = 0; x < w; x += passo) {
        const i = (y * w + x) * 4;
        if (usaAlfa && px[i + 3] < 128) continue;
        const r = LIN[px[i]], g = LIN[px[i + 1]], b = LIN[px[i + 2]];
        const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        sY += Y; n++; mR += r; mG += g; mB += b;
        hist[Math.min(63, Math.floor(Math.sqrt(Y) * 64))]++;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        if (Y > 0.12 && Y < 0.92 && mx > 0 && (mx - mn) / mx < 0.22) { nN++; nR += r; nG += g; nB += b; }
      }
    }
    if (!n) return null;
    let acc = 0, p3 = 0;
    for (let k = 0; k < 64; k++) { acc += hist[k]; if (acc >= n * 0.03) { p3 = Math.pow((k + 0.5) / 64, 2); break; } }
    const fracNeutros = nN / n;
    const temNeutros = nN >= 40 && fracNeutros >= 0.02;
    const k = temNeutros ? cctDeLinear(nR / nN, nG / nN, nB / nN) : cctDeLinear(mR / n, mG / n, mB / n);
    return {
      brilho: arred(sY / n, 4), pretos: arred(p3, 4),
      kelvin: k ? Math.round(k / 50) * 50 : null,
      pelaMedia: !temNeutros, neutros: arred(fracNeutros, 3), amostras: n
    };
  }

  /** Nome do tipo de luz pela temperatura. */
  function nomeKelvin(k) {
    if (!k) return 'sem leitura';
    if (k < 3300) return 'luz quente de lâmpada';
    if (k < 4300) return 'luz quente';
    if (k < 5300) return 'luz neutra';
    if (k < 6500) return 'luz do dia';
    return 'luz fria, de sombra ou nublado';
  }

  /**
   * A correção do avatar: ganhos RGB (no linear) que levam a luz do avatar na direção da luz do fundo,
   * e um ganho de exposição que aproxima o brilho do avatar do brilho do fundo atrás dele.
   * casarCor/casarBrilho 0..100. A correção é limitada para não pintar o avatar com a cor da parede.
   */
  function correcao(luzAvatar, luzFundo, casarCor, casarBrilho) {
    const fC = limita(casarCor, 0, 100) / 100, fB = limita(casarBrilho, 0, 100) / 100;
    // A leitura é a do BRANCO da imagem (como a câmera equilibrou o branco), não a da lâmpada: um vídeo ou uma foto
    // com branco equilibrado lê ~6.500 K. Sem pixels neutros no avatar, a média seria a cor da pele e da roupa,
    // então vale o branco equilibrado. Foto sem neutros (lida pela média) puxa só metade do caminho.
    const avatarEstimado = !luzAvatar || !luzAvatar.kelvin || !!luzAvatar.pelaMedia;
    const fundoEstimado = !luzFundo || !luzFundo.kelvin || !!luzFundo.pelaMedia;
    let kA = avatarEstimado ? 6500 : luzAvatar.kelvin;
    let kF = luzFundo && luzFundo.kelvin ? luzFundo.kelvin : kA;
    kF = limita(kF, 2600, 9000); kA = limita(kA, 2600, 9000);
    const kAlvo = kA + (kF - kA) * fC * (fundoEstimado ? 0.5 : 1);
    const de = rgbDoKelvin(kA), para = rgbDoKelvin(kAlvo);
    let gr = [para[0] / de[0], 1, para[2] / de[2]];
    const lum = 0.2126 * gr[0] + 0.7152 * gr[1] + 0.0722 * gr[2];
    gr = gr.map((v) => v / lum);
    let exp = 1;
    const razao = luzAvatar && luzFundo && luzFundo.brilho > 0.002 ? luzAvatar.brilho / luzFundo.brilho : null;
    if (razao) {
      const alvo = 1.25; // um rosto bem iluminado costuma ficar um pouco acima do fundo
      const ev = Math.log2(alvo / razao);
      exp = Math.pow(2, limita(ev, -1.5, 1.2) * fB);
    }
    // pretos: aproxima os pretos do avatar dos pretos da foto (fotos de celular raramente têm preto absoluto)
    const pretos = luzAvatar && luzFundo ? limita((luzFundo.pretos - luzAvatar.pretos) * 0.6 * fB, -0.02, 0.05) : 0;
    return {
      ganhoRGB: gr.map((v) => arred(v, 4)), exposicao: arred(exp, 4), pretos: arred(pretos, 4),
      kelvinAvatar: Math.round(kA / 50) * 50, kelvinFundo: Math.round(kF / 50) * 50, kelvinDepois: Math.round(kAlvo / 50) * 50,
      avatarEstimado, fundoEstimado,
      razaoAntes: razao ? arred(razao, 2) : null, razaoDepois: razao ? arred(razao * exp, 2) : null
    };
  }

  /* ---------- 3. o corpo no quadro ---------- */
  /** Caixa do corpo (alfa > 0.5) numa máscara RGBA; diz se o corpo encosta na base e no topo do quadro. */
  function caixaDoCorpo(px, w, h) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1, n = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (px[(y * w + x) * 4 + 3] >= 128) {
          n++;
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (!n) return null;
    // corpo cortado embaixo (da cintura para cima): perto do fim do corpo há uma linha larga — pés não são.
    let naBase = 0;
    const desde = Math.max(y0, y1 - Math.max(2, Math.round(h * 0.05)));
    for (let y = desde; y <= y1; y++) {
      let c = 0;
      for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] >= 128) c++;
      if (c > naBase) naBase = c;
    }
    // encosta numa borda: corpo (mesmo meio transparente, alfa >= 25%) nas duas primeiras linhas/colunas
    const a = (x, y) => px[(y * w + x) * 4 + 3];
    let noTopo = 0, naEsq = 0, naDir = 0;
    for (let x = 0; x < w; x++) if (Math.max(a(x, 0), a(x, Math.min(1, h - 1))) >= 64) noTopo++;
    for (let y = 0; y < h; y++) {
      if (Math.max(a(0, y), a(Math.min(1, w - 1), y)) >= 64) naEsq++;
      if (Math.max(a(w - 1, y), a(Math.max(0, w - 2), y)) >= 64) naDir++;
    }
    const cortado = naBase >= Math.max(3, w * 0.2) && (y1 + 1) / h >= 0.6;
    return {
      x0: x0 / w, y0: y0 / h, x1: (x1 + 1) / w, y1: (y1 + 1) / h,
      area: arred(n / (w * h), 4),
      encostaBase: cortado, larguraBase: arred(naBase / w, 3), encostaTopo: noTopo >= Math.max(2, w * 0.02),
      // o vídeo corta o corpo também nos lados (mão, ombro, cabelo encostando na borda)
      encostaEsq: naEsq >= Math.max(2, h * 0.02), encostaDir: naDir >= Math.max(2, h * 0.02)
    };
  }

  /**
   * Onde o vídeo do avatar corta o corpo (embaixo, nos lados, em cima), esse corte tem de ficar FORA do
   * quadro de saída: dentro dele vira uma linha reta (ou um esmaecido, se o recorte do vídeo vai sumindo
   * perto da borda). Conta a parte firme do corpo (a caixa, alfa >= 50%): ela tem de passar da borda do
   * quadro, e o resto vai junto para fora. Devolve até onde a marca pode ir com o tamanho atual (x e base)
   * e, se o vídeo corta lados opostos, o tamanho mínimo para os dois cortes saírem.
   * A folga cobre a câmera na mão (até ~0,5% do quadro).
   */
  function limitesDoQuadro(fmtId, srcW, srcH, caixa, ctl) {
    const F = FORMATOS[fmtId] || FORMATOS.reels;
    const c = caixa || { x0: 0, y0: 0, x1: 1, y1: 1, encostaBase: true };
    const t = limita(ctl.tamanho, 40, 200);
    const r = enquadra(fmtId, srcW, srcH, c, { tamanho: t, x: 0, base: 0 });
    const cx = -r.left, by = -r.top, mx = F.w * 0.015, my = F.h * 0.012;
    let xMin = 0.05, xMax = 0.95, baseMin = 0.35, baseMax = 1.3;
    if (c.encostaEsq) xMax = (cx - c.x0 * r.w - mx) / F.w;
    if (c.encostaDir) xMin = (F.w + mx + cx - c.x1 * r.w) / F.w;
    if (!c.encostaDir && xMin > xMax) xMin = xMax;
    if (!c.encostaEsq && xMax < xMin) xMax = xMin;
    if (c.encostaBase) baseMin = (F.h + my) / F.h;
    if (c.encostaTopo) baseMax = (by - c.y0 * r.h - my) / F.h;
    if (!c.encostaTopo && baseMax < baseMin) baseMax = baseMin;
    if (!c.encostaBase && baseMin > baseMax) baseMin = baseMax;
    let tamanhoMin = 0;
    if (c.encostaEsq && c.encostaDir) tamanhoMin = Math.max(tamanhoMin, t * (F.w + 2 * mx) / Math.max(1, (c.x1 - c.x0) * r.w));
    if (c.encostaBase && c.encostaTopo) tamanhoMin = Math.max(tamanhoMin, t * (F.h + 2 * my) / Math.max(1, (c.y1 - c.y0) * r.h));
    return {
      xMin: arred(xMin, 4), xMax: arred(xMax, 4), baseMin: arred(baseMin, 4), baseMax: arred(baseMax, 4),
      cabeLados: xMin <= xMax, cabeAltura: baseMin <= baseMax, tamanhoMin: tamanhoMin > 0 ? Math.ceil(tamanhoMin - 1e-9) : 0
    };
  }

  /** Quais cortes do vídeo do avatar ficaram dentro do quadro (viram linha reta), dado o retângulo de enquadra(). */
  function cortesVisiveis(ret, caixa) {
    const c = Object.assign({ x0: 0, y0: 0, x1: 1, y1: 1 }, caixa || {}), out = [];
    if (c.encostaBase && ret.top + c.y1 * ret.h < ret.H - 1) out.push('embaixo');
    if (c.encostaEsq && ret.left + c.x0 * ret.w > 1) out.push('à esquerda');
    if (c.encostaDir && ret.left + c.x1 * ret.w < ret.W - 1) out.push('à direita');
    if (c.encostaTopo && ret.top + c.y0 * ret.h > 1) out.push('em cima');
    return out;
  }
  function juntaE(lista) {
    return lista.length < 2 ? (lista[0] || '') : lista.slice(0, -1).join(', ') + ' e ' + lista[lista.length - 1];
  }

  /**
   * Enquadramento: retângulo do vídeo do avatar no quadro de saída (px), a partir da caixa do corpo no
   * vídeo de origem, do formato e dos controles (tamanho %, x e base = onde fica a marca no chão).
   */
  function enquadra(fmtId, srcW, srcH, caixa, ctl) {
    const F = FORMATOS[fmtId] || FORMATOS.reels;
    const c = caixa || { x0: 0, y0: 0, x1: 1, y1: 1, encostaBase: true };
    const altCorpo = Math.max(0.05, c.y1 - c.y0) * srcH;
    const escala = (F.h * F.alvoAltura / altCorpo) * (limita(ctl.tamanho, 40, 200) / 100);
    const w = srcW * escala, h = srcH * escala;
    const cxCorpo = ((c.x0 + c.x1) / 2) * srcW * escala;
    const baseCorpo = c.y1 * srcH * escala;
    const left = ctl.x * F.w - cxCorpo;
    const top = ctl.base * F.h - baseCorpo;
    return { left, top, w, h, escala: arred(escala, 4), W: F.w, H: F.h };
  }

  /** Escala da foto de fundo para cobrir a saída (com folga para a câmera na mão) e o zoom pedido. */
  function escalaFundo(fmtId, fotoW, fotoH, ctl) {
    const F = FORMATOS[fmtId] || FORMATOS.reels;
    const folga = 1 + limita(ctl.camera, 0, 100) / 100 * 0.03;
    const cobre = Math.max(F.w / fotoW, F.h / fotoH);
    return arred(cobre * folga * limita(ctl.zoomFundo, 100, 300) / 100, 4);
  }

  /** Raio do desfoque do fundo em px da saída. */
  function raioDesfoque(fmtId, desfoque) {
    const F = FORMATOS[fmtId] || FORMATOS.reels;
    return arred(limita(desfoque, 0, 100) / 100 * Math.min(F.w, F.h) * 0.028, 2);
  }

  /* ---------- 4. borda ---------- */
  /**
   * Borda do recorte numa imagem do avatar já recortado (RGBA reto, no espaço do vídeo de origem):
   * nos pixels de transição (alfa entre ~0.15 e ~0.85), mede quanto da cor do fundo original sobrou
   * (croma perto da cor-chave) e se a borda é mais clara que o corpo logo ao lado (halo).
   */
  function medeBorda(px, w, h, cor) {
    // Para cada pixel da faixa da borda (alfa entre 15% e 85%), olha 3 px para DENTRO do corpo (no sentido em
    // que o alfa cresce): halo = parte da borda bem mais clara (+0,08 de luma) que o corpo logo ao lado.
    let nB = 0, nCor = 0, nVal = 0, nClaro = 0;
    const lum = (i) => (0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]) / 255;
    const usaCor = !!(cor && cor.bomParaRecorte);
    const kNorm = usaCor ? Math.max(1e-6, Math.hypot(cor.cb, cor.cr)) : 1;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = (y * w + x) * 4, a = px[i + 3];
        if (a <= 38 || a >= 217) continue;
        nB++;
        if (usaCor) {
          const q = ycbcr(px[i], px[i + 1], px[i + 2]);
          const d = Math.hypot(q.cb - cor.cb, q.cr - cor.cr);
          const prox = (q.cb * cor.cb + q.cr * cor.cr) / kNorm;
          if (d < cor.saturacao * 0.7 || prox > cor.saturacao * 0.45) nCor++;
        }
        const gx = px[i + 7] - px[i - 1], gy = px[i + w * 4 + 3] - px[i - w * 4 + 3];
        const g = Math.hypot(gx, gy);
        if (g < 1) continue;
        const xi = Math.round(x + 3 * gx / g), yi = Math.round(y + 3 * gy / g);
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
        const j = (yi * w + xi) * 4;
        if (px[j + 3] < 240) continue;
        nVal++;
        if (lum(i) - lum(j) > 0.08) nClaro++;
      }
    }
    if (nB < 20) return { pixels: nB, corSobrando: 0, halo: 0 };
    return { pixels: nB, corSobrando: arred(usaCor ? nCor / nB : 0, 3), halo: arred(nVal >= 20 ? nClaro / nVal : 0, 3) };
  }

  /* ---------- 5. conferências ---------- */
  /**
   * O que ainda denuncia a montagem, com a medida e a correção em palavras. Cada item:
   * { id, nivel: 'ok' | 'ajustar' | 'refazer' | 'info', titulo, medida, conserto, controle }.
   */
  function notaEstimado(c) {
    if (c.avatarEstimado && c.fundoEstimado) return ' As duas leituras são estimadas: faltam tons neutros (branco, cinza) no avatar e na foto.';
    if (c.avatarEstimado) return ' A luz do avatar é estimada (branco equilibrado, ~6.500 K): não há tons neutros nele para medir.';
    if (c.fundoEstimado) return ' A luz da foto é estimada pela média (faltam tons neutros, como parede clara ou papel), então a correção vai só até a metade.';
    return '';
  }

  function confere(m) {
    const itens = [];
    const ctl = m.ctl || PADRAO;
    // a) borda
    if (m.borda) {
      if (m.fonteCor && m.borda.corSobrando > 0.18) {
        itens.push({ id: 'cor-na-borda', nivel: m.borda.corSobrando > 0.35 ? 'refazer' : 'ajustar', titulo: 'Sobrou ' + m.fonteCor + ' na borda',
          medida: fmt(m.borda.corSobrando * 100) + '% do contorno ainda tem a cor do fundo original.',
          conserto: 'Suba «Tirar a cor da borda» e depois «Limpar a borda» até o contorno ficar da cor do cabelo e da roupa.', controle: 'tirarCor' });
      } else if (m.borda.halo > 0.25) {
        itens.push({ id: 'halo', nivel: m.borda.halo > 0.45 ? 'refazer' : 'ajustar', titulo: 'Contorno claro em volta do corpo (halo)',
          medida: fmt(m.borda.halo * 100) + '% do contorno está mais claro que o corpo logo ao lado.',
          conserto: 'Suba «Tirar a cor da borda» e depois «Limpar a borda» até a faixa clara sumir. Se o halo veio do HeyGen, um fundo de cor mais escura no removedor de fundo ajuda.', controle: 'tirarCor' });
      } else {
        itens.push({ id: 'borda-ok', nivel: 'ok', titulo: 'Borda limpa', medida: 'Sem cor do fundo original nem halo no contorno.', conserto: '', controle: null });
      }
    }
    // b) luz: temperatura
    if (m.corr) {
      const dif = Math.abs(m.corr.kelvinDepois - m.corr.kelvinFundo);
      if (dif > 900) {
        const quente = m.corr.kelvinDepois < m.corr.kelvinFundo;
        itens.push({ id: 'cor-da-luz', nivel: dif > 1600 ? 'refazer' : 'ajustar', titulo: 'A luz do avatar é ' + (quente ? 'mais quente' : 'mais fria') + ' que a do fundo',
          medida: 'Avatar ~' + fmt(m.corr.kelvinDepois) + ' K × fundo ~' + fmt(m.corr.kelvinFundo) + ' K (' + nomeKelvin(m.corr.kelvinFundo) + ').' + notaEstimado(m.corr),
          conserto: 'Suba «Casar a cor da luz».', controle: 'casarCor' });
      } else {
        itens.push({ id: 'cor-da-luz', nivel: 'ok', titulo: 'Cor da luz casada', medida: 'Avatar ~' + fmt(m.corr.kelvinDepois) + ' K e fundo ~' + fmt(m.corr.kelvinFundo) + ' K.' + notaEstimado(m.corr), conserto: '', controle: null });
      }
      // brilho
      const r = m.corr.razaoDepois;
      if (r && (r > 1.9 || r < 0.75)) {
        const claro = r > 1;
        itens.push({ id: 'brilho', nivel: (r > 2.6 || r < 0.55) ? 'refazer' : 'ajustar', titulo: 'O avatar está ' + (claro ? 'mais claro' : 'mais escuro') + ' que o lugar',
          medida: 'Brilho do avatar ' + fmt(r, 1) + '× o do fundo atrás dele.',
          conserto: claro ? 'Suba «Casar o brilho» ou escolha uma foto do lugar com mais luz.' : 'Suba «Casar o brilho» ou escolha uma foto mais escura.', controle: 'casarBrilho' });
      } else if (r) {
        itens.push({ id: 'brilho', nivel: 'ok', titulo: 'Brilho na medida do lugar', medida: 'Brilho do avatar ' + fmt(r, 1) + '× o do fundo atrás dele.', conserto: '', controle: null });
      }
    }
    // c) o corpo no quadro
    if (m.cortesVisiveis && m.cortesVisiveis.length) {
      itens.push({ id: 'borda-do-video', nivel: 'refazer', titulo: 'A borda do vídeo do avatar aparece',
        medida: 'O vídeo corta o corpo ' + juntaE(m.cortesVisiveis) + ', e esse corte ficou dentro do quadro: vira uma linha reta.',
        conserto: m.tamanhoMin > 200
          ? 'Este vídeo corta o avatar em lados opostos e nem com 200% o corte sai do quadro. No HeyGen, deixe uma margem em volta do corpo (ou use outro formato aqui).'
          : 'Aumente «Tamanho do avatar»' + (m.tamanhoMin ? ' para pelo menos ' + m.tamanhoMin + '%' : '') + ' ou arraste a marca até a borda sumir.', controle: 'tamanho' });
    }
    if (m.corpoSaida) {
      const c = m.corpoSaida;
      if (m.corpoOrigem && m.corpoOrigem.encostaBase && c.y1 < 0.985) {
        itens.push({ id: 'flutuando', nivel: c.y1 < 0.93 ? 'refazer' : 'ajustar', titulo: 'O avatar parece flutuar',
          medida: 'O corpo termina a ' + fmt((1 - c.y1) * 100) + '% da base do quadro, e no vídeo ele é cortado na cintura.',
          conserto: 'Arraste a marca laranja até a borda de baixo ou aumente «Tamanho do avatar».', controle: 'tamanho' });
      }
      const alt = c.y1 - c.y0;
      if (alt < 0.45) {
        itens.push({ id: 'pequeno', nivel: 'ajustar', titulo: 'Avatar pequeno no quadro', medida: 'O corpo ocupa ' + fmt(alt * 100) + '% da altura.',
          conserto: 'Aumente «Tamanho do avatar»: pequeno e no meio do quadro parece figurinha colada.', controle: 'tamanho' });
      }
      if (c.encostaTopo && !(m.corpoOrigem && m.corpoOrigem.encostaTopo)) {
        itens.push({ id: 'cabeca-cortada', nivel: 'info', titulo: 'A cabeça encosta no topo', medida: 'O corpo toca a borda de cima.',
          conserto: 'Tudo bem se for de propósito (close). Senão, diminua «Tamanho do avatar».', controle: 'tamanho' });
      }
    }
    if (m.escalaAvatar && m.escalaAvatar > 1.2) {
      itens.push({ id: 'avatar-ampliado', nivel: m.escalaAvatar > 1.6 ? 'refazer' : 'ajustar', titulo: 'O avatar foi ampliado ' + fmt(m.escalaAvatar, 1) + '×',
        medida: 'O vídeo tem ' + m.srcW + '×' + m.srcH + ' px para um quadro de ' + m.W + '×' + m.H + ' px.',
        conserto: 'Baixe o vídeo do HeyGen em resolução maior (1080p ou 4K) ou diminua «Tamanho do avatar».', controle: 'tamanho' });
    }
    // d) a foto de fundo
    if (m.escalaFoto) {
      const raio = raioDesfoque(ctl.formato, ctl.desfoque);
      if (m.escalaFoto > 1.6 && raio < m.escalaFoto * 2.5) {
        itens.push({ id: 'foto-pequena', nivel: m.escalaFoto > 2.4 ? 'refazer' : 'ajustar', titulo: 'A foto foi ampliada ' + fmt(m.escalaFoto, 1) + '×',
          medida: 'Foto de ' + m.fotoW + '×' + m.fotoH + ' px para um quadro de ' + m.W + '×' + m.H + ' px.',
          conserto: 'Use a foto original do celular (não a do WhatsApp, que vem reduzida) ou suba «Desfoque do fundo», que esconde a ampliação.', controle: 'desfoque' });
      } else if (m.escalaFoto > 1.15) {
        itens.push({ id: 'foto-pequena', nivel: 'info', titulo: 'A foto foi ampliada ' + fmt(m.escalaFoto, 1) + '×', medida: 'O desfoque do fundo esconde essa ampliação.', conserto: '', controle: null });
      }
    }
    if (ctl.desfoque < 12 && m.corpoSaida && (m.corpoSaida.y1 - m.corpoSaida.y0) > 0.5) {
      itens.push({ id: 'fundo-nitido', nivel: 'ajustar', titulo: 'Fundo nítido demais para um rosto tão perto',
        medida: 'Desfoque em ' + ctl.desfoque + '% com o corpo ocupando ' + fmt((m.corpoSaida.y1 - m.corpoSaida.y0) * 100) + '% da altura.',
        conserto: 'Na câmera de verdade, com o rosto em foco, o fundo fica um pouco desfocado. Suba «Desfoque do fundo» para 25% ou mais.', controle: 'desfoque' });
    }
    if (ctl.grao < 8) {
      itens.push({ id: 'sem-grao', nivel: 'ajustar', titulo: 'Sem grão', medida: 'Grão em ' + ctl.grao + '%.',
        conserto: 'O avatar sai liso e a foto do celular tem ruído; um pouco de grão por cima dos dois junta as camadas. Deixe «Grão» entre 15% e 35%.', controle: 'grao' });
    }
    if (ctl.luzBorda < 10) {
      itens.push({ id: 'sem-luz-borda', nivel: 'info', titulo: 'Sem luz do fundo na borda', medida: '«Luz do fundo na borda» em ' + ctl.luzBorda + '%.',
        conserto: 'Numa filmagem de verdade a luz do lugar invade um pouco o contorno do corpo. 25% a 50% costuma bastar.', controle: 'luzBorda' });
    }
    // conta DIAS (vários vídeos no mesmo dia com o mesmo fundo é o rodízio funcionando), sem contar hoje
    if (m.diasRecentes && m.diasRecentes >= 3) {
      itens.push({ id: 'fundo-repetido', nivel: 'info', titulo: 'Este fundo saiu em ' + m.diasRecentes + ' dos últimos 7 dias',
        medida: 'Fundo que se repete quase todo dia cansa quem acompanha.',
        conserto: ctl.rodizio ? 'Coloque mais fotos do lugar no caderno: com 4 ou mais, cada uma só volta a cada 4 dias.' : 'Ligue o «Fundo do dia (rodízio)» ou fotografe outro canto do lugar.', controle: null });
    }
    return itens;
  }

  function veredito(itens) {
    if (itens.some((i) => i.nivel === 'refazer')) return { id: 'refazer', texto: 'Ainda denuncia' };
    if (itens.some((i) => i.nivel === 'ajustar')) return { id: 'ajustar', texto: 'Quase lá' };
    return { id: 'ok', texto: 'Passa por real' };
  }

  /* ---------- 6. caderno de fundos e rodízio ---------- */
  function hoje(d) {
    const x = d ? new Date(d) : new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }
  function diasEntre(a, b) { return Math.round((Date.parse(b + 'T12:00:00') - Date.parse(a + 'T12:00:00')) / 86400000); }

  /** Último uso (data ISO) de cada fundo no histórico [{fundo, data}]. */
  function ultimosUsos(historico) {
    const u = {};
    (historico || []).forEach((h) => { if (!u[h.fundo] || h.data > u[h.fundo]) u[h.fundo] = h.data; });
    return u;
  }

  /** Usos de um fundo nos últimos 7 dias. */
  function usosRecentes(historico, fundoId, dataHoje) {
    const d = dataHoje || hoje();
    return (historico || []).filter((h) => h.fundo === fundoId && diasEntre(h.data, d) < 7 && diasEntre(h.data, d) >= 0).length;
  }

  /** Em quantos dias diferentes dos últimos 7 (sem contar hoje) o fundo saiu. */
  function diasRecentes(historico, fundoId, dataHoje) {
    const d = dataHoje || hoje(), dias = {};
    (historico || []).forEach((h) => { const n = diasEntre(h.data, d); if (h.fundo === fundoId && n >= 1 && n < 7) dias[h.data] = 1; });
    return Object.keys(dias).length;
  }

  /**
   * Ordem do rodízio: quem não sai há mais tempo vem primeiro (nunca usado = primeiro, pela ordem de
   * chegada). Para N vídeos, distribui em ciclo. Devolve os ids na ordem.
   */
  function rodizio(fundos, historico, n) {
    const u = ultimosUsos(historico);
    const ord = fundos.slice().sort((a, b) => {
      const ua = u[a.id] || '', ub = u[b.id] || '';
      if (ua !== ub) return ua < ub ? -1 : 1;
      return (a.criado || 0) - (b.criado || 0);
    });
    const out = [];
    for (let i = 0; i < (n || 1) && ord.length; i++) out.push(ord[i % ord.length].id);
    return out;
  }

  /**
   * O fundo do dia: se hoje já saiu um vídeo, é o fundo do primeiro deles (o dia inteiro fica igual);
   * senão, o primeiro do rodízio. Devolve o id ou null.
   */
  function fundoDoDia(fundos, historico, dataHoje) {
    if (!fundos || !fundos.length) return null;
    const d = dataHoje || hoje();
    const ids = fundos.map((f) => f.id);
    const deHoje = (historico || []).filter((h) => h.data === d && ids.indexOf(h.fundo) >= 0);
    if (deHoje.length) return deHoje[0].fundo;
    return rodizio(fundos, historico, 1)[0];
  }

  /** Fundos para uma fila de n vídeos: o 1º é o fundo do dia, os outros seguem o rodízio sem repetir até a volta. */
  function ordemDaFila(fundos, historico, n, dataHoje) {
    const dia = fundoDoDia(fundos, historico, dataHoje);
    if (!dia) return [];
    const resto = rodizio(fundos.filter((f) => f.id !== dia), historico, fundos.length).filter((id, i, a) => a.indexOf(id) === i);
    const ciclo = [dia].concat(resto);
    const out = [];
    for (let i = 0; i < (n || 1); i++) out.push(ciclo[i % ciclo.length]);
    return out;
  }

  /* ---------- 7. arquivos ---------- */
  function tipoFoto(nome, mime) {
    const n = String(nome || '').toLowerCase(), m = String(mime || '').toLowerCase();
    if (/\.(heic|heif)$/.test(n) || /heic|heif/.test(m)) return { ok: false, motivo: 'Fotos HEIC do iPhone não abrem no navegador. No iPhone: Ajustes › Câmera › Formatos › «Mais compatível», ou exporte a foto como JPEG.' };
    if (/\.(jpe?g|png|webp|avif)$/.test(n) || /^image\/(jpeg|png|webp|avif)$/.test(m)) return { ok: true };
    if (/\.(gif|bmp|tiff?|svg)$/.test(n)) return { ok: false, motivo: 'Use foto em JPEG, PNG ou WebP.' };
    if (/^video\//.test(m) || /\.(mp4|mov|webm|mkv)$/.test(n)) return { ok: false, motivo: 'Este é um vídeo: ele vai no passo 1 (o avatar). Aqui entram fotos do lugar.' };
    return { ok: false, motivo: 'Este arquivo não é uma foto (use JPEG, PNG ou WebP).' };
  }

  function tipoVideo(nome, mime) {
    const n = String(nome || '').toLowerCase(), m = String(mime || '').toLowerCase();
    if (/\.(mp4|mov|m4v|webm|mkv)$/.test(n) || /^video\//.test(m)) return { ok: true };
    if (/^image\//.test(m) || /\.(jpe?g|png|webp|heic)$/.test(n)) return { ok: false, motivo: 'Esta é uma foto: ela vai no passo 2 (os fundos). Aqui entra o vídeo do avatar.' };
    return { ok: false, motivo: 'Este arquivo não é um vídeo (use MP4, MOV ou WebM).' };
  }

  function nomeSaida(nomeVideo, nomeFundo, fmtId, ext) {
    const base = slug(String(nomeVideo || 'avatar').replace(/\.[a-z0-9]+$/i, ''));
    const f = slug(String(nomeFundo || 'fundo').replace(/\.[a-z0-9]+$/i, ''));
    return base + '-fundo-' + f + '-' + (FORMATOS[fmtId] ? FORMATOS[fmtId].proporcao.replace(':', 'x') : fmtId) + '.' + (ext || 'mp4');
  }

  /** Movimento de câmera na mão no tempo t (s): deslocamento (fração do quadro), giro (rad) e zoom. */
  function camera(t, intensidade) {
    const a = limita(intensidade, 0, 100) / 100;
    if (!a) return { dx: 0, dy: 0, giro: 0, zoom: 1 };
    const s = (f, fase) => Math.sin(t * f + fase);
    const dx = (s(0.61, 0.3) * 0.6 + s(1.37, 1.1) * 0.3 + s(2.9, 2.2) * 0.1) * 0.0045 * a;
    const dy = (s(0.47, 2.0) * 0.6 + s(1.13, 0.4) * 0.3 + s(3.3, 1.7) * 0.1) * 0.0035 * a;
    const giro = (s(0.33, 0.9) * 0.7 + s(1.9, 2.6) * 0.3) * 0.0035 * a;
    const zoom = 1 + (s(0.21, 0.5) * 0.5 + 0.5) * 0.006 * a;
    return { dx, dy, giro, zoom };
  }

  return {
    VERSAO, FORMATOS, LIMITES, PADRAO, CONTROLES,
    arred, limita, fmt, plural, fmtTempo, fmtMB, slug,
    linear, ycbcr, cctDeLinear, rgbDoKelvin, nomeKelvin,
    corDoFundo, nomeDaCor, limitesRecorte, medeLuz, correcao,
    caixaDoCorpo, enquadra, limitesDoQuadro, cortesVisiveis, juntaE, escalaFundo, raioDesfoque, medeBorda,
    confere, veredito, hoje, diasEntre, ultimosUsos, usosRecentes, diasRecentes, rodizio, fundoDoDia, ordemDaFila,
    tipoFoto, tipoVideo, nomeSaida, camera
  };
});
