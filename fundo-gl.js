/**
 * Fundo Real IA — a mesa de montagem (WebGL2).
 *
 * Passes por quadro: recorte (transparência do vídeo ou cor-chave, com a cor do fundo original tirada
 * das bordas) → refino da borda (limpar e suavizar) → montagem no quadro de saída: luz e cor casadas,
 * luz do fundo invadindo o contorno, fundo desfocado como numa lente, câmera na mão com paralaxe e grão.
 * O fundo (corte, desfoque e a versão bem borrada da luz de borda) só é refeito quando a foto, o
 * formato ou um controle dele muda.
 *
 * Convenção: coordenadas com origem no topo (y para baixo); nas texturas intermediárias a linha 0 é o
 * topo, como nas imagens enviadas. Só a saída no canvas é invertida.
 */
(function () {
  'use strict';

  const VS = '#version 300 es\n' +
    'in vec2 aPos; uniform float uFlip; out vec2 vUv;\n' +
    'void main(){ vUv = vec2(aPos.x*0.5+0.5, mix(aPos.y*0.5+0.5, 0.5-aPos.y*0.5, uFlip)); gl_Position = vec4(aPos,0.0,1.0); }';

  const COMUM = '#version 300 es\nprecision highp float;\nin vec2 vUv; out vec4 o;\n';

  const FS_RECORTE = COMUM +
    'uniform sampler2D uSrc; uniform float uTemAlfa; uniform vec2 uKey; uniform vec3 uKeyRGB; uniform vec2 uTol; uniform float uSpill;\n' +
    'void main(){\n' +
    '  vec4 s = texture(uSrc, vUv); vec3 c = s.rgb; float a;\n' +
    '  if (uTemAlfa > 0.5) { a = s.a; }\n' +
    '  else {\n' +
    '    float y = dot(c, vec3(0.299,0.587,0.114));\n' +
    '    vec2 cc = vec2((c.b-y)*0.564, (c.r-y)*0.713);\n' +
    '    a = smoothstep(uTol.x, uTol.y, distance(cc, uKey));\n' +
    '    if (a > 0.0 && a < 1.0) { vec3 un = (c - (1.0-a)*uKeyRGB) / max(a, 0.08); c = mix(c, clamp(un,0.0,1.0), uSpill); }\n' +
    '    float y2 = dot(c, vec3(0.299,0.587,0.114));\n' +
    '    vec2 c2 = vec2((c.b-y2)*0.564, (c.r-y2)*0.713);\n' +
    '    vec2 k = normalize(uKey); float p = dot(c2, k);\n' +
    '    if (p > 0.0) { c2 -= k*p*uSpill; float r = y2 + c2.y/0.713; float b = y2 + c2.x/0.564; float g = (y2 - 0.299*r - 0.114*b)/0.587; c = clamp(vec3(r,g,b),0.0,1.0); }\n' +
    '  }\n' +
    '  o = vec4(c, a);\n' +
    '}';

  // desfoque separável de 13 amostras; uSoAlfa = 1 borra só o alfa (a cor fica a do centro); uNiveis remapeia o alfa
  const FS_BORRA = COMUM +
    'uniform sampler2D uSrc; uniform vec2 uPasso; uniform float uSigma; uniform float uSoAlfa; uniform vec2 uNiveis;\n' +
    'void main(){\n' +
    '  vec4 centro = texture(uSrc, vUv); vec4 soma = vec4(0.0); float ps = 0.0;\n' +
    '  for (int i = -6; i <= 6; i++) { float f = float(i); float w = exp(-0.5*(f*f)/(uSigma*uSigma)); soma += texture(uSrc, vUv + uPasso*f) * w; ps += w; }\n' +
    '  soma /= ps;\n' +
    '  if (uSoAlfa > 0.5) { float a = soma.a; if (uNiveis.y > uNiveis.x) a = smoothstep(uNiveis.x, uNiveis.y, a); o = vec4(centro.rgb, a); }\n' +
    '  else o = soma;\n' +
    '}';

  const FS_NIVEIS = COMUM +
    'uniform sampler2D uSrc; uniform vec2 uNiveis;\n' +
    'void main(){ vec4 s = texture(uSrc, vUv); float a = uNiveis.y > uNiveis.x ? smoothstep(uNiveis.x, uNiveis.y, s.a) : s.a; o = vec4(s.rgb, a); }';

  // cor pré-multiplicada pelo alfa (para tirar a média das cores de DENTRO do corpo)
  const FS_PREMUL = COMUM +
    'uniform sampler2D uSrc;\n' +
    'void main(){ vec4 s = texture(uSrc, vUv); o = vec4(s.rgb * s.a, s.a); }';

  // limpa a cor da borda: onde o alfa original era parcial, a cor vem do fundo antigo; troca pela média de dentro
  const FS_LIMPA = COMUM +
    'uniform sampler2D uSuj; uniform sampler2D uK; uniform sampler2D uMedia; uniform float uDecont;\n' +
    'void main(){\n' +
    '  vec4 s = texture(uSuj, vUv); float ar = texture(uK, vUv).a; vec4 m = texture(uMedia, vUv);\n' +
    '  vec3 dentro = m.a > 0.004 ? clamp(m.rgb / m.a, 0.0, 1.0) : s.rgb;\n' +
    '  float w = (1.0 - smoothstep(0.55, 0.98, ar)) * uDecont;\n' +
    '  o = vec4(mix(s.rgb, dentro, w), s.a);\n' +
    '}';

  // reduz pela metade com média de 4 amostras (cada amostra bilinear já cobre 2x2)
  const FS_REDUZ = COMUM +
    'uniform sampler2D uSrc; uniform vec2 uTexel;\n' +
    'void main(){ vec2 d = uTexel*0.5; o = (texture(uSrc, vUv+vec2(-d.x,-d.y)) + texture(uSrc, vUv+vec2(d.x,-d.y)) + texture(uSrc, vUv+vec2(-d.x,d.y)) + texture(uSrc, vUv+vec2(d.x,d.y))) * 0.25; }';

  // a foto cobrindo o quadro de saída (posição e escala)
  const FS_COBRE = COMUM +
    'uniform sampler2D uFoto; uniform vec2 uWH; uniform vec4 uRectF;\n' +
    'void main(){ vec2 uv = (vUv*uWH - uRectF.xy) / uRectF.zw; o = vec4(texture(uFoto, clamp(uv, 0.0, 1.0)).rgb, 1.0); }';

  const FS_MONTA = COMUM +
    'uniform sampler2D uSuj; uniform sampler2D uAlfaLarga; uniform sampler2D uFundo; uniform sampler2D uFundoDesf; uniform sampler2D uFundoLuz;\n' +
    'uniform vec2 uWH; uniform vec4 uRect; uniform vec4 uCam;\n' +
    'uniform vec3 uGanho; uniform float uExpo; uniform float uPretos; uniform float uLuzBorda; uniform float uGrao; uniform float uSeed; uniform float uSplit; uniform int uModo;\n' +
    'vec3 lin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045, c)); }\n' +
    'vec3 srgb(vec3 c){ c = max(c, 0.0); return mix(c*12.92, 1.055*pow(c, vec3(1.0/2.4))-0.055, step(0.0031308, c)); }\n' +
    'float hash(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }\n' +
    'vec2 cam(vec2 p, float f){ float ar = uWH.x/uWH.y; vec2 q = vec2((p.x-0.5)*ar, p.y-0.5); vec2 d = vec2(uCam.x*ar, uCam.y)*f; float g = uCam.z*f; float z = 1.0 + (uCam.w-1.0)*f; mat2 R = mat2(cos(g), sin(g), -sin(g), cos(g)); q = (R*(q - d)) / z; return vec2(q.x/ar, q.y) + 0.5; }\n' +
    'void main(){\n' +
    '  vec2 p = vUv; bool antes = p.x < uSplit;\n' +
    '  vec2 ps = antes ? p : cam(p, 1.0); vec2 pf = antes ? p : cam(p, 0.6);\n' +
    '  vec2 uvS = (ps*uWH - uRect.xy) / uRect.zw;\n' +
    '  vec4 s = vec4(0.0); float aw = 0.0;\n' +
    '  if (uvS.x >= 0.0 && uvS.x <= 1.0 && uvS.y >= 0.0 && uvS.y <= 1.0) { s = texture(uSuj, uvS); aw = texture(uAlfaLarga, uvS).a; }\n' +
    '  float a = s.a; vec3 fg = lin(s.rgb); vec3 bg;\n' +
    '  if (antes) { bg = lin(texture(uFundo, p).rgb); }\n' +
    '  else {\n' +
    '    bg = lin(texture(uFundoDesf, pf).rgb);\n' +
    '    fg = fg * uGanho * uExpo; fg = uPretos + fg*(1.0-uPretos);\n' +
    '    vec3 luz = lin(texture(uFundoLuz, pf).rgb); float m = clamp(a*(1.0-aw)*2.4, 0.0, 1.0) * uLuzBorda;\n' +
    '    fg = 1.0 - (1.0-clamp(fg,0.0,1.0))*(1.0-luz*m);\n' +
    '  }\n' +
    '  if (uModo == 1) { o = vec4(srgb(fg), a); return; }\n' +
    '  if (uModo == 2) { o = vec4(srgb(bg), 1.0); return; }\n' +
    '  vec3 c = srgb(fg*a + bg*(1.0-a));\n' +
    '  if (!antes && uGrao > 0.0) { float n = hash(gl_FragCoord.xy + uSeed) + hash(gl_FragCoord.xy*1.37 + uSeed*0.73) - 1.0; float l = dot(c, vec3(0.299,0.587,0.114)); c += n * uGrao * (0.012 + 0.05*(1.0-abs(l*2.0-1.0))); }\n' +
    '  o = vec4(clamp(c,0.0,1.0), 1.0);\n' +
    '}';

  function cria(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) return null;
    const progs = {};
    function compila(tipo, src) {
      const sh = gl.createShader(tipo); gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { const m = gl.getShaderInfoLog(sh); gl.deleteShader(sh); throw new Error('shader: ' + m); }
      return sh;
    }
    const vs = compila(gl.VERTEX_SHADER, VS);
    function programa(nome, fs) {
      const p = gl.createProgram(); gl.attachShader(p, vs); gl.attachShader(p, compila(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(p, 0, 'aPos'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('programa ' + nome + ': ' + gl.getProgramInfoLog(p));
      const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
      progs[nome] = { p, u };
    }
    programa('recorte', FS_RECORTE); programa('borra', FS_BORRA); programa('niveis', FS_NIVEIS);
    programa('reduz', FS_REDUZ); programa('cobre', FS_COBRE); programa('monta', FS_MONTA);
    programa('premul', FS_PREMUL); programa('limpa', FS_LIMPA);

    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL);

    function textura() {
      const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    }
    const alvos = {};
    function alvo(nome, w, h) {
      w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
      let a = alvos[nome];
      if (a && a.w === w && a.h === h) return a;
      if (!a) { a = { tex: textura(), fb: gl.createFramebuffer(), w: 0, h: 0 }; alvos[nome] = a; }
      gl.bindTexture(gl.TEXTURE_2D, a.tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, a.tex, 0);
      a.w = w; a.h = h;
      return a;
    }
    function desenha(prog, destino, uniformes, texs) {
      const P = progs[prog]; gl.useProgram(P.p);
      if (destino) { gl.bindFramebuffer(gl.FRAMEBUFFER, destino.fb); gl.viewport(0, 0, destino.w, destino.h); }
      else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); }
      gl.uniform1f(P.u.uFlip, destino ? 0 : 1);
      let unidade = 0;
      Object.keys(texs || {}).forEach((nome) => {
        gl.activeTexture(gl.TEXTURE0 + unidade); gl.bindTexture(gl.TEXTURE_2D, texs[nome]);
        if (P.u[nome]) gl.uniform1i(P.u[nome], unidade);
        unidade++;
      });
      Object.keys(uniformes || {}).forEach((nome) => {
        const loc = P.u[nome]; if (!loc) return; const v = uniformes[nome];
        if (typeof v === 'number') { if (nome === 'uModo') gl.uniform1i(loc, v); else gl.uniform1f(loc, v); }
        else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
        else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
        else if (v.length === 4) gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
      });
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    const texFonte = textura(), texFoto = textura();
    const est = { srcW: 0, srcH: 0, fotoW: 0, fotoH: 0, W: 0, H: 0, fundoChave: '', temFoto: false, temFonte: false, perdido: false };
    const prm = {
      temAlfa: false, key: [0, 0], keyRGB: [0, 1, 0], tol: [0.08, 0.15], spill: 0.7, limpar: 0.25, suavizar: 0.3, decont: 0.7,
      rect: [0, 0, 1, 1], escFoto: 1, fundoX: 0.5, fundoY: 0.5, raioDesfoque: 0,
      ganho: [1, 1, 1], expo: 1, pretos: 0, luzBorda: 0.4, grao: 0.25, cam: [0, 0, 0, 1]
    };
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); est.perdido = true; });

    function tamanho(W, H) {
      if (canvas.width !== W) canvas.width = W;
      if (canvas.height !== H) canvas.height = H;
      if (est.W !== W || est.H !== H) { est.W = W; est.H = H; est.fundoChave = ''; }
    }

    function fonte(src, w, h) {
      gl.bindTexture(gl.TEXTURE_2D, texFonte);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
      est.srcW = w; est.srcH = h; est.temFonte = true;
    }

    function foto(bitmap, w, h) {
      gl.bindTexture(gl.TEXTURE_2D, texFoto);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      est.fotoW = w; est.fotoH = h; est.temFoto = true; est.fundoChave = '';
    }

    function parametros(p) { Object.assign(prm, p); }

    /** Desfoque gaussiano com redução prévia: devolve o alvo final (pode ser menor que a origem). */
    function borra(origem, raio, prefixo) {
      let atual = origem, fator = 1, i = 0;
      while (raio / fator > 7 && atual.w > 8 && atual.h > 8) {
        const prox = alvo(prefixo + '-r' + i, atual.w / 2, atual.h / 2);
        desenha('reduz', prox, { uTexel: [1 / atual.w, 1 / atual.h] }, { uSrc: atual.tex });
        atual = prox; fator *= 2; i++;
      }
      const r = raio / fator;
      if (r < 0.35) return atual;
      const sigma = Math.max(0.5, r / 2.2), passo = Math.max(1, r / 6);
      const t1 = alvo(prefixo + '-h', atual.w, atual.h), t2 = alvo(prefixo + '-v', atual.w, atual.h);
      desenha('borra', t1, { uPasso: [passo / atual.w, 0], uSigma: sigma / passo, uSoAlfa: 0, uNiveis: [0, 0] }, { uSrc: atual.tex });
      desenha('borra', t2, { uPasso: [0, passo / atual.h], uSigma: sigma / passo, uSoAlfa: 0, uNiveis: [0, 0] }, { uSrc: t1.tex });
      return t2;
    }

    /** Refaz o fundo (corte + desfoque + luz de borda) só quando algo dele mudou. */
    function preparaFundo() {
      if (!est.temFoto || !est.W) return false;
      const chave = [est.W, est.H, est.fotoW, est.fotoH, prm.escFoto, prm.fundoX, prm.fundoY, prm.raioDesfoque].join('|');
      if (chave === est.fundoChave) return false;
      const fw = est.fotoW * prm.escFoto, fh = est.fotoH * prm.escFoto;
      const left = (est.W - fw) * prm.fundoX, top = (est.H - fh) * prm.fundoY;
      const cheio = alvo('fundo', est.W, est.H);
      desenha('cobre', cheio, { uWH: [est.W, est.H], uRectF: [left, top, fw, fh] }, { uFoto: texFoto });
      est.fundoDesf = prm.raioDesfoque > 0.35 ? borra(cheio, prm.raioDesfoque, 'fd') : cheio;
      est.fundoLuz = borra(cheio, Math.max(est.W, est.H) * 0.06, 'fl');
      est.fundoChave = chave;
      return true;
    }

    /** Recorta o quadro atual: alvo 'suj' (cor reta + alfa refinado) e 'alfaLarga' (alfa bem borrado, para a luz de borda). */
    function recorta() {
      if (!est.temFonte) return;
      const w = est.srcW, h = est.srcH;
      const k = alvo('chave', w, h);
      desenha('recorte', k, { uTemAlfa: prm.temAlfa ? 1 : 0, uKey: prm.key, uKeyRGB: prm.keyRGB, uTol: prm.tol, uSpill: prm.spill }, { uSrc: texFonte });
      const escalaRef = Math.max(w, h) / 1920;
      const raio = prm.suavizar * 6 * escalaRef;
      const lo = prm.limpar * 0.55, hi = Math.min(1, Math.max(lo + 0.08, 1 - prm.limpar * 0.15));
      const refinado = alvo('suj-a', w, h);
      if (raio >= 0.4) {
        const sigma = Math.max(0.5, raio / 2.2), passo = Math.max(1, raio / 6);
        const t1 = alvo('suj-h', w, h);
        desenha('borra', t1, { uPasso: [passo / w, 0], uSigma: sigma / passo, uSoAlfa: 1, uNiveis: [0, 0] }, { uSrc: k.tex });
        desenha('borra', refinado, { uPasso: [0, passo / h], uSigma: sigma / passo, uSoAlfa: 1, uNiveis: [lo, hi] }, { uSrc: t1.tex });
      } else {
        desenha('niveis', refinado, { uNiveis: [lo, hi] }, { uSrc: k.tex });
      }
      const suj = alvo('suj', w, h);
      if (prm.decont > 0.01) {
        const pm = alvo('premul', w, h);
        desenha('premul', pm, {}, { uSrc: k.tex });
        const media = borra(pm, 9 * escalaRef, 'md');
        desenha('limpa', suj, { uDecont: prm.decont }, { uSuj: refinado.tex, uK: k.tex, uMedia: media.tex });
      } else {
        desenha('niveis', suj, { uNiveis: [0, 0] }, { uSrc: refinado.tex });
      }
      est.alfaLarga = borra(suj, Math.max(w, h) * 0.012, 'al');
    }

    /** Monta. op: { modo 0|1|2, split (−1 desliga), seed, destino: null (canvas) ou {w,h} para análise } */
    function monta(op) {
      op = op || {};
      preparaFundo();
      const W = est.W, H = est.H;
      const fundo = alvos.fundo, desf = est.fundoDesf || alvos.fundo, luz = est.fundoLuz || alvos.fundo;
      if (!fundo || !alvos.suj) return null;
      const neutro = op.neutro;
      const u = {
        uWH: [W, H], uRect: prm.rect, uCam: op.semCamera ? [0, 0, 0, 1] : prm.cam,
        uGanho: neutro ? [1, 1, 1] : prm.ganho, uExpo: neutro ? 1 : prm.expo, uPretos: neutro ? 0 : prm.pretos,
        uLuzBorda: neutro ? 0 : prm.luzBorda, uGrao: op.semGrao ? 0 : prm.grao, uSeed: op.seed || 0,
        uSplit: op.split === undefined ? -1 : op.split, uModo: op.modo || 0
      };
      const texs = { uSuj: alvos.suj.tex, uAlfaLarga: est.alfaLarga.tex, uFundo: fundo.tex, uFundoDesf: desf.tex, uFundoLuz: luz.tex };
      if (op.destino) {
        const d = alvo('analise-' + (op.modo || 0), op.destino.w, op.destino.h);
        desenha('monta', d, u, texs);
        return d;
      }
      desenha('monta', null, u, texs);
      return true;
    }

    function le(a) {
      const px = new Uint8Array(a.w * a.h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb);
      gl.readPixels(0, 0, a.w, a.h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return { px, w: a.w, h: a.h };
    }
    function leSujeito() { return alvos.suj ? le(alvos.suj) : null; }
    function leAnalise(modo, w, h, extra) {
      const d = monta(Object.assign({ modo, destino: { w, h }, semGrao: true, semCamera: true }, extra || {}));
      return d ? le(d) : null;
    }
    /** Lê a fonte crua (para a cor do fundo) reduzida a no máximo `lado` px. */
    function leFonte(lado) {
      const f = Math.min(1, lado / Math.max(est.srcW, est.srcH));
      const w = Math.max(8, Math.round(est.srcW * f)), h = Math.max(8, Math.round(est.srcH * f));
      const d = alvo('fonte-crua', w, h);
      desenha('niveis', d, { uNiveis: [0, 0] }, { uSrc: texFonte });
      return le(d);
    }

    function descarta() {
      Object.keys(alvos).forEach((k) => { gl.deleteTexture(alvos[k].tex); gl.deleteFramebuffer(alvos[k].fb); delete alvos[k]; });
      gl.deleteTexture(texFonte); gl.deleteTexture(texFoto);
      const ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext();
    }

    return {
      gl, est, prm, tamanho, fonte, foto, parametros, preparaFundo, recorta, monta, leSujeito, leAnalise, leFonte, descarta,
      perdido: () => est.perdido || gl.isContextLost()
    };
  }

  window.FundoGL = { cria };
})();
