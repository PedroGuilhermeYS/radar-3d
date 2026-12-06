// Anúncio cadastrado à mão: a pessoa cola o link e copia os números que vê na página.
// Passa pela mesma análise de confiança dos coletados automaticamente.
import { createHash } from 'node:crypto';
import { avaliar, lerVendas } from './coletor/confianca.js';
import { precosDeReferencia } from './coletor/coletar.js';
import { normalizar } from './coletor/normalizar.js';

const DOMINIOS = [
  ['aliexpress', /(^|\.)aliexpress\.com$/],
];

export class ErroDeFormulario extends Error {}

export function lojaDoLink(link) {
  let url;
  try { url = new URL(link); } catch { return null; }
  const achado = url.protocol === 'https:' && DOMINIOS.find(([, r]) => r.test(url.hostname));
  if (!achado) return null;
  // Guarda o link sem parâmetros de rastreio.
  return { lojaId: achado[0], url: `https://${url.hostname}${url.pathname}` };
}

const decimal = (v) => {
  let t = String(v ?? '').replace(/[^\d.,]/g, '');
  if (!t) return null;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return Number.isFinite(Number(t)) ? Number(t) : null;
};

export function montar(corpo, agora = new Date()) {
  const texto = (k, max = 200) => (typeof corpo?.[k] === 'string' ? corpo[k].trim().slice(0, max) : '');
  const destino = lojaDoLink(texto('link', 600));
  if (!destino) throw new ErroDeFormulario('Cole um link https do AliExpress.');
  if (texto('nome').length < 8) throw new ErroDeFormulario('Copie o título completo do anúncio.');
  const preco = decimal(texto('preco'));
  if (!preco) throw new ErroDeFormulario('Informe o preço, por exemplo 89,90.');
  const avaliacao = decimal(texto('avaliacao'));
  if (avaliacao !== null && avaliacao > 5) throw new ErroDeFormulario('A avaliação vai de 0 a 5 estrelas.');
  const meses = decimal(texto('meses'));
  const sinais = {
    vendas: texto('vendas') ? lerVendas(texto('vendas')) : null, avaliacao,
    desde: meses === null ? null : new Date(agora - meses * 30.44 * 86400000),
  };
  const id = createHash('sha1').update(destino.url).digest('hex').slice(0, 16);
  const doc = normalizar({ idLoja: `manual-${id}`, nome: texto('nome'), url: destino.url, imagem: null, precoLista: preco, pix: preco,
    de: null, disponivel: true, extra: '', marketplace: true, sinais }, destino.lojaId, agora);
  if (!doc) {
    throw new ErroDeFormulario('Não reconheci como impressora 3D nem como filamento PLA ou PETG. Para filamento, o título precisa dizer o material e um único peso, como 1kg.');
  }
  return { doc: { ...doc, origem: 'manual' }, sinais };
}

export async function cadastrar(db, corpo) {
  const { doc, sinais } = montar(corpo);
  const confianca = avaliar(sinais, (await precosDeReferencia(db))(doc));
  const { _id, ...resto } = { ...doc, confianca };
  const [destino, outro] = confianca.aprovado ? ['ofertas', 'reprovados'] : ['reprovados', 'ofertas'];
  await db.collection(destino).replaceOne({ _id }, resto, { upsert: true });
  await db.collection(outro).deleteOne({ _id });
  if (confianca.aprovado) {
    await db.collection('historico').insertOne({ em: doc.coletadoEm, oferta: { id: _id, lojaId: doc.lojaId, tipo: doc.tipo }, pix: doc.preco.pix, disponivel: true });
  }
  return { _id, nome: doc.nome, lojaId: doc.lojaId, confianca };
}
