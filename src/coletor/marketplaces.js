// AliExpress: além do preço, devolve `sinais` para a análise de confiança.
// Lê a página pública de listagem (permitida no robots.txt), sem chave.
import { lerVendas, numero } from './confianca.js';
import { baixar } from './http.js';

// Lê um valor JSON que começa em `inicio`, respeitando aspas e aninhamento.
export function jsonAPartirDe(texto, inicio) {
  let nivel = 0, aspas = false;
  for (let i = inicio; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) { if (c === '\\') i++; else if (c === '"') aspas = false; continue; }
    if (c === '"') aspas = true;
    else if (c === '[' || c === '{') nivel++;
    else if ((c === ']' || c === '}') && --nivel === 0) return JSON.parse(texto.slice(inicio, i + 1));
  }
  return null;
}

export function produtoAliexpress(x) {
  const venda = x.prices?.salePrice;
  if (venda?.currencyCode !== 'BRL' || !venda.minPrice || !x.productId) return null;
  const nome = x.title?.displayTitle ?? '';
  const rastro = JSON.stringify(x.trace?.pdpParams ?? {});
  return {
    idLoja: String(x.productId), nome, url: `https://pt.aliexpress.com/item/${x.productId}.html`,
    imagem: x.image?.imgUrl ? `https:${x.image.imgUrl.replace(/^https?:/, '')}` : null,
    precoLista: venda.minPrice, pix: venda.minPrice, de: null, // o preço riscado do AliExpress é inflado: não usamos
    disponivel: true, extra: '', marketplace: true,
    envio: /shipFrom%22%3A%22BR%22/i.test(rastro) ? 'Brasil' : 'Exterior',
    sinais: {
      vendas: lerVendas(x.trade?.tradeDesc), avaliacao: numero(x.evaluation?.starRating),
      desde: x.lunchTime ? `${x.lunchTime.slice(0, 10)}T00:00:00Z` : null, preVenda: /pr[eé]-?\s?ven/i.test(nome),
    },
  };
}

async function aliexpress() {
  const termos = ['filamento-pla', 'filamento-petg', 'filamento-pla-1kg', 'filamento-petg-1kg', 'filamento-abs', 'filamento-tpu',
    'impressora-3d', 'impressora-3d-bambu-lab', 'impressora-3d-creality', 'impressora-3d-elegoo', 'impressora-3d-anycubic'];
  const saida = new Map();
  let falha;
  for (const t of termos) {
    try {
      // Uma tentativa só: se o AliExpress barrar, insistir só piora.
      const html = await baixar(`https://pt.aliexpress.com/w/wholesale-${t}.html`, { pausa: 1500, tentativas: 1 });
      const i = html.indexOf('"itemList"');
      const j = i < 0 ? -1 : html.indexOf('"content":', i);
      const lista = j < 0 ? null : jsonAPartirDe(html, j + '"content":'.length);
      if (!lista) throw new Error('o AliExpress não devolveu a lista (pode ter pedido verificação)');
      for (const p of lista.map(produtoAliexpress)) if (p) saida.set(p.idLoja, p);
    } catch (e) { falha = e; break; } // se barrar, para: não insiste
  }
  if (!saida.size) throw falha ?? new Error('lista vazia');
  return Object.assign([...saida.values()], { parcial: falha?.message });
}

export const MARKETPLACES = [{ loja: 'aliexpress', ler: aliexpress }];
export const IDS_MARKETPLACES = MARKETPLACES.map((m) => m.loja);
