// Pedidos HTTP do coletor.
//  - Uma fila por site: nunca duas páginas ao mesmo tempo na mesma loja, com pausa mínima entre elas
//    (algumas lojas pedem 10 s no robots.txt).
//  - Falha passageira (rede, 429, 5xx) ganha nova tentativa com espera crescente; o resto falha na hora.
//  - Cada coleta mede pedidos, bytes e novas tentativas da loja que está lendo (AsyncLocalStorage).
import { AsyncLocalStorage } from 'node:async_hooks';

export const AGENTE = 'MiniProjetoBD/1.0 (trabalho academico)';
export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const medidas = new AsyncLocalStorage();
const filas = new Map(); // host -> { corrente: Promise, ultimo: ms }

export class ErroHttp extends Error {
  constructor(status, url) {
    super(`HTTP ${status} em ${new URL(url).pathname}`);
    this.status = status;
  }
}

// Roda `tarefa` com contadores próprios e devolve { resultado, medida }.
export async function medir(tarefa) {
  const medida = { pedidos: 0, bytes: 0, novasTentativas: 0 };
  const resultado = await medidas.run(medida, tarefa);
  return { resultado, medida };
}

function naFila(host, pausa, tarefa) {
  const fila = filas.get(host) ?? { corrente: Promise.resolve(), ultimo: 0 };
  filas.set(host, fila);
  const vez = fila.corrente.then(async () => {
    const falta = fila.ultimo + pausa - Date.now();
    if (falta > 0) await esperar(falta);
    try { return await tarefa(); } finally { fila.ultimo = Date.now(); }
  });
  fila.corrente = vez.catch(() => {});
  return vez;
}

const PASSAGEIRO = new Set([408, 425, 429, 500, 502, 503, 504]);

function esperaDe(tentativa, retryAfter) {
  const pedido = Number(retryAfter);
  if (Number.isFinite(pedido) && pedido > 0) return Math.min(pedido, 60) * 1000;
  return Math.min(30000, 1500 * 2 ** (tentativa - 1)) + Math.random() * 500;
}

/**
 * Baixa uma página como texto.
 * @param {string} url
 * @param {{ pausa?: number, tentativas?: number, tempo?: number }} [opcoes]
 *   pausa: ms mínimos entre duas páginas do mesmo site; tentativas: total, contando a primeira; tempo: limite por pedido.
 */
export async function baixar(url, { pausa = 700, tentativas = 3, tempo = 45000 } = {}) {
  const host = new URL(url).host;
  const medida = medidas.getStore();
  for (let t = 1; ; t++) {
    let resposta;
    try {
      resposta = await naFila(host, pausa, async () => {
        const r = await fetch(url, { headers: { 'User-Agent': AGENTE, Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(tempo) });
        const texto = r.ok ? await r.text() : (await r.body?.cancel(), '');
        return { status: r.status, ok: r.ok, texto, retryAfter: r.headers.get('retry-after') };
      });
    } catch (erro) {
      // Rede caiu ou estourou o tempo: vale tentar de novo.
      if (t >= tentativas) throw new Error(`${erro.name === 'TimeoutError' ? 'tempo esgotado' : 'falha de rede'} em ${new URL(url).pathname}`);
      if (medida) medida.novasTentativas++;
      await esperar(esperaDe(t));
      continue;
    }
    if (medida) { medida.pedidos++; medida.bytes += Buffer.byteLength(resposta.texto); }
    if (resposta.ok) return resposta.texto;
    if (t >= tentativas || !PASSAGEIRO.has(resposta.status)) throw new ErroHttp(resposta.status, url);
    if (medida) medida.novasTentativas++;
    await esperar(esperaDe(t, resposta.retryAfter));
  }
}

export async function baixarJson(url, opcoes) {
  const texto = await baixar(url, opcoes);
  try { return JSON.parse(texto); } catch { throw new Error(`resposta que não é JSON em ${new URL(url).pathname}`); }
}
