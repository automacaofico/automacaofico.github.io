/* Exportar quadros do painel para PowerPoint (usado em rnc-etapas/ e databooks/).
   Captura cada quadro como está na tela (com os filtros ativos) e monta um slide por quadro.
   Quadros altos são divididos entre linhas (tr, ou o seletor "quebra"), repetindo o cabeçalho da tabela. */
(function () {
  var LIBS = ['https://cdn.jsdelivr.net/npm/modern-screenshot@4.6.6/dist/index.js',
              'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js'];
  function carregar(src) {
    return new Promise(function (ok, erro) {
      if (document.querySelector('script[src="' + src + '"]')) return ok();
      var s = document.createElement('script'); s.src = src; s.onload = ok;
      s.onerror = function () { erro(new Error('não consegui carregar ' + src)); };
      document.head.appendChild(s);
    });
  }
  var W = 13.333, H = 7.5, AX = 0.4, AY = 1.18, AW = W - 0.8, AH = H - AY - 0.45, ESC = 2;
  var p2 = function (n) { return String(n).padStart(2, '0'); };

  function fatias(el, sel) {
    var r0 = el.getBoundingClientRect(), alt = r0.height, larg = r0.width;
    var max = larg * (AH / AW) * 1.35;
    if (alt <= max * 1.25) return [{ y: 0, h: alt, cab: null }];
    var cortes = [].slice.call(el.querySelectorAll(sel || 'tr')).map(function (e) { return e.getBoundingClientRect().bottom - r0.top; })
      .filter(function (y) { return y > 0 && y < alt; }).sort(function (a, b) { return a - b; });
    var th = el.querySelector('thead tr') || el.querySelector('tr'), cab = null;
    if (th && !sel) { var rt = th.getBoundingClientRect(); cab = { y: rt.top - r0.top, h: rt.height }; }
    var n = Math.ceil(alt / max), out = [], ini = 0;
    for (var k = 1; k <= n; k++) {
      var fim = alt;
      if (k < n) {   // corta na linha mais próxima da divisão igual, sem passar do máximo do slide
        var alvo = alt * k / n, lim = ini + max - (out.length && cab ? cab.h : 0);
        var ok = cortes.filter(function (y) { return y > ini + 20 && y <= lim; });
        fim = ok.length ? ok.reduce(function (a, y) { return Math.abs(y - alvo) < Math.abs(a - alvo) ? y : a; }) : Math.min(lim, alvo);
      }
      out.push({ y: ini, h: fim - ini, cab: out.length ? cab : null });
      ini = fim;
      if (ini >= alt - 1) break;
    }
    return out;
  }
  function recortar(cv, f) {
    var c = document.createElement('canvas'), hc = f.cab ? f.cab.h : 0;
    c.width = cv.width; c.height = Math.round((f.h + hc) * ESC);
    var g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height);
    if (f.cab) g.drawImage(cv, 0, Math.round(f.cab.y * ESC), cv.width, Math.round(hc * ESC), 0, 0, cv.width, Math.round(hc * ESC));
    g.drawImage(cv, 0, Math.round(f.y * ESC), cv.width, Math.round(f.h * ESC), 0, Math.round(hc * ESC), cv.width, Math.round(f.h * ESC));
    return c;
  }

  // Fontes do Google embutidas como data: (latim), para a captura usar Bebas Neue / DM Sans como na tela
  var fontesProntas = null;
  function fontes() {
    if (fontesProntas) return fontesProntas;
    var l = document.querySelector('link[href*="fonts.googleapis.com"]');
    if (!l) return (fontesProntas = Promise.resolve());
    var b64 = function (u) {
      return fetch(u).then(function (r) { return r.blob(); }).then(function (bl) {
        return new Promise(function (ok) { var fr = new FileReader(); fr.onload = function () { ok(fr.result); }; fr.readAsDataURL(bl); });
      });
    };
    return (fontesProntas = fetch(l.href).then(function (r) { return r.text(); }).then(function (css) {
      var blocos = css.match(/@font-face\s*{[^}]*}/g) || [];
      blocos = blocos.filter(function (b) { return /unicode-range:\s*U\+0000-00FF/i.test(b) || /unicode-range:\s*U\+0100/i.test(b) || !/unicode-range/.test(b); });
      return Promise.all(blocos.map(function (b) {
        var m = b.match(/url\(([^)]+)\)/); if (!m) return b;
        return b64(m[1].replace(/['"]/g, '')).then(function (d) { return b.replace(m[0], 'url(' + d + ')'); });
      })).then(function (lista) {
        var st = document.createElement('style'); st.id = 'pptFontes'; st.textContent = lista.join('\n');
        document.head.appendChild(st); return document.fonts.ready;
      });
    }).catch(function () {}));
  }
  function expandir(el) {   // tira a rolagem interna e a altura máxima, para a captura pegar a tabela inteira
    var mud = [];
    [el].concat([].slice.call(el.querySelectorAll('*'))).forEach(function (e) {
      var cs = getComputedStyle(e);
      if (/(auto|scroll)/.test(cs.overflowX + cs.overflowY) || cs.maxHeight !== 'none') {   // 'hidden' fica: é texto cortado de propósito
        mud.push([e, e.style.cssText]); e.style.overflow = 'visible'; e.style.maxHeight = 'none';
      }
    });
    var extra = el.scrollWidth - el.clientWidth;
    mud.push([el, el.style.cssText]);
    if (extra > 0) el.style.width = (el.getBoundingClientRect().width + extra + 4) + 'px';
    return function () { for (var i = mud.length - 1; i >= 0; i--) mud[i][0].style.cssText = mud[i][1]; };
  }

  // Tabelas longas: um slide por grupo de linhas, cada um capturado só com as suas linhas (sem deslocamento entre
  // a tela e a imagem). Devolve a lista de grupos (arrays de <tr>) ou null se o quadro cabe num slide.
  function gruposLinhas(el) {
    var r0 = el.getBoundingClientRect(), max = r0.width * (AH / AW) * 1.35;
    if (r0.height <= max * 1.25) return null;
    var trs = [].slice.call(el.querySelectorAll('tbody tr')); if (trs.length < 2) return null;
    var blocos = [], fim = [];   // linha + detalhe aberto (tr.obs) ficam juntos; total (tr.tot) vai só no último slide
    trs.forEach(function (t) {
      var h = t.getBoundingClientRect().height;
      if (t.classList.contains('tot')) fim.push(t);
      else if (t.classList.contains('obs') && blocos.length) { var b = blocos[blocos.length - 1]; b.trs.push(t); b.h += h; }
      else blocos.push({ trs: [t], h: h });
    });
    var corpo = blocos.reduce(function (a, b) { return a + b.h; }, 0), fixo = r0.height - corpo, cap = Math.max(max - fixo, 120);
    var G = null;
    for (var n = Math.max(1, Math.ceil(corpo / cap)); n <= blocos.length && !G; n++) {   // menor n com grupos equilibrados que cabem
      var alvo = corpo / n, T = [], g = [], acc = 0, ok = true;
      blocos.forEach(function (b) {
        if (g.length && T.length < n - 1 && acc + b.h / 2 > alvo) { T.push(g); g = []; acc = 0; }
        g = g.concat(b.trs); acc += b.h; if (acc > cap && g.length > b.trs.length) ok = false;
      });
      T.push(g); if (ok) G = T;
    }
    if (!G) return null;
    G[G.length - 1] = G[G.length - 1].concat(fim);
    return G.length > 1 ? { grupos: G, todas: trs } : null;
  }
  function slide(P, cfg, q, c, i, n, ctx, dt) {
    var s = P.addSlide(); s.background = { color: 'FFFFFF' };
    s.addShape(P.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.09, fill: { color: '1F4E79' }, line: { color: '1F4E79', width: 0 } });
    s.addText(q.titulo + (n > 1 ? '  (' + (i + 1) + '/' + n + ')' : ''), { x: AX, y: 0.25, w: AW, h: 0.5, fontFace: 'Arial', fontSize: 22, bold: true, color: '16233A', margin: 0, valign: 'middle', isTextBox: true });
    if (ctx) s.addText(ctx, { x: AX, y: 0.76, w: AW, h: 0.34, fontFace: 'Arial', fontSize: 10.5, color: '45566F', margin: 0, valign: 'top', isTextBox: true });
    var r = c.width / c.height, w = AW, h = AW / r;
    if (h > AH) { h = AH; w = AH * r; }
    s.addImage({ data: c.toDataURL('image/png'), x: AX + (AW - w) / 2, y: AY, w: w, h: h, altText: q.titulo });
    s.addText(cfg.painel + ' · FICO · exportado em ' + dt, { x: AX, y: H - 0.38, w: AW, h: 0.25, fontFace: 'Arial', fontSize: 9, italic: true, color: '7C8AA3', margin: 0, isTextBox: true });
  }
  var foto = function (el) { return modernScreenshot.domToCanvas(el, { scale: ESC, backgroundColor: '#ffffff' }); };

  /* cfg: { arquivo, painel, contexto: () => texto, quadros: [{ el, titulo, nota, quebra }] } */
  window.exportarPpt = function (cfg, botao) {
    if (botao) { botao.disabled = true; botao.dataset.txt = botao.dataset.txt || botao.textContent; botao.textContent = 'Gerando PPT…'; }
    var fim = function () { if (botao) { botao.disabled = false; botao.textContent = botao.dataset.txt; } };
    var agora = new Date(), dt = p2(agora.getDate()) + '/' + p2(agora.getMonth() + 1) + '/' + agora.getFullYear();
    var ctx = cfg.contexto ? cfg.contexto() : '';
    var est = document.createElement('style');   // ajustes só durante a captura (ex.: etiquetas sem quebra de linha)
    est.textContent = cfg.cssCaptura || ''; document.head.appendChild(est);
    var fimOrig = fim; fim = function () { est.remove(); fimOrig(); };
    return carregar(LIBS[0]).then(function () { return carregar(LIBS[1]); }).then(fontes).then(function () {
      var P = new PptxGenJS(); P.layout = 'LAYOUT_WIDE'; P.title = cfg.painel;
      var lista = cfg.quadros.map(function (q) { return Object.assign({}, q, { el: typeof q.el === 'string' ? document.querySelector(q.el) : q.el, titulo: typeof q.titulo === 'function' ? q.titulo() : q.titulo }); })
        .filter(function (q) { return q.el && q.el.offsetParent !== null; });
      var seq = Promise.resolve();
      lista.forEach(function (q) {
        seq = seq.then(function () {
          var volta = expandir(q.el), G = q.quebra ? null : gruposLinhas(q.el);
          var feito = function (x) { volta(); return x; }, erro = function (e) { volta(); throw e; };
          if (G) {   // tabela longa: uma captura por grupo de linhas (o cabeçalho aparece em todas)
            var cadeia = Promise.resolve();
            G.grupos.forEach(function (g, i) {
              cadeia = cadeia.then(function () {
                var esc = G.todas.filter(function (t) { return g.indexOf(t) < 0; }), ant = esc.map(function (t) { return t.style.display; });
                esc.forEach(function (t) { t.style.display = 'none'; });
                return foto(q.el).then(function (cv) { esc.forEach(function (t, k) { t.style.display = ant[k]; }); slide(P, cfg, q, cv, i, G.grupos.length, ctx, dt); },
                  function (e) { esc.forEach(function (t, k) { t.style.display = ant[k]; }); throw e; });
              });
            });
            return cadeia.then(feito, erro);
          }
          var fs = fatias(q.el, q.quebra);
          return foto(q.el).then(feito, erro).then(function (cv) {
            fs.forEach(function (f, i) { slide(P, cfg, q, recortar(cv, f), i, fs.length, ctx, dt); });
          });
        });
      });
      return seq.then(function () {
        return P.writeFile({ fileName: cfg.arquivo + '_' + agora.getFullYear() + '-' + p2(agora.getMonth() + 1) + '-' + p2(agora.getDate()) + '.pptx' });
      });
    }).catch(function (e) { alert('Não consegui gerar o PPT: ' + e.message); }).then(fim);
  };
})();
