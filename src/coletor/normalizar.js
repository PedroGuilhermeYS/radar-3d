// Transforma o produto bruto de cada loja em um documento da coleção `ofertas`.
import { readFileSync } from 'node:fs';

const modelos = JSON.parse(readFileSync(new URL('../../dados/modelos.json', import.meta.url)))
  .map((m) => ({ ...m, regex: new RegExp(m.regex, 'i') }));

export const semAcento = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const arred = (n) => Math.round(n * 100) / 100;
const chave = (s) => semAcento(s).replace(/[^a-z0-9]/g, '');

const NAO_E_IMPRESSORA = /\b(bicos?|nozzle|secador|filamentos? (pla|petg|abs|tpu)|resina para|placas?|chapa|extrusora (para|de)|hotend|suporte|caneta|scanner|laser|pecas?|correia|cooler|ventoinha|sensor|upgrade|gabinete para|enclosure para|capa|curso|manutencao|locacao|aluguel|lavadora|wash|cure|cura|pei|fonte|cabo|tela lcd|fep|usad[ao]|seminov[ao]|recondicionad[ao]|kit bico|modulo)\b|^ams\b|\bams - lite/;
const NAO_E_FILAMENTO = /\b(secador|suporte|caneta|impressora de|caixa|resina|bico|placa|haste|estufa|sensor|organizador|dry ?box|cola|guia|hub|amostras?|kits?|combo|pack|unidades|atacado|graos?|pellets?|maquina)\b/;

const MARCAS = ['Bambu Lab', 'Creality', 'Elegoo', 'Anycubic', 'Flashforge', 'Snapmaker', 'Qidi', 'Sovol', 'Artillery', 'Phrozen', 'Easythreed', 'Sethi3D', 'GTMax3D', 'Voolt3D', '3D Fila', '3D Lab', '3D Prime', 'National 3D', 'F3D', '3N3', 'Esun', 'Sunlu', 'Polymaker', 'Printalot', 'Multilaser', 'Tinmorry', 'Jayo', 'Kingroon', 'Geeetech', 'Eryone', 'Masterprint'];
const MARCA_DA_LOJA = { '3dfila': '3D Fila', '3dlab': '3D Lab', '3dprime': '3D Prime', voolt3d: 'Voolt3D', f3d: 'F3D', creality: 'Creality',
  gtmax3d: 'GTMax3D', printalot: 'Printalot', national3d: 'National 3D', sethi3d: 'Sethi3D' };

function acharMarca(p) {
  // Em marketplace, o que vem depois de "compatível com" ou "para Bambu" não é a marca do produto.
  const nome = p.marketplace ? p.nome.replace(/(compat[ií]ve(l|is)|compatible|para (a |impressoras? 3d )*bambu).*/i, '') : p.nome;
  for (const campo of [p.marca ?? '', nome]) {
    // A primeira marca citada é a do produto; as seguintes costumam ser "compatível com...".
    const achadas = MARCAS.map((x) => [x, chave(campo.replace(/3d filament/gi, '')).indexOf(chave(x))]).filter(([, i]) => i >= 0).sort((a, b) => a[1] - b[1]);
    if (achadas.length) return achadas[0][0];
  }
  if (/voolt/i.test(p.marca)) return 'Voolt3D';
  const bruta = p.marca?.trim();
  return bruta && !/^outros$/i.test(bruta) ? bruta : null;
}

export function acharPesoKg(nome, extra = '') {
  // A variação escolhida (extra) manda mais que o título.
  for (const txt of [extra, nome]) {
    const t = semAcento(txt).replace(/,/g, '.');
    const kg = t.match(/(\d+(?:\.\d+)?)\s*-?kg\b/);
    if (kg) return Number(kg[1]);
    const g = t.match(/\b(\d{2,4})\s*-?(?:g|gr|gramas)\b/);
    if (g) return Number(g[1]) / 1000;
  }
  return null;
}

const CORES = ['preto', 'branco', 'cinza', 'prata', 'vermelho', 'azul', 'verde', 'amarelo', 'laranja', 'rosa', 'roxo', 'lilas', 'violeta', 'marrom', 'bege', 'dourado', 'ouro', 'bronze', 'cobre', 'natural', 'transparente', 'translucido', 'magenta', 'vinho', 'caucasiano', 'pele', 'areia', 'turquesa', 'tiffany', 'black', 'white', 'gray', 'grey', 'red', 'blue', 'green'];
const COR_PT = { black: 'preto', white: 'branco', gray: 'cinza', grey: 'cinza', red: 'vermelho', blue: 'azul', green: 'verde', ouro: 'dourado', caucasiano: 'pele' };

const LINHAS = [
  ['Silk', /silk|seda/],
  ['Matte', /matte|fosco|velvet|acetinado/],
  ['Madeira', /wood|madeira/],
  ['Efeito', /glow|luminous|luminoso|fosforescente|marmore|marmorizado|rainbow|arco.?iris|tri.?color|duo|galaxy|glitter|termocromico|stone|neon|sparkle|gradient|metal/],
  ['Translúcido', /translucid|transparente|crystal|translucent/],
  ['High Speed', /hyper|rapid|fast|\bhs\b|\bhf\b|high fluidity|speed/],
];

// Em marketplace um anúncio costuma juntar vários pesos e rolos, e o preço mostrado é o da menor opção.
// Só serve para comparar quando o título fala de um único peso e um único rolo.
export function pesoAmbiguo(nome) {
  const t = semAcento(nome).replace(/,/g, '.');
  const pesos = new Set([...t.matchAll(/(\d+(?:\.\d+)?)\s*-?(kg|kilo|g|gr|gramas)\b/g)].map((m) => (m[2].startsWith('k') ? Number(m[1]) * 1000 : Number(m[1]))));
  const listaDePesos = /\d\s*(kg|g)?\s*\/\s*\d+(\.\d+)?\s*(kg|g)\b/.test(t);
  const rolos = [...t.matchAll(/\b(\d+)\s*-?\s*(rolls?|rolos?|carreteis|bobinas|pacotes?|pcs|pecas)\b/g)].some((m) => Number(m[1]) > 1)
    || /\b\d+\s*x\s*\d+(\.\d+)?\s*(kg|g)\b|\bpacote de filamentos?\b/.test(t);
  return pesos.size !== 1 || listaDePesos || rolos;
}

// Materiais comparados. A ordem é a de exibição no site.
export const MATERIAIS = ['PLA', 'PETG', 'ABS', 'ASA', 'TPU'];
const REGEX_MATERIAL = {
  PLA: /\bpla\b|cr-silk|cr-seda/,
  PETG: /pet-?g/,
  ABS: /\babs\b/,
  ASA: /\basa\b/,
  TPU: /\btpu\b|\bflex(ivel|ible)?\b/,
};

export function classificarFilamento(nome) {
  const t = semAcento(nome);
  // Compósitos e blends são outro material (e outro preço): ficam fora da comparação.
  if (/\b(cf|gf|fibra|carbon|carbono|nylon|pa6|pa12|pva|hips|pctg|tritan|support|aero|condutivo|pc|abspc|pp|like)\b/.test(t)) return null;
  // Só vale quando o título cita um material só ("PLA Flex" e "PLA ABS" ficam de fora).
  const achados = MATERIAIS.filter((m) => REGEX_MATERIAL[m].test(t));
  if (achados.length !== 1) return null;
  const cor = CORES.find((c) => new RegExp(`\\b${c}\\b`).test(t));
  return {
    material: achados[0],
    linha: LINHAS.find(([, r]) => r.test(t))?.[0] ?? 'Básico',
    cor: COR_PT[cor] ?? cor ?? null,
  };
}

export function acharModelo(nome, marca) {
  const t = semAcento(nome);
  const conhecida = marca && MARCAS.some((x) => chave(x) === chave(marca));
  return modelos.find((m) => m.regex.test(t) && (!conhecida || chave(marca) === chave(m.marca))) ?? null;
}

export function normalizar(p, loja, coletadoEm) {
  const t = semAcento(p.nome);
  if (!p.precoLista || p.precoLista < 1 || !p.pix || p.pix < 1) return null;
  if (!/^https:\/\//.test(p.url ?? '')) return null;
  const marca = acharMarca(p);
  const cartao = arred(p.precoLista);
  const pix = arred(Math.min(p.pix, p.precoLista));
  const de = p.de && p.de > cartao ? arred(p.de) : null;

  const doc = {
    _id: `${loja}:${p.idLoja}`, tipo: null, nome: p.nome.replace(/\s+/g, ' ').trim(), marca, lojaId: loja,
    url: p.url, imagem: p.imagem ?? null,
    preco: { pix, cartao, de },
    // Desconto "de verdade": cartão contra o preço riscado. O abatimento do Pix é contado à parte.
    desconto: { percentual: de ? arred((1 - cartao / de) * 100) : 0, pixPercentual: arred((1 - pix / cartao) * 100) },
    disponivel: Boolean(p.disponivel), coletadoEm,
  };
  if (p.envio) doc.envio = p.envio;
  if (p.vendedor) doc.vendedor = p.vendedor;
  if (p.avaliacoes) doc.avaliacao = { nota: p.nota, total: p.avaliacoes };

  const fil = classificarFilamento(p.nome);
  const modelo = acharModelo(p.nome, marca);
  const diz = /impressora|3d printer/.test(t);

  if (fil && !NAO_E_FILAMENTO.test(t) && !/2[.,]85/.test(t + p.extra)) {
    // "Filamento ... para impressora 3D" é filamento; "Impressora ... filamento PLA" não é.
    if (!/^(mini )?impressora/.test(t)) {
      if (p.marketplace && pesoAmbiguo(p.nome)) return null;
      const pesoKg = acharPesoKg(p.nome, p.extra) ?? 1; // sem peso no título: carretel padrão de 1 kg
      // Amostras e carretéis pequenos distorcem o R$/kg. No TPU, 500 g é o carretel comum.
      if (pesoKg < (fil.material === 'TPU' ? 0.5 : 0.75) || pesoKg > 5) return null;
      const precoKg = arred(pix / pesoKg);
      if (precoKg < 25 || precoKg > 900) return null; // preço claramente errado no anúncio
      // Fabricante que vende na própria loja nem sempre repete a marca no título.
      return { ...doc, marca: marca ?? MARCA_DA_LOJA[loja] ?? null, tipo: 'filamento', filamento: { ...fil, pesoKg, precoKg } };
    }
  }

  if ((!diz && !modelo) || NAO_E_IMPRESSORA.test(t) || pix < 400) return null;
  if (/^filamento|^kit de impressao|falcon|maquina de impressao|^kit .*filamento/.test(t)) return null; // kit com filamento de brinde não é comparável
  if (p.marketplace && /filamentos? (de|para) (a )?impress|petg|base movel|^impressora creality cfs/.test(t)) return null;
  if (p.marketplace && modelos.filter((m) => m.regex.test(t)).length > 1) return null; // dois modelos no mesmo anúncio
  if (p.marketplace && /\b(para|for) (a |sua )?(impressoras?|bambu|creality|ender|elegoo)\b/.test(t)) return null; // acessório
  if (p.categoria && !/IMPRESSORAS 3D > IMPRESSORAS$/.test(p.categoria)) return null;
  const combo = /combo|\bams\b|\bcfs\b|\bkit\b(?! de (impressao|fechamento))|\b(a1mc|p2sc|p1sc|a2lc)\b/.test(t)
    && (/combo/.test(t) || !/(sem|without) (o )?(ams|cfs)|compativel com/.test(t));
  // "Q2 e Q2 Combo", "Kobra 4/Kobra 4 Combo": o preço mostrado é o da versão simples, mas não dá para ter certeza.
  if (p.marketplace && /( e | ou |\/|, ?)[^,\/]*combo/.test(t)) return null;
  const volt = semAcento(`${p.nome} ${p.extra}`);
  return { ...doc, marca: modelo?.marca ?? marca, tipo: 'impressora',
    impressora: {
      modeloId: modelo?._id ?? null,
      combo,
      tecnologia: modelo?.tecnologia ?? (/resina|\b(mars|saturn|halot|photon|jupiter|sla|lcd|dlp)\b/.test(t) ? 'Resina' : 'FDM'),
      voltagem: /220 ?v/.test(volt) ? '220V' : /1(10|27) ?v/.test(volt) ? '110V' : null,
    } };
}
