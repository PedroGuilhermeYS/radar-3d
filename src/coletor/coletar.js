// npm run coletar — visita as lojas, normaliza e grava no MongoDB.
import { writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { fileURLToPath } from 'node:url';
import { EJSON } from 'bson';
import { conectar, desconectar } from '../banco.js';
import { semearFixos } from '../semear.js';
import { medir } from './http.js';
import { FONTES } from './lojas.js';
import { IDS_MARKETPLACES, MARKETPLACES } from './marketplaces.js';
import { avaliar } from './confianca.js';
import { normalizar } from './normalizar.js';

// Mediana de preço nas lojas brasileiras: é a régua que denuncia preço bom demais.
export async function precosDeReferencia(db) {
  const linhas = await db.collection('ofertas').aggregate([
    { $match: { disponivel: true, lojaId: { $nin: IDS_MARKETPLACES } } },
    { $group: {
      _id: { $cond: [{ $eq: ['$tipo', 'filamento'] }, '$filamento.material', { $concat: [{ $ifNull: ['$impressora.modeloId', ''] }, ':', { $toString: '$impressora.combo' }] }] },
      mediana: { $median: { input: { $ifNull: ['$filamento.precoKg', '$preco.pix'] }, method: 'approximate' } } } },
  ]).toArray();
  const mapa = new Map(linhas.map((l) => [l._id, l.mediana]));
  return (doc) => (doc.tipo === 'filamento'
    ? { preco: doc.filamento.precoKg, referencia: mapa.get(doc.filamento.material) }
    : { preco: doc.preco.pix, referencia: doc.impressora.modeloId ? mapa.get(`${doc.impressora.modeloId}:${doc.impressora.combo}`) : undefined });
}

const VALIDADE = 3 * 86400000;

// `vistos`: só nos marketplaces, onde a busca mostra uma amostra diferente a cada vez. Lá, o anúncio que não
// apareceu hoje vale por 3 dias; o que apareceu e não foi aprovado sai na hora.
async function gravar(db, loja, docs, inicio, vistos) {
  const ofertas = db.collection('ofertas');
  const r = docs.length ? await ofertas.bulkWrite(
    docs.map(({ _id, ...resto }) => ({ replaceOne: { filter: { _id }, replacement: resto, upsert: true } })), { ordered: false }) : { upsertedCount: 0 };
  // O que sumiu da vitrine (ou deixou de ser confiável) continua no banco, mas como indisponível.
  const sumiram = await ofertas.updateMany(
    { lojaId: loja, origem: { $ne: 'manual' }, disponivel: true, coletadoEm: { $lt: inicio },
      ...(vistos && { $or: [{ _id: { $in: vistos } }, { coletadoEm: { $lt: new Date(inicio - VALIDADE) } }] }) }, { $set: { disponivel: false } });
  if (docs.length) {
    await db.collection('historico').insertMany(docs.map((d) => ({
      em: inicio, oferta: { id: d._id, lojaId: loja, tipo: d.tipo }, pix: d.preco.pix, disponivel: d.disponivel })));
  }
  return `${r.upsertedCount} novos, ${sumiram.modifiedCount} saíram da vitrine`;
}

// Roda a coleta de uma loja medindo tempo, pedidos e bytes. Erro em uma loja não derruba as outras.
async function tentar(loja, avisar, trabalho) {
  const comeco = Date.now();
  let r, medida;
  try {
    ({ resultado: r, medida } = await medir(trabalho));
  } catch (erro) {
    avisar(`  erro ${loja}: ${erro.message}`);
    return { loja, ok: false, erro: erro.message, duracaoMs: Date.now() - comeco };
  }
  const { texto, ...dados } = r;
  avisar(`  ok   ${loja}: ${texto} [${medida.pedidos} pedidos, ${(medida.bytes / 1e6).toFixed(1)} MB, ${((Date.now() - comeco) / 1000).toFixed(0)} s]`);
  return { loja, ok: true, ...dados, ...medida, duracaoMs: Date.now() - comeco };
}

// Trava no próprio MongoDB: impede duas coletas ao mesmo tempo (site e terminal, por exemplo).
// Se o processo morrer no meio, a trava vence sozinha depois de `ms`.
export async function travar(db, nome, ms, tentativa = 1) {
  const travas = db.collection('travas');
  const agora = new Date();
  const dono = `${process.pid}-${agora.getTime()}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await travas.updateOne({ _id: nome, ate: { $lt: agora } },
      { $set: { ate: new Date(+agora + ms), desde: agora, dono, pid: process.pid, maquina: hostname() } }, { upsert: true });
  } catch (erro) {
    if (erro.code !== 11000) throw erro;
    // Outra coleta está no ar. Se foi um processo desta máquina que já morreu (Ctrl+C no meio), a trava é dele: libera.
    const atual = await travas.findOne({ _id: nome });
    if (tentativa === 1 && atual?.maquina === hostname() && atual.pid !== process.pid && !vivo(atual.pid)) {
      await travas.deleteOne({ _id: nome, dono: atual.dono });
      return travar(db, nome, ms, 2);
    }
    return null;
  }
  return () => travas.deleteOne({ _id: nome, dono });
}

function vivo(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

export async function emAndamento(db) {
  return db.collection('travas').findOne({ _id: 'coleta', ate: { $gt: new Date() } }, { projection: { desde: 1 } });
}

export class ColetaEmAndamento extends Error {}

export async function coletar(db, avisar = console.log) {
  const soltar = await travar(db, 'coleta', 20 * 60000);
  if (!soltar) throw new ColetaEmAndamento('Já existe uma coleta em andamento. Espere ela terminar.');
  try {
    return await coletarComTrava(db, avisar);
  } finally {
    await soltar().catch(() => {});
  }
}

async function coletarComTrava(db, avisar) {
  await semearFixos(db);
  const inicio = new Date();

  const lojas = await Promise.all(FONTES.map(({ loja, ler }) => tentar(loja, avisar, async () => {
    const brutos = await ler();
    const docs = brutos.map((p) => normalizar(p, loja, inicio)).filter(Boolean);
    if (!docs.length) throw new Error('nenhum produto reconhecido; mantendo os dados anteriores');
    const feito = await gravar(db, loja, docs, inicio);
    return { texto: `${brutos.length} lidos, ${docs.length} aproveitados (${feito})${brutos.parcial ? `. Aviso: ${brutos.parcial}` : ''}`,
      lidos: brutos.length, aproveitados: docs.length, ...(brutos.parcial && { parcial: brutos.parcial }) };
  })));

  // Marketplaces depois: a análise de confiança compara com os preços das lojas.
  const referencia = await precosDeReferencia(db);
  for (const m of MARKETPLACES) {
    lojas.push(await tentar(m.loja, avisar, async () => {
      const brutos = await m.ler();
      const aprovados = [], reprovados = [];
      for (const p of brutos) {
        const doc = normalizar(p, m.loja, inicio);
        if (!doc) continue;
        const confianca = avaliar(p.sinais, referencia(doc), inicio);
        (confianca.aprovado ? aprovados : reprovados).push({ ...doc, confianca });
      }
      if (!aprovados.length && !reprovados.length) throw new Error('nenhum produto reconhecido; mantendo os dados anteriores');
      const vistos = brutos.map((p) => `${m.loja}:${p.idLoja}`);
      const feito = await gravar(db, m.loja, aprovados, inicio, vistos);
      await db.collection('reprovados').deleteMany({ lojaId: m.loja, origem: { $ne: 'manual' },
        $or: [{ _id: { $in: vistos } }, { coletadoEm: { $lt: new Date(inicio - VALIDADE) } }] });
      if (reprovados.length) await db.collection('reprovados').insertMany(reprovados);
      return { texto: `${brutos.length} lidos, ${aprovados.length} confiáveis, ${reprovados.length} reprovados (${feito})${brutos.parcial ? `. Leitura parcial: ${brutos.parcial}` : ''}`,
        lidos: brutos.length, aproveitados: aprovados.length, reprovados: reprovados.length, ...(brutos.parcial && { parcial: brutos.parcial }) };
    }));
  }

  const soma = (k) => lojas.reduce((t, l) => t + (l[k] ?? 0), 0);
  const registro = { em: inicio, duracaoMs: Date.now() - inicio, pedidos: soma('pedidos'), bytes: soma('bytes'), lojas };
  await db.collection('coletas').insertOne(registro);
  return registro;
}

// Retrato do banco para dados/ofertas.json: quem clonar o projeto já começa com as ofertas e o histórico.
// O histórico vai compacto, agrupado por coleta: [id, pix, disponível].
export async function exportar(db, coletas) {
  const deRobo = { origem: { $ne: 'manual' } };
  const ofertas = await db.collection('ofertas').find(deRobo).sort({ _id: 1 }).toArray();
  const ids = new Set(ofertas.map((o) => o._id));
  const historico = (await db.collection('historico').aggregate([
    { $group: { _id: '$em', pontos: { $push: { i: '$oferta.id', p: '$pix', d: '$disponivel' } } } },
    { $sort: { _id: 1 } },
  ]).toArray()).map((c) => ({ em: c._id, pontos: c.pontos.filter((x) => ids.has(x.i)).map((x) => [x.i, x.p, x.d]) })).filter((c) => c.pontos.length);
  const foto = {
    ofertas,
    reprovados: await db.collection('reprovados').find(deRobo).sort({ _id: 1 }).toArray(),
    coletas: coletas ?? await db.collection('coletas').find().sort({ em: 1 }).toArray(),
    historico,
  };
  writeFileSync(new URL('../../dados/ofertas.json', import.meta.url), EJSON.stringify(foto, null, 0, { relaxed: true }));
  return foto;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = await conectar();
  let codigo = 0;
  try {
    if (process.argv.includes('--so-exportar')) {
      const foto = await exportar(db);
      console.log(`dados/ofertas.json gravado com ${foto.ofertas.length} ofertas e ${foto.historico.length} coletas no histórico.`);
      await desconectar();
      process.exit(0);
    }
    console.log('Coletando preços nas lojas (as lojas Loja Integrada pedem 10 s entre páginas, então leva uns minutos)...');
    const r = await coletar(db);
    const ok = r.lojas.filter((l) => l.ok).length;
    console.log(`Pronto em ${(r.duracaoMs / 1000).toFixed(0)} s: ${ok} de ${r.lojas.length} lojas, ${r.pedidos} pedidos, ${(r.bytes / 1e6).toFixed(1)} MB lidos.`);
    if (process.argv.includes('--exportar')) {
      const foto = await exportar(db);
      console.log(`dados/ofertas.json gravado com ${foto.ofertas.length} ofertas e ${foto.historico.length} coletas no histórico.`);
    }
  } catch (erro) {
    console.error(erro instanceof ColetaEmAndamento ? erro.message : erro);
    codigo = 1;
  }
  await desconectar();
  process.exitCode = codigo;
}
