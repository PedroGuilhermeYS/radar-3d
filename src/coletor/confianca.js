// Decide se um anúncio de marketplace é confiável o bastante para aparecer no site.
// Cada sinal vale pontos; sinais que o marketplace não informa saem da conta.
export const REGRAS = {
  pesos: { vendas: 40, avaliacao: 40, tempo: 20 },
  minimos: { vendas: 20, avaliacao: 4.5, dias: 30, nota: 60 },
  vendasParaNotaCheia: 1000,
  diasParaNotaCheia: 365,
  notaAlta: 80,
  // Abaixo desta fração da mediana das lojas brasileiras, o preço é "bom demais".
  pisoDePreco: 0.55,
};

const DIA = 86400000;
const limitar = (n) => Math.max(0, Math.min(1, n));
export const numero = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// "10.000+ vendido(s)", "20K+ vendidos", "1,5 mil vendidos" -> número
export function lerVendas(texto) {
  if (typeof texto === 'number') return texto;
  const m = String(texto ?? '').toLowerCase().match(/(\d[\d.,]*)\s*(k|mil|mi|m)?\b/);
  if (!m) return null;
  if (m[2]) return Math.round(Number(m[1].replace(',', '.')) * (m[2] === 'k' || m[2] === 'mil' ? 1e3 : 1e6));
  return Number(m[1].replace(/[.,]/g, ''));
}

// sinais: { vendas, avaliacao (0 a 5), desde (Date), preVenda }
export function avaliar(sinais, { preco, referencia } = {}, agora = new Date()) {
  const vendas = numero(sinais.vendas);
  const avaliacao = numero(sinais.avaliacao);
  const desde = sinais.desde ? new Date(sinais.desde) : null;
  const dias = desde && !Number.isNaN(+desde) ? Math.max(0, Math.floor((agora - desde) / DIA)) : null;
  const { pesos, minimos } = REGRAS;

  const partes = {};
  if (vendas !== null) partes.vendas = pesos.vendas * limitar(Math.log10(vendas + 1) / Math.log10(REGRAS.vendasParaNotaCheia + 1));
  if (avaliacao !== null) partes.avaliacao = pesos.avaliacao * limitar((avaliacao - 4) / 0.8);
  if (dias !== null) partes.tempo = pesos.tempo * limitar(dias / REGRAS.diasParaNotaCheia);
  const possivel = Object.keys(partes).reduce((s, k) => s + pesos[k], 0);
  const soma = Object.values(partes).reduce((s, v) => s + v, 0);
  const nota = possivel ? Math.round((soma / possivel) * 100) : 0;

  const motivos = [];
  if (vendas === null) motivos.push('Sem número de vendas');
  else if (vendas < minimos.vendas) motivos.push('Poucas vendas');
  if (avaliacao === null) motivos.push('Sem avaliações');
  else if (avaliacao < minimos.avaliacao) motivos.push('Avaliação baixa');
  if (dias !== null && dias < minimos.dias) motivos.push('Anúncio ou vendedor muito novo');
  if (sinais.preVenda) motivos.push('Pré-venda');
  if (preco && referencia && preco < referencia * REGRAS.pisoDePreco) motivos.push('Preço bom demais para ser verdade');
  if (!motivos.length && nota < minimos.nota) motivos.push('Nota de confiança baixa');

  return {
    aprovado: motivos.length === 0,
    nota,
    nivel: motivos.length ? 'reprovado' : nota >= REGRAS.notaAlta ? 'alta' : 'boa',
    motivos,
    sinais: { vendas, avaliacao, dias },
  };
}
