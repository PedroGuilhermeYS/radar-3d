# Radar 3D

Mini-projeto de Tópicos Avançados de Banco de Dados. O site guarda no **MongoDB** preços reais de impressoras 3D e de filamentos PLA, PETG, ABS, ASA e TPU vendidos no Brasil, acompanha como eles mudam a cada coleta e responde perguntas sobre esse mercado.

## Como rodar

Precisa do [Node.js](https://nodejs.org) 20.12 ou mais novo.

```
npm install
npm start
```

Abra <http://localhost:3000>. Na primeira vez, o `npm` baixa o MongoDB sozinho e o banco é carregado com `dados/ofertas.json`, que já traz as ofertas e o histórico de preços das coletas anteriores.

| Comando | O que faz |
|---|---|
| `npm start` | Sobe o MongoDB e o site. Enquanto o site está no ar, coleta os preços sozinho a cada 6 horas |
| `npm run coletar` | Visita as lojas e atualiza os preços (cerca de 2 minutos) |
| `npm run exportar` | Grava o banco atual em `dados/ofertas.json`, com o histórico |
| `npm run seed` | Recarrega lojas e modelos; carrega ofertas se o banco estiver vazio |
| `npm test` | Testa a classificação dos produtos, os leitores das lojas, a camada HTTP e a análise de confiança |

**Compass:** com o site aberto, conecte em `mongodb://127.0.0.1:27027`, banco `radar3d`.

**Atlas ou MongoDB instalado:** crie um arquivo `.env` com `MONGODB_URI=mongodb+srv://...`. Precisa do MongoDB 7.0 ou mais novo, por causa do `$median`.

| Variável | Padrão | Para que serve |
|---|---|---|
| `MONGODB_URI` | MongoDB local em `./.mongo` | Usar outro servidor |
| `MONGODB_DB` | `radar3d` | Nome do banco |
| `PORT` | `3000` | Porta do site |
| `COLETA_AUTOMATICA_HORAS` | `6` | Intervalo da coleta automática; `0` desliga |

## O site

| Página | O que mostra |
|---|---|
| Início | Números gerais, o quilo de cada material, todos os carretéis num gráfico com zoom e a evolução da mediana a cada coleta |
| Impressoras e Filamentos | Listas com filtros e busca. Os filtros ficam no endereço, então dá para voltar, recarregar e mandar o link |
| Detalhe do produto | Clique em qualquer cartão: histórico de preço (time series) e o mesmo produto nas outras lojas. Cada produto tem link próprio (`#oferta/<id>`) |
| Promoções | Descontos sobre o preço riscado, por tipo e material |
| Lojas | O que cada loja tem à venda e como foram as últimas coletas nela |
| Perguntas | As 19 perguntas abaixo, com gráfico, tabela e a consulta executada |
| Confiança | A nota dos anúncios do AliExpress e o cadastro manual de anúncios |
| Banco | Coleções, índices, tamanho, exemplos de documentos e a coleta acompanhada ao vivo |

Tema claro, escuro ou automático (botão no topo). As cores dos materiais seguem uma paleta conferida para daltonismo, e os gráficos sempre têm legenda, rótulos ou tabela.

## As perguntas

| Pergunta | Recursos do MongoDB |
|---|---|
| Em que loja cada impressora está mais barata? | `$sort`, `$group`, `$first`, `$lookup` |
| Quanto dá para economizar só trocando de loja? | `$group` duplo, `$min`, `$max` |
| Qual impressora dá mais área de impressão por real? | `$lookup`, `$unwind`, `$divide` |
| Quanto custa a mais imprimir em várias cores? | `$group` com `$cond` |
| Em que faixa de preço está a maioria das impressoras? | `$bucket` |
| Quanto custa a mais uma impressora fechada? | `$lookup`, `$unwind`, `$median` |
| Qual material de filamento é mais barato por quilo? | `$avg`, `$median` |
| Que loja tem o quilo de PLA e PETG básico mais barato? | `$match`, `$group`, `$lookup` |
| Quanto o acabamento encarece o PLA? | `$group`, `$median` |
| Quais cores de filamento as lojas mais oferecem? | `$addToSet`, `$size` |
| Quais marcas vendem o quilo de filamento mais barato? | `$median`, `$addToSet`, `$setDifference` |
| Qual loja vence mais vezes no preço das impressoras? | `$setWindowFields`, `$rank` |
| Onde pagar no Pix compensa mais? | `$avg`, `$lookup` |
| Que parte do catálogo de cada loja está em estoque? | `$sum` com `$cond`, `$divide` |
| Comprar em marketplace sai mais barato que em loja brasileira? | `$cond`, `$median` |
| Por que anúncios de marketplace foram barrados? | `$unwind`, `$group` |
| Quais anúncios de marketplace são os mais confiáveis? | `$sort`, `$lookup` |
| Como o preço do quilo mudou ao longo das coletas? | time series, `$lookup` com pipeline, `$dateTrunc`, `$median` |
| O que mudou de preço desde a primeira coleta? | time series, `$first`, `$last` |

Todas estão em `src/perguntas.js`. Cada uma roda com tempo-limite e falha sozinha: um erro numa consulta não derruba a página.

## Modelagem

```
lojas      { _id, nome, site, perfil }
modelos    { _id, marca, nome, tecnologia, volume{x,y,z}, volumeLitros, velocidade, fechada }
ofertas    { _id, tipo, nome, marca, lojaId → lojas, url, imagem,
             preco{pix, cartao, de}, desconto{percentual, pixPercentual}, disponivel, coletadoEm,
             confianca{nota, nivel, motivos[], sinais{}}, envio, origem        (só AliExpress)
             impressora{modeloId → modelos, combo, tecnologia, voltagem}   (tipo impressora)
             filamento{material, linha, cor, pesoKg, precoKg} }            (tipo filamento)
reprovados mesmo formato de ofertas: anúncios barrados, com os motivos em confianca.motivos
historico  time series { em, oferta{id, lojaId, tipo}, pix, disponivel }
coletas    { em, duracaoMs, pedidos, bytes, lojas[{ loja, ok, lidos, aproveitados, pedidos, bytes, duracaoMs, erro, parcial }] }
travas     { _id: 'coleta', ate, dono, pid, maquina }   impede duas coletas ao mesmo tempo
```

- **Documentos polimórficos:** impressora e filamento ficam na mesma coleção, cada um com seu subdocumento.
- **Embutir ou referenciar:** preço e desconto são embutidos, porque sempre são lidos com a oferta. Loja e modelo são referências, porque se repetem em centenas de ofertas.
- **Validação:** um `$jsonSchema` exige os campos comuns e o subdocumento do tipo certo, com os materiais e tecnologias permitidos. Ele é reaplicado (`collMod`) a cada partida, então vale também para bancos criados por versões anteriores.
- **Índices:** compostos para os filtros do site, parcial para promoções, de texto em português para a busca e um índice secundário na time series para o histórico de cada produto.

## De onde vêm os dados

Das vitrines públicas de 14 lojas brasileiras e do AliExpress:

| Plataforma | Lojas | Como lê |
|---|---|---|
| WooCommerce | 3D Fila, 3D Lab, 3D Prime, MakerHero | API pública da vitrine (Store API) |
| Shopify | Creality Brasil | Catálogo público em `/products.json` |
| Nuvemshop | Voolt3D, F3D Filamentos, Beehive 3D, Best Layer 3D | Dados estruturados das páginas de categoria |
| Loja Integrada | Sethi3D, GTMax3D, Printalot, National 3D | Cartões das páginas de categoria, 10 s entre páginas como pede o `robots.txt` |
| Própria | KaBuM! | Dados da página (`__NEXT_DATA__`) |
| Marketplace | AliExpress | Página pública de busca, com análise de confiança |

O coletor se identifica e lê uma página por vez em cada loja. Mercado Livre, Pichau e Terabyte bloqueiam robôs e ficaram de fora.

**Robustez da coleta** (`src/coletor/http.js`):

- Fila por site com pausa mínima entre páginas.
- Falhas passageiras (rede, 429, 5xx) ganham novas tentativas com espera crescente, respeitando `Retry-After`. No AliExpress não há nova tentativa: se ele barrar, o coletor para.
- Cada loja é medida (páginas, bytes, tempo) e registrada na coleção `coletas`. Uma loja que falha não derruba as outras, e os dados anteriores dela são mantidos.
- Uma trava no próprio MongoDB impede duas coletas ao mesmo tempo (site e terminal). Se o processo morrer no meio, a trava é liberada.

**Robustez do site:** cache das consultas pesadas, descartado quando os dados mudam; tempo-limite nas consultas; cabeçalhos de segurança (CSP); limite de pedidos nas ações que gravam; erros de JSON e de tamanho respondidos com 400 e 413; rota `/api/saude` para conferir se o site e o MongoDB estão no ar.

## AliExpress e confiança

O AliExpress entra pela página pública de busca, sem chave. Também dá para cadastrar um anúncio dele pela página Confiança.

Cada anúncio recebe nota de 0 a 100 (`src/coletor/confianca.js`): vendas valem 40, avaliações 40 e tempo no site 20. É barrado quem tem menos de 20 vendas, menos de 4,5 estrelas, menos de 30 dias, é pré-venda ou custa menos de 55% da mediana das lojas brasileiras. A nota filtra, mas não garante a compra.

## Limites conhecidos

- Os preços não incluem frete nem imposto de importação. No AliExpress podem incluir desconto de novo usuário.
- O AliExpress mostra uma amostra diferente a cada busca e limita coletas seguidas. Um anúncio que não reaparece vale por 3 dias.
- O modelo, o material, a cor e a linha são deduzidos do título do anúncio, e alguns podem sair errados. Títulos com dois materiais (como "PLA Flex") e compósitos (fibra de carbono, nylon) ficam de fora.
- Filamento sem peso no título é contado como 1 kg. Carretéis abaixo de 750 g ficam de fora, menos no TPU, em que 500 g é o tamanho comum.
- O desconto depende do preço riscado que a própria loja informa.
- O preço no Pix é calculado em quatro lojas: 10% de desconto na 3D Lab, na 3D Prime e na Creality; na 3D Fila o preço lido já é o do Pix e o do cartão é estimado com 8% a mais.
- Os leitores dependem do formato atual de cada site. Se uma loja mudar, a coleta avisa e mantém os dados anteriores.
