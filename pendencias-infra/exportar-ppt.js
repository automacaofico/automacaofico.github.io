/* Exportar PPT — Reunião semanal INFRA
 * Monta o PowerPoint no navegador (pptxgenjs). Nada é enviado para servidor:
 * fotos e imagens do modelo são lidas da pasta "Consolidado" escolhida pelo usuário
 * (Atualização › Consolidado, sincronizada pelo OneDrive), que contém:
 *   Fotos/<ID>_Pendencia.*, <ID>_Resolucao.* e <ID>_Reinspecao.* → colunas "Registro fotográfico (INFRA)", "(FICO)" e "(Reinspeção INFRA)"
 *   Modelo PPT/capa.jpg, sumario.jpg, fluxo.jpg, logo-vale.png, encerramento.jpg (último slide)
 * Estrutura (igual à apresentação semanal): Capa · Sumário · Fluxo · Avanço · Pendências por pacote ·
 * Pendência não conforme · Novas pendências (para preencher) · Pontos de atenção e próximos passos da reunião
 * anterior (planilha "Pontos de atenção.xlsx") · Encerramento.
 */
(function () {
  const W = 26.667, H = 15;                     // mesmo tamanho de slide do modelo (24384000 x 13716000 EMU)
  const VERDE = '00645F', CLARO = 'D9F2D0', BARRA = '0ABB98', TEAL = '007E79', CINZA = '474747', TXT = '262626';
  const FONTE = 'Arial Nova Cond';
  const MESES = ['JANEIRO','FEVEREIRO','MARÇO','ABRIL','MAIO','JUNHO','JULHO','AGOSTO','SETEMBRO','OUTUBRO','NOVEMBRO','DEZEMBRO'];
  const fmt = n => (n == null || n === '' || Number.isNaN(n)) ? '—' : Number(n).toLocaleString('pt-BR');
  const pctTxt = (a, b) => (b ? Math.round(a * 100 / b) + '%' : '—');

  /* ---------- arquivos locais ---------- */
  function indexar(arquivos) {
    const fotos = new Map(), modelo = new Map(); let pontos = null, sup = null;
    (arquivos || []).forEach(({ path, file }) => {
      const p = (path || file.webkitRelativePath || file.name).replace(/\\/g, '/');
      const nome = p.split('/').pop();
      if (/\/Modelo PPT\//i.test('/' + p)) modelo.set(nome.toLowerCase(), file);
      else if (/^superestrutura\.json$/i.test(nome)) sup = file;
      else if (/^(P\d{2}|SUP)-\d{3}_(Pendencia|Resolucao|Reinspecao)\./i.test(nome)) fotos.set(nome.replace(/\.[^.]+$/, '').toUpperCase(), file);
      else if (/^pontos de aten[çc][ãa]o\.xlsx$/i.test(nome.normalize('NFC'))) pontos = file;
    });
    return { fotos, modelo, pontos, sup };
  }

  /* ---------- planilha "Pontos de atenção.xlsx" (gerada pelo Claude a partir do PPT da reunião anterior) ---------- */
  async function jszip() {
    if (window.JSZip) return window.JSZip;
    await new Promise((ok, err) => { const s = document.createElement('script'); s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'; s.onload = ok; s.onerror = err; document.head.appendChild(s); });
    return window.JSZip;
  }
  async function lerPontos(file) {
    const Z = await jszip(); const z = await Z.loadAsync(await file.arrayBuffer());
    const xml = async p => z.file(p) ? new DOMParser().parseFromString(await z.file(p).async('string'), 'application/xml') : null;
    const wb = await xml('xl/workbook.xml'), rels = await xml('xl/_rels/workbook.xml.rels');
    const sh = [...wb.getElementsByTagName('sheet')].find(s => s.getAttribute('name') === 'Pontos');
    if (!sh) return [];
    const rid = sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let alvo = [...rels.getElementsByTagName('Relationship')].find(r => r.getAttribute('Id') === rid).getAttribute('Target');
    alvo = alvo.startsWith('/') ? alvo.slice(1) : 'xl/' + alvo.replace(/^\.\//, '');
    const ss = await xml('xl/sharedStrings.xml');
    const strs = ss ? [...ss.getElementsByTagName('si')].map(si => [...si.getElementsByTagName('t')].map(t => t.textContent).join('')) : [];
    const ws = await xml(alvo);
    const col = ref => ref.replace(/\d+/g, '').split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
    const linhas = [...ws.getElementsByTagName('row')].map(r => {
      const v = [];
      [...r.getElementsByTagName('c')].forEach(c => {
        const t = c.getAttribute('t'), vv = c.getElementsByTagName('v')[0];
        v[col(c.getAttribute('r'))] = t === 's' ? strs[+vv.textContent] : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map(x => x.textContent).join('')
          : vv ? (t === 'str' || t === 'b' ? vv.textContent : Number(vv.textContent)) : null;
      });
      return v;
    });
    const H = linhas.shift() || [];
    const data = v => typeof v === 'number' ? new Date(Math.round((v - 25569) * 864e5) + 12 * 36e5) : null;   // série do Excel
    return linhas.filter(l => l.some(x => x != null && x !== '')).map(l => {
      const o = Object.fromEntries(H.map((h, i) => [h, l[i] ?? '']));
      o['Reunião'] = data(o['Reunião']); o['Última reunião'] = data(o['Última reunião']) || o['Reunião'];
      return o;
    });
  }
  async function imagem(blob, maxPx, q) {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close && bmp.close();
    return { data: c.toDataURL('image/jpeg', q).replace(/^data:/, ''), w: c.width, h: c.height };
  }
  async function bruto(blob) {           // imagens do modelo: mantém o arquivo original
    const url = await new Promise((ok, err) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = err; r.readAsDataURL(blob); });
    const bmp = await createImageBitmap(blob); const d = { data: url.replace(/^data:/, ''), w: bmp.width, h: bmp.height }; bmp.close && bmp.close(); return d;
  }
  function caber(img, x, y, w, h) {      // "contain" centralizado
    const k = Math.min(w / img.w, h / img.h), iw = img.w * k, ih = img.h * k;
    return { data: img.data, x: x + (w - iw) / 2, y: y + (h - ih) / 2, w: iw, h: ih };
  }

  /* ---------- elementos comuns ---------- */
  function moldura(pres, s, logo, titulo, ty, semLogo) {
    s.background = { color: 'FFFFFF' };
    s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 0, w: 0.39, h: H, fill: { color: BARRA }, line: { color: BARRA } });
    s.addText('FICO', { x: 1.0, y: 0.12, w: 1.2, h: 0.29, fontFace: FONTE, fontSize: 11, color: CINZA, margin: 0, isTextBox: true });
    if (semLogo) { /* slides de pacote: a tabela ocupa até o rodapé, como no modelo */ }
    else if (logo) s.addImage(caber(logo, 24.07, 13.71, 1.94, 0.74));
    else s.addText('VALE', { x: 24.07, y: 13.71, w: 1.94, h: 0.74, fontFace: FONTE, fontSize: 24, bold: true, color: TEAL, align: 'right', isTextBox: true });
    if (titulo) s.addText(titulo, { x: 1.37, y: ty ?? 0.45, w: 23.5, h: 1.05, fontFace: FONTE, fontSize: 46, bold: true, color: VERDE, margin: 0, valign: 'middle', isTextBox: true });
  }
  function caixa(pres, s, x, y, w, h, texto, o = {}) {
    const escuro = o.escuro;
    s.addText(texto, {
      shape: o.reto ? pres.shapes.RECTANGLE : pres.shapes.ROUNDED_RECTANGLE, rectRadius: o.raio ?? 0.08,
      x, y, w, h, fill: { color: escuro ? VERDE : CLARO }, line: { color: escuro ? VERDE : CLARO },
      fontFace: FONTE, fontSize: o.size || 28, bold: o.bold !== false, color: escuro ? 'FFFFFF' : VERDE,
      align: 'center', valign: 'middle', margin: 0.05,
      shadow: { type: 'outer', color: '000000', opacity: 0.25, blur: 3, offset: 1.5, angle: 90 },
    });
  }
  function cartao(pres, s, x, y, w, h, cab, valor, o = {}) {   // cabeçalho escuro + corpo (claro ou escuro)
    const hc = o.hc || 0.8;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.18, fill: { color: o.corpoEscuro ? VERDE : CLARO }, line: { color: o.corpoEscuro ? VERDE : CLARO },
      shadow: { type: 'outer', color: '000000', opacity: 0.25, blur: 3, offset: 1.5, angle: 90 } });
    s.addText(cab, { shape: pres.shapes.RECTANGLE, x, y, w, h: hc, fill: { color: VERDE }, line: { color: VERDE }, fontFace: FONTE, fontSize: o.sizeCab || 32, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', margin: 0.05 });
    const cor = o.corpoEscuro ? 'FFFFFF' : VERDE;
    const txt = o.sub ? [{ text: valor, options: { breakLine: true } }, { text: o.sub, options: { fontSize: o.sizeSub || 20, bold: false } }] : valor;
    s.addText(txt, { x, y: y + hc, w, h: h - hc, fontFace: FONTE, fontSize: o.sizeVal || 36, bold: true, color: cor, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
  }
  function seta(pres, s, x, y, w) {
    s.addShape(pres.shapes.LINE, { x, y, w, h: 0, line: { color: '1F4E79', width: 3, endArrowType: 'triangle' } });
  }

  /* ---------- slides ---------- */
  function capa(pres, img, data) {
    const s = pres.addSlide();
    if (img) s.addImage({ data: img.data, x: 0, y: 0, w: W, h: H });
    else { s.background = { color: 'FFFFFF' }; s.addShape(pres.shapes.RECTANGLE, { x: 0, y: 0, w: W, h: 5, fill: { color: TEAL }, line: { color: TEAL } }); }
    s.addText('FICO', { x: 0.75, y: 8.05, w: 10, h: 1.25, fontFace: FONTE, fontSize: 72, bold: true, color: TEAL, margin: 0, isTextBox: true });
    s.addText('Pendências INFRA', { x: 0.75, y: 9.25, w: 12, h: 0.95, fontFace: FONTE, fontSize: 48, color: TEAL, margin: 0, isTextBox: true });
    s.addText(`${MESES[data.getMonth()]} ${data.getFullYear()}`, { x: 0.72, y: 14.25, w: 6, h: 0.45, fontFace: FONTE, fontSize: 20, bold: true, color: TEAL, margin: 0, isTextBox: true });
  }
  function imagemCheia(pres, img, alt, fallbackTitulo, fallbackLinhas, logo) {
    const s = pres.addSlide();
    if (img) { s.addImage({ data: img.data, x: 0, y: 0, w: W, h: H, altText: alt }); return s; }
    moldura(pres, s, logo, fallbackTitulo);
    s.addText(fallbackLinhas.map((t, i) => ({ text: t, options: { breakLine: i < fallbackLinhas.length - 1 } })),
      { x: 1.37, y: 2.2, w: 23, h: 10, fontFace: FONTE, fontSize: 28, color: '555555', valign: 'top', paraSpaceAfter: 18, isTextBox: true });
  }
  /* Fluxo: reescreve o texto dos quadros verdes INFRA S.A / VALE (sobre a imagem do modelo) com o bullet da data
     que cada um preenche na planilha (colunas DATA – INCLUSÃO / CONCLUSÃO). Coordenadas da imagem 2000x1125 px. */
  // Faixa "Status na planilha" redesenhada com o 4º status: "Em monitoramento" vem depois da Validação INFRA e é
  // opcional (contorno e seta tracejados). Coordenadas em pixels da imagem do modelo (2000 px de largura).
  function fluxoStatus(pres, s) {
    const k = W / 2000, Y0 = 967, HB = 118;
    s.addShape(pres.shapes.RECTANGLE, { x: 112 * k, y: 958 * k, w: 1781 * k, h: 136 * k, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF' } });
    const caixaSt = (x, w, titulo, texto, o = {}) => s.addText([
      { text: titulo, options: { bold: true, fontSize: o.tt || 27, color: o.escuro ? 'FFFFFF' : VERDE, breakLine: true } },
      { text: texto, options: { fontSize: o.tc || 16.5, color: o.escuro ? 'FFFFFF' : TXT } }],
      { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.06, x: x * k, y: Y0 * k, w: w * k, h: HB * k, fill: { color: o.escuro ? VERDE : 'D9F2D0' },
        line: o.tracejado ? { color: VERDE, width: 1.75, dashType: 'dash' } : { color: o.escuro ? VERDE : 'D9F2D0' },
        fontFace: 'Calibri', align: 'center', valign: 'middle', margin: 0.06, paraSpaceAfter: 2, isTextBox: true });
    const seta2 = (x0, x1, tracejada) => s.addShape(pres.shapes.LINE, { x: x0 * k, y: (Y0 + HB / 2) * k, w: (x1 - x0) * k, h: 0,
      line: { color: '262626', width: 2, endArrowType: 'triangle', ...(tracejada ? { dashType: 'dash' } : {}) } });
    s.addText('Status na planilha', { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.06, x: 122 * k, y: Y0 * k, w: 250 * k, h: HB * k, fill: { color: VERDE }, line: { color: VERDE },
      fontFace: 'Calibri', fontSize: 25, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', margin: 0.06, isTextBox: true });
    const BX = [392, 772, 1152, 1532], BW = 318;
    caixaSt(BX[0], BW, 'Aguardando Correção', 'Pendência registrada pela INFRA, sem tratativa identificada');
    seta2(BX[0] + BW + 8, BX[1] - 8);
    caixaSt(BX[1], BW, 'Concluída', 'Pendência com tratativa evidenciada pela Vale');
    seta2(BX[1] + BW + 8, BX[2] - 8);
    caixaSt(BX[2], BW, 'Validação INFRA', 'Pendências verificadas em campo e encerradas pela INFRA.', { escuro: true });
    seta2(BX[2] + BW + 8, BX[3] - 8, true);
    s.addText('quando necessário', { x: (BX[2] + BW - 4) * k, y: (Y0 - 2) * k, w: 70 * k, h: 54 * k, fontFace: 'Calibri', fontSize: 13, italic: true,
      color: VERDE, align: 'center', valign: 'bottom', margin: 0, isTextBox: true });
    caixaSt(BX[3], 348, 'Em monitoramento', 'Validada, mas a INFRA segue acompanhando (ex.: estabilidade de talude). Conta como validada.', { tracejado: true, tt: 26, tc: 15.5 });
  }
  function fluxoDatas(pres, s) {
    const k = W / 2000;
    const quadro = (x0, x1, texto, data) => {
      s.addShape(pres.shapes.RECTANGLE, { x: (x0 + 4) * k, y: 308 * k, w: (x1 - x0 - 8) * k, h: 97 * k, fill: { color: 'D9F3D0' }, line: { color: 'D9F3D0' } });
      s.addText([
        { text: texto, options: { breakLine: true } },
        { text: data, options: { bullet: { indent: 14 }, bold: true, color: VERDE } }
      ], { x: (x0 + 14) * k, y: 311 * k, w: (x1 - x0 - 26) * k, h: 93 * k, fontFace: 'Calibri', fontSize: 17.5, color: TXT, margin: 0, valign: 'top', lineSpacingMultiple: 0.92, paraSpaceAfter: 2, isTextBox: true });
    };
    quadro(448, 1100, 'A equipe percorre a obra conforme disponibilidade, registra as pendências e evidencia no Quadro de Pontos de Atenção do Relatório de Avaliação de Obras com o status “Aguardando Correção”.',
      'Data de inclusão da pendência (coluna DATA – INCLUSÃO);');
    quadro(1252, 1904, 'Trata as pendências conforme disponibilidade e insere a evidência de saneamento na coluna “Status” no Quadro de Pontos de Atenção, alterando o status para “Concluído”.',
      'Data de conclusão da pendência (coluna DATA – CONCLUSÃO);');
  }
  function avanco(pres, logo, n, antigas, novas, o = {}) {
    const s = pres.addSlide(); moldura(pres, s, logo, o.titulo || 'Avanço das pendências validadas', 1.05);
    caixa(pres, s, 1.37, 2.28, 7.7, 0.77, o.cabTotal || 'Total Pendencias INFRA S.A', { escuro: true, size: 32, reto: true });
    if (o.total != null) {   // Superestrutura: sem antigas/novas, só o total; avanço sobre o total
      if (n.alivio) {   // status "Monitoramento" sem validação: aguardando o alívio de tensão (combinado em 11/12/2026)
        caixa(pres, s, 1.37, 3.28, 7.7, 1.1, fmt(o.total), { size: 44 });
        caixa(pres, s, 1.37, 4.5, 4.95, 0.85, 'Em monitoramento até o alívio', { escuro: true, size: 18 });
        caixa(pres, s, 6.42, 4.5, 2.65, 0.85, fmt(n.alivio), { size: 28 });
      } else caixa(pres, s, 1.37, 3.28, 7.7, 2.07, fmt(o.total), { size: 48 });
      antigas = o.total;
    } else {
    caixa(pres, s, 1.37, 3.28, 2.37, 0.78, 'Antigas', { escuro: true, size: 28 });
    caixa(pres, s, 3.93, 3.28, 5.13, 0.78, fmt(antigas), { size: 28 });
    s.addText('+', { x: 3.93, y: 4.08, w: 5.13, h: 0.42, fontFace: FONTE, fontSize: 32, bold: true, color: VERDE, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    caixa(pres, s, 1.37, 4.55, 2.37, 0.8, 'Novas', { escuro: true, size: 28 });
    caixa(pres, s, 3.95, 4.55, 5.13, 0.8, fmt(novas), { escuro: true, size: 28 });
    }
    // "Monitoramento" (status acordado na reunião de 27/11/2026) soma às validadas no total e no avanço
    const vm = n.validadas + n.monitoramento;
    cartao(pres, s, 9.52, 2.28, 7.68, 3.2, 'Total Validadas', fmt(vm),
      { sizeCab: 36, sizeVal: 36, sub: `${fmt(n.validadas)} validadas + ${fmt(n.monitoramento)} em monitoramento` });
    // Avanço = (validadas + monitoramento) ÷ antigas (definição da reunião INFRA); Superestrutura: ÷ total
    cartao(pres, s, 17.52, 2.28, 7.85, 3.2, 'Avanço', antigas ? pctTxt(vm, antigas) : '—', { sizeCab: 36, sizeVal: 36 });
    caixa(pres, s, 1.3, 5.82, 24.07, 0.8, 'Pendências validadas por pacote', { escuro: true, size: 32, reto: true });
    const xs = [1.28, 10.35, 18.58];
    n.porPacote.forEach((p, i) => {
      const x = xs[i] ?? (1.28 + i * 8.6);
      caixa(pres, s, x, 6.97, 2.38, 0.75, p.nome.replace('Pacote 0', 'Pacote '), { escuro: true, size: 28 });
      seta(pres, s, x + 2.52, 7.345, 0.8);
      caixa(pres, s, x + 3.52, 6.97, 3.2, 0.75, fmt(p.validadas + p.monitoramento), { size: 28 });
      const sub = n.monitoramento ? `${fmt(p.validadas)} validadas + ${fmt(p.monitoramento)} em monitoramento`
        : p.alivio ? `${fmt(p.alivio)} em monitoramento até o alívio` : '';
      if (sub) s.addText(sub,
        { x, y: 7.76, w: 6.72, h: 0.42, fontFace: FONTE, fontSize: 18, color: VERDE, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
      if (p.semana != null) s.addText(p.semana
          ? `Avanço de ${fmt(p.semana)} ${p.semana === 1 ? 'pendência concluída' : 'pendências concluídas'} pela Vale na semana`
          : 'Não houve avanço na semana para este pacote',
        { x, y: 8.18, w: 6.72, h: 0.4, fontFace: FONTE, fontSize: 16, bold: true, italic: true, color: TXT, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    });
    s.addText('Resumo das pendências concluídas vs Aguardando validação da INFRA', { x: 1.37, y: 8.6, w: 23.5, h: 0.95, fontFace: FONTE, fontSize: 46, bold: true, color: VERDE, margin: 0, valign: 'middle', isTextBox: true });
    // Aguardando + Validadas + Em monitoramento = Total concluídas pela Vale
    const mais = (x) => s.addText('+', { x, y: 10.75, w: 0.95, h: 0.6, fontFace: FONTE, fontSize: 32, bold: true, color: VERDE, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    const cb = { hc: 0.78, sizeCab: 18, sizeVal: 32 };
    cartao(pres, s, 1.37, 10.0, 4.0, 1.85, 'Concluídas e aguardando validação INFRA', fmt(n.aguardando), { ...cb, corpoEscuro: true });
    mais(5.37);
    cartao(pres, s, 6.32, 10.0, 4.0, 1.85, 'Total Validadas pela INFRA', fmt(n.validadas), { ...cb });
    mais(10.32);
    cartao(pres, s, 11.27, 10.0, 4.0, 1.85, 'Em monitoramento (INFRA)', fmt(n.monitoramento), { ...cb });
    s.addText('=', { x: 7.66, y: 11.85, w: 1.44, h: 0.55, fontFace: FONTE, fontSize: 32, bold: true, color: VERDE, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    cartao(pres, s, 1.37, 12.42, 13.9, 1.45, 'Total Concluídas pela Vale', fmt(n.concluidas), { hc: 0.53, sizeCab: 20, sizeVal: 32 });
    // avanço da semana no total (soma dos pacotes; só no slide da Infraestrutura)
    const semTot = n.porPacote.some(p => p.semana != null) ? n.porPacote.reduce((a, p) => a + (p.semana || 0), 0) : null;
    if (semTot != null) s.addText(semTot
        ? `Avanço de ${fmt(semTot)} ${semTot === 1 ? 'pendência concluída' : 'pendências concluídas'} pela Vale na semana`
        : 'Não houve avanço de pendências concluídas pela Vale na semana',
      { x: 1.37, y: 13.95, w: 13.9, h: 0.5, fontFace: FONTE, fontSize: 22, bold: true, italic: true, color: VERDE, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    s.addText('}', { x: 15.55, y: 10.6, w: 1.3, h: 3.0, fontFace: FONTE, fontSize: 150, color: VERDE, align: 'center', valign: 'middle', margin: 0, isTextBox: true });
    cartao(pres, s, 17.13, 11.33, 8.43, 1.55, 'Avanço das validadas vs concluídas', pctTxt(vm, n.concluidas), { hc: 0.53, sizeCab: 20, sizeVal: 32 });
    if (n.outro) s.addNotes(`${n.outro} item concluído com outro conteúdo na coluna Validação INFRA (ex.: foto) não entra em "aguardando" nem em "validadas".`);
  }

  // Uma tabela por slide (largura toda) com a coluna OBSERVAÇÕES (comentários da planilha INFRA) — pedido de 18/12/2026
  const COLW = [2.3, 1.3, 4.5, 7.6, 2.85, 2.85, 2.85], TW = COLW.reduce((a, b) => a + b, 0);
  const TY = 3.32, HDR = 1.0, AREA = H - 0.12 - TY - HDR, XT = 1.37, LIN = 8;
  // maior fonte (até 14) em que o texto cabe na célula, pela largura média de caractere da fonte condensada
  function fonteQueCabe(txt, w, h, max = 14) {
    const t = String(txt || ''); if (!t) return max;
    for (let fs = max; fs > 8; fs -= 0.5) {
      const cpl = Math.max(1, Math.floor((w - 0.1) * 72 / (fs * 0.47)));
      const lin = t.split(/\n/).reduce((a, l) => a + Math.max(1, Math.ceil(l.length / cpl)), 0);
      if (lin * fs * 1.18 / 72 <= h - 0.1) return fs;
    }
    return 8;
  }
  function tabela(pres, s, itens, fotos, linhas) {
    const rows = itens.length; if (!rows) return;
    const rh = Math.min(1.6, AREA / (linhas || rows));
    const borda = { type: 'solid', pt: 0.75, color: '7F7F7F' };
    const cab = ['KM', "ID's", 'DESCRIÇÃO', 'OBSERVAÇÕES', 'REGISTRO FOTOGRÁFICO (INFRA)', 'REGISTRO FOTOGRÁFICO (FICO)', 'REGISTRO FOTOGRÁFICO (REINSPEÇÃO INFRA)'].map(t => ({
      text: t, options: { fill: { color: VERDE }, color: 'FFFFFF', bold: true, fontSize: t.length > 12 ? 15 : 18, align: 'center', valign: 'middle', fontFace: FONTE, border: borda } }));
    const corpo = itens.map(i => {
      const obs = String(i.coment || '').trim();
      return [
        { text: i.km || '', options: { align: 'center', fontSize: fonteQueCabe(i.km, COLW[0], rh) } },
        { text: (i.ids || '').replace(/ \/ /g, '/'), options: { align: 'center', fill: { color: 'EBF1DE' }, fontSize: fonteQueCabe(i.ids, COLW[1], rh) } },
        { text: i.desc || '', options: { align: 'center', fontSize: fonteQueCabe(i.desc, COLW[2], rh) } },
        { text: obs, options: { align: 'left', fontSize: fonteQueCabe(obs, COLW[3], rh, 13) } },
        { text: '' }, { text: '' }, { text: '' },
      ].map(c => ({ text: c.text, options: Object.assign({ fontFace: FONTE, fontSize: 14, color: TXT, valign: 'middle', border: borda, fill: { color: 'FFFFFF' }, margin: 0.05 }, c.options) }));
    });
    s.addTable([cab, ...corpo], { x: XT, y: TY, w: TW, colW: COLW, rowH: [HDR, ...Array(rows).fill(rh)], autoPage: false });
    const x0 = XT + COLW[0] + COLW[1] + COLW[2] + COLW[3], xp = [x0, x0 + COLW[4], x0 + COLW[4] + COLW[5]];
    itens.forEach((it, r) => {
      const y = TY + HDR + r * rh;
      [['Pendencia', 0], ['Resolucao', 1], ['Reinspecao', 2]].forEach(([k, c]) => {
        const img = fotos.get(`${it.id}_${k}`.toUpperCase());
        if (img) s.addImage(Object.assign(caber(img, xp[c] + 0.08, y + 0.06, COLW[4 + c] - 0.16, rh - 0.12), { altText: `${it.id} – foto ${{ Pendencia: 'INFRA', Resolucao: 'FICO', Reinspecao: 'reinspeção INFRA' }[k]}` }));
      });
    });
  }
  function pacoteSlides(pres, logo, pac, itens, fotos, tituloSlide = 'Pendências encerradas pela VALE para validação da INFRA') {
    const paginas = Math.max(1, Math.ceil(itens.length / LIN));   // até LIN linhas por slide, uma tabela só
    const porPag = Math.ceil(itens.length / paginas);
    for (let p = 0; p < paginas; p++) {
      const pg = itens.slice(p * porPag, (p + 1) * porPag);
      const s = pres.addSlide(); moldura(pres, s, null, tituloSlide, undefined, true);
      const titulo = `${pac.pacote.toUpperCase()} (${(pac.trecho || '').trim()})` + (paginas > 1 ? `  –  ${p + 1}/${paginas}` : '');
      s.addText(titulo, { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.18, x: 1.37, y: 1.56, w: 24.27, h: 1.35, fill: { color: VERDE }, line: { color: VERDE },
        fontFace: FONTE, fontSize: 28, color: 'FFFFFF', align: 'center', valign: 'middle' });
      if (!pg.length) {
        s.addText('Nenhuma pendência concluída aguardando validação da INFRA neste pacote.', { x: 1.37, y: 6, w: 24.27, h: 1.2, fontFace: FONTE, fontSize: 28, color: CINZA, align: 'center', isTextBox: true });
        continue;
      }
      tabela(pres, s, pg, fotos, porPag);
    }
  }

  /* ---------- slides finais (conteúdo manual: estrutura pronta para preencher) ---------- */
  const COLW_M = [5.2, 2.8, 10, 5.9];
  function tabelaManual(pres, s, y, linhas, alturaMax, aprovacao) {
    const borda = { type: 'solid', pt: 0.75, color: '7F7F7F' };
    const cab = ['KM', 'Aprovação', 'DESCRIÇÃO', 'REGISTRO FOTOGRÁFICO'].map(t => ({ text: t, options: {
      fill: { color: VERDE }, color: 'FFFFFF', bold: true, fontSize: 18, align: 'center', valign: 'middle', fontFace: FONTE, border: borda } }));
    const rh = Math.min(linhas === 1 ? 4.38 : 1.11, alturaMax / linhas);
    const corpo = Array.from({ length: linhas }, () => [
      { text: '' },
      aprovacao ? { text: aprovacao, options: { color: 'FF0000', bold: true } } : { text: '' },
      { text: '' }, { text: '' },
    ].map(c => ({ text: c.text, options: Object.assign({ fontFace: FONTE, fontSize: 18, color: '000000', align: 'center', valign: 'middle', border: borda, fill: { color: 'FFFFFF' } }, c.options) })));
    s.addTable([cab, ...corpo], { x: 1.37, y, w: COLW_M.reduce((a, b) => a + b, 0), colW: COLW_M, rowH: [linhas === 1 ? 0.75 : 0.47, ...Array(linhas).fill(rh)], autoPage: false });
  }
  function naoConforme(pres, logo, qtd) {
    const linhas = Math.max(1, qtd || 1);
    for (let p = 0; p < Math.ceil(linhas / 10); p++) {
      const n = Math.min(10, linhas - p * 10);
      const s = pres.addSlide();
      const tit = qtd ? `Pendência${qtd > 1 ? 's' : ''} não conforme${qtd > 1 ? 's' : ''} – ${qtd} pendência${qtd > 1 ? 's' : ''}` : 'Pendência não conforme';
      moldura(pres, s, logo, tit);
      tabelaManual(pres, s, n === 1 ? 4.33 : 1.83, n, 11.07, 'Não conforme');
    }
  }
  // Pendências que já passaram por reinspeção da INFRA (foto <ID>_Reinspecao) e saíram da fila de validação
  function reinspecaoSlides(pres, faixa, itens, fotos) {
    if (!itens.length) return;
    const paginas = Math.ceil(itens.length / LIN), porPag = Math.ceil(itens.length / paginas);
    for (let p = 0; p < paginas; p++) {
      const pg = itens.slice(p * porPag, (p + 1) * porPag);
      const s = pres.addSlide(); moldura(pres, s, null, 'Pendências reinspecionadas pela INFRA', undefined, true);
      s.addText(`${faixa} – ${itens.length} pendência${itens.length > 1 ? 's' : ''}` + (paginas > 1 ? `  –  ${p + 1}/${paginas}` : ''),
        { shape: pres.shapes.ROUNDED_RECTANGLE, rectRadius: 0.18, x: 1.37, y: 1.56, w: 24.27, h: 1.35, fill: { color: VERDE }, line: { color: VERDE },
          fontFace: FONTE, fontSize: 28, color: 'FFFFFF', align: 'center', valign: 'middle' });
      tabela(pres, s, pg, fotos, porPag);
    }
  }
  // Novas pendências desde a última reunião (marcadas "novo" no dados.json): km, descrição e foto da INFRA;
  // a coluna Aprovação fica em branco para a reunião. Sem marcação, sai a tabela em branco para preencher.
  function novasPendencias(pres, logo, qtd, novos, fotos) {
    if (novos && novos.length) {
      const borda = { type: 'solid', pt: 0.75, color: '7F7F7F' };
      const cab = ['KM', 'Aprovação', 'DESCRIÇÃO', 'REGISTRO FOTOGRÁFICO'].map(t => ({ text: t, options: {
        fill: { color: VERDE }, color: 'FFFFFF', bold: true, fontSize: 18, align: 'center', valign: 'middle', fontFace: FONTE, border: borda } }));
      const POR = 8, pags = Math.ceil(novos.length / POR), Y = 1.83, HC = 0.47, ALT = 11.07;
      for (let p = 0; p < pags; p++) {
        const pg = novos.slice(p * POR, (p + 1) * POR);
        const rh = Math.min(1.6, ALT / pg.length);
        const s = pres.addSlide();
        moldura(pres, s, logo, `Novas pendências – ${novos.length} pendência${novos.length > 1 ? 's' : ''} cadastrada${novos.length > 1 ? 's' : ''}` + (pags > 1 ? ` (${p + 1}/${pags})` : ''));
        const op = o => Object.assign({ fontFace: FONTE, fontSize: 16, color: TXT, align: 'center', valign: 'middle', border: borda, fill: { color: 'FFFFFF' }, margin: 0.05 }, o);
        const corpo = pg.map(i => [
          { text: [{ text: i.pacote.replace('Pacote 0', 'Pacote ') + (i.ids ? ` – ID ${String(i.ids).replace(/ \/ /g, '/')}` : ''), options: { bold: true, breakLine: true } }, { text: i.km || '' }], options: op() },
          { text: '', options: op() },
          { text: i.desc || '', options: op({ align: 'left' }) },
          { text: '', options: op() },
        ]);
        s.addTable([cab, ...corpo], { x: 1.37, y: Y, w: COLW_M.reduce((a, b) => a + b, 0), colW: COLW_M, rowH: [HC, ...Array(pg.length).fill(rh)], autoPage: false });
        const xf = 1.37 + COLW_M[0] + COLW_M[1] + COLW_M[2];
        pg.forEach((it, r) => {
          const img = fotos.get(`${it.id}_PENDENCIA`);
          if (img) s.addImage(Object.assign(caber(img, xf + 0.08, Y + HC + r * rh + 0.06, COLW_M[3] - 0.16, rh - 0.12), { altText: `${it.id} – foto INFRA` }));
        });
      }
      return;
    }
    const linhas = Math.max(1, qtd || 5);
    const pags = Math.ceil(linhas / 10);
    for (let p = 0; p < pags; p++) {
      const n = Math.min(10, linhas - p * 10);
      const s = pres.addSlide();
      moldura(pres, s, logo, (qtd ? `Novas pendências – ${qtd} pendência${qtd > 1 ? 's' : ''} cadastrada${qtd > 1 ? 's' : ''}` : 'Novas pendências') + (pags > 1 ? ` (${p + 1}/${pags})` : ''));
      tabelaManual(pres, s, 1.83, n, 11.07, '');
    }
  }
  // Acompanhamento: pontos da reunião anterior + os que seguem em aberto de reuniões antigas (histórico), com a data da
  // reunião em que cada ponto surgiu, a situação de cada um e, para itens com ID, como a pendência está hoje na planilha da INFRA.
  function acompanhamento(pres, logo, pontos, dados) {
    const ult = Math.max(...pontos.map(p => +(p['Última reunião'] || 0)));
    const lista = pontos.filter(p => p['Situação'] !== 'Tratado' || +(p['Última reunião'] || 0) === ult)
      .sort((a, b) => (a['Tipo'] === b['Tipo'] ? 0 : a['Tipo'] === 'Ponto de atenção' ? -1 : 1)
        || (+(a['Reunião'] || 0) - +(b['Reunião'] || 0)) || (+a['Nº'] - +b['Nº']));
    if (!lista.length) return;
    const dUlt = new Date(ult).toLocaleDateString('pt-BR');
    const infra = ids => String(ids || '').split(/\s*\/\s*/).filter(Boolean).map(id => {
      const it = dados.itens.find(i => String(i.ids || '').split(/\D+/).includes(id));
      return it ? `ID ${id}: ${it.status || '—'}${it.valid ? ' / ' + it.valid : ''}` : `ID ${id}: não encontrado`;
    }).join('\n');
    const COR = { 'Em aberto': 'C55A11', 'Tratado': '1F7A4D', 'Em monitoramento': '7B57C2' };
    const COLW_A = [1.0, 2.2, 11.5, 3.3, 6.27], TWA = COLW_A.reduce((a, b) => a + b, 0);
    const borda = { type: 'solid', pt: 0.75, color: '7F7F7F' };
    const base = { fontFace: FONTE, fontSize: 20, color: TXT, valign: 'middle', border: borda, fill: { color: 'FFFFFF' }, margin: 0.06 };
    const cab = ['Nº', 'REUNIÃO', 'PONTO DE ATENÇÃO / PRÓXIMO PASSO', 'SITUAÇÃO', 'SITUAÇÃO NA PLANILHA INFRA'].map(t => ({ text: t,
      options: { ...base, fill: { color: VERDE }, color: 'FFFFFF', bold: true, fontSize: 18, align: 'center' } }));
    const linhasTxt = (t, cpl) => String(t).split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / cpl)), 0);
    const linhas = []; let tipo = null;
    lista.forEach(p => {
      if (p['Tipo'] !== tipo) {
        tipo = p['Tipo'];
        linhas.push({ h: 0.6, row: [{ text: tipo === 'Ponto de atenção' ? 'Pontos de atenção' : 'Próximos passos', options: { ...base, colspan: 5, bold: true, color: VERDE, fill: { color: CLARO } } }] });
      }
      const txt = [{ text: (p['Grupo'] ? p['Grupo'] + ' – ' : '') + p['Texto'], options: { breakLine: !!(p['Ação'] || p['Observação']) } }];
      if (p['Ação']) txt.push({ text: 'Ação: ', options: { bold: true } }, { text: p['Ação'], options: { breakLine: !!p['Observação'] } });
      if (p['Observação']) txt.push({ text: 'Obs.: ', options: { bold: true } }, { text: p['Observação'] });
      const inf = infra(p['IDs INFRA']);
      const nTxt = linhasTxt(txt[0].text, 84) + (p['Ação'] ? linhasTxt('Ação: ' + p['Ação'], 84) : 0)
        + (p['Observação'] ? linhasTxt('Obs.: ' + p['Observação'], 84) : 0);
      const dReu = p['Reunião'] ? new Date(p['Reunião']).toLocaleDateString('pt-BR') : '—';
      const nl = Math.max(nTxt, inf ? linhasTxt(inf, 42) : 1);
      linhas.push({ h: 0.2 + nl * 0.34, row: [
        { text: String(p['Nº']), options: { ...base, align: 'center' } },
        { text: dReu, options: { ...base, align: 'center', fontSize: 18 } },
        { text: txt, options: { ...base } },
        { text: p['Situação'] || 'Em aberto', options: { ...base, align: 'center', bold: true, color: COR[p['Situação']] || TXT } },
        { text: inf || '—', options: { ...base, align: 'center', fontSize: 18 } },
      ] });
    });
    const Y = 1.95, MAX = H - Y - 1.35;
    const pags = []; let atual = [], alt = 0;
    linhas.forEach(l => { if (atual.length && alt + l.h > MAX) { pags.push(atual); atual = []; alt = 0; } atual.push(l); alt += l.h; });
    pags.push(atual);
    pags.forEach((pg, i) => {
      const s = pres.addSlide();
      moldura(pres, s, logo, `Pontos de atenção e próximos passos – até a reunião de ${dUlt}` + (pags.length > 1 ? ` (${i + 1}/${pags.length})` : ''), 0.45);
      s.addTable([cab, ...pg.map(l => l.row)], { x: 1.37, y: Y, w: TWA, colW: COLW_A, rowH: [0.65, ...pg.map(l => l.h)], autoPage: false });
    });
  }
  // próxima sexta-feira (hoje, se for sexta) = data da reunião; os retornos são da reunião anterior
  function proximaReuniao(base) { const d = new Date(base); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7)); return d; }

  /* ---------- principal ---------- */
  window.exportarPptInfra = async function ({ dados, arquivos, antigas, novas, naoConformes, progresso = () => {}, saida = 'download' }) {
    if (typeof PptxGenJS === 'undefined') throw new Error('Biblioteca de PowerPoint não carregou (verifique a conexão).');
    const { fotos: fotosArq, modelo, pontos: pontosArq, sup: supArq } = indexar(arquivos);
    // Superestrutura: planilha única da INFRA para todos os pacotes (separada por km); dados.superestrutura quando
    // publicada, senão Superestrutura.json da pasta Consolidado
    let sup = dados.superestrutura || null;
    if (!sup && supArq) { try { sup = JSON.parse(await supArq.text()); } catch (e) { console.warn('Superestrutura.json ignorado', e); } }
    let pontos = [];
    if (pontosArq) { try { pontos = await lerPontos(pontosArq); } catch (e) { console.warn('Pontos de atenção.xlsx ignorado', e); } }
    const pendentes = dados.itens.filter(i => i.cat === 'pendente_validacao')
      .sort((a, b) => (a.pacote.localeCompare(b.pacote)) || ((a.kmIni ?? 1e9) - (b.kmIni ?? 1e9)) || a.id.localeCompare(b.id));

    // imagens: só as fotos dos itens que vão para o PPT, reduzidas para manter o arquivo leve
    // reinspecionadas: validadas e em monitoramento com foto de reinspeção. "Em monitoramento" também inclui os IDs que
    // estão como "Em monitoramento" em Pontos de atenção.xlsx, mesmo que a planilha INFRA ainda não diga isso.
    const idsInfra = i => String(i.ids || '').split(/\D+/).filter(Boolean);
    const idsMon = new Set(pontos.filter(p => p['Situação'] === 'Em monitoramento').flatMap(p => String(p['IDs INFRA'] || '').split(/\D+/).filter(Boolean)));
    const ordem = (a, b) => (a.pacote.localeCompare(b.pacote)) || ((a.kmIni ?? 1e9) - (b.kmIni ?? 1e9)) || a.id.localeCompare(b.id);
    const comReinsp = dados.itens.filter(i => fotosArq.has(`${i.id}_REINSPECAO`)).sort(ordem);
    const reMon = comReinsp.filter(i => i.cat === 'monitoramento' || (i.cat !== 'validada' && idsInfra(i).some(x => idsMon.has(x))));
    const reVal = comReinsp.filter(i => i.cat === 'validada');
    const ordemSup = (a, b) => (a.pacote.localeCompare(b.pacote)) || ((a.n ?? 1e9) - (b.n ?? 1e9));   // ordem da planilha (Alça Sul, Alça Norte, Linha Tronco…)
    const supPend = sup ? sup.itens.filter(i => i.cat === 'pendente_validacao').sort(ordemSup) : [];
    const novos = dados.itens.filter(i => i.novo).sort(ordem);
    const precisa = []; [...new Set([...pendentes, ...reVal, ...reMon, ...supPend, ...novos])].forEach(i => ['Pendencia', 'Resolucao', 'Reinspecao'].forEach(k => { const key = `${i.id}_${k}`.toUpperCase(); if (fotosArq.has(key)) precisa.push(key); }));
    const fotos = new Map(); let feitas = 0;
    for (const key of precisa) {
      try { fotos.set(key, await imagem(fotosArq.get(key), 900, 0.8)); } catch (e) { console.warn('Foto ignorada', key, e); }
      progresso(`Preparando fotos ${++feitas}/${precisa.length}…`);
    }
    const mod = {};
    for (const [k, nome] of [['capa', 'capa.jpg'], ['sumario', 'sumario.jpg'], ['fluxo', 'fluxo.jpg'], ['logo', 'logo-vale.png'], ['encerramento', 'encerramento.jpg']]) {
      if (modelo.has(nome)) { try { mod[k] = await bruto(modelo.get(nome)); } catch (e) { console.warn('Imagem do modelo ignorada', nome, e); } }
    }

    progresso('Montando slides…');
    const pres = new PptxGenJS();
    pres.defineLayout({ name: 'FICO_INFRA', width: W, height: H }); pres.layout = 'FICO_INFRA';
    pres.title = 'Reunião INFRA – Pendências'; pres.author = 'FICO';
    // seções do PowerPoint: todo slide criado depois de secao('X') entra na seção X
    let secaoAtual = null; const addSlideOrig = pres.addSlide.bind(pres);
    pres.addSlide = (o = {}) => addSlideOrig(secaoAtual ? Object.assign({ sectionTitle: secaoAtual }, o) : o);
    const secao = t => { pres.addSection({ title: t }); secaoAtual = t; };
    const hoje = new Date();
    const pacotes = dados.pacotes.map(p => p.pacote);
    const cnt = (f) => dados.itens.filter(f).length;
    const n = {
      validadas: cnt(i => i.cat === 'validada'), monitoramento: cnt(i => i.cat === 'monitoramento'),
      aguardando: pendentes.length, outro: cnt(i => i.cat === 'outro'),
      porPacote: pacotes.map(p => ({ nome: p, validadas: cnt(i => i.pacote === p && i.cat === 'validada'),
        monitoramento: cnt(i => i.pacote === p && i.cat === 'monitoramento'),
        // avanço da semana: pendências que a Vale concluiu desde a última reunião (marcadas no dados.json pelo export-json)
        semana: dados.avanco_semana_base ? cnt(i => i.pacote === p && i.concluida_semana) : null })),
    };
    n.concluidas = n.validadas + n.monitoramento + n.aguardando;

    secao('Infraestrutura');
    capa(pres, mod.capa, proximaReuniao(hoje));
    imagemCheia(pres, mod.sumario, 'Sumário', 'Sumário:', ['Fluxo de Pendências INFRA', 'Avanço e evolução das pendências', 'Estratificação das pendências concluídas por pacote', 'Pendência não conforme e novas pendências', 'Retornos, pontos de atenção e próximos passos'], mod.logo);
    const sFluxo = imagemCheia(pres, mod.fluxo, 'Fluxo de Pendências INFRA', 'Fluxo de Pendências INFRA', ['(Imagem do fluxo não encontrada: selecione a pasta Consolidado, que contém "Modelo PPT")'], mod.logo);
    if (sFluxo) { fluxoDatas(pres, sFluxo); fluxoStatus(pres, sFluxo); }
    avanco(pres, mod.logo, n, antigas, novas);
    dados.pacotes.forEach(p => pacoteSlides(pres, mod.logo, p, pendentes.filter(i => i.pacote === p.pacote), fotos));
    reinspecaoSlides(pres, 'VALIDADAS PELA INFRA', reVal, fotos);
    reinspecaoSlides(pres, 'EM MONITORAMENTO (INFRA)', reMon, fotos);
    naoConforme(pres, mod.logo, naoConformes);
    novasPendencias(pres, mod.logo, novas, novos, fotos);
    if (pontos.length) acompanhamento(pres, mod.logo, pontos, dados);
    if (sup && sup.itens.length) {
      secao('Superestrutura');
      const sc = f => sup.itens.filter(f).length;
      // Superestrutura: status "Monitoramento" sem validação INFRA = aguardando o alívio de tensão para a inspeção final
      const alivio = i => i.cat === 'nao_concluida' && /^monitoramento$/i.test(String(i.status || '').trim());
      const ns = {
        validadas: sc(i => i.cat === 'validada'), monitoramento: sc(i => i.cat === 'monitoramento'), aguardando: supPend.length, outro: sc(i => i.cat === 'outro'),
        porPacote: sup.pacotes.map(p => ({ nome: p.pacote, validadas: sc(i => i.pacote === p.pacote && i.cat === 'validada'),
          monitoramento: sc(i => i.pacote === p.pacote && i.cat === 'monitoramento'), alivio: sc(i => i.pacote === p.pacote && alivio(i)) })),
        alivio: sc(alivio),
      };
      ns.concluidas = ns.validadas + ns.monitoramento + ns.aguardando;
      avanco(pres, mod.logo, ns, null, null, { total: sup.itens.length, titulo: 'Superestrutura – Avanço das pendências validadas', cabTotal: 'Total Pendências Superestrutura' });
      sup.pacotes.filter(p => supPend.some(i => i.pacote === p.pacote)).forEach(p => pacoteSlides(pres, mod.logo, p, supPend.filter(i => i.pacote === p.pacote), fotos,
        'Superestrutura – Pendências encerradas pela VALE para validação da INFRA'));
    }
    if (mod.encerramento) secao('Encerramento');
    if (mod.encerramento) pres.addSlide().addImage({ data: mod.encerramento.data, x: 0, y: 0, w: W, h: H, altText: 'Encerramento' });

    const reuniao = proximaReuniao(hoje);
    const nome = `Reunião INFRA ${String(reuniao.getDate()).padStart(2, '0')}.${String(reuniao.getMonth() + 1).padStart(2, '0')}.pptx`;
    progresso('Gerando arquivo…');
    const resumo = { arquivo: nome, slides: pres.slides ? pres.slides.length : undefined, itens: pendentes.length, fotos: fotos.size, fotosFaltando: precisa.length - fotos.size,
      semFoto: pendentes.filter(i => !fotos.has(`${i.id}_PENDENCIA`) && !fotos.has(`${i.id}_RESOLUCAO`)).map(i => i.id), modelo: Object.keys(mod),
      pontos: pontos.length, reinspValidadas: reVal.map(i => i.id), reinspMonitoramento: reMon.map(i => i.id),
      superestrutura: sup ? { itens: sup.itens.length, aguardando: supPend.length } : null };
    if (saida === 'base64') return Object.assign(resumo, { base64: await pres.write({ outputType: 'base64' }) });
    await pres.writeFile({ fileName: nome });
    return resumo;
  };
})();
