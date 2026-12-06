// Conexão com o MongoDB.
//  1) Se existir MONGODB_URI (Atlas ou MongoDB instalado), usa ela.
//  2) Senão, sobe um mongod de verdade, baixado pelo npm, gravando em ./.mongo
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import { MATERIAIS } from './coletor/normalizar.js';

const ARQUIVO_ENV = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(ARQUIVO_ENV)) process.loadEnvFile(ARQUIVO_ENV);

const PORTA = 27027;
const URI_LOCAL = `mongodb://127.0.0.1:${PORTA}`;
const PASTA = fileURLToPath(new URL('../.mongo/', import.meta.url));
const NOME_BANCO = process.env.MONGODB_DB || 'radar3d';

let cliente;
let mongod;

async function tentar(uri, ms) {
  const c = new MongoClient(uri, { serverSelectionTimeoutMS: ms, appName: 'radar3d', maxPoolSize: 20 });
  try {
    await c.connect();
    await c.db().command({ ping: 1 });
    return c;
  } catch (erro) {
    await c.close().catch(() => {});
    throw erro;
  }
}

export async function conectar() {
  if (cliente) return cliente.db(NOME_BANCO);
  if (process.env.MONGODB_URI) {
    cliente = await tentar(process.env.MONGODB_URI, 10000);
  } else {
    try {
      cliente = await tentar(URI_LOCAL, 800); // já está no ar (outro terminal)
    } catch {
      console.log('Iniciando o MongoDB local (na primeira vez, baixa o programa)...');
      const { MongoMemoryServer } = await import('mongodb-memory-server');
      mkdirSync(PASTA, { recursive: true });
      mongod = await MongoMemoryServer.create({
        instance: { port: PORTA, dbPath: PASTA, storageEngine: 'wiredTiger', dbName: NOME_BANCO },
      });
      cliente = await tentar(URI_LOCAL, 10000);
    }
  }
  const db = cliente.db(NOME_BANCO);
  await prepararColecoes(db);
  return db;
}

export async function desconectar() {
  await cliente?.close();
  await mongod?.stop({ doCleanup: false }); // mantém os dados em ./.mongo
  cliente = mongod = undefined;
}

export function uriParaCompass() {
  return process.env.MONGODB_URI ? '(a MONGODB_URI que você configurou)' : URI_LOCAL;
}

// Validação de esquema: o MongoDB é flexível, mas isso não quer dizer sem regra.
// Os campos comuns são obrigatórios; `impressora` OU `filamento` varia por tipo.
const ESQUEMA_OFERTA = {
  $jsonSchema: {
    bsonType: 'object',
    required: ['_id', 'tipo', 'nome', 'lojaId', 'url', 'preco', 'disponivel', 'coletadoEm'],
    properties: {
      tipo: { enum: ['impressora', 'filamento'] },
      nome: { bsonType: 'string' },
      lojaId: { bsonType: 'string' },
      url: { bsonType: 'string', pattern: '^https://' },
      disponivel: { bsonType: 'bool' },
      coletadoEm: { bsonType: 'date' },
      preco: {
        bsonType: 'object',
        required: ['pix', 'cartao'],
        properties: {
          pix: { bsonType: 'number', minimum: 1 },
          cartao: { bsonType: 'number', minimum: 1 },
          de: { bsonType: ['number', 'null'] },
        },
      },
      impressora: {
        bsonType: 'object',
        required: ['combo', 'tecnologia'],
        properties: {
          modeloId: { bsonType: ['string', 'null'] },
          combo: { bsonType: 'bool' },
          tecnologia: { enum: ['FDM', 'Resina'] },
        },
      },
      filamento: {
        bsonType: 'object',
        required: ['material', 'linha', 'pesoKg', 'precoKg'],
        properties: {
          material: { enum: MATERIAIS },
          linha: { bsonType: 'string' },
          pesoKg: { bsonType: 'number', minimum: 0.1, maximum: 10 },
          precoKg: { bsonType: 'number', minimum: 1 },
        },
      },
    },
    oneOf: [
      { properties: { tipo: { enum: ['impressora'] } }, required: ['impressora'] },
      { properties: { tipo: { enum: ['filamento'] } }, required: ['filamento'] },
    ],
  },
};

async function prepararColecoes(db) {
  const existentes = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));
  if (!existentes.has('ofertas')) await db.createCollection('ofertas', { validator: ESQUEMA_OFERTA });
  else {
    // Banco criado por uma versão anterior: atualiza a regra de validação.
    await db.command({ collMod: 'ofertas', validator: ESQUEMA_OFERTA, validationLevel: 'moderate' })
      .catch((e) => console.warn(`Não deu para atualizar a validação de ofertas: ${e.message}`));
  }
  if (!existentes.has('reprovados')) await db.createCollection('reprovados'); // anúncios que a análise de confiança barrou
  if (!existentes.has('historico')) {
    // Coleção time series: um ponto de preço por oferta a cada coleta.
    await db.createCollection('historico', {
      timeseries: { timeField: 'em', metaField: 'oferta', granularity: 'hours' },
    });
  }
  await db.collection('ofertas').createIndexes([
    { key: { tipo: 1, disponivel: 1, 'preco.pix': 1 }, name: 'tipo_disponivel_preco' },
    { key: { 'filamento.material': 1, 'filamento.precoKg': 1 }, name: 'material_precoKg', sparse: true },
    { key: { 'impressora.modeloId': 1, 'impressora.combo': 1 }, name: 'modelo_combo', sparse: true },
    { key: { lojaId: 1, disponivel: 1 }, name: 'loja_disponivel' },
    { key: { 'desconto.percentual': -1 }, name: 'desconto', partialFilterExpression: { 'desconto.percentual': { $gt: 0 } } },
    { key: { nome: 'text', marca: 'text' }, name: 'busca_texto', default_language: 'portuguese' },
  ]);
  // O índice antigo { lojaId: 1 } fica coberto pelo novo { lojaId: 1, disponivel: 1 }.
  await db.collection('ofertas').dropIndex('loja').catch(() => {});
  await db.collection('reprovados').createIndexes([
    { key: { lojaId: 1, coletadoEm: 1 }, name: 'loja_coleta' },
    { key: { origem: 1 }, name: 'origem', sparse: true },
  ]);
  // Índice secundário na time series: o gráfico de cada produto busca os pontos pelo id da oferta.
  await db.collection('historico').createIndex({ 'oferta.id': 1, em: 1 }, { name: 'oferta_tempo' });
  await db.collection('coletas').createIndex({ em: -1 }, { name: 'recentes' });
}
