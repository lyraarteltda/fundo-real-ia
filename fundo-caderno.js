/**
 * Fundo Real IA — o caderno de fundos (IndexedDB, só neste navegador).
 *
 * Guarda as fotos do lugar do membro (JPEG reduzido a no máximo 3.200 px, sem os dados EXIF, como o GPS,
 * porque a foto é redesenhada num canvas), a miniatura e a luz medida. Nada disso vai para servidor
 * nenhum. Se o navegador não deixar guardar (aba anônima, por exemplo), as fotos valem só até fechar
 * a página — e a tela diz isso.
 * O histórico do rodízio (qual fundo saiu em qual dia) fica no localStorage, com o prefixo do app.
 */
(function () {
  'use strict';
  var BANCO = 'fundo-real-ia', VERSAO = 1, LOJA = 'fotos';
  var HIST = 'fundo-real-ia_historico';
  var memoria = null; // plano B: fotos só nesta página
  var abrindo = null;

  function abre() {
    if (memoria) return Promise.resolve(null);
    if (abrindo) return abrindo;
    abrindo = new Promise(function (res) {
      var pedido;
      try { pedido = indexedDB.open(BANCO, VERSAO); } catch (e) { memoria = {}; res(null); return; }
      pedido.onupgradeneeded = function () {
        var db = pedido.result;
        if (!db.objectStoreNames.contains(LOJA)) db.createObjectStore(LOJA, { keyPath: 'id' });
      };
      pedido.onsuccess = function () {
        var db = pedido.result;
        db.onversionchange = function () { db.close(); abrindo = null; };
        res(db);
      };
      pedido.onerror = function () { memoria = {}; res(null); };
      pedido.onblocked = function () { memoria = {}; res(null); };
    });
    return abrindo;
  }

  function tx(modo, fn) {
    return abre().then(function (db) {
      if (!db) return fn(null);
      return new Promise(function (res, rej) {
        var t = db.transaction(LOJA, modo), loja = t.objectStore(LOJA), out;
        Promise.resolve(fn(loja)).then(function (v) { out = v; });
        t.oncomplete = function () { res(out); };
        t.onerror = function () { rej(t.error || new Error('Não deu para guardar no navegador.')); };
        t.onabort = function () { rej(t.error || new Error('O navegador recusou guardar (espaço cheio?).')); };
      });
    });
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }

  function lista() {
    return tx('readonly', function (loja) {
      if (!loja) return Object.keys(memoria).map(function (k) { return memoria[k]; });
      return req(loja.getAll());
    }).then(function (todas) {
      return (todas || []).map(function (f) { return { id: f.id, nome: f.nome, w: f.w, h: f.h, criado: f.criado, luz: f.luz, miniatura: f.miniatura }; })
        .sort(function (a, b) { return a.criado - b.criado; });
    });
  }
  function pega(id) {
    return tx('readonly', function (loja) { return loja ? req(loja.get(id)) : memoria[id] || null; });
  }
  function salva(f) {
    return tx('readwrite', function (loja) { if (!loja) { memoria[f.id] = f; return f.id; } return req(loja.put(f)).then(function () { return f.id; }); });
  }
  function apaga(id) {
    return tx('readwrite', function (loja) { if (!loja) { delete memoria[id]; return; } return req(loja.delete(id)); });
  }
  function apagaTudo() {
    memoria = memoria ? {} : null;
    try { localStorage.removeItem(HIST); } catch (e) { /* sem localStorage */ }
    return abre().then(function (db) {
      if (db) db.close();
      abrindo = null;
      return new Promise(function (res) {
        try {
          var r = indexedDB.deleteDatabase(BANCO);
          r.onsuccess = r.onerror = r.onblocked = function () { res(); };
        } catch (e) { res(); }
      });
    });
  }

  function historico() {
    try { var h = JSON.parse(localStorage.getItem(HIST) || '[]'); return Array.isArray(h) ? h.filter(function (x) { return x && typeof x.fundo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.data); }) : []; }
    catch (e) { return []; }
  }
  function registraUso(fundoId, data) {
    var h = historico();
    h.push({ fundo: fundoId, data: data });
    if (h.length > 400) h = h.slice(-400);
    try { localStorage.setItem(HIST, JSON.stringify(h)); } catch (e) { /* sem localStorage: o rodízio recomeça amanhã */ }
    return h;
  }
  function esqueceFundo(fundoId) {
    var h = historico().filter(function (x) { return x.fundo !== fundoId; });
    try { localStorage.setItem(HIST, JSON.stringify(h)); } catch (e) { /* idem */ }
  }

  function soNaMemoria() { return abre().then(function () { return !!memoria; }); }

  window.FundoCaderno = { lista: lista, pega: pega, salva: salva, apaga: apaga, apagaTudo: apagaTudo, historico: historico, registraUso: registraUso, esqueceFundo: esqueceFundo, soNaMemoria: soNaMemoria };
})();
