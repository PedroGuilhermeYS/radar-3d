import test from 'node:test';
import assert from 'node:assert/strict';
import { avaliar, lerVendas } from '../src/coletor/confianca.js';
import { jsonAPartirDe, produtoAliexpress } from '../src/coletor/marketplaces.js';
import { lojaDoLink, montar } from '../src/anuncios.js';
import { normalizar, pesoAmbiguo } from '../src/coletor/normalizar.js';

const agora = new Date('2026-11-30T00:00:00Z');
const bom = { vendas: 1000, avaliacao: 4.9, desde: '2025-01-01' };

test('lê o número de vendas nos formatos dos sites', () => {
  assert.equal(lerVendas('10.000+  vendido(s)'), 10000);
  assert.equal(lerVendas('20K+  vendido(s)'), 20000);
  assert.equal(lerVendas('+1,5 mil vendidos'), 1500);
  assert.equal(lerVendas('165  vendido(s)'), 165);
  assert.equal(lerVendas(undefined), null);
});

test('aprova anúncio forte e diz por que reprova os outros', () => {
  assert.deepEqual([avaliar(bom, {}, agora).aprovado, avaliar(bom, {}, agora).nota], [true, 100]);
  const motivos = (s, p) => avaliar({ ...bom, ...s }, p, agora).motivos;
  assert.deepEqual(motivos({ vendas: 3 }), ['Poucas vendas']);
  assert.deepEqual(motivos({ vendas: null }), ['Sem número de vendas']);
  assert.deepEqual(motivos({ avaliacao: null }), ['Sem avaliações']);
  assert.deepEqual(motivos({ avaliacao: 4.1 }), ['Avaliação baixa']);
  assert.deepEqual(motivos({ desde: '2026-11-20' }), ['Anúncio ou vendedor muito novo']);
  assert.deepEqual(motivos({ preVenda: true }), ['Pré-venda']);
  assert.deepEqual(motivos({}, { preco: 40, referencia: 100 }), ['Preço bom demais para ser verdade']);
  assert.deepEqual(motivos({}, { preco: 80, referencia: 100 }), []);
});

test('sinal que o site não informa sai da conta', () => {
  assert.equal(avaliar({ vendas: 1000, avaliacao: 4.8, desde: null }, {}, agora).nota, 100);
});

test('título de marketplace com vários pesos ou rolos é ambíguo', () => {
  for (const t of ['PLA 200g/1kg', 'PLA 1KG/2KG', 'PLA 5 rolos 1kg', 'Filamentos PLA 8x250g', 'PLA sem peso']) assert.equal(pesoAmbiguo(t), true, t);
  for (const t of ['PLA ELEGOO 1.75mm 1kg', 'PETG 3KG Soleyin', 'PLA 1KG rolo']) assert.equal(pesoAmbiguo(t), false, t);
});

test('AliExpress: lê preço, vendas, nota e data', () => {
  const p = produtoAliexpress({ productId: '9', title: { displayTitle: 'Filamento PLA ELEGOO 1kg' }, image: { imgUrl: '//x/y.png' }, lunchTime: '2023-01-09 00:00:00',
    prices: { salePrice: { currencyCode: 'BRL', minPrice: 108 } }, trade: { tradeDesc: '10.000+ vendido(s)' }, evaluation: { starRating: 4.9 },
    trace: { pdpParams: { pdp_cdi: 'x%2C%22shipFrom%22%3A%22BR%22' } } });
  assert.deepEqual([p.sinais.vendas, p.sinais.avaliacao, p.envio, p.imagem], [10000, 4.9, 'Brasil', 'https://x/y.png']);
  assert.equal(normalizar(p, 'aliexpress', agora).filamento.precoKg, 108);
  assert.deepEqual(jsonAPartirDe('xx[{"a":"]\\""},[1]]fim', 2), [{ a: ']"' }, [1]]);
});

test('marca vem do produto, não do "compatível com"', () => {
  const m = (nome) => normalizar({ idLoja: '1', nome, url: 'https://a/b', precoLista: 90, pix: 90, disponivel: true, extra: '', marketplace: true }, 'aliexpress', agora).marca;
  assert.equal(m('Filamento PETG ESUN 1KG para impressora 3D Bambu Lab'), 'Esun');
  assert.equal(m('Filamento PLA 1KG compatível com Bambu Lab'), null);
  assert.equal(m('PLA 3D filament 1kg'), null);
});

test('cadastro manual só aceita link do AliExpress', () => {
  assert.deepEqual(lojaDoLink('https://pt.aliexpress.com/item/1.html?x=1'), { lojaId: 'aliexpress', url: 'https://pt.aliexpress.com/item/1.html' });
  for (const l of ['https://aliexpress.com.golpe.com/x', 'http://pt.aliexpress.com/x', 'javascript:alert(1)', 'x']) assert.equal(lojaDoLink(l), null, l);
  const { doc, sinais } = montar({ link: 'https://pt.aliexpress.com/item/1.html', nome: 'Filamento PLA Preto 1kg', preco: 'R$ 89,90', vendas: '2,3 mil', avaliacao: '4,9', meses: '12' });
  assert.equal(doc.preco.pix, 89.9);
  assert.equal(sinais.vendas, 2300);
});
