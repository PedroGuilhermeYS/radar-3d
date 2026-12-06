import test from 'node:test';
import assert from 'node:assert/strict';
import { acharModelo, acharPesoKg, classificarFilamento, normalizar } from '../src/coletor/normalizar.js';

const prod = (nome, resto = {}) => normalizar(
  { idLoja: '1', nome, url: 'https://loja/p', precoLista: 1000, pix: 900, de: null, disponivel: true, extra: '', ...resto }, 'kabum', new Date());

test('peso: a variação vale mais que o título', () => {
  assert.equal(acharPesoKg('Filamento PLA 1kg', '500 g'), 0.5);
  assert.equal(acharPesoKg('PLA Dourado - 1,5kg'), 1.5);
  assert.equal(acharPesoKg('PLA Preto 1,75mm'), null);
});

test('separa PLA de PETG e descarta compósitos', () => {
  assert.equal(classificarFilamento('Filamento PETG HF Preto').material, 'PETG');
  assert.deepEqual(classificarFilamento('PLA Azul Silk 1kg'), { material: 'PLA', linha: 'Silk', cor: 'azul' });
  assert.equal(classificarFilamento('Hyper PETG CF Azul'), null);
  assert.equal(classificarFilamento('Filamento Nylon PA6 Preto'), null);
});

test('reconhece ABS, ASA e TPU, mas não blends com dois materiais', () => {
  assert.deepEqual(classificarFilamento('Filamento ABS Premium Preto 1kg'), { material: 'ABS', linha: 'Básico', cor: 'preto' });
  assert.equal(classificarFilamento('Filamento ASA Branco 1kg').material, 'ASA');
  assert.equal(classificarFilamento('Filamento TPU Flexível 95A Vermelho').material, 'TPU');
  assert.equal(classificarFilamento('Filamento Flex Preto 500g').material, 'TPU');
  assert.equal(classificarFilamento('Filamento PLA Flex Preto'), null);
  assert.equal(classificarFilamento('Filamento PLA ABS-like Cinza'), null);
  assert.equal(classificarFilamento('Filamento ABS+PC Preto'), null);
});

test('TPU de 500 g entra; PLA de 500 g não', () => {
  assert.equal(prod('Filamento TPU Flexível Branco 1,75mm 500g', { precoLista: 140, pix: 135 }).filamento.precoKg, 270);
  assert.equal(prod('Filamento PLA Branco 1,75mm 500g', { precoLista: 70, pix: 65 }), null);
});

test('não confunde modelos parecidos', () => {
  assert.equal(acharModelo('Bambu Lab A1 Mini Combo', 'Bambu Lab')._id, 'bambu-a1-mini');
  assert.equal(acharModelo('Bambu Lab A1 Combo', 'Bambu Lab')._id, 'bambu-a1');
  assert.equal(acharModelo('Creality K2 Plus Combo', 'Creality')._id, 'creality-k2-plus');
  assert.equal(acharModelo('Elegoo Centauri Carbon 256x256x256', 'Elegoo')._id, 'elegoo-centauri-carbon');
  assert.equal(acharModelo('Bambu Lab H2D PRO', 'Bambu Lab'), null);
  assert.equal(acharModelo('Easythreed K2 mini', 'Easythreed'), null);
});

test('combo só quando vem com o sistema multicor', () => {
  assert.equal(prod('Impressora 3D Bambu Lab A1 com AMS Lite').impressora.combo, true);
  assert.equal(prod('Impressora Bambu Lab A1 (Sem AMS)').impressora.combo, false);
  assert.equal(prod('CREALITY HI SEM CFS').impressora.combo, false);
});

test('descarta acessório, amostra, kit e preço absurdo', () => {
  assert.equal(prod('Bico para impressora 3D Creality K1C'), null);
  assert.equal(prod('KIT DE IMPRESSÃO FÁCIL SPARKX I7'), null);
  assert.equal(prod('Secador de Filamento PLA Creality'), null);
  assert.equal(prod('Filamento PLA Preto', { extra: '75 g', precoLista: 5, pix: 5 }), null);
  assert.equal(prod('Kit Filamento PLA 10 unidades'), null);
  assert.equal(prod('Kit Impressora 3D Ender-3 V3 SE com Filamento PLA'), null);
  assert.equal(prod('Filamento PLA Preto 1kg', { precoLista: 9, pix: 9 }), null);
});

test('desconto usa o preço riscado, sem misturar com o Pix', () => {
  const d = prod('Impressora 3D Bambu Lab P1S', { precoLista: 4000, pix: 3600, de: 5000 });
  assert.deepEqual(d.desconto, { percentual: 20, pixPercentual: 10 });
  assert.equal(prod('Impressora 3D Bambu Lab P1S', { precoLista: 4000, pix: 3600, de: 3000 }).desconto.percentual, 0);
});
