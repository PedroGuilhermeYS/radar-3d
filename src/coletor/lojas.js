// Um leitor por tipo de plataforma. Todos devolvem o mesmo "produto bruto":
// { idLoja, nome, marca, url, imagem, precoLista, pix, de, disponivel, nota, avaliacoes, vendedor, extra }
import { baixar, baixarJson } from './http.js';

const ENT = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', ndash: '–', mdash: '—' };
export const decodificar = (s = '') =>
  s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (t, n) => ENT[n.toLowerCase()] ?? t);
const reais = (txt) => (txt ? Number(txt.replace(/[^\d,]/g, '').replace(',', '.')) : null);

// WooCommerce: API pública da vitrine (Store API)
async function woocommerce({ dominio, categorias, pixFator = 1, cartaoFator = 1 }) {
  const base = `https://${dominio}/wp-json/wc/store/v1/products`;
  const produtos = new Map();
  for (const c of categorias) {
    for (let pagina = 1; pagina <= 5; pagina++) {
      const lote = await baixarJson(`${base}?category=${c}&per_page=100&page=${pagina}`);
      lote.forEach((p) => produtos.set(p.id, p));
      if (lote.length < 100) break;
    }
  }
  // Produtos com variação (1 kg, 500 g, amostra): o preço que vale é o de cada variação.
  const idsVar = [...produtos.values()].flatMap((p) => (p.variations ?? []).map((v) => v.id));
  const variacoes = [];
  for (let i = 0; i < idsVar.length; i += 100) {
    variacoes.push(...(await baixarJson(`${base}?type=variation&per_page=100&include=${idsVar.slice(i, i + 100).join(',')}`)));
  }
  const monta = (p, pai = p) => {
    const centavos = 10 ** p.prices.currency_minor_unit;
    const preco = p.prices.price / centavos;
    const normal = p.prices.regular_price / centavos;
    return {
      idLoja: String(p.id),
      nome: decodificar(pai.name),
      extra: decodificar(p.variation || ''),
      url: pai.permalink,
      imagem: pai.images?.[0]?.thumbnail ?? null,
      precoLista: preco * cartaoFator,
      pix: preco * pixFator,
      de: normal > preco ? normal : null,
      disponivel: p.is_in_stock,
      nota: Number(pai.average_rating) || null,
      avaliacoes: pai.review_count || 0,
    };
  };
  return [
    ...[...produtos.values()].filter((p) => p.type === 'simple').map((p) => monta(p)),
    ...variacoes.filter((v) => produtos.has(v.parent)).map((v) => monta(v, produtos.get(v.parent))),
  ];
}

// Shopify: catálogo público em /products.json
async function shopify({ dominio, pixFator = 1 }) {
  const saida = [];
  for (let pagina = 1; pagina <= 6; pagina++) {
    const { products } = await baixarJson(`https://${dominio}/products.json?limit=250&page=${pagina}`);
    for (const p of products) {
      const v = p.variants.find((x) => x.available) ?? p.variants[0];
      const preco = Number(v.price);
      const de = Number(v.compare_at_price) || 0;
      const foto = p.images[0]?.src;
      saida.push({
        idLoja: String(p.id), nome: p.title, marca: p.vendor, url: `https://${dominio}/products/${p.handle}`,
        imagem: foto ? `${foto}${foto.includes('?') ? '&' : '?'}width=320` : null,
        precoLista: preco, pix: preco * pixFator, de: de > preco ? de : null,
        disponivel: v.available, nota: null, avaliacoes: 0, extra: '', categoria: p.product_type,
      });
    }
    if (products.length < 250) break;
  }
  return saida;
}

// Nuvemshop: dados estruturados (JSON-LD) + data-variants em cada cartão da vitrine
async function nuvemshop({ paginas, maxPaginas = 8 }) {
  const saida = new Map();
  for (const base of paginas) {
    for (let n = 1; n <= maxPaginas; n++) {
      let html;
      try {
        html = await baixar(n === 1 ? base : `${base}?page=${n}`);
      } catch (erro) {
        if (n > 1) break; // passou da última página
        throw erro;
      }
      const antes = saida.size;
      const variantes = [...html.matchAll(/data-variants="([^"]*)"/g)]
        .map((m) => decodificar(m[1])).filter((s) => s.startsWith('[')).map((s) => JSON.parse(s));
      const fichas = [...html.matchAll(/<script[^>]*ld\+json[^>]*>([\s\S]*?)<\/script>/g)]
        .map((m) => { try { return JSON.parse(m[1]); } catch { return null; } })
        .filter((j) => j?.['@type'] === 'Product');
      // As duas listas vêm na mesma ordem; o preço confirma o par antes de usar.
      fichas.forEach((f, i) => {
        const vs = variantes[i];
        if (!vs?.length || !f.offers?.url) return;
        if (!vs.some((v) => Math.abs(v.price_number - Number(f.offers.price)) < 0.02)) return;
        const v = vs.find((x) => x.available) ?? vs[0];
        if (!v.price_number) return;
        saida.set(String(v.product_id), {
          idLoja: String(v.product_id), nome: decodificar(f.name), marca: f.brand?.name,
          url: f.offers.url.replace('http:', 'https:'), imagem: f.image ?? null,
          precoLista: v.price_number, pix: reais(v.price_with_payment_discount_short) || v.price_number,
          de: v.compare_at_price_number > v.price_number ? v.compare_at_price_number : null,
          disponivel: v.available, nota: null, avaliacoes: 0,
          extra: [v.option0, v.option1, v.option2].filter(Boolean).join(' '),
        });
      });
      if (saida.size === antes) break; // página repetida ou vazia
    }
  }
  return [...saida.values()];
}

// Loja Integrada: cartões da vitrine (div.listagem-item). O robots.txt dessas lojas pede 10 s entre páginas.
export function cartaoLojaIntegrada(bloco) {
  const classes = bloco.slice(0, bloco.indexOf('"'));
  const id = bloco.match(/data-id="(\d+)"/)?.[1];
  const link = bloco.match(/<a href="(https:\/\/[^"]+)"[^>]*class="nome-produto[^"]*"[^>]*>([^<]+)</);
  const venda = Number(bloco.match(/data-sell-price="([\d.]+)"/)?.[1]);
  if (!id || !link || !(venda > 0)) return null;
  const riscado = reais(bloco.match(/<s class="preco-venda[^"]*">\s*R\$\s*([\d.,]+)/)?.[1]);
  const pix = reais(bloco.match(/class="desconto-a-vista"[^>]*>[\s\S]{0,200}?R\$\s*([\d.,]+)/)?.[1]);
  const foto = bloco.match(/<img[^>]+src="(https:\/\/[^"]+)"/)?.[1];
  return {
    idLoja: id, nome: decodificar(link[2]).trim(), url: link[1], imagem: foto ?? null,
    precoLista: venda, pix: pix && pix < venda ? pix : venda, de: riscado > venda ? riscado : null,
    disponivel: !/\bindisponivel\b/.test(classes), nota: null, avaliacoes: 0, extra: '',
  };
}

async function lojaIntegrada({ dominio, paginas, maxPaginas = 8 }) {
  const saida = new Map();
  const sumidas = [];
  for (const caminho of paginas) {
    for (let n = 1; n <= maxPaginas; n++) {
      let html;
      try {
        html = await baixar(`https://${dominio}${caminho}${n > 1 ? `?pagina=${n}` : ''}`, { pausa: 10000 });
      } catch (erro) {
        if (n > 1) break;
        // Categoria apagada pela loja: segue com as outras, mas avisa.
        if (erro.status === 404) { sumidas.push(caminho); break; }
        throw erro;
      }
      const antes = saida.size;
      for (const bloco of html.split('<div class="listagem-item').slice(1)) {
        const p = cartaoLojaIntegrada(bloco);
        if (p) saida.set(p.idLoja, p);
      }
      if (saida.size === antes || !html.includes(`pagina=${n + 1}`)) break;
    }
  }
  return Object.assign([...saida.values()], sumidas.length ? { parcial: `categorias que não existem mais: ${sumidas.join(', ')}` } : {});
}

// KaBuM!: dados da própria página (__NEXT_DATA__)
async function kabum({ paginas }) {
  const saida = new Map();
  for (const url of paginas) {
    const html = await baixar(url);
    const dados = html.match(/__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)?.[1];
    if (!dados) throw new Error(`a página mudou de formato (${new URL(url).pathname})`);
    const props = JSON.parse(dados).props?.pageProps ?? {};
    for (const p of acharLista(props)) {
      saida.set(p.code, {
        idLoja: String(p.code), nome: p.name, marca: p.manufacturer?.name,
        url: `https://www.kabum.com.br/produto/${p.code}/${p.friendlyName}`,
        imagem: p.image?.replace('_original', '_m') ?? null,
        precoLista: p.price, pix: p.priceWithDiscount || p.price, de: p.oldPrice > p.price ? p.oldPrice : null,
        disponivel: Boolean(p.available), nota: p.rating || null, avaliacoes: p.ratingCount || 0,
        vendedor: p.sellerName, extra: '',
      });
    }
  }
  return [...saida.values()];
}

// A lista muda de lugar conforme a página (categoria ou busca): procura pelo formato.
function acharLista(no) {
  if (typeof no === 'string') {
    if (!no.startsWith('{')) return [];
    try { no = JSON.parse(no); } catch { return []; }
  }
  if (Array.isArray(no)) return no[0]?.code && no[0]?.friendlyName ? no : no.flatMap(acharLista);
  return no && typeof no === 'object' ? Object.values(no).flatMap(acharLista) : [];
}

export const FONTES = [
  { loja: 'kabum', ler: () => kabum({ paginas: [
    'https://www.kabum.com.br/computadores/impressoras/impressora-3d',
    'https://www.kabum.com.br/computadores/impressoras/impressora-3d?page_number=2',
    ...['pla', 'petg', 'abs', 'asa', 'tpu'].map((m) => `https://www.kabum.com.br/busca/filamento-${m}`)] }) },
  // WooCommerce: a categoria-mãe de filamentos já traz as filhas (PLA, PETG, ABS, TPU...).
  // 3D Fila: o preço da API já é o do Pix; no cartão o site soma 8%.
  { loja: '3dfila', ler: () => woocommerce({ dominio: '3dfila.com.br', categorias: [4617, 251], cartaoFator: 1.08 }) },
  // 3D Lab, 3D Prime e Creality anunciam 10% de desconto no Pix.
  { loja: '3dlab', ler: () => woocommerce({ dominio: '3dlab.com.br', categorias: [632, 643], pixFator: 0.9 }) },
  { loja: '3dprime', ler: () => woocommerce({ dominio: '3dprime.com.br', categorias: [121, 1014, 123], pixFator: 0.9 }) },
  { loja: 'makerhero', ler: () => woocommerce({ dominio: 'www.makerhero.com', categorias: [815, 821] }) },
  { loja: 'creality', ler: () => shopify({ dominio: 'crealitybrasil.com.br', pixFator: 0.9 }) },
  { loja: 'voolt3d', ler: () => nuvemshop({ paginas: ['pla', 'petg', 'abs', 'engenharia', 'impressoras'].map((c) => `https://voolt3d.com.br/${c}/`) }) },
  { loja: 'f3d', ler: () => nuvemshop({ paginas: ['https://www.filamentos3dbrasil.com.br/filamento-impressora-3d/', 'https://www.filamentos3dbrasil.com.br/impressoras-3d/'] }) },
  { loja: 'beehive', ler: () => nuvemshop({ paginas: ['https://www.beehive.com.br/impressoras-3d/', 'https://www.beehive.com.br/filamentos/'] }) },
  { loja: 'bestlayer', ler: () => nuvemshop({ paginas: ['https://bestlayer3d.com.br/impressoras-3d/', 'https://bestlayer3d.com.br/filamentos-e-resinas/'] }) },
  // Loja Integrada: 10 s entre páginas, como pede o robots.txt. São as coletas mais lentas.
  { loja: 'sethi3d', ler: () => lojaIntegrada({ dominio: 'www.sethi3d.com.br', paginas: ['/bambulab', '/snapmaker', '/filbambulab', '/national3d'] }) },
  { loja: 'gtmax3d', ler: () => lojaIntegrada({ dominio: 'www.gtmax3d.com.br', paginas: ['/impressoras-3d', '/todos-filamentos', '/filamento-pla', '/filamento-petg', '/filamento-abs'] }) },
  { loja: 'printalot', ler: () => lojaIntegrada({ dominio: 'www.printalot.com.br', paginas: ['/impressoras', '/filamento-pla-1kg', '/filamento-petg', '/flex', '/pla-max', '/pla-art-silk', '/ofertas-pla-printalot', '/ofertas-petg-printalot'] }) },
  { loja: 'national3d', ler: () => lojaIntegrada({ dominio: 'www.lojanational3d.com.br', paginas: ['/categoria/5523675/cores-solidas/', '/categoria/5523680/silk-metalizado/', '/categoria/3979524/abs-premium-mg-94', '/categoria/3979526/tpu-flex-95a'] }) },
];
