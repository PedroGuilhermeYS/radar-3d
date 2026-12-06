import test from 'node:test';
import assert from 'node:assert/strict';
import { cartaoLojaIntegrada, decodificar } from '../src/coletor/lojas.js';

// Trecho real (encurtado) de um cartão da vitrine Loja Integrada, a partir de `<div class="listagem-item`.
const CARTAO = ` prod-id-365756614  prod-cat-22063112" data-id="365756614">
<a href="https://www.loja.com.br/filamento-pla-speed" class="produto-sobrepor" title="Filamento PLA Speed+ 1.75mm - 1kg"></a>
<div class="imagem-produto has-zoom">
<img loading="lazy" src="https://cdn.awsli.com.br/300x300/foto.jpg" alt="" class="imagem-principal" />
</div>
<div class="info-produto">
<a href="https://www.loja.com.br/filamento-pla-speed" class="nome-produto cor-secundaria">Filamento PLA Speed+ 1.75mm &amp; 1kg</a>
<div class="preco-produto destaque-avista ">
<s class="preco-venda ">
R$ 1.099,90
</s>
<strong class="preco-promocional cor-principal " data-sell-price="955.44">
R$ 955,44
</strong>
<span class="desconto-a-vista">
ou <strong class="cor-principal titulo">R$ 859,90</strong>
via Pix
</span>`;

test('Loja Integrada: lê preço, preço riscado e Pix do cartão', () => {
  const p = cartaoLojaIntegrada(CARTAO);
  assert.equal(p.idLoja, '365756614');
  assert.equal(p.nome, 'Filamento PLA Speed+ 1.75mm & 1kg');
  assert.equal(p.url, 'https://www.loja.com.br/filamento-pla-speed');
  assert.equal(p.imagem, 'https://cdn.awsli.com.br/300x300/foto.jpg');
  assert.equal(p.precoLista, 955.44);
  assert.equal(p.pix, 859.9);
  assert.equal(p.de, 1099.9);
  assert.equal(p.disponivel, true);
});

test('Loja Integrada: marca esgotado e ignora cartão sem preço', () => {
  const esgotado = CARTAO.replace(' prod-id-365756614 ', ' prod-id-365756614 indisponivel ');
  assert.equal(cartaoLojaIntegrada(esgotado).disponivel, false);
  assert.equal(cartaoLojaIntegrada(CARTAO.replace(/data-sell-price="[^"]*"/, '')), null);
  const semPix = CARTAO.replace(/<span class="desconto-a-vista">[\s\S]*<\/span>/, '');
  assert.equal(cartaoLojaIntegrada(semPix).pix, 955.44);
});

test('decodifica entidades HTML', () => {
  assert.equal(decodificar('PLA &#8211; Preto &amp; Branco &quot;1kg&quot;'), 'PLA – Preto & Branco "1kg"');
});
