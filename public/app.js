// ---------- utilidades ----------
const principal = document.getElementById('conteudo');
const dica = document.getElementById('dica');
const detalhe = document.getElementById('detalhe');
const barraProgresso = document.getElementById('progresso');

// Cria elementos sempre com textContent: nome de produto vem de fora, nunca vira HTML.
function h(tag, props = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'estilo') for (const [p, x] of Object.entries(v)) { if (x == null) continue; if (p.startsWith('--')) el.style.setProperty(p, x); else el.style[p] = x; }
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...filhos.flat(Infinity).filter((f) => f != null && f !== false));
  return el;
}
function svg(tag, props = {}, texto) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props)) if (v != null) el.setAttribute(k, v);
  if (texto != null) el.textContent = texto;
  return el;
}
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const reais = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const FORMATOS = {
  reais,
  inteiro: (n) => n.toLocaleString('pt-BR'),
  decimal: (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 }),
  porcento: (n) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`,
};
const fmt = (valor, formato) => (valor == null ? '' : formato ? FORMATOS[formato](valor) : String(valor));
const MATERIAIS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU'];
const corMaterial = (m) => (MATERIAIS.includes(m) ? `var(--${m.toLowerCase()})` : 'var(--barra)');
const dataHora = (d) => new Date(d).toLocaleString('pt-BR', { dateStyle: 'long', timeStyle: 'short' });
const dataCurta = (d) => new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const mb = (b) => `${(b / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
const linkSeguro = (u) => (/^https:\/\//.test(u ?? '') ? u : null);
const externo = { target: '_blank', rel: 'noopener noreferrer' };
const plural = (n, um, varios) => `${FORMATOS.inteiro(n)} ${n === 1 ? um : varios}`;
function haQuanto(d) {
  const min = Math.round((Date.now() - new Date(d)) / 60000);
  if (min < 1) return 'agora há pouco';
  if (min < 60) return `há ${plural(min, 'minuto', 'minutos')}`;
  const horas = Math.round(min / 60);
  return horas < 48 ? `há ${plural(horas, 'hora', 'horas')}` : `há ${plural(Math.round(horas / 24), 'dia', 'dias')}`;
}

// Pedidos à API: tempo-limite e uma nova tentativa automática nas leituras (rede instável, servidor reiniciando).
let pedidosNoAr = 0;
async function api(caminho, opcoes = {}) {
  const metodo = (opcoes.method ?? 'GET').toUpperCase();
  pedidosNoAr++;
  barraProgresso.hidden = false;
  try {
    for (let t = 1; ; t++) {
      let r;
      try {
        r = await fetch(`/api/${caminho}`, { ...opcoes, signal: AbortSignal.timeout(opcoes.tempo ?? 30000) });
      } catch (e) {
        if (metodo === 'GET' && t < 2) { await esperar(900); continue; }
        throw new Error(e.name === 'TimeoutError' ? 'O servidor demorou demais para responder.' : 'Sem conexão com o servidor.');
      }
      const corpo = await r.json().catch(() => ({}));
      if (r.status === 503 && metodo === 'GET' && t < 2) { await esperar(900); continue; }
      if (!r.ok) throw Object.assign(new Error(corpo.erro || 'O servidor não respondeu.'), { status: r.status });
      return corpo;
    }
  } finally {
    if (--pedidosNoAr === 0) barraProgresso.hidden = true;
  }
}

// Avisos rápidos no canto da tela.
function avisar(texto, tipo = '') {
  const el = h('div', { class: `aviso ${tipo}` }, texto);
  document.getElementById('avisos').append(el);
  setTimeout(() => el.remove(), tipo === 'erro' ? 7000 : 4500);
}

function mostrarDica(x, y, forte, texto) {
  dica.replaceChildren(h('b', {}, forte), texto);
  dica.hidden = false;
  const { width, height } = dica.getBoundingClientRect();
  dica.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - width - 8))}px`;
  dica.style.top = `${y - height - 12 < 8 ? y + 18 : y - height - 12}px`;
}
const esconderDica = () => { dica.hidden = true; };

// ---------- tema ----------
const botaoTema = document.getElementById('tema');
const TEMAS = ['auto', 'claro', 'escuro'];
const NOME_TEMA = { auto: 'Automático', claro: 'Claro', escuro: 'Escuro' };
function aplicarTema(t) {
  if (t === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t === 'claro' ? 'light' : 'dark';
  botaoTema.querySelector('span').textContent = NOME_TEMA[t];
  botaoTema.setAttribute('aria-label', `Tema: ${NOME_TEMA[t]}. Clique para trocar.`);
  try { localStorage.setItem('radar-tema', t); } catch { /* sem armazenamento */ }
}
let temaAtual = (() => { try { return localStorage.getItem('radar-tema') ?? 'auto'; } catch { return 'auto'; } })();
if (!TEMAS.includes(temaAtual)) temaAtual = 'auto';
aplicarTema(temaAtual);
botaoTema.addEventListener('click', () => { temaAtual = TEMAS[(TEMAS.indexOf(temaAtual) + 1) % TEMAS.length]; aplicarTema(temaAtual); });

// ---------- gráfico de linhas ----------
// series: [{ nome, cor, pontos: [{ x: Date, y }] }]. Uma escala só; cursor vertical com dica de todas as séries.
function passoBonito(bruto) {
  const p = 10 ** Math.floor(Math.log10(bruto));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= bruto) ?? 10 * p;
}
function graficoLinhas(series, { formato = 'reais', altura = 240, descricao = 'Gráfico de linhas' } = {}) {
  const caixa = h('div', {});
  const el = svg('svg', { class: 'linhas-svg', role: 'img', 'aria-label': descricao });
  caixa.append(el);
  const pontos = series.flatMap((s) => s.pontos);
  if (!pontos.length) return caixa;
  const xsUnicos = [...new Set(pontos.map((p) => +p.x))].sort((a, b) => a - b);
  let x0 = xsUnicos[0], x1 = xsUnicos.at(-1);
  if (x0 === x1) { x0 -= 86400000; x1 += 86400000; }
  const ys = pontos.map((p) => p.y);
  let menor = Math.min(...ys), maior = Math.max(...ys);
  if (menor === maior) { menor *= 0.95; maior *= 1.05; }
  const passo = passoBonito((maior - menor) / 4);
  const y0 = Math.floor(menor / passo) * passo, y1 = Math.ceil(maior / passo) * passo;
  const varias = series.length > 1;
  const ESQ = 70, DIR = varias ? 64 : 16, TOPO = 12, BASE = 30;
  let L = 600, ativo = null;
  const X = (t) => ESQ + ((t - x0) / (x1 - x0)) * (L - ESQ - DIR);
  const Y = (v) => TOPO + (1 - (v - y0) / (y1 - y0)) * (altura - TOPO - BASE);
  const rotY = (v) => (formato === 'reais' ? `R$ ${v.toLocaleString('pt-BR', { maximumFractionDigits: passo < 1 ? 2 : 0 })}` : fmt(v, formato));

  function desenhar() {
    el.setAttribute('viewBox', `0 0 ${L} ${altura}`);
    el.setAttribute('height', altura);
    const itens = [];
    for (let v = y0; v <= y1 + passo / 1000; v += passo) {
      itens.push(svg('line', { x1: ESQ, x2: L - DIR, y1: Y(v), y2: Y(v), stroke: 'var(--linha)' }),
        svg('text', { x: ESQ - 8, y: Y(v) + 4, 'text-anchor': 'end' }, rotY(v)));
    }
    const nTicks = Math.max(2, Math.min(6, Math.floor((L - ESQ - DIR) / 110)));
    const marcas = xsUnicos.length <= nTicks ? xsUnicos : Array.from({ length: nTicks }, (_, i) => x0 + ((x1 - x0) * i) / (nTicks - 1));
    for (const t of marcas) itens.push(svg('text', { x: X(t), y: altura - 8, 'text-anchor': 'middle' }, dataCurta(t)));
    const comMarcador = pontos.length <= 60;
    const rotulos = [];
    for (const s of series) {
      const ps = [...s.pontos].sort((a, b) => a.x - b.x);
      if (ps.length > 1) itens.push(svg('path', { d: ps.map((p, i) => `${i ? 'L' : 'M'}${X(+p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join(''), fill: 'none', stroke: s.cor, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      if (comMarcador || ps.length === 1) for (const p of ps) itens.push(svg('circle', { cx: X(+p.x), cy: Y(p.y), r: 4, fill: s.cor, stroke: 'var(--folha)', 'stroke-width': 2 }));
      if (varias && ps.length) rotulos.push({ nome: s.nome, y: Y(ps.at(-1).y), x: X(+ps.at(-1).x) });
    }
    // Rótulo direto no fim de cada linha, afastando os que se encostam.
    rotulos.sort((a, b) => a.y - b.y);
    for (let i = 1; i < rotulos.length; i++) rotulos[i].y = Math.max(rotulos[i].y, rotulos[i - 1].y + 14);
    for (const r of rotulos) itens.push(svg('text', { class: 'forte', x: r.x + 8, y: r.y + 4 }, r.nome));
    if (ativo != null) {
      itens.push(svg('line', { x1: X(ativo), x2: X(ativo), y1: TOPO, y2: altura - BASE, stroke: 'var(--tinta-2)', 'stroke-dasharray': '3 3' }));
      for (const s of series) for (const p of s.pontos) if (+p.x === ativo) itens.push(svg('circle', { cx: X(ativo), cy: Y(p.y), r: 5, fill: s.cor, stroke: 'var(--folha)', 'stroke-width': 2 }));
    }
    el.replaceChildren(...itens);
  }
  el.addEventListener('pointermove', (e) => {
    const r = el.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * L;
    let perto = xsUnicos[0];
    for (const t of xsUnicos) if (Math.abs(X(t) - mx) < Math.abs(X(perto) - mx)) perto = t;
    if (perto !== ativo) { ativo = perto; desenhar(); }
    const linhas = series.map((s) => [s, s.pontos.find((p) => +p.x === perto)]).filter(([, p]) => p).sort((a, b) => b[1].y - a[1].y);
    dica.replaceChildren(h('b', {}, dataHora(perto)), ...linhas.map(([s, p]) => h('div', { class: 'serie' }, h('span', {}, h('i', { estilo: { background: s.cor } }), s.nome), h('span', {}, fmt(p.y, formato)))));
    dica.hidden = false;
    const { width, height } = dica.getBoundingClientRect();
    dica.style.left = `${Math.max(8, Math.min(e.clientX + 14, innerWidth - width - 8))}px`;
    dica.style.top = `${Math.max(8, e.clientY - height - 12)}px`;
  });
  el.addEventListener('pointerleave', () => { ativo = null; esconderDica(); desenhar(); });
  const obs = new ResizeObserver(() => {
    if (!caixa.isConnected) return;
    const novo = Math.max(280, caixa.clientWidth);
    if (novo !== L) { L = novo; desenhar(); }
  });
  obs.observe(caixa);
  desenhar();
  return caixa;
}
const legendaSeries = (series, forma = 'l') => series.length > 1 && h('div', { class: 'legenda' }, series.map((s) => h('span', {}, h('i', { class: forma, estilo: { background: s.cor } }), s.nome)));

// ---------- início ----------
async function paginaInicio() {
  const [p, perguntas] = await Promise.all([api('painel'), api('perguntas')]);
  const total = Object.fromEntries(p.totais.map((t) => [t._id, t.n]));
  const recorde = (titulo, o, valor, sufixo = '') => o && h('a', { href: '#', onclick: (e) => { e.preventDefault(); abrirDetalhe(o._id); } },
    h('span', { class: 'oq' }, titulo), h('span', { class: 'n' }, reais(valor) + sufixo),
    h('small', {}, `${o.nome.slice(0, 64)}, na ${o.loja.nome}`));
  const destaques = ['materiais', 'onde-comprar', 'vale-pesquisar', 'fechada-x-aberta', 'campea-de-preco', 'evolucao']
    .map((id) => perguntas.find((q) => q.id === id)).filter((q) => q?.resumo);
  const evolucao = perguntas.find((q) => q.id === 'evolucao');
  const series = MATERIAIS.map((m) => ({ nome: m, cor: corMaterial(m),
    pontos: (evolucao?.linhas ?? []).filter((l) => l.material === m).map((l) => ({ x: new Date(l.data), y: l.mediana })) })).filter((s) => s.pontos.length);
  const nFil = Object.values(p.materiais).reduce((s, m) => s + m.n, 0);

  const faixa = h('div', {});
  const tela = [
    h('section', { class: 'heroi' },
      p.coleta && h('span', { class: 'selo-topo' }, h('i'), `Preços atualizados ${haQuanto(p.coleta.em)}`),
      h('h1', {}, 'Quanto custa imprimir em 3D no Brasil hoje'),
      h('p', { class: 'sub' }, `Impressoras e filamentos de ${plural(p.lojas[0]?.n ?? 0, 'loja', 'lojas')} brasileiras e do AliExpress, lidos nas vitrines públicas, guardados e analisados no MongoDB.`),
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('b', {}, FORMATOS.inteiro(total.impressora ?? 0)), h('span', {}, 'impressoras à venda')),
        h('div', { class: 'kpi' }, h('b', {}, FORMATOS.inteiro(total.filamento ?? 0)), h('span', {}, `filamentos em ${MATERIAIS.length} materiais`)),
        h('div', { class: 'kpi' }, h('b', {}, FORMATOS.inteiro(p.marcas[0]?.n ?? 0)), h('span', {}, 'marcas')),
        h('div', { class: 'kpi' }, h('b', {}, FORMATOS.inteiro(p.pontos)), h('span', {}, `preços no histórico, de ${plural(p.coletas, 'coleta', 'coletas')}`)))),
    h('section', { class: 'cab' },
      h('div', { class: 'linha-titulo' }, h('h2', {}, 'O quilo de cada material'), h('a', { class: 'meta', href: '#perguntas/materiais' }, 'Ver a consulta')),
      h('div', { class: 'materiais' }, p.materiais.map((m) => h('a', { class: 'material folha', href: `#filamentos?material=${m.material}`, estilo: { '--cor': corMaterial(m.material) } },
        h('span', { class: 'nome-m' }, m.material, h('small', {}, plural(m.n, 'oferta', 'ofertas'))),
        h('span', { class: 'n' }, reais(m.mediana)),
        h('span', { class: 'meta' }, 'mediana por kg no Pix'),
        h('span', { class: 'meta' }, `a partir de ${reais(m.menor.precoKg)} na ${m.menor.loja}`))))),
    h('figure', { class: 'folha pontos' },
      h('figcaption', {}, h('h3', {}, `Cada ponto é um dos ${FORMATOS.inteiro(nFil)} carretéis à venda, pelo preço do quilo no Pix`),
        h('div', { class: 'legenda' }, p.materiais.map((m) => h('span', {}, h('i', { estilo: { background: corMaterial(m.material) } }), m.material)))),
      faixa,
      h('p', { class: 'meta' }, 'Role o scroll sobre os pontos para aproximar, arraste para mover e clique para ver o produto. Se preferir, ', h('a', { href: '#filamentos' }, 'veja a lista completa'), '.')),
    series.length > 0 && h('figure', { class: 'folha grafico-folha' },
      h('figcaption', {}, h('h3', {}, 'Mediana do quilo por material, dia a dia'), legendaSeries(series)),
      graficoLinhas(series, { descricao: 'Mediana do preço do quilo de cada material ao longo das coletas.' }),
      h('p', { class: 'meta' }, evolucao.resumo ?? '', ' Cada coleta acrescenta um ponto. ', h('a', { href: '#perguntas/evolucao' }, 'Ver a tabela e a consulta'), '.')),
    h('section', { class: 'cab' }, h('h2', {}, 'Os menores preços agora'),
      h('div', { class: 'recordes' },
        recorde('Impressora de marca conhecida', p.menorImpressora[0], p.menorImpressora[0]?.preco.pix),
        h('a', { href: '#promocoes' }, h('span', { class: 'oq' }, 'Ofertas em promoção'),
          h('span', { class: 'n' }, FORMATOS.inteiro(p.promocoes[0]?.n ?? 0)), h('small', {}, 'com 5% ou mais abaixo do preço riscado')),
        h('a', { href: '#lojas' }, h('span', { class: 'oq' }, 'Lojas acompanhadas'),
          h('span', { class: 'n' }, FORMATOS.inteiro(p.lojas[0]?.n ?? 0)), h('small', {}, 'veja o que cada uma tem e como foi a última coleta')))),
    h('section', { class: 'cab' }, h('h2', {}, 'O que os dados respondem'),
      h('ul', { class: 'respostas' }, destaques.map((q) => h('li', {},
        h('a', { href: `#perguntas/${q.id}` }, h('strong', {}, q.pergunta), h('span', {}, q.resumo)))))),
  ];
  return { tela, depois: () => desenharPontos(faixa, p.carreteis, p.materiais.map((m) => m.material)) };
}

// Nuvem de pontos com zoom. O eixo de preço (x) é compartilhado por todas as faixas, então elas
// aproximam juntas; na vertical cada faixa abre espaço entre os pontos empilhados no mesmo preço.
function desenharPontos(alvo, carreteis, materiais) {
  if (!carreteis.length) { alvo.replaceChildren(h('p', { class: 'vazio' }, 'Ainda não há filamentos no banco.')); return; }
  const ZOOM_MAX = 60;
  const ESQ = 14, DIR = 14, TOPO = 26, ENTRE = 34, BASE = 30;
  const grupos = materiais.map((m) => {
    const lista = carreteis.filter((c) => c.material === m); // já vem em ordem de preço
    const alt = Math.round(Math.max(56, Math.min(168, 36 + 4.6 * Math.sqrt(lista.length))));
    return { m, alt, meio: lista[Math.floor((lista.length - 1) / 2)]?.kg,
      pontos: lista.map((c, i) => ({ ...c, v: 0.04 + ((i * 0.618034) % 1) * 0.92 })) }; // espalha sem sortear
  }).filter((g) => g.pontos.length);
  let topo = TOPO;
  for (const g of grupos) { g.topo = topo; topo += g.alt + ENTRE; }
  const A = topo - ENTRE + BASE;
  const altMedia = grupos.reduce((s, g) => s + g.alt, 0) / grupos.length;
  const kgs = carreteis.map((c) => c.kg);
  const min = Math.floor(Math.min(...kgs) / 20) * 20, max = Math.max(min + 20, Math.ceil(Math.max(...kgs) / 20) * 20);

  const vista = { z: 1, x0: 0, y0: 0 }; // x0 e y0: canto da janela, em fração (0 a 1) do todo
  const zy = () => Math.min(8, Math.sqrt(vista.z));
  let L = 300, visiveis = [], ativo = null, arraste = null, quadro = 0;

  const el = svg('svg', { role: 'img', tabindex: 0, 'aria-label': `Distribuição do preço por quilo de ${carreteis.length} filamentos. Use as teclas mais e menos para aproximar e as setas para mover.` });
  const nivel = h('span', { class: 'meta', role: 'status' });
  const botao = (texto, rotulo, acao) => h('button', { type: 'button', 'aria-label': rotulo, onclick: acao }, texto);
  const bMais = botao('+', 'Aproximar', () => aproximar(1.6)), bMenos = botao('−', 'Afastar', () => aproximar(1 / 1.6));
  const bTudo = botao('Ver tudo', 'Ver tudo', () => { Object.assign(vista, { z: 1, x0: 0, y0: 0 }); pedir(); });
  alvo.replaceChildren(h('div', { class: 'ferramentas' }, bMais, bMenos, bTudo, nivel), el);

  const util = () => L - ESQ - DIR;
  const xDe = (kg) => ESQ + (((kg - min) / (max - min)) - vista.x0) * vista.z * util();
  const yDe = (g, v) => g.topo + (v - vista.y0) * zy() * g.alt;
  function limitar() {
    vista.z = Math.max(1, Math.min(ZOOM_MAX, vista.z));
    vista.x0 = Math.max(0, Math.min(1 - 1 / vista.z, vista.x0));
    vista.y0 = Math.max(0, Math.min(1 - 1 / zy(), vista.y0));
  }
  // Mantém parado o que está sob o cursor (fx, fy: posição na janela, de 0 a 1).
  function aproximar(fator, fx = 0.5, fy = 0.5) {
    const px = vista.x0 + fx / vista.z, py = vista.y0 + fy / zy();
    vista.z = Math.max(1, Math.min(ZOOM_MAX, vista.z * fator));
    vista.x0 = px - fx / vista.z;
    vista.y0 = py - fy / zy();
    pedir();
  }
  function pedir() { limitar(); if (!quadro) quadro = requestAnimationFrame(() => { quadro = 0; desenhar(); }); }

  function desenhar() {
    el.setAttribute('viewBox', `0 0 ${L} ${A}`);
    el.setAttribute('height', A);
    el.classList.toggle('perto', vista.z > 1);
    const de = min + vista.x0 * (max - min), ate = de + (max - min) / vista.z;
    const bruto = (ate - de) / Math.max(3, Math.floor(util() / 100));
    const passo = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100].find((p) => p >= bruto) ?? 100;
    const itens = [];
    const recortes = svg('defs');
    grupos.forEach((g, i) => {
      const c = svg('clipPath', { id: `faixa-${i}` });
      c.append(svg('rect', { x: 0, y: g.topo - 5, width: L, height: g.alt + 10 }));
      recortes.append(c);
    });
    itens.push(recortes);
    for (let k = Math.ceil(de / passo - 1e-9); k * passo <= ate + 1e-9; k++) {
      const v = k * passo, px = xDe(v);
      itens.push(svg('line', { x1: px, x2: px, y1: 10, y2: A - BASE, stroke: 'var(--linha)' }),
        svg('text', { x: px, y: A - 8, 'text-anchor': px < 30 ? 'start' : px > L - 30 ? 'end' : 'middle' },
          `R$ ${passo < 1 ? v.toFixed(2).replace('.', ',') : Math.round(v)}`));
    }
    visiveis = [];
    const raio = Math.min(9, 4 * vista.z ** 0.22);
    grupos.forEach((g, i) => {
      const camada = svg('g', { 'clip-path': `url(#faixa-${i})` });
      for (const p of g.pontos) {
        const px = xDe(p.kg), py = yDe(g, p.v);
        if (px < -10 || px > L + 10 || py < g.topo - 10 || py > g.topo + g.alt + 10) continue;
        camada.append(svg('circle', { cx: px.toFixed(1), cy: py.toFixed(1), r: raio.toFixed(1), fill: corMaterial(g.m), 'fill-opacity': .72, stroke: 'var(--folha)', 'stroke-width': 1 }));
        visiveis.push({ ...p, px, py });
      }
      itens.push(camada);
      const naTela = visiveis.filter((p) => p.material === g.m);
      const titulo = { class: 'forte', y: g.topo - 8, 'paint-order': 'stroke', stroke: 'var(--folha)', 'stroke-width': 5 };
      const mx = g.meio == null ? -1 : xDe(g.meio);
      if (mx >= ESQ - 1 && mx <= L - DIR + 1) {
        const aEsquerda = mx > L - 200;
        itens.push(svg('line', { x1: mx, x2: mx, y1: g.topo - 4, y2: g.topo + g.alt, stroke: 'var(--tinta)', 'stroke-width': 2 }),
          svg('text', { ...titulo, x: mx + (aEsquerda ? -6 : 6), 'text-anchor': aEsquerda ? 'end' : 'start' }, `${g.m}: metade custa até ${reais(g.meio)}`));
      } else if (g.pontos.length) itens.push(svg('text', { ...titulo, x: ESQ }, `${g.m}: ${naTela.length} nesta área`));
      // De perto, com poucos pontos na tela, cabe escrever o preço ao lado de cada um.
      if (vista.z >= 4 && naTela.length <= 14) {
        const ocupado = [];
        for (const p of naTela) {
          const direita = p.px < L - 80;
          const caixa = { x: direita ? p.px : p.px - 72, y: p.py };
          if (ocupado.some((o) => Math.abs(o.y - caixa.y) < 15 && Math.abs(o.x - caixa.x) < 74)) continue;
          ocupado.push(caixa);
          itens.push(svg('text', { x: p.px + (direita ? raio + 5 : -raio - 5), y: p.py + 4, 'text-anchor': direita ? 'start' : 'end', 'clip-path': `url(#faixa-${i})` }, reais(p.kg)));
        }
      }
    });
    if (ativo) {
      const a = visiveis.find((p) => p._id === ativo._id);
      if (a) itens.push(svg('circle', { cx: a.px, cy: a.py, r: raio + 3, fill: 'none', stroke: 'var(--tinta)', 'stroke-width': 2 }));
    }
    el.replaceChildren(...itens);
    bMais.disabled = vista.z >= ZOOM_MAX;
    bMenos.disabled = bTudo.disabled = vista.z <= 1;
    nivel.textContent = vista.z > 1 ? `${vista.z.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}x, de ${reais(de)} a ${reais(ate)}` : '';
  }

  function posicao(e) {
    const r = el.getBoundingClientRect();
    const mx = ((e.clientX - r.left) / r.width) * L, my = ((e.clientY - r.top) / r.height) * A;
    const g = grupos.find((x) => my <= x.topo + x.alt + ENTRE / 2) ?? grupos.at(-1);
    const prender = (n) => Math.max(0, Math.min(1, n));
    return { mx, my, fx: prender((mx - ESQ) / util()), fy: prender((my - g.topo) / g.alt) };
  }
  el.addEventListener('wheel', (e) => {
    const fator = Math.exp(-Math.max(-120, Math.min(120, e.deltaMode ? e.deltaY * 33 : e.deltaY)) * 0.0022);
    if (fator < 1 && vista.z <= 1) return; // já está afastado: deixa a página rolar
    e.preventDefault();
    if (fator > 1 && vista.z >= ZOOM_MAX) return;
    esconderDica(); ativo = null;
    const p = posicao(e);
    aproximar(fator, p.fx, p.fy);
  }, { passive: false });

  el.addEventListener('mousedown', (e) => e.preventDefault()); // clique não desenha o contorno de foco do teclado
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    arraste = { x: e.clientX, y: e.clientY, x0: vista.x0, y0: vista.y0, andou: false };
  });
  el.addEventListener('pointermove', (e) => {
    if (arraste && e.buttons) {
      const dx = e.clientX - arraste.x, dy = e.clientY - arraste.y;
      if (!arraste.andou && Math.hypot(dx, dy) > 5) {
        arraste.andou = true;
        if (vista.z > 1) el.setPointerCapture(e.pointerId);
      }
      if (arraste.andou && vista.z > 1) {
        esconderDica(); ativo = null;
        el.classList.add('arrastando');
        vista.x0 = arraste.x0 - dx / util() / vista.z;
        vista.y0 = arraste.y0 - dy / altMedia / zy();
        pedir();
        return;
      }
    }
    const { mx, my } = posicao(e);
    let melhor = 576, achado = null; // raio de 24 px
    for (const p of visiveis) { const d = (p.px - mx) ** 2 + (p.py - my) ** 2; if (d < melhor) { melhor = d; achado = p; } }
    if (achado !== ativo) { ativo = achado; el.classList.toggle('sobre', !!achado); pedir(); }
    if (achado) mostrarDica(e.clientX, e.clientY, `${reais(achado.kg)}/kg`, `${achado.nome} (${achado.loja}${achado.nota ? `, confiança ${achado.nota}` : ''})`);
    else esconderDica();
  });
  const soltar = () => { el.classList.remove('arrastando'); };
  el.addEventListener('pointerup', soltar);
  el.addEventListener('pointercancel', () => { arraste = null; soltar(); });
  el.addEventListener('pointerleave', () => { if (ativo) { ativo = null; pedir(); } esconderDica(); });
  el.addEventListener('click', () => {
    const arrastou = arraste?.andou;
    arraste = null;
    if (!arrastou && ativo) { esconderDica(); abrirDetalhe(ativo._id); }
  });
  el.addEventListener('keydown', (e) => {
    const passo = 0.15 / vista.z;
    const acoes = { '+': () => aproximar(1.6), '=': () => aproximar(1.6), '-': () => aproximar(1 / 1.6), 0: () => bTudo.click(),
      ArrowLeft: () => { vista.x0 -= passo; pedir(); }, ArrowRight: () => { vista.x0 += passo; pedir(); },
      ArrowUp: () => { vista.y0 -= 0.15 / zy(); pedir(); }, ArrowDown: () => { vista.y0 += 0.15 / zy(); pedir(); } };
    if (!acoes[e.key] || e.ctrlKey || e.metaKey || (e.key.startsWith('Arrow') && vista.z <= 1)) return;
    e.preventDefault();
    acoes[e.key]();
  });

  const medir = () => { L = Math.max(300, alvo.clientWidth); };
  medir();
  desenhar();
  const obs = new ResizeObserver(() => {
    if (!alvo.isConnected) return obs.disconnect();
    const antes = L;
    medir();
    if (L !== antes) pedir();
  });
  obs.observe(alvo);
}

// ---------- cartão de oferta ----------
function foto(o) {
  const url = linkSeguro(o.imagem);
  const vazia = () => h('span', { class: 'foto sem', 'aria-hidden': 'true' });
  return url ? h('img', { class: 'foto', src: url, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(vazia()) }) : vazia();
}
function cartao(o) {
  const f = o.filamento;
  const detalhes = f
    ? [h('span', { class: 'mat' }, h('i', { estilo: { background: corMaterial(f.material) } }), f.material),
      ` ${f.linha}`, o.variacoes > 1 ? `, ${o.variacoes} opções de cor` : '']
    : [o.impressora.combo ? 'Com sistema multicor' : o.impressora.tecnologia, o.impressora.voltagem ? `, ${o.impressora.voltagem}` : ''];
  const loja = o.vendedor && !/kabum/i.test(o.vendedor) ? `${o.loja.nome} (vendido por ${o.vendedor})` : o.loja.nome;
  return h('li', {}, h('article', { class: `oferta folha${o.disponivel ? '' : ' esgotado'}` },
    h('button', { class: 'abrir', type: 'button', 'aria-label': `Ver detalhes e histórico: ${o.nome}`, onclick: () => abrirDetalhe(o._id) }),
    foto(o),
    h('div', { class: 'txt' },
      h('span', { class: 'nome' }, o.nome),
      h('span', { class: 'loja' }, loja, h('br'), detalhes, o.disponivel ? '' : ', esgotado'),
      h('div', { class: 'preco' },
        h('b', {}, reais(o.preco.pix)),
        o.desconto.percentual >= 1 && h('span', { class: 'desc' }, `-${Math.round(o.desconto.percentual)}%`),
        o.preco.de && h('s', {}, reais(o.preco.de)),
        h('small', {}, o.preco.pix < o.preco.cartao ? `no Pix, ${reais(o.preco.cartao)} no cartão` : o.confianca ? 'sem frete' : 'à vista'),
        f && f.pesoKg !== 1 && h('small', {}, `${reais(f.precoKg)}/kg`)),
      o.confianca && seloConfianca(o),
      linkSeguro(o.url) && h('a', { class: 'ir', href: o.url, ...externo }, 'Ir para a loja ↗'))));
}

// ---------- detalhe do produto ----------
let detalhePedido = 0;
async function abrirDetalhe(id) {
  const meu = ++detalhePedido;
  if (!detalhe.open) detalhe.showModal();
  detalhe.replaceChildren(h('div', { class: 'det' }, h('div', { class: 'esqueleto', estilo: { minHeight: '180px' } }), h('div', { class: 'esqueleto', estilo: { minHeight: '240px' } })));
  try {
    const d = await api(`ofertas/${encodeURIComponent(id)}`);
    if (meu !== detalhePedido) return;
    detalhe.replaceChildren(montarDetalhe(d));
    detalhe.querySelector('.fechar')?.focus();
  } catch (e) {
    if (meu !== detalhePedido) return;
    detalhe.replaceChildren(h('div', { class: 'det' }, h('button', { class: 'fechar', type: 'button', 'aria-label': 'Fechar', onclick: () => detalhe.close() }, '×'), h('p', { class: 'vazio' }, e.message)));
  }
}
detalhe.addEventListener('click', (e) => { if (e.target === detalhe) detalhe.close(); });
detalhe.addEventListener('close', () => {
  esconderDica();
  if (location.hash.startsWith('#oferta/')) history.replaceState(null, '', `#${rotaAtual ?? 'inicio'}`);
});

function montarDetalhe({ oferta: o, historico, outras, modelo }) {
  const f = o.filamento, i = o.impressora;
  const etiquetas = [
    f && h('span', { class: 'etiqueta mat' }, h('i', { estilo: { background: corMaterial(f.material) } }), f.material),
    f && h('span', { class: 'etiqueta' }, f.linha), f?.cor && h('span', { class: 'etiqueta' }, f.cor), f && h('span', { class: 'etiqueta' }, `${FORMATOS.decimal(f.pesoKg)} kg`),
    i && h('span', { class: 'etiqueta' }, i.tecnologia), i?.combo && h('span', { class: 'etiqueta' }, 'Com multicor'), i?.voltagem && h('span', { class: 'etiqueta' }, i.voltagem),
    o.marca && h('span', { class: 'etiqueta' }, o.marca), !o.disponivel && h('span', { class: 'etiqueta' }, 'Esgotado'),
    o.envio && h('span', { class: 'etiqueta' }, o.envio === 'Brasil' ? 'Envio do Brasil' : 'Envio do exterior'),
  ];
  const fichaModelo = modelo && h('div', { class: 'ficha' },
    h('span', { class: 'etiqueta' }, `Volume ${modelo.volume.x} × ${modelo.volume.y} × ${modelo.volume.z} mm (${FORMATOS.decimal(modelo.volumeLitros)} L)`),
    modelo.velocidade && h('span', { class: 'etiqueta' }, `Até ${modelo.velocidade} mm/s`),
    h('span', { class: 'etiqueta' }, modelo.fechada ? 'Fechada' : 'Aberta'));

  const pontos = historico.map((p) => ({ x: new Date(p.em), y: p.pix }));
  const valores = pontos.map((p) => p.y);
  const mudou = new Set(valores).size > 1;
  const blocoHistorico = h('section', { class: 'cab' },
    h('h3', {}, 'Histórico do preço no Pix'),
    pontos.length > 1
      ? [graficoLinhas([{ nome: 'Pix', cor: 'var(--barra)', pontos }], { altura: 200, descricao: `Preço no Pix em ${pontos.length} coletas.` }),
        h('p', { class: 'meta' }, mudou
          ? `${plural(pontos.length, 'coleta', 'coletas')}: menor ${reais(Math.min(...valores))}, maior ${reais(Math.max(...valores))}.`
          : `O preço ficou igual nas ${pontos.length} coletas, desde ${dataHora(pontos[0].x)}.`)]
      : h('p', { class: 'meta' }, pontos.length ? `Visto uma vez até agora, em ${dataHora(pontos[0].x)}. Cada nova coleta acrescenta um ponto.` : 'Ainda sem histórico.'));

  const campo = f ? (x) => x.filamento?.precoKg : (x) => x.preco.pix;
  const meu = campo(o);
  const blocoOutras = h('section', { class: 'cab' },
    h('h3', {}, f ? `${f.material} ${f.linha}${f.cor ? ` ${f.cor}` : ''} em outras lojas` : 'O mesmo modelo em outras lojas'),
    outras.length ? h('ul', { class: 'parecidas' }, outras.map((x) => h('li', {},
      h('span', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); abrirDetalhe(x._id); } }, x.nome), h('br'), h('span', { class: 'meta' }, x.loja, x.confianca ? `, confiança ${x.confianca}` : '')),
      h('span', { class: 'num' }, h('b', {}, f ? `${reais(campo(x))}/kg` : reais(campo(x))), campo(x) < meu && h('div', { class: 'menor' }, `${reais(meu - campo(x))} a menos`)))))
      : h('p', { class: 'meta' }, i && !i.modeloId ? 'Não reconhecemos o modelo desta impressora, então não dá para comparar.' : 'Nenhuma outra loja tem isso à venda agora.'));

  return h('div', { class: 'det' },
    h('button', { class: 'fechar', type: 'button', 'aria-label': 'Fechar', onclick: () => detalhe.close() }, '×'),
    h('div', { class: 'det-topo' }, foto(o),
      h('div', { class: 'txt' },
        h('div', { class: 'ficha' }, etiquetas),
        h('h2', { id: 'detalhe-titulo' }, o.nome),
        h('span', { class: 'meta' }, `${o.loja?.nome ?? o.lojaId} · visto em ${dataHora(o.coletadoEm)}`),
        h('div', { class: 'preco' },
          h('b', {}, reais(o.preco.pix)),
          o.desconto.percentual >= 1 && h('span', { class: 'desc' }, `-${Math.round(o.desconto.percentual)}%`),
          o.preco.de && h('s', {}, reais(o.preco.de)),
          h('small', {}, o.preco.pix < o.preco.cartao ? `no Pix, ${reais(o.preco.cartao)} no cartão` : 'à vista')),
        f && h('span', { class: 'meta' }, `${reais(f.precoKg)} por quilo`),
        fichaModelo,
        o.confianca && seloConfianca(o),
        h('div', { class: 'filtros' }, linkSeguro(o.url) && h('a', { class: 'botao cheio', href: o.url, ...externo }, 'Ver na loja ↗'),
          h('button', { type: 'button', onclick: async () => {
            const link = `${location.origin}${location.pathname}#oferta/${encodeURIComponent(o._id)}`;
            try { await navigator.clipboard.writeText(link); avisar('Link do produto copiado.', 'ok'); } catch { avisar(link); }
          } }, 'Copiar link')))),
    blocoHistorico, blocoOutras);
}

// ---------- listas com filtro ----------
const CHAVES_LISTA = ['busca', 'material', 'linha', 'combo', 'marca', 'onde', 'loja', 'max', 'ordem', 'promo', 'esgotados', 'pagina'];
async function paginaLista(tipo, _parte, consulta) {
  const filtros = await api('filtros');
  const eFil = tipo === 'filamento';
  const rota = eFil ? 'filamentos' : 'impressoras';
  const estado = { tipo, pagina: 1 };
  for (const k of CHAVES_LISTA) if (consulta.get(k)) estado[k] = consulta.get(k).slice(0, 80);
  const alvo = h('section', { class: 'cab', 'aria-live': 'polite' }, h('div', { class: 'esqueletos' }, Array.from({ length: 6 }, () => h('div', { class: 'esqueleto' }))));
  let pedido = 0;

  // Os filtros ficam no endereço: dá para voltar, recarregar e mandar o link.
  function guardarNoEndereco() {
    const q = new URLSearchParams(Object.entries(estado).filter(([k, v]) => k !== 'tipo' && v !== '' && v != null && !(k === 'pagina' && Number(v) === 1)));
    history.replaceState(null, '', `#${rota}${q.size ? `?${q}` : ''}`);
  }
  async function buscar() {
    const meu = ++pedido;
    guardarNoEndereco();
    alvo.classList.add('carregando');
    try {
      const r = await api(`ofertas?${new URLSearchParams(Object.entries(estado).filter(([, v]) => v !== '' && v != null))}`);
      if (meu !== pedido) return; // chegou atrasado
      const mudar = (d) => () => { estado.pagina = Number(estado.pagina) + d; buscar(); scrollTo({ top: 0, behavior: 'smooth' }); };
      alvo.replaceChildren(
        h('p', { class: 'meta' }, plural(r.total, 'oferta', 'ofertas')),
        r.total ? h('ul', { class: 'ofertas' }, r.itens.map(cartao))
          : h('div', { class: 'vazio folha' }, h('p', {}, 'Nenhuma oferta com esses filtros.'), h('button', { type: 'button', onclick: limpar }, 'Limpar filtros')),
        r.paginas > 1 ? h('div', { class: 'paginas' },
          h('button', { disabled: r.pagina <= 1, onclick: mudar(-1) }, 'Anterior'),
          h('span', {}, `${r.pagina} de ${r.paginas}`),
          h('button', { disabled: r.pagina >= r.paginas, onclick: mudar(1) }, 'Próxima')) : '');
    } catch (e) {
      if (meu === pedido) alvo.replaceChildren(h('div', { class: 'vazio folha' }, h('p', {}, e.message), h('button', { type: 'button', onclick: buscar }, 'Tentar de novo')));
    } finally {
      if (meu === pedido) alvo.classList.remove('carregando');
    }
  }
  function limpar() { history.replaceState(null, '', `#${rota}`); rotaAtual = null; navegar(); }
  const definir = (k, v) => { estado[k] = v; estado.pagina = 1; buscar(); };
  const escolher = (rotulo, k, opcoes) => h('label', { class: 'campo' }, rotulo,
    h('select', { onchange: (e) => definir(k, e.target.value) }, opcoes.map(([v, t]) => h('option', { value: v, selected: (estado[k] ?? '') === v }, t))));
  const marcar = (rotulo, k) => h('label', { class: 'marcar' },
    h('input', { type: 'checkbox', checked: estado[k] === '1', onchange: (e) => definir(k, e.target.checked ? '1' : '') }), rotulo);
  let espera;
  const formulario = h('form', { class: 'filtros painel', role: 'search', onsubmit: (e) => { e.preventDefault(); clearTimeout(espera); definir('busca', e.target.busca.value); } },
    h('label', { class: 'campo largo' }, 'Buscar',
      h('input', { type: 'search', name: 'busca', value: estado.busca ?? '', placeholder: eFil ? 'preto silk' : 'A1 combo',
        oninput: (e) => { clearTimeout(espera); espera = setTimeout(() => definir('busca', e.target.value), 350); } })),
    eFil && escolher('Material', 'material', [['', 'Todos'], ...filtros.materiais.map((m) => [m, m])]),
    eFil && escolher('Linha', 'linha', [['', 'Todas'], ...filtros.linhas.map((l) => [l, l])]),
    !eFil && escolher('Multicor', 'combo', [['', 'Tanto faz'], ['0', 'Sem sistema multicor'], ['1', 'Com sistema multicor']]),
    escolher('Marca', 'marca', [['', 'Todas'], ...filtros.marcas[tipo].map((m) => [m, m])]),
    escolher('Onde', 'onde', [['', 'Todo lugar'], ['loja', 'Lojas brasileiras'], ['marketplace', 'AliExpress (aprovados)']]),
    escolher('Loja', 'loja', [['', 'Todas'], ...filtros.lojas.map((l) => [l._id, l.nome])]),
    h('label', { class: 'campo' }, eFil ? 'Até (R$/kg)' : 'Até (R$)',
      h('input', { type: 'number', min: 0, step: eFil ? 10 : 500, inputmode: 'numeric', value: estado.max ?? '', onchange: (e) => definir('max', e.target.value) })),
    escolher('Ordenar', 'ordem', [['preco', eFil ? 'Menor preço por kg' : 'Menor preço'], ['desconto', 'Maior desconto'], ['confianca', 'Mais confiáveis'], ['caro', 'Maior preço']]),
    marcar('Só promoções', 'promo'), marcar('Mostrar esgotados', 'esgotados'),
    h('button', { class: 'limpar', type: 'button', onclick: limpar }, 'Limpar'));

  return {
    tela: [
      h('section', { class: 'cab' }, h('h1', {}, eFil ? 'Filamentos' : 'Impressoras 3D'),
        h('p', { class: 'sub' }, eFil
          ? 'PLA, PETG, ABS, ASA e TPU, comparados pelo preço do quilo no Pix. Carretéis de 750 g a 5 kg (no TPU, a partir de 500 g). Compósitos, como fibra de carbono, ficam de fora.'
          : 'Preço no Pix. Clique num cartão para ver o histórico de preço e o mesmo modelo nas outras lojas.')),
      formulario, alvo],
    depois: buscar,
  };
}

// ---------- promoções ----------
async function paginaPromocoes() {
  const { itens } = await api('promocoes');
  const lista = h('ul', { class: 'ofertas' });
  let filtro = '';
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Mostrar' });
  const opcoes = [['', 'Tudo'], ['impressora', 'Impressoras'], ...MATERIAIS.map((m) => [m, m])]
    .filter(([v]) => !v || itens.some((o) => o.tipo === v || o.filamento?.material === v));
  function ver() {
    lista.replaceChildren(...itens.filter((o) => !filtro || o.tipo === filtro || o.filamento?.material === filtro).map(cartao));
    chips.replaceChildren(...opcoes.map(([v, t]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(filtro === v), onclick: () => { filtro = v; ver(); } },
      MATERIAIS.includes(v) && h('i', { estilo: { background: corMaterial(v) } }), t,
      h('span', { class: 'meta' }, String(itens.filter((o) => !v || o.tipo === v || o.filamento?.material === v).length)))));
  }
  ver();
  return { tela: [
    h('section', { class: 'cab' }, h('h1', {}, 'Promoções'),
      h('p', { class: 'sub' }, 'O desconto compara o preço no cartão com o preço riscado pela própria loja. O preço riscado dos marketplaces costuma ser inflado, então eles ficam de fora. O abatimento do Pix não entra na conta, para não chamar de promoção o que é só forma de pagamento.')),
    itens.length ? [chips, lista] : h('p', { class: 'vazio folha' }, 'Nenhuma loja está com preço riscado no momento.'),
  ] };
}

// ---------- lojas ----------
// Uma barrinha por coleta, na escala da própria loja: mostra se ela está perdendo ou ganhando produtos.
function barrasRodadas(rodadas) {
  const maior = Math.max(1, ...rodadas.map((r) => r.aproveitados));
  return h('div', { class: 'rodadas', role: 'img', 'aria-label': `Produtos aproveitados nas últimas ${rodadas.length} coletas: ${rodadas.map((r) => (r.ok ? r.aproveitados : 'falhou')).join(', ')}` },
    rodadas.map((r) => h('i', { class: r.ok ? '' : 'erro', title: `${dataHora(r.em)}: ${r.ok ? plural(r.aproveitados, 'produto', 'produtos') : 'falhou'}`,
      estilo: { height: `${Math.max(8, (r.aproveitados / maior) * 100)}%` } })));
}

async function paginaLojas() {
  const lojas = await api('lojas');
  const estado = (l) => {
    if (!l.ultima) return h('span', { class: 'estado parcial' }, 'Sem coleta');
    if (!l.ultima.ok) return h('span', { class: 'estado erro', title: l.ultima.erro }, 'Falhou');
    if (l.ultima.parcial) return h('span', { class: 'estado parcial', title: l.ultima.parcial }, 'Parcial');
    return h('span', { class: 'estado ok' }, 'Em dia');
  };
  const total = lojas.reduce((s, l) => s + l.aVenda, 0);
  return { tela: [
    h('section', { class: 'cab' }, h('h1', {}, 'Lojas'),
      h('p', { class: 'sub' }, `${plural(lojas.length, 'loja acompanhada', 'lojas acompanhadas')}, com ${FORMATOS.inteiro(total)} ofertas à venda agora. As barrinhas mostram quantos produtos cada coleta aproveitou; vermelho é coleta que falhou (os dados anteriores foram mantidos).`)),
    h('div', { class: 'lojas' }, lojas.map((l) => h('article', { class: 'loja-c folha' },
      h('header', {},
        h('div', {}, h('h3', {}, linkSeguro(l.site) ? h('a', { href: l.site, ...externo }, l.nome) : l.nome), h('span', { class: 'meta' }, l.perfil)),
        estado(l)),
      h('div', { class: 'numeros' },
        h('div', {}, h('b', {}, FORMATOS.inteiro(l.aVenda)), h('span', {}, 'à venda')),
        h('div', {}, h('b', {}, FORMATOS.inteiro(l.impressoras)), h('span', {}, 'impressoras')),
        h('div', {}, h('b', {}, FORMATOS.inteiro(l.filamentos)), h('span', {}, 'filamentos'))),
      l.materiais.length > 0 && h('div', { class: 'ficha' }, l.materiais.map((m) => h('span', { class: 'etiqueta mat' }, h('i', { estilo: { background: corMaterial(m) } }), m))),
      h('p', { class: 'meta' }, [
        l.kg != null && `Quilo básico: mediana ${reais(l.kg)}`,
        l.pix ? `Pix ${FORMATOS.porcento(l.pix)} mais barato` : null,
        l.promocoes ? plural(l.promocoes, 'promoção', 'promoções') : null,
        l.marcas ? plural(l.marcas, 'marca', 'marcas') : null,
      ].filter(Boolean).join(' · ')),
      l.rodadas.length > 0 && barrasRodadas(l.rodadas),
      l.ultima && h('p', { class: 'meta' }, `Última coleta ${haQuanto(l.ultima.em)}`,
        l.ultima.duracaoMs != null ? `, ${Math.round(l.ultima.duracaoMs / 1000)} s` : '',
        l.ultima.pedidos != null ? `, ${plural(l.ultima.pedidos, 'página', 'páginas')} (${mb(l.ultima.bytes)})` : '',
        l.ultima.erro ? `. Erro: ${l.ultima.erro}` : '', l.ultima.parcial ? `. Aviso: ${l.ultima.parcial}` : ''),
      h('div', { class: 'filtros' },
        l.filamentos > 0 && h('a', { class: 'botao', href: `#filamentos?loja=${encodeURIComponent(l._id)}` }, 'Filamentos'),
        l.impressoras > 0 && h('a', { class: 'botao', href: `#impressoras?loja=${encodeURIComponent(l._id)}` }, 'Impressoras'))))),
  ] };
}

// ---------- perguntas ----------
function graficoBarras(p) {
  const { rotulo, valor, serie, formato } = p.grafico;
  const max = Math.max(...p.linhas.map((l) => l[valor]), 0.01);
  const grupos = new Map();
  for (const l of p.linhas) {
    if (!grupos.has(l[rotulo])) grupos.set(l[rotulo], []);
    grupos.get(l[rotulo]).push(l);
  }
  const nome = (s) => (p.id === 'cores' ? s[0].toUpperCase() + s.slice(1) : s);
  const naSerie = serie ? MATERIAIS.filter((m) => p.linhas.some((l) => l[serie] === m)) : [];
  return h('figure', {},
    naSerie.length > 1 && h('div', { class: 'legenda' }, naSerie.map((m) => h('span', {}, h('i', { class: 'q', estilo: { background: corMaterial(m) } }), m))),
    h('div', { class: 'barras' }, [...grupos].map(([r, ls]) => h('div', { class: 'bl' }, h('span', { class: 'rot' }, nome(r)),
      h('div', { class: 'trilhos' }, ls.sort((a, b) => (serie ? MATERIAIS.indexOf(a[serie]) - MATERIAIS.indexOf(b[serie]) : 0)).map((l) => h('div', {
        class: 'trilho',
        onpointermove: (e) => mostrarDica(e.clientX, e.clientY, fmt(l[valor], formato), [nome(r), serie && l[serie]].filter(Boolean).join(', ')),
        onpointerleave: esconderDica,
      }, h('div', { class: 'b', estilo: { width: `calc((100% - 96px) * ${Math.max(0, l[valor] / max)})`, background: serie ? corMaterial(l[serie]) : null } }),
      h('span', {}, fmt(l[valor], formato)))))))));
}

function graficoFaixa(p) {
  const { rotulo, min, meio, max } = p.grafico;
  const teto = Math.max(...p.linhas.map((l) => l[max]));
  const pos = (v) => `${(v / teto) * 100}%`;
  const marca = (v, cor, t) => h('span', { title: t, estilo: { position: 'absolute', left: pos(v), top: '50%', width: '12px', height: '12px', borderRadius: '50%', background: cor, transform: 'translate(-50%,-50%)', boxShadow: '0 0 0 2px var(--folha)' } });
  return h('figure', {}, h('div', { class: 'barras' }, p.linhas.map((l) => h('div', { class: 'bl' }, h('span', { class: 'rot' }, l[rotulo]),
    h('div', {},
      h('div', { estilo: { position: 'relative', height: '24px', margin: '0 8px' },
        onpointermove: (e) => mostrarDica(e.clientX, e.clientY, `${reais(l[meio])}/kg`, `mediana do ${l[rotulo]}; de ${reais(l[min])} a ${reais(l[max])}`), onpointerleave: esconderDica },
      h('div', { estilo: { position: 'absolute', left: pos(l[min]), width: `${((l[max] - l[min]) / teto) * 100}%`, top: '11px', height: '2px', background: corMaterial(l[rotulo]) } }),
      marca(l[meio], corMaterial(l[rotulo]), 'mediana')),
      h('span', { class: 'meta' }, `de ${reais(l[min])} a ${reais(l[max])}, mediana ${reais(l[meio])}`))))));
}

function graficoSerieTempo(p) {
  const { x, valor, serie, formato } = p.grafico;
  const series = MATERIAIS.map((m) => ({ nome: m, cor: corMaterial(m),
    pontos: p.linhas.filter((l) => l[serie] === m).map((l) => ({ x: new Date(l[x]), y: l[valor] })) })).filter((s) => s.pontos.length);
  return h('figure', {}, legendaSeries(series), graficoLinhas(series, { formato, descricao: p.pergunta }));
}

function tabela(p) {
  return h('div', { class: 'rola' }, h('table', {},
    h('thead', {}, h('tr', {}, p.colunas.map(([, t, o]) => h('th', { class: o?.formato && 'num' }, t)))),
    h('tbody', {}, p.linhas.map((l) => h('tr', {}, p.colunas.map(([k, , o], i) => {
      const valor = fmt(l[k], o?.formato);
      return h('td', { class: o?.formato && 'num' }, i === 0 && linkSeguro(l.url) ? h('a', { href: l.url, ...externo }, valor) : valor);
    }))))));
}

// Mostra o pipeline como se escreve no mongosh: chaves sem aspas, aspas simples.
function comoMongo(v, nivel = 0) {
  const pad = '  '.repeat(nivel + 1), fim = '  '.repeat(nivel);
  if (typeof v === 'string') return `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (v === null || typeof v !== 'object') return String(v);
  const chave = (k) => (/^[$A-Za-z_][\w$]*$/.test(k) ? k : `'${k}'`);
  const partes = Array.isArray(v)
    ? v.map((x) => comoMongo(x, nivel + 1))
    : Object.entries(v).map(([k, x]) => `${chave(k)}: ${comoMongo(x, nivel + 1)}`);
  const [a, f] = Array.isArray(v) ? ['[', ']'] : ['{', '}'];
  if (!partes.length) return a + f;
  const curto = `${a} ${partes.join(', ')} ${f}`;
  if (curto.length + nivel * 2 < 86 && !curto.includes('\n') && nivel > 0) return curto;
  return `${a}\n${partes.map((x) => pad + x).join(',\n')}\n${fim}${f}`;
}

async function paginaPerguntas(alvoId) {
  const lista = await api('perguntas');
  const temas = [...new Set(lista.map((p) => p.tema))];
  const total = lista.reduce((s, p) => s + p.ms, 0);
  return {
    tela: [
      h('section', { class: 'cab' }, h('h1', {}, 'Perguntas ao banco'),
        h('p', { class: 'sub' }, `${lista.length} perguntas sobre o mercado de impressão 3D, respondidas por aggregation pipelines (${FORMATOS.inteiro(Math.round(total))} ms somando todas). Abra a consulta de cada uma para ver o que o MongoDB executou.`)),
      h('div', { class: 'duas' },
        h('aside', { class: 'indice' }, temas.map((t) => h('div', {}, h('strong', {}, t),
          h('ul', {}, lista.filter((p) => p.tema === t).map((p) => h('li', {}, h('a', { href: `#perguntas/${p.id}` }, p.pergunta))))))),
        h('div', { class: 'lista-p' }, lista.map((p) => {
          const codigo = `db.${p.colecao}.aggregate(${comoMongo(p.pipeline)})`;
          const soTabela = p.grafico.tipo === 'tabela';
          const copiar = h('button', { class: 'copiar', type: 'button', onclick: async (e) => {
            try { await navigator.clipboard.writeText(codigo); avisar('Consulta copiada. Cole no mongosh ou no Compass.', 'ok'); } catch { avisar('Não deu para copiar.', 'erro'); }
            e.target.blur();
          } }, 'Copiar consulta');
          const tem = p.linhas.length > 0;
          return h('article', { class: 'perg', id: p.id },
            h('span', { class: 'tema-p' }, p.tema),
            h('h2', {}, p.pergunta),
            p.erro ? h('p', { class: 'falha' }, p.erro)
              : tem ? p.resumo && h('p', { class: 'resposta' }, p.resumo) : h('p', { class: 'resposta' }, p.vazio ?? 'Ainda não há dados suficientes para responder.'),
            h('p', { class: 'sub' }, p.explica),
            tem && p.grafico.tipo === 'barras' && graficoBarras(p),
            tem && p.grafico.tipo === 'faixa' && graficoFaixa(p),
            tem && p.grafico.tipo === 'linhas' && graficoSerieTempo(p),
            tem && h('details', { open: soTabela }, h('summary', {}, `Tabela (${p.linhas.length} linhas)`), tabela(p)),
            h('details', {}, h('summary', {}, 'Consulta MongoDB'), h('pre', { tabindex: 0 }, codigo)),
            h('div', { class: 'meta' }, copiar, h('span', {}, 'Usa ', h('code', {}, p.operadores.join(', '))), h('span', {}, `respondida em ${FORMATOS.decimal(p.ms)} ms`)));
        })))],
    depois: () => alvoId && document.getElementById(alvoId)?.scrollIntoView(),
  };
}

// ---------- banco ----------
async function paginaBanco() {
  const b = await api('banco');
  const PAPEL = {
    lojas: 'De onde vêm as ofertas',
    modelos: 'Ficha técnica das impressoras (volume, velocidade)',
    ofertas: 'Preços de hoje. Impressora e filamento na mesma coleção, com campos diferentes',
    reprovados: 'Anúncios de marketplace barrados pela análise de confiança',
    historico: 'Time series: um ponto de preço por oferta a cada coleta',
    coletas: 'Registro de cada coleta: lojas, páginas lidas, bytes e erros',
  };
  const diario = h('div', { class: 'diario', hidden: true, 'aria-live': 'polite' });
  const aviso = h('p', { class: 'meta', role: 'status' });
  const botao = h('button', { class: 'cheio', type: 'button', onclick: async () => {
    botao.disabled = true;
    try {
      await api('coletar', { method: 'POST', headers: { 'X-Radar': '1' } });
      acompanhar();
    } catch (e) { avisar(e.message, 'erro'); botao.disabled = false; }
  } }, 'Coletar preços agora');

  // Acompanha a coleta em andamento, mesmo que tenha começado em outra aba ou no terminal.
  async function acompanhar() {
    botao.disabled = true;
    diario.hidden = false;
    while (diario.isConnected) {
      let s;
      try { s = await api('coleta'); } catch { await esperar(4000); continue; }
      diario.textContent = s.andamento.join('\n');
      diario.scrollTop = diario.scrollHeight;
      if (!s.emCurso) {
        botao.disabled = false;
        if (s.erro) { aviso.textContent = s.erro; avisar(s.erro, 'erro'); }
        else if (s.resultado) {
          const ok = s.resultado.lojas.filter((l) => l.ok);
          const falhas = s.resultado.lojas.filter((l) => !l.ok).map((l) => l.loja);
          aviso.textContent = `${FORMATOS.inteiro(ok.reduce((t, l) => t + (l.aproveitados ?? 0), 0))} ofertas atualizadas em ${ok.length} lojas, ${plural(s.resultado.pedidos, 'página lida', 'páginas lidas')} (${mb(s.resultado.bytes)}).${falhas.length ? ` Falharam: ${falhas.join(', ')} (os dados anteriores foram mantidos).` : ''}`;
          avisar('Preços atualizados.', 'ok');
          rodape(s.resultado.em);
        }
        return;
      }
      aviso.textContent = `Coletando desde ${new Date(s.desde).toLocaleTimeString('pt-BR')}. Algumas lojas pedem 10 s entre páginas, então leva alguns minutos.`;
      await esperar(2000);
    }
  }
  const exemplo = (titulo, texto, doc) => doc && h('div', { class: 'so-pre' }, h('h3', {}, titulo), h('p', { class: 'sub' }, texto), h('pre', { tabindex: 0 }, JSON.stringify(doc, null, 2)));
  const docs = b.colecoes.reduce((s, c) => s + c.documentos, 0);

  return { tela: [
    h('section', { class: 'cab' }, h('h1', {}, 'Por dentro do banco'),
      h('p', { class: 'sub' }, `MongoDB ${b.versao}, banco `, h('code', {}, b.banco), '. Para abrir no Compass: ', h('code', {}, b.uri)),
      h('div', { class: 'kpis' },
        h('div', { class: 'kpi' }, h('b', {}, FORMATOS.inteiro(docs)), h('span', {}, `documentos em ${b.colecoes.length} coleções`)),
        b.tamanho && h('div', { class: 'kpi' }, h('b', {}, mb(b.tamanho.dados)), h('span', {}, 'de dados (sem compressão)')),
        b.tamanho && h('div', { class: 'kpi' }, h('b', {}, mb(b.tamanho.armazenado + b.tamanho.indices)), h('span', {}, 'no disco, com índices')),
        h('div', { class: 'kpi' }, h('b', {}, FORMATOS.inteiro(b.colecoes.reduce((s, c) => s + c.indices.length, 0))), h('span', {}, 'índices')))),
    h('section', { class: 'cab' }, h('h2', {}, 'Coleta'),
      h('p', { class: 'sub' }, b.automatica
        ? `Enquanto o site está no ar, os preços são coletados sozinhos a cada ${plural(b.automatica, 'hora', 'horas')}. Cada coleta acrescenta pontos à time series de histórico.`
        : 'A coleta automática está desligada (COLETA_AUTOMATICA_HORAS=0). Use o botão ou npm run coletar.'),
      h('div', { class: 'filtros' }, botao, aviso), diario),
    h('section', { class: 'cab' }, h('h2', {}, 'Coleções'), h('div', { class: 'folha rola' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Coleção'), h('th', { class: 'num' }, 'Documentos'), h('th', {}, 'Para que serve'), h('th', {}, 'Índices'))),
      h('tbody', {}, b.colecoes.map((c) => h('tr', {}, h('td', {}, h('code', {}, c.nome)), h('td', { class: 'num' }, FORMATOS.inteiro(c.documentos)), h('td', {}, PAPEL[c.nome]),
        h('td', {}, c.indices.filter((i) => i.nome !== '_id_').map((i) => h('div', {}, h('code', {}, i.nome)))))))))),
    h('section', { class: 'cab' }, h('h2', {}, 'Por que MongoDB aqui'),
      h('p', { class: 'sub' }, 'Uma impressora tem modelo, voltagem e sistema multicor. Um filamento tem material, cor e peso. As duas coisas são ofertas com preço, loja e link. Em tabelas seriam várias junções; aqui cada oferta é um documento que leva só os campos que fazem sentido, e um validador (JSON Schema) garante os obrigatórios e os valores permitidos de cada subdocumento.')),
    h('section', { class: 'docs' },
      exemplo('Oferta de impressora', 'Referencia o modelo e a loja pelo _id.', b.exemplos.impressora),
      exemplo('Oferta de filamento', 'Mesma coleção, subdocumento diferente.', b.exemplos.filamento),
      exemplo('Modelo', 'Ficha técnica, cruzada com $lookup.', b.exemplos.modelo),
      exemplo('Ponto do histórico', 'Coleção time series, com índice secundário por oferta.', b.exemplos.ponto)),
    h('section', { class: 'cab' }, h('h2', {}, 'Últimas coletas'), h('div', { class: 'folha rola' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Quando'), h('th', { class: 'num' }, 'Lojas lidas'), h('th', { class: 'num' }, 'Ofertas'), h('th', { class: 'num' }, 'Páginas'), h('th', { class: 'num' }, 'Lido'), h('th', { class: 'num' }, 'Duração'))),
      h('tbody', {}, b.coletas.map((c) => h('tr', {}, h('td', {}, dataHora(c.em)), h('td', { class: 'num' }, `${c.lojas.filter((l) => l.ok).length} de ${c.lojas.length}`),
        h('td', { class: 'num' }, FORMATOS.inteiro(c.lojas.reduce((s, l) => s + (l.aproveitados ?? 0), 0))),
        h('td', { class: 'num' }, c.pedidos != null ? FORMATOS.inteiro(c.pedidos) : '—'), h('td', { class: 'num' }, c.bytes != null ? mb(c.bytes) : '—'),
        h('td', { class: 'num' }, `${Math.round(c.duracaoMs / 1000)} s`))))))),
  ], depois: async () => { try { if ((await api('coleta')).emCurso) acompanhar(); } catch { /* sem status: segue */ } } };
}

// ---------- confiança ----------
function tempoDe(dias) {
  if (dias == null) return null;
  if (dias < 60) return `${dias} dias`;
  return dias < 730 ? `${Math.round(dias / 30.44)} meses` : `${Math.floor(dias / 365)} anos`;
}
function descreverSinais(c) {
  const s = c.sinais;
  return [
    s.vendas != null && `${FORMATOS.inteiro(s.vendas)} vendas`,
    s.avaliacao != null && `${FORMATOS.decimal(s.avaliacao)} de 5 estrelas`,
    s.dias != null && `no site há ${tempoDe(s.dias)}`,
  ].filter(Boolean).join(', ');
}
function seloConfianca(o) {
  const c = o.confianca;
  return h('div', { class: 'selo' },
    h('span', { class: 'medidor', 'aria-hidden': 'true' }, h('i', { estilo: { width: `${c.nota}%` } })),
    h('b', {}, `Confiança ${c.nota}`),
    h('span', {}, descreverSinais(c)),
    o.envio && h('span', {}, o.envio === 'Brasil' ? 'Envio do Brasil' : 'Envio do exterior'));
}

async function paginaConfianca() {
  const d = await api('confianca');
  const { pesos, minimos, notaAlta, pisoDePreco } = d.regras;
  const cab = { 'Content-Type': 'application/json', 'X-Radar': '1' };
  const aviso = h('div', { class: 'toda', role: 'status' });
  const campo = (rotulo, name, props = {}) => h('label', { class: `campo${props.toda ? ' toda' : ''}` }, rotulo,
    h('input', { type: 'text', name, autocomplete: 'off', placeholder: props.exemplo, required: props.obrigatorio, inputmode: props.teclado, maxlength: props.max ?? 200 }));
  const enviar = h('button', { class: 'cheio' }, 'Analisar anúncio');
  const recarregar = async () => { try { listas.replaceChildren(...montarListas(await api('confianca'))); } catch (e) { avisar(e.message, 'erro'); } };
  const formulario = h('form', { class: 'formulario folha', onsubmit: async (e) => {
    e.preventDefault();
    enviar.disabled = true;
    try {
      const r = await api('anuncios', { method: 'POST', headers: cab, body: JSON.stringify(Object.fromEntries(new FormData(formulario))) });
      const c = r.confianca;
      aviso.replaceChildren(h('p', { class: `veredito ${c.aprovado ? 'sim' : 'nao'}` },
        h('b', {}, c.aprovado ? `Aprovado com nota ${c.nota}. ` : `Reprovado com nota ${c.nota}. `),
        c.aprovado ? 'Já aparece nas listas do site.' : `Motivo: ${c.motivos.join('; ').toLowerCase()}. Não vai aparecer nas listas.`));
      formulario.reset();
      await recarregar();
    } catch (erro) { aviso.replaceChildren(h('p', { class: 'veredito nao' }, erro.message)); }
    enviar.disabled = false;
  } },
  campo('Link do anúncio', 'link', { toda: true, obrigatorio: true, exemplo: 'https://pt.aliexpress.com/item/...', max: 600 }),
  campo('Título completo', 'nome', { toda: true, obrigatorio: true, exemplo: 'Filamento PLA Preto 1kg 1,75mm' }),
  campo('Preço', 'preco', { obrigatorio: true, exemplo: '89,90', teclado: 'decimal' }),
  campo('Vendas', 'vendas', { exemplo: '1,2 mil' }),
  campo('Estrelas (0 a 5)', 'avaliacao', { exemplo: '4,8', teclado: 'decimal' }),
  campo('Meses no site', 'meses', { exemplo: '18', teclado: 'decimal' }),
  enviar, aviso);

  const tabelaAnuncios = (itens, excluir) => h('div', { class: 'folha rola' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', {}, 'Anúncio'), h('th', {}, 'Onde'), h('th', { class: 'num' }, 'Preço'), h('th', { class: 'num' }, 'Nota'), h('th', {}, 'Por quê'), excluir && h('th', {}, ''))),
    h('tbody', {}, itens.map((o) => h('tr', {},
      h('td', {}, h('a', { href: linkSeguro(o.url), ...externo, rel: 'noopener noreferrer nofollow' }, o.nome.slice(0, 90))),
      h('td', {}, o.loja), h('td', { class: 'num' }, reais(o.pix)), h('td', { class: 'num' }, o.confianca.nota),
      h('td', {}, o.confianca.motivos.join('; ') || descreverSinais(o.confianca)),
      excluir && h('td', {}, h('button', { class: 'copiar', type: 'button', onclick: async () => {
        if (!confirm(`Excluir o anúncio "${o.nome.slice(0, 60)}"?`)) return;
        try { await api(`anuncios/${encodeURIComponent(o._id)}`, { method: 'DELETE', headers: cab }); avisar('Anúncio excluído.', 'ok'); } catch (e) { avisar(e.message, 'erro'); }
        await recarregar();
      } }, 'Excluir')))))));

  function montarListas(x) {
    const manuais = x.manuais, robo = x.reprovados;
    return [
      ...(manuais.length ? [h('h2', {}, 'Anúncios que você cadastrou'), tabelaAnuncios(manuais, true)] : []),
      h('h2', {}, 'Barrados pela análise'),
      h('p', { class: 'sub' }, 'Ficam guardados na coleção reprovados e não entram em nenhuma lista, gráfico ou média.'),
      robo.length ? tabelaAnuncios(robo, false) : h('p', { class: 'vazio folha' }, 'Nenhum anúncio barrado. Rode uma coleta na página Banco.'),
    ];
  }
  const listas = h('section', { class: 'cab' }, montarListas(d));

  const situacao = (l) => (l.erro ? `A última coleta falhou: ${l.erro}` : 'Coleta automática');
  return { tela: [
    h('section', { class: 'cab' }, h('h1', {}, 'Confiança dos anúncios'),
      h('p', { class: 'sub' }, 'Em marketplace qualquer um vende. Por isso cada anúncio do AliExpress recebe uma nota de 0 a 100, e só os aprovados aparecem no site.')),
    h('section', { class: 'cab' }, h('h2', {}, 'Como a nota é calculada'), h('div', { class: 'folha rola' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Sinal'), h('th', { class: 'num' }, 'Vale até'), h('th', {}, 'Nota cheia com'), h('th', {}, 'Reprova se'))),
      h('tbody', {},
        [['Vendas', pesos.vendas, `${FORMATOS.inteiro(d.regras.vendasParaNotaCheia)} vendas ou mais`, `tiver menos de ${minimos.vendas}`],
          ['Avaliações', pesos.avaliacao, '4,8 estrelas ou mais', `tiver menos de ${FORMATOS.decimal(minimos.avaliacao)} estrelas ou nenhuma`],
          ['Tempo no site', pesos.tempo, '1 ano ou mais', `tiver menos de ${minimos.dias} dias`],
          ['Preço', '', '', `custar menos de ${FORMATOS.porcento(pisoDePreco * 100)} da mediana das lojas brasileiras`],
          ['Pré-venda', '', '', 'o título disser que é pré-venda'],
        ].map((l) => h('tr', {}, l.map((c, i) => h('td', { class: i === 1 && 'num' }, c))))))),
      h('p', { class: 'sub' }, `Com ${minimos.nota} pontos o anúncio entra; a partir de ${notaAlta} a confiança é alta. Se o marketplace não informa o tempo, a nota é calculada com os outros sinais. A nota ajuda a filtrar, mas não garante a compra.`)),
    h('section', { class: 'cab' }, h('h2', {}, 'Resultado'), h('div', { class: 'folha rola' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', {}, 'Marketplace'), h('th', { class: 'num' }, 'Confiança alta'), h('th', { class: 'num' }, 'Confiança boa'), h('th', { class: 'num' }, 'Barrados'), h('th', {}, 'Situação'))),
      h('tbody', {}, d.lojas.map((l) => h('tr', {}, h('td', {}, l.nome), h('td', { class: 'num' }, l.contagem.alta), h('td', { class: 'num' }, l.contagem.boa), h('td', { class: 'num' }, l.contagem.reprovados), h('td', {}, situacao(l)))))))),
    h('section', { class: 'cab' }, h('h2', {}, 'Analisar um anúncio'),
      h('p', { class: 'sub' }, 'Achou uma oferta no AliExpress? Cole o link e copie os números da página. O anúncio passa pelas mesmas regras.'), formulario),
    listas,
  ] };
}

// ---------- navegação ----------
// Endereço: #rota/parte?filtros (ex.: #perguntas/materiais, #filamentos?material=PLA)
const ROTAS = {
  inicio: paginaInicio,
  impressoras: (parte, q) => paginaLista('impressora', parte, q),
  filamentos: (parte, q) => paginaLista('filamento', parte, q),
  promocoes: paginaPromocoes,
  lojas: paginaLojas,
  perguntas: (parte) => paginaPerguntas(parte),
  confianca: paginaConfianca,
  banco: paginaBanco,
};
const TITULOS = { inicio: 'Radar 3D: preços de impressoras e filamentos', impressoras: 'Impressoras 3D', filamentos: 'Filamentos', promocoes: 'Promoções', lojas: 'Lojas', perguntas: 'Perguntas ao banco', confianca: 'Confiança dos anúncios', banco: 'Por dentro do banco' };
const rodape = (em) => { document.getElementById('rodape-coleta').textContent = em ? `Preços coletados em ${dataHora(em)}.` : ''; };

let vez = 0;
let rotaAtual = null;
async function navegar() {
  const [caminho, busca = ''] = location.hash.slice(1).split('?');
  const [bruta, parte] = caminho.split('/');
  if (bruta === 'conteudo') { principal.focus(); return; }
  esconderDica();
  // #oferta/<id>: link direto para um produto. Abre o detalhe por cima da página atual (ou do início).
  if (bruta === 'oferta' && parte) {
    abrirDetalhe(decodeURIComponent(parte));
    if (rotaAtual) return;
  } else if (detalhe.open) detalhe.close();
  const rota = ROTAS[bruta] ? bruta : 'inicio';
  if (rota === rotaAtual && parte) { document.getElementById(parte)?.scrollIntoView({ behavior: 'smooth' }); return; }
  const minha = ++vez;
  rotaAtual = rota;
  document.title = rota === 'inicio' ? TITULOS.inicio : `${TITULOS[rota]} · Radar 3D`;
  document.querySelectorAll('nav a').forEach((a) => {
    if (a.hash === `#${rota}`) { a.setAttribute('aria-current', 'page'); a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else a.removeAttribute('aria-current');
  });
  principal.classList.add('carregando');
  try {
    const { tela, depois } = await ROTAS[rota](parte, new URLSearchParams(busca));
    if (minha !== vez) return;
    principal.replaceChildren(...[tela].flat(Infinity).filter(Boolean));
    scrollTo(0, 0);
    depois?.();
  } catch (e) {
    if (minha !== vez) return;
    rotaAtual = null;
    principal.replaceChildren(h('div', { class: 'vazio folha' }, h('p', {}, `${e.message} Confira se o servidor está rodando (npm start).`),
      h('button', { type: 'button', onclick: navegar }, 'Tentar de novo')));
  } finally {
    if (minha === vez) principal.classList.remove('carregando');
  }
}
addEventListener('hashchange', navegar);
navegar();
api('painel').then((p) => rodape(p.coleta?.em)).catch(() => {});
