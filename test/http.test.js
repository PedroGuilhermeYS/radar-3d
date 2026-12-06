import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { baixar, baixarJson, medir } from '../src/coletor/http.js';

// Servidor local que falha nas primeiras vezes, para testar as novas tentativas sem depender da internet.
async function servidor(responder) {
  const s = createServer(responder);
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${s.address().port}`, fechar: () => new Promise((r) => s.close(r)) };
}

test('tenta de novo depois de um 503 e conta pedidos e bytes', async () => {
  let vezes = 0;
  const s = await servidor((_req, res) => {
    vezes++;
    if (vezes === 1) { res.writeHead(503, { 'Retry-After': '0' }); res.end(); return; }
    res.end('{"ok":true}');
  });
  try {
    const { resultado, medida } = await medir(() => baixarJson(`${s.url}/a`, { pausa: 0 }));
    assert.deepEqual(resultado, { ok: true });
    assert.equal(vezes, 2);
    assert.equal(medida.pedidos, 2);
    assert.equal(medida.novasTentativas, 1);
    assert.equal(medida.bytes, 11);
  } finally { await s.fechar(); }
});

test('404 falha na hora, sem nova tentativa', async () => {
  let vezes = 0;
  const s = await servidor((_req, res) => { vezes++; res.writeHead(404); res.end(); });
  try {
    await assert.rejects(baixar(`${s.url}/b`, { pausa: 0 }), (e) => e.status === 404);
    assert.equal(vezes, 1);
  } finally { await s.fechar(); }
});

test('respeita a pausa mínima entre páginas do mesmo site', async () => {
  const momentos = [];
  const s = await servidor((_req, res) => { momentos.push(Date.now()); res.end('x'); });
  try {
    await Promise.all([baixar(`${s.url}/1`, { pausa: 150 }), baixar(`${s.url}/2`, { pausa: 150 }), baixar(`${s.url}/3`, { pausa: 150 })]);
    assert.equal(momentos.length, 3);
    for (let i = 1; i < momentos.length; i++) assert.ok(momentos[i] - momentos[i - 1] >= 140, `intervalo ${momentos[i] - momentos[i - 1]} ms`);
  } finally { await s.fechar(); }
});
