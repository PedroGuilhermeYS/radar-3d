// npm start — API + site em http://localhost:3000
import { fileURLToPath } from 'node:url';
import compression from 'compression';
import express from 'express';

const raiz = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

const { conectar, desconectar, uriParaCompass } = await import('./banco.js');
const { semear } = await import('./semear.js');
const { coletar, emAndamento, ColetaEmAndamento } = await import('./coletor/coletar.js');
const { PERGUNTAS, responder } = await import('./perguntas.js');
const { REGRAS } = await import('./coletor/confianca.js');
const { IDS_MARKETPLACES, MARKETPLACES } = await import('./coletor/marketplaces.js');
const { MATERIAIS } = await import('./coletor/normalizar.js');
const { ErroDeFormulario, cadastrar } = await import('./anuncios.js');

const PORTA = Number(process.env.PORT) || 3000;
const POR_PAGINA = 24;
// Coleta automática enquanto o site está no ar. 0 desliga.
const HORAS_ENTRE_COLETAS = Number(process.env.COLETA_AUTOMATICA_HORAS ?? 6);
const INTERVALO_MANUAL = 5 * 60000;

const db = await conectar();
await semear(db);

const app = express();
app.disable('x-powered-by');
app.use(compression());
// Cabeçalhos de segurança: só scripts do próprio site, imagens das lojas, nada de ser embutido em outro site.
app.use((_req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  next();
});
app.use(express.json({ limit: '20kb' }));
app.use(express.static(raiz('public'), { maxAge: '5m' }));
app.use('/fontes', express.static(raiz('node_modules/@fontsource-variable/archivo/files'), { maxAge: '30d', immutable: true }));

const COM_LOJA = [
  { $lookup: { from: 'lojas', localField: 'lojaId', foreignField: '_id', as: 'loja' } },
  { $set: { loja: { $first: '$loja' } } },
];
const LIMITE = { maxTimeMS: 15000 };

// Só aceita texto simples na query string (evita injeção de operadores como ?loja[$ne]=x).
const texto = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const numero = (v) => { const n = Number(texto(v)); return texto(v) && Number.isFinite(n) && n >= 0 ? n : null; };

// ---------- cache ----------
// As consultas pesadas (perguntas, painel, lojas) só mudam depois de uma coleta ou de um cadastro.
// Cada resposta fica guardada por até 2 minutos e é descartada na hora quando os dados mudam.
const cache = new Map();
let geracao = 0;
const dadosMudaram = () => { geracao++; cache.clear(); };
async function guardado(chave, calcular, ms = 120000) {
  const item = cache.get(chave);
  if (item && item.geracao === geracao && Date.now() - item.em < ms) return item.valor;
  const minha = geracao;
  const promessa = calcular();
  cache.set(chave, { geracao: minha, em: Date.now(), valor: promessa });
  try { return await promessa; } catch (e) { cache.delete(chave); throw e; }
}

// ---------- limite de pedidos ----------
// Para as ações que gravam: até `max` pedidos por minuto por endereço.
function limitar(max) {
  const contas = new Map();
  return (req, res, next) => {
    const agora = Date.now();
    const c = contas.get(req.ip);
    if (!c || agora - c.desde > 60000) contas.set(req.ip, { desde: agora, n: 1 });
    else if (++c.n > max) return res.status(429).json({ erro: 'Muitos pedidos seguidos. Espere um minuto.' });
    if (contas.size > 5000) contas.clear();
    next();
  };
}

// Cabeçalho próprio: impede que outro site dispare estas ações pelo navegador.
const soDoSite = (req, res, next) => (req.get('X-Radar') === '1' ? next() : res.status(403).json({ erro: 'Pedido inválido.' }));

// ---------- rotas ----------
app.get('/api/saude', async (_req, res) => {
  const inicio = performance.now();
  try {
    await db.command({ ping: 1 });
    res.json({ ok: true, mongo: 'ok', pingMs: Math.round((performance.now() - inicio) * 10) / 10, noArDesde: noAr, coleta: estadoColeta() });
  } catch (e) {
    res.status(503).json({ ok: false, mongo: e.message });
  }
});

app.get('/api/painel', async (_req, res) => {
  res.json(await guardado('painel', async () => {
    const ofertas = db.collection('ofertas');
    const [[numeros], carreteis, coleta, pontos, coletas] = await Promise.all([
      ofertas.aggregate([
        { $match: { disponivel: true } },
        { $facet: {
          totais: [{ $group: { _id: '$tipo', n: { $sum: 1 } } }],
          lojas: [{ $group: { _id: '$lojaId' } }, { $count: 'n' }],
          promocoes: [{ $match: { 'desconto.percentual': { $gte: 5 } } }, { $count: 'n' }],
          marcas: [{ $match: { marca: { $ne: null } } }, { $group: { _id: '$marca' } }, { $count: 'n' }],
          menorImpressora: [{ $match: { tipo: 'impressora', 'impressora.modeloId': { $ne: null } } }, { $sort: { 'preco.pix': 1 } }, { $limit: 1 }, ...COM_LOJA],
          materiais: [{ $match: { tipo: 'filamento' } }, { $sort: { 'filamento.precoKg': 1 } },
            { $group: { _id: '$filamento.material', n: { $sum: 1 }, menor: { $first: '$$ROOT' },
              mediana: { $median: { input: '$filamento.precoKg', method: 'approximate' } } } }],
        } },
      ], LIMITE).toArray(),
      // Um ponto por carretel à venda: é o gráfico da abertura.
      ofertas.aggregate([
        { $match: { tipo: 'filamento', disponivel: true } },
        ...COM_LOJA,
        { $project: { _id: 1, nome: 1, url: 1, nota: '$confianca.nota', loja: '$loja.nome', material: '$filamento.material', kg: '$filamento.precoKg' } },
        { $sort: { kg: 1 } },
      ], LIMITE).toArray(),
      db.collection('coletas').findOne({}, { sort: { em: -1 }, projection: { em: 1 } }),
      db.collection('historico').estimatedDocumentCount(),
      db.collection('coletas').countDocuments(),
    ]);
    const ordem = (m) => MATERIAIS.indexOf(m._id);
    const materiais = numeros.materiais.sort((a, b) => ordem(a) - ordem(b)).map((m) => ({
      material: m._id, n: m.n, mediana: Math.round(m.mediana * 100) / 100,
      menor: { _id: m.menor._id, nome: m.menor.nome, url: m.menor.url, precoKg: m.menor.filamento.precoKg, lojaId: m.menor.lojaId } }));
    const nomes = Object.fromEntries((await db.collection('lojas').find({}, { projection: { nome: 1 } }).toArray()).map((l) => [l._id, l.nome]));
    for (const m of materiais) m.menor.loja = nomes[m.menor.lojaId];
    return { ...numeros, materiais, materiaisConhecidos: MATERIAIS, carreteis, coleta, pontos, coletas };
  }));
});

app.get('/api/filtros', async (_req, res) => {
  res.json(await guardado('filtros', async () => {
    const ofertas = db.collection('ofertas');
    const [lojas, marcasI, marcasF, linhas] = await Promise.all([
      db.collection('lojas').find().sort({ nome: 1 }).toArray(),
      ofertas.distinct('marca', { tipo: 'impressora', marca: { $ne: null } }),
      ofertas.distinct('marca', { tipo: 'filamento', marca: { $ne: null } }),
      ofertas.distinct('filamento.linha', { tipo: 'filamento' }),
    ]);
    return { lojas, marcas: { impressora: marcasI, filamento: marcasF }, linhas, materiais: MATERIAIS };
  }));
});

app.get('/api/ofertas', async (req, res) => {
  const q = req.query;
  const tipo = texto(q.tipo) === 'filamento' ? 'filamento' : 'impressora';
  const filtro = { tipo };
  if (texto(q.esgotados) !== '1') filtro.disponivel = true;
  if (texto(q.loja)) filtro.lojaId = texto(q.loja);
  if (texto(q.onde) === 'marketplace') filtro.confianca = { $exists: true };
  if (texto(q.onde) === 'loja') filtro.confianca = { $exists: false };
  if (texto(q.marca)) filtro.marca = texto(q.marca);
  if (texto(q.promo) === '1') filtro['desconto.percentual'] = { $gte: 5 };
  const campoPreco = tipo === 'filamento' ? 'filamento.precoKg' : 'preco.pix';
  const max = numero(q.max);
  if (max !== null) filtro[campoPreco] = { $lte: max };
  if (tipo === 'filamento') {
    if (MATERIAIS.includes(texto(q.material))) filtro['filamento.material'] = texto(q.material);
    if (texto(q.linha)) filtro['filamento.linha'] = texto(q.linha);
  } else if (['0', '1'].includes(texto(q.combo))) {
    filtro['impressora.combo'] = texto(q.combo) === '1';
  }
  // Índice de texto em português: ignora acento. Aspas em cada palavra = todas precisam aparecer.
  const palavras = texto(q.busca).replace(/[^\p{L}\p{N}.,+-]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 6);
  if (palavras.length) filtro.$text = { $search: palavras.map((p) => `"${p}"`).join(' ') };

  const ordens = { preco: { [campoPreco]: 1, _id: 1 }, caro: { [campoPreco]: -1, _id: 1 }, confianca: { 'confianca.nota': -1, [campoPreco]: 1, _id: 1 }, desconto: { 'desconto.percentual': -1, [campoPreco]: 1, _id: 1 } };
  const pagina = Math.min(500, Math.max(1, Math.floor(numero(q.pagina) ?? 1)));
  const [r] = await db.collection('ofertas').aggregate([
    { $match: filtro },
    { $facet: {
      total: [{ $count: 'n' }],
      itens: [{ $sort: ordens[texto(q.ordem)] ?? ordens.preco }, { $skip: (pagina - 1) * POR_PAGINA }, { $limit: POR_PAGINA }, ...COM_LOJA],
    } },
  ], LIMITE).toArray();
  const total = r.total[0]?.n ?? 0;
  res.json({ total, pagina, paginas: Math.ceil(total / POR_PAGINA), itens: r.itens });
});

// Detalhe de uma oferta: histórico de preço (time series) e a mesma coisa em outras lojas.
app.get('/api/ofertas/:id', async (req, res) => {
  const id = texto(req.params.id, 160);
  const [o] = await db.collection('ofertas').aggregate([{ $match: { _id: id } }, ...COM_LOJA], LIMITE).toArray();
  if (!o) return res.status(404).json({ erro: 'Oferta não encontrada. Ela pode ter saído do banco.' });
  const parecidas = o.tipo === 'impressora'
    ? (o.impressora.modeloId ? { tipo: 'impressora', 'impressora.modeloId': o.impressora.modeloId, 'impressora.combo': o.impressora.combo } : null)
    : { tipo: 'filamento', 'filamento.material': o.filamento.material, 'filamento.linha': o.filamento.linha, ...(o.filamento.cor && { 'filamento.cor': o.filamento.cor }) };
  const campo = o.tipo === 'filamento' ? 'filamento.precoKg' : 'preco.pix';
  const [historico, outras, modelo] = await Promise.all([
    db.collection('historico').find({ 'oferta.id': id }, { projection: { _id: 0, em: 1, pix: 1, disponivel: 1 }, sort: { em: 1 } }).limit(1000).toArray(),
    parecidas ? db.collection('ofertas').aggregate([
      { $match: { ...parecidas, disponivel: true, _id: { $ne: id } } },
      { $sort: { [campo]: 1 } }, { $limit: 8 }, ...COM_LOJA,
      { $project: { nome: 1, url: 1, preco: 1, filamento: 1, loja: '$loja.nome', confianca: '$confianca.nota' } },
    ], LIMITE).toArray() : [],
    o.impressora?.modeloId ? db.collection('modelos').findOne({ _id: o.impressora.modeloId }) : null,
  ]);
  res.json({ oferta: o, historico, outras, modelo });
});

// Promoções: junta as cores do mesmo filamento numa linha só.
app.get('/api/promocoes', async (_req, res) => {
  res.json(await guardado('promocoes', async () => ({ itens: await db.collection('ofertas').aggregate([
    { $match: { disponivel: true, 'desconto.percentual': { $gte: 5 } } },
    { $sort: { 'preco.pix': 1 } },
    { $group: {
      _id: { $cond: [{ $eq: ['$tipo', 'filamento'] },
        { loja: '$lojaId', marca: '$marca', material: '$filamento.material', linha: '$filamento.linha', pix: '$preco.pix', de: '$preco.de' },
        '$_id'] },
      doc: { $first: '$$ROOT' }, variacoes: { $sum: 1 }, cores: { $addToSet: '$filamento.cor' } } },
    { $replaceRoot: { newRoot: { $mergeObjects: ['$doc', { variacoes: '$variacoes', cores: '$cores' }] } } },
    ...COM_LOJA,
    { $sort: { 'desconto.percentual': -1, 'preco.pix': 1 } },
    { $limit: 160 },
  ], LIMITE).toArray() })));
});

app.get('/api/perguntas', async (_req, res) => {
  res.json(await guardado('perguntas', () => Promise.all(PERGUNTAS.map((p) => responder(db, p)))));
});

// Lojas: o que cada uma tem à venda e como foram as últimas coletas nela.
app.get('/api/lojas', async (_req, res) => {
  res.json(await guardado('lojas', async () => {
    const [lojas, numeros, coletas] = await Promise.all([
      db.collection('lojas').find().toArray(),
      db.collection('ofertas').aggregate([
        { $match: { origem: { $ne: 'manual' } } },
        { $group: { _id: '$lojaId', vistas: { $sum: 1 },
          aVenda: { $sum: { $cond: ['$disponivel', 1, 0] } },
          impressoras: { $sum: { $cond: [{ $and: ['$disponivel', { $eq: ['$tipo', 'impressora'] }] }, 1, 0] } },
          filamentos: { $sum: { $cond: [{ $and: ['$disponivel', { $eq: ['$tipo', 'filamento'] }] }, 1, 0] } },
          promocoes: { $sum: { $cond: [{ $and: ['$disponivel', { $gte: ['$desconto.percentual', 5] }] }, 1, 0] } },
          pix: { $avg: { $cond: ['$disponivel', '$desconto.pixPercentual', '$$REMOVE'] } },
          kg: { $median: { input: { $cond: [{ $and: ['$disponivel', { $in: ['$filamento.linha', ['Básico', 'High Speed']] }] }, '$filamento.precoKg', null] }, method: 'approximate' } },
          materiais: { $addToSet: '$filamento.material' }, marcas: { $addToSet: '$marca' } } },
      ], LIMITE).toArray(),
      db.collection('coletas').find({}, { projection: { em: 1, lojas: 1 } }).sort({ em: -1 }).limit(12).toArray(),
    ]);
    return lojas.map((l) => {
      const n = numeros.find((x) => x._id === l._id) ?? {};
      const rodadas = coletas.map((c) => ({ em: c.em, ...(c.lojas.find((x) => x.loja === l._id) ?? { ausente: true }) })).filter((r) => !r.ausente);
      const ultima = rodadas[0];
      return { ...l, vistas: n.vistas ?? 0, aVenda: n.aVenda ?? 0, impressoras: n.impressoras ?? 0, filamentos: n.filamentos ?? 0, promocoes: n.promocoes ?? 0,
        pix: n.pix == null ? null : Math.round(n.pix * 10) / 10, kg: n.kg == null ? null : Math.round(n.kg * 100) / 100,
        materiais: MATERIAIS.filter((m) => n.materiais?.includes(m)), marcas: (n.marcas ?? []).filter(Boolean).length,
        marketplace: IDS_MARKETPLACES.includes(l._id),
        ultima: ultima && { em: ultima.em, ok: ultima.ok, erro: ultima.erro ?? null, parcial: ultima.parcial ?? null, duracaoMs: ultima.duracaoMs ?? null, pedidos: ultima.pedidos ?? null, bytes: ultima.bytes ?? null },
        rodadas: rodadas.map((r) => ({ em: r.em, ok: r.ok, aproveitados: r.aproveitados ?? 0 })).reverse() };
    }).sort((a, b) => b.aVenda - a.aVenda);
  }));
});

app.get('/api/banco', async (_req, res) => {
  const nomes = ['lojas', 'modelos', 'ofertas', 'reprovados', 'historico', 'coletas'];
  const colecoes = await Promise.all(nomes.map(async (nome) => ({
    nome, documentos: await db.collection(nome).countDocuments({}, LIMITE),
    indices: (await db.collection(nome).indexes()).map((i) => ({ nome: i.name, chave: i.key })),
  })));
  const [impressora, filamento, modelo, ponto, info, estat] = await Promise.all([
    db.collection('ofertas').findOne({ tipo: 'impressora', disponivel: true, 'desconto.percentual': { $gt: 0 } }),
    db.collection('ofertas').findOne({ tipo: 'filamento', disponivel: true, 'desconto.percentual': { $gt: 0 } }),
    db.collection('modelos').findOne({ _id: 'bambu-a1' }),
    db.collection('historico').findOne({}, { projection: { _id: 0 }, sort: { em: -1 } }),
    db.admin().command({ buildInfo: 1 }),
    db.command({ dbStats: 1 }).catch(() => null),
  ]);
  const coletas = await db.collection('coletas').find().sort({ em: -1 }).limit(12).toArray();
  res.json({ versao: info.version, uri: uriParaCompass(), banco: db.databaseName, colecoes, exemplos: { impressora, filamento, modelo, ponto }, coletas,
    tamanho: estat && { dados: estat.dataSize, armazenado: estat.storageSize, indices: estat.indexSize },
    automatica: HORAS_ENTRE_COLETAS > 0 ? HORAS_ENTRE_COLETAS : null });
});

app.get('/api/confianca', async (_req, res) => {
  const [resumo] = await db.collection('ofertas').aggregate([
    { $match: { lojaId: { $in: IDS_MARKETPLACES }, disponivel: true } },
    { $project: { lojaId: 1, nota: '$confianca.nota', situacao: '$confianca.nivel' } },
    { $unionWith: { coll: 'reprovados', pipeline: [{ $project: { lojaId: 1, nota: '$confianca.nota', situacao: 'reprovado' } }] } },
    { $facet: {
      porLoja: [{ $group: { _id: '$lojaId',
        alta: { $sum: { $cond: [{ $eq: ['$situacao', 'alta'] }, 1, 0] } },
        boa: { $sum: { $cond: [{ $eq: ['$situacao', 'boa'] }, 1, 0] } },
        reprovados: { $sum: { $cond: [{ $eq: ['$situacao', 'reprovado'] }, 1, 0] } } } }],
    } },
  ], LIMITE).toArray();
  const lojas = await db.collection('lojas').find({ _id: { $in: IDS_MARKETPLACES } }).toArray();
  const reprovados = await db.collection('reprovados').aggregate([
    { $match: { origem: { $ne: 'manual' } } }, { $sort: { 'confianca.nota': -1, _id: 1 } }, { $limit: 60 }, ...COM_LOJA,
    { $project: { nome: 1, url: 1, loja: '$loja.nome', pix: '$preco.pix', confianca: 1 } },
  ], LIMITE).toArray();
  const manuais = await db.collection('ofertas').aggregate([
    { $match: { origem: 'manual' } },
    { $unionWith: { coll: 'reprovados', pipeline: [{ $match: { origem: 'manual' } }] } },
    { $sort: { coletadoEm: -1 } }, { $limit: 100 }, ...COM_LOJA,
    { $project: { nome: 1, url: 1, loja: '$loja.nome', pix: '$preco.pix', confianca: 1 } },
  ], LIMITE).toArray();
  const ultima = await db.collection('coletas').findOne({}, { sort: { em: -1 } });
  res.json({ regras: REGRAS, reprovados, manuais, lojas: MARKETPLACES.map((m) => ({
    _id: m.loja, nome: lojas.find((l) => l._id === m.loja)?.nome ?? m.loja,
    erro: ultima?.lojas.find((l) => l.loja === m.loja && !l.ok)?.erro ?? null,
    contagem: resumo.porLoja.find((l) => l._id === m.loja) ?? { alta: 0, boa: 0, reprovados: 0 } })) });
});

app.post('/api/anuncios', soDoSite, limitar(20), async (req, res) => {
  try {
    const r = await cadastrar(db, req.body);
    dadosMudaram();
    res.json(r);
  } catch (e) {
    if (!(e instanceof ErroDeFormulario)) throw e;
    res.status(400).json({ erro: e.message });
  }
});

app.delete('/api/anuncios/:id', soDoSite, limitar(30), async (req, res) => {
  const filtro = { _id: texto(req.params.id, 160), origem: 'manual' }; // só o que foi cadastrado à mão
  const [a, b] = await Promise.all([db.collection('ofertas').deleteOne(filtro), db.collection('reprovados').deleteOne(filtro)]);
  if (a.deletedCount + b.deletedCount) dadosMudaram();
  res.status(a.deletedCount + b.deletedCount ? 200 : 404).json({ ok: true });
});

// ---------- coleta ----------
// A coleta leva alguns minutos (algumas lojas pedem 10 s entre páginas), então roda em segundo plano:
// o pedido só dispara, e o site acompanha por /api/coleta.
const coleta = { emCurso: null, desde: null, linhas: [], ultimaFim: 0, ultimoResultado: null, ultimoErro: null, proxima: null };

function estadoColeta() {
  return { emCurso: Boolean(coleta.emCurso), desde: coleta.desde, andamento: coleta.linhas.slice(-40),
    resultado: coleta.ultimoResultado, erro: coleta.ultimoErro, proxima: coleta.proxima, automatica: HORAS_ENTRE_COLETAS > 0 ? HORAS_ENTRE_COLETAS : null };
}

function iniciarColeta(motivo) {
  if (coleta.emCurso) return coleta.emCurso;
  coleta.desde = new Date();
  coleta.linhas = [`Coleta iniciada (${motivo}).`];
  coleta.ultimoErro = null;
  console.log(`Coleta iniciada (${motivo}).`);
  coleta.emCurso = coletar(db, (linha) => { coleta.linhas.push(linha.trim()); console.log(linha); })
    .then((r) => {
      coleta.ultimoResultado = { em: r.em, duracaoMs: r.duracaoMs, pedidos: r.pedidos, bytes: r.bytes,
        lojas: r.lojas.map(({ loja, ok, aproveitados, erro }) => ({ loja, ok, aproveitados, erro })) };
      coleta.linhas.push(`Pronto em ${Math.round(r.duracaoMs / 1000)} s.`);
      dadosMudaram();
      return r;
    })
    .catch((e) => {
      coleta.ultimoErro = e instanceof ColetaEmAndamento ? e.message : `A coleta falhou: ${e.message}`;
      coleta.linhas.push(coleta.ultimoErro);
      if (!(e instanceof ColetaEmAndamento)) console.error(e);
    })
    .finally(() => { coleta.emCurso = null; coleta.ultimaFim = Date.now(); });
  return coleta.emCurso;
}

app.get('/api/coleta', async (_req, res) => {
  const outra = !coleta.emCurso && await emAndamento(db); // coleta rodando no terminal (npm run coletar)
  res.json({ ...estadoColeta(), ...(outra && { emCurso: true, desde: outra.desde, andamento: ['Uma coleta iniciada pelo terminal está em andamento.'] }) });
});

app.post('/api/coletar', soDoSite, limitar(6), async (_req, res) => {
  if (!coleta.emCurso) {
    const falta = INTERVALO_MANUAL - (Date.now() - coleta.ultimaFim);
    if (coleta.ultimaFim && falta > 0) return res.status(429).json({ erro: `Os preços acabaram de ser atualizados. Tente de novo em ${Math.ceil(falta / 60000)} min.` });
    if (await emAndamento(db)) return res.status(409).json({ erro: 'Já existe uma coleta em andamento (talvez no terminal). Espere ela terminar.' });
    iniciarColeta('pedida no site');
  }
  res.status(202).json(estadoColeta());
});

// Coleta automática: confere a cada 10 minutos se já passou o intervalo desde a última.
async function talvezColetar() {
  if (coleta.emCurso || HORAS_ENTRE_COLETAS <= 0) return;
  const ultima = await db.collection('coletas').findOne({}, { sort: { em: -1 }, projection: { em: 1 } });
  const devida = (ultima ? +ultima.em : 0) + HORAS_ENTRE_COLETAS * 3600000;
  coleta.proxima = new Date(Math.max(devida, Date.now()));
  if (Date.now() >= devida && !(await emAndamento(db))) iniciarColeta('automática');
}
let relogio;
if (HORAS_ENTRE_COLETAS > 0) {
  setTimeout(() => talvezColetar().catch((e) => console.error('Coleta automática:', e.message)), 20000).unref();
  relogio = setInterval(() => talvezColetar().catch((e) => console.error('Coleta automática:', e.message)), 10 * 60000);
  relogio.unref();
}

// ---------- erros ----------
app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));
app.use((erro, _req, res, _next) => {
  if (erro.type === 'entity.parse.failed') return res.status(400).json({ erro: 'O corpo do pedido não é um JSON válido.' });
  if (erro.type === 'entity.too.large') return res.status(413).json({ erro: 'Pedido grande demais.' });
  console.error(erro);
  if (res.headersSent) return;
  const tempo = erro.code === 50 || /time limit|MaxTimeMSExpired/i.test(erro.message ?? '');
  res.status(tempo ? 503 : 500).json({ erro: tempo ? 'O MongoDB demorou demais para responder. Tente de novo.' : 'Algo falhou ao consultar o MongoDB.' });
});

const noAr = new Date();
const servidor = app.listen(PORTA, '127.0.0.1', (erro) => {
  if (erro) {
    console.error(erro.code === 'EADDRINUSE' ? `A porta ${PORTA} já está em uso. O site já pode estar aberto em outro terminal.` : erro.message);
    desconectar().finally(() => process.exit(1));
    return;
  }
  console.log(`\n  Site:    http://localhost:${PORTA}\n  MongoDB: ${uriParaCompass()}  (banco radar3d, dá para abrir no Compass)`);
  console.log(HORAS_ENTRE_COLETAS > 0
    ? `  Coleta:  automática a cada ${HORAS_ENTRE_COLETAS} h enquanto o site estiver no ar (COLETA_AUTOMATICA_HORAS=0 desliga)\n`
    : '  Coleta:  automática desligada\n');
});

process.on('unhandledRejection', (e) => console.error('Promessa rejeitada sem tratamento:', e));

let saindo = false;
for (const sinal of ['SIGINT', 'SIGTERM']) {
  process.on(sinal, async () => {
    if (saindo) return;
    saindo = true;
    clearInterval(relogio);
    servidor.close();
    servidor.closeAllConnections?.();
    await desconectar();
    process.exit(0);
  });
}
