// npm run seed — carrega lojas e modelos e, se o banco estiver vazio, as ofertas já coletadas (dados/ofertas.json).
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EJSON } from 'bson';
import { conectar, desconectar } from './banco.js';

const ler = (arquivo) => readFileSync(new URL(`../dados/${arquivo}`, import.meta.url), 'utf8');

export async function semearFixos(db) {
  const trocar = (lista) => lista.map(({ _id, ...resto }) => ({
    replaceOne: { filter: { _id }, replacement: resto, upsert: true } }));
  const modelos = JSON.parse(ler('modelos.json')).map(({ regex, ...m }) => ({
    ...m, volumeLitros: Math.round((m.volume.x * m.volume.y * m.volume.z) / 1e4) / 100 }));
  await db.collection('lojas').bulkWrite(trocar(JSON.parse(ler('lojas.json'))));
  await db.collection('modelos').bulkWrite(trocar(modelos));
}

export async function semear(db) {
  await semearFixos(db);
  if (await db.collection('ofertas').findOne()) return false;
  if (!existsSync(new URL('../dados/ofertas.json', import.meta.url))) return false;
  const { ofertas, reprovados = [], coletas, historico } = EJSON.parse(ler('ofertas.json'));
  await db.collection('ofertas').insertMany(ofertas);
  if (reprovados.length) await db.collection('reprovados').insertMany(reprovados);
  if (coletas?.length) await db.collection('coletas').insertMany(coletas);
  const porId = new Map(ofertas.map((o) => [o._id, o]));
  // Retratos novos trazem o histórico de todas as coletas; os antigos, só o preço de hoje.
  const pontos = historico?.length
    ? historico.flatMap(({ em, pontos: p }) => p.filter(([id]) => porId.has(id)).map(([id, pix, disponivel]) => ({
      em, oferta: { id, lojaId: porId.get(id).lojaId, tipo: porId.get(id).tipo }, pix, disponivel })))
    : ofertas.map((o) => ({ em: o.coletadoEm, oferta: { id: o._id, lojaId: o.lojaId, tipo: o.tipo }, pix: o.preco.pix, disponivel: o.disponivel }));
  for (let i = 0; i < pontos.length; i += 5000) await db.collection('historico').insertMany(pontos.slice(i, i + 5000), { ordered: false });
  return true;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const db = await conectar();
  console.log((await semear(db))
    ? 'Banco carregado com as ofertas de dados/ofertas.json.'
    : 'Lojas e modelos atualizados (as ofertas já existiam).');
  await desconectar();
}
