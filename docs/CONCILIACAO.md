# Central de Conciliação Financeira

## Situação da entrega

Módulo integrado ao projeto em `/conciliacao`, com operações persistentes, transações e restrições no PostgreSQL. A migration `017_conciliacao.sql` foi aplicada ao banco configurado em 18/11/2026. Nenhuma conta, baixa, venda ou transferência de teste foi criada nas empresas reais.

**Não considerar homologação integral do prompt concluída.** Os fluxos bancário, taxas, trânsito e repasse descritos abaixo foram executados em schema isolado. Os arquivos reais mencionados no pedido não foram anexados: o anexo contém somente o texto da especificação. Há limitações funcionais explicitadas ao final, além da validação pendente com esses arquivos.

## Uso

1. Reinicie o backend que estiver executando código antigo. Abra **Conciliação Financeira** no menu.
2. Escolha uma empresa. Se apenas uma estiver marcada globalmente, ela será sugerida. Com múltiplas empresas globais, a escolha específica é obrigatória. O filtro coletivo da topbar fica oculto nesta página.
3. Use **Demonstração** para ver os exemplos simulados. Ela não faz requisições de escrita.
4. Confira agência/conta em **Bancos**. O código bancário é opcional, mas, quando cadastrado, também é validado contra o OFX. Cadastros sem agência/conta continuam permitidos, porém não podem importar extrato.
5. Em **Gerenciar anexos**, selecione categoria, conta/adquirente e arquivo. Leia a prévia e só então confirme a importação. Importar não cria contas ou baixas.
6. Selecione bancos pelos cartões; contas da mesma instituição aparecem separadas. Os filtros de bancos são guardados por empresa na sessão do navegador.
7. Na aba bancária, revise sugestões ou marque um movimento à esquerda e baixas à direita. Os valores selecionados podem ser reduzidos para alocações parciais. A soma não pode ultrapassar nenhum dos saldos.
8. Para conta pendente, selecione o movimento e clique **Baixar e conciliar** na conta. Para conta ausente, clique **Lançar** no movimento. Vencimento e competência pertencem à conta; a baixa usa o dia efetivo do extrato.
9. Consulte vínculos no histórico e use **Desfazer somente vínculo** quando necessário. Isso não exclui a conta ou a baixa.

## OFX, CSV e anexos

- OFX genérico SGML/XML: BANKID, BRANCHID, ACCTID, moeda, período e registros originais. Itaú `0341` admite ACCTID concatenado; `0403` e `0542` funcionam com campos separados. Outros códigos usam identificação separada genérica. Não usa o nome de exibição como identidade.
- NAME e MEMO são guardados separadamente e combinados sem repetição. Texto normalizado serve para pesquisa/sugestão, não como identidade isolada.
- Dia bancário não é convertido pelo horário. O timestamp com offset é guardado separadamente; horários sem offset não são apresentados como instantes comprovados.
- Leitura UTF-8 estrita com recuperação Windows-1252; arquivo binário, conteúdo XML com entidades/DOCTYPE, estrutura truncada, moeda não BRL e valores inválidos são rejeitados. Limites: 5 MB e 20.000 linhas.
- CSV bancário: mapeamento de data, histórico, valor ou crédito/débito, identificador e documento; delimitador, encoding, cabeçalho e formato de data. Agência/conta exigem conferência assistida explícita.
- CSV de adquirentes: bruto, atualizado, líquido, componentes/total de taxas, estabelecimento, status, bandeira, modalidade, parcelas e previsão de repasse. **Rede** usa o cabeçalho descrito no pedido. **Mercado Pago** e outras instituições usam mapeamento genérico. Modelos são salvos por empresa; não há alegação de homologação de layouts não fornecidos.
- Campos monetários ausentes permanecem `null`; zero informado permanece zero. Vendas negadas/canceladas/chargebacks são preservadas com seu status e não viram recebíveis aprovados.
- Conteúdo original em BYTEA, privado no PostgreSQL, sem diretório público de uploads. Downloads usam a mesma autorização por empresa. Nomes originais nunca são caminhos de arquivo no servidor.
- Arquivamento é lógico e auditado. Mantém conteúdo, movimentos e vínculos. Não há exclusão física automática.

## Antiduplicação e concorrência

- Hash SHA-256 identifica arquivo repetido **no escopo da conta/adquirente**.
- Banco: chave única por empresa + UUID da conta cadastrada + FITID. A hora não participa dessa identidade. Reexportação com horário diferente é reconhecida.
- Mesmo FITID com dia, valor ou descrição incompatíveis produz conflito e bloqueia a confirmação inteira; não sobrescreve registros antigos.
- Sem FITID, usa assinatura + ocorrência dentro do arquivo para preservar movimentos legítimos iguais. Colisões em outro arquivo exigem decisão manual na prévia: existente ou outro registro legítimo. Identidades sem garantia continuam pendentes de revisão antes do vínculo.
- Cartão: empresa + adquirente + estabelecimento + ID/TID; na ausência destes, NSU + autorização + dia. Sem identificadores suficientes, a revisão é obrigatória.
- Confirmação exige o digest da prévia atual. Se cadastros, importações concorrentes ou decisões mudarem o resultado, exige outra prévia.
- Trava transacional por empresa serializa escritas compostas; constraints únicas e triggers de alocação conferem novamente empresa, banco, sentido e valor. Duas requisições não conseguem usar o mesmo saldo.
- Baixas conciliadas e formas de pagamento com vínculos/retenções ficam protegidas de alterações que invalidariam os vínculos.

## Sugestões e vínculos

Algoritmo determinístico: mesmo banco/sentido/valor = 60 pontos; mesma data = +25, proximidade dentro da tolerância = +10; termo relevante na descrição = +15. Mais de um candidato torna a sugestão ambígua. Candidatos fora da página atual também são considerados para não declarar confiança falsa. Acima do limite de candidatos, a classificação permanece ambígua.

Na aba **Conciliação de cartões**, a busca também considera o nome da adquirente cadastrada. Buscar `Rede` mantém os recebíveis dessa adquirente e os depósitos nas contas de destino configuradas, inclusive depósitos com histórico genérico. Listagem e indicadores usam o mesmo critério de busca.

Os depósitos são comparados automaticamente com líquidos disponíveis de recebíveis aprovados, sem pendência de revisão, da mesma empresa e de adquirentes que tenham aquela conta como destino. Sugere recebíveis individuais, grupos por data/bandeira/modalidade/lote e composições pequenas de um mesmo estabelecimento. A previsão de repasse prevalece sobre a data da venda. Sem previsão, usa proximidade pela venda somente como possibilidade, explicando a ausência do prazo. A tolerância reutiliza `dias_tolerancia` da empresa. Não presume recebimento em D+1.

Clique em **Revisar sugestão de cartões** para selecionar os recebíveis correspondentes e trazê-los destacados ao topo da lista da direita, inclusive componentes fora da página atual. Confira a composição nas duas listas e use **Vincular selecionados** para confirmar pelo vínculo transacional e pelas proteções de saldo/banco/empresa já existentes. Abrir, pesquisar, sugerir ou cancelar não grava conciliações. Combinações concorrentes ou recebíveis disputados por depósitos aparecem como ambíguos. Busca limitada não recebe classificação de alta confiança.

Limites da sugestão: até 5.001 candidatos consultados, cinco composições apresentadas por depósito, cem recebíveis por composição confirmável e busca de subconjuntos para grupos de até dezoito itens, com limite de estados/operações. Grupos completos maiores podem ser sugeridos sem alegar busca exaustiva. Casos sem composição encontrada continuam disponíveis para revisão manual.

Sugestões nunca geram contas, baixas ou conciliações sozinhas. **Revisar sugestão** prepara a seleção. O usuário confirma o vínculo e pode rejeitar sugestões, com persistência por empresa. O lote de sugestões únicas de baixas existentes é opcional (`confirmar_lote` nas regras avançadas); destinos disputados por dois movimentos não entram nesse lote.

Vínculo registra valor em centavos, autor e horário. Um movimento admite várias baixas e uma baixa admite vários movimentos, respeitando saldos restantes. Conciliação parcial continua nas pendências. Conciliação completa sai delas e permanece no histórico. Baixar/criar/vincular usa a mesma transação, reutilizando `createLaunches` e `createSettlement`.

## Receita, retenção, trânsito e Gestão de Caixa

O módulo **não cria receitas de vendas de cartão**. As receitas continuam no Caixa Diário/Contas.

Locais de recursos: banco, caixa físico e trânsito da adquirente. Ao salvar a adquirente, o sistema cria o trânsito automaticamente. Se um cadastro anterior ainda estiver sem trânsito, ele é criado ao salvar a adquirente ou ao confirmar o primeiro repasse. Não se presume que as baixas históricas em dinheiro/cartão ainda representem recursos disponíveis. Em **Recursos e transferências → Identificar recursos já recebidos**, associe explicitamente uma baixa existente ao local correto. O valor e a data da baixa original são preservados; a Gestão de Caixa identifica o recurso no local escolhido.

Uma abertura informada é conferida pelo usuário, não inventada. Sem abertura, a central exibe movimento conhecido e **saldo não verificado**. Caixa físico exige abertura e disponibilidade para depósito; verifica também se uma saída retroativa deixaria datas posteriores negativas.

Taxas:

- Seleção explícita de plano a pagar/ambos da mesma empresa.
- Agrupamento diário ou mensal, separando adquirente, estabelecimento, bandeira, modalidade e categoria.
- MDR, antecipação, outras e não discriminadas têm identidades próprias por venda. Nova importação contabiliza somente itens ainda não registrados; nunca aumenta silenciosamente uma conta já quitada.
- Confirmação da retenção cria baixa por **Retenção pela adquirente**, sem banco, com `natureza_financeira='retencao'`. Sem confirmação, cria a despesa pendente.
- Gestão de Caixa global apresenta a retenção no recurso virtual. Filtro por conta bancária exclui essa baixa. Assim a taxa reduz recursos/resultado sem descontar novamente do banco.
- Total de taxas diferente dos componentes fica em revisão. É possível conferir os valores e justificar a categoria não discriminada na tela de revisão. Bruto − taxas precisa conferir com líquido para liberar a operação.
- Contratos MDR opcionais são configurados por adquirente/estabelecimento, bandeira, modalidade, parcelas e vigência. Sem contrato único aplicável, a taxa fica **não verificada**, mesmo que a matemática confira.

Conciliar o líquido do cartão com um depósito cria vínculo persistente e um repasse do trânsito para o banco, sem receita adicional. Reverter esse vínculo também estorna o repasse gerado por ele; receitas e taxas permanecem preservadas.

Transferências próprias usam entidade específica, sem contas artificiais a pagar/receber. Saída e entrada têm datas independentes. Uma ponta pode ficar pendente; depois pode receber data e vínculo ao extrato pela aba Recursos. Gestão de Caixa mostra as duas pontas; transferências completas têm efeito agregado zero. Desfazer somente o vínculo de uma transferência criada manualmente não desfaz a transferência financeira.

## Demonstrações

### Bruto R$ 100 → taxa R$ 3 → Itaú R$ 97

1. **Caixa Diário / Contas**: já existe receita R$ 100 com recebimento. Não recriá-la.
2. **Configurações da conciliação**: cadastrar a adquirente, vincular a conta Itaú de destino e informar, no cadastro da adquirente, abertura conferida zero anterior à venda para este cenário isolado. O trânsito é criado automaticamente.
3. **Recursos**: classificar a baixa existente de R$ 100 no trânsito. Não fazer isso indiscriminadamente no histórico real.
4. **Anexos**: importar o relatório bruto 100/MDR 3/líquido 97 e o extrato com depósito 97.
5. **Cartões**: selecionar a taxa, escolher plano e confirmar retenção comprovada. **Contas a pagar / Baixas** passam a mostrar a despesa R$ 3 quitada.
6. **Cartões**: vincular o recebível R$ 97 ao depósito. **Recursos** mostra repasse R$ 97, trânsito 100 − 3 − 97 = 0. Banco aumenta 97, receita continua 100.

### Gasolina R$ 50

Na aba bancária, revisar a sugestão de uma saída R$ 50 e a baixa de Gasolina já existente. Confirmar vínculo. Não cria outra baixa.

### Tarifa R$ 10

No movimento de saída, clicar Lançar, conferir descrição/vencimento/plano e selecionar forma do banco. Confirmar cria conta, baixa de R$ 10 na data do extrato e vínculo, juntos.

### Cora R$ 500 → Itaú R$ 500

Cadastrar os dois locais bancários. Selecionar saída Cora e entrada Itaú. Em Transferência interna, indicar origem/destino, valor, datas e histórico. As duas pontas ficam vinculadas, sem receita/despesa. Se a entrada ainda não existir, confirmar apenas a saída e completar a entrada depois.

## Dados e arquivos principais

Migration 017: `conciliacao_config`, `conciliacao_adquirentes`, `conciliacao_locais`, `conciliacao_origens`, `conciliacao_anexos`, `conciliacao_movimentos`, `conciliacao_cartoes`, `conciliacao_transferencias`, `conciliacao_vinculos`, `conciliacao_repasses`, `conciliacao_rejeicoes`, `conciliacao_taxas`, `conciliacao_auditoria`. UUID e empresa nas referências; centavos inteiros; datas novas TIMESTAMPTZ. Não modifica valores financeiros históricos.

Evoluções em cadastros existentes: código bancário opcional, identificação de retenção nas baixas e substituição do índice que impedia nomes bancários repetidos. A migration 014 reconhece a evolução para continuar compatível com o runner que reaplica migrations.

Backend: `src/conciliacao/` (schemas Zod, importadores, correspondências, serviços e rotas); integrações em `server.ts`, `resources/list.service.ts` e cadastro de bancos. Frontend: `pages/Reconciliation*`, tipos, menu/rota em `App.tsx`/`resources.ts`, rótulo bancário compartilhado em `utils/banks.ts` e seletores existentes.

## Verificação e teste seguro

```powershell
cd backend
npm test
npx tsx tests/conciliacao-db.audit.ts
npx tsx tests/conciliacao-ui.audit.ts
```

A auditoria SQL cria um schema aleatório sem `public` no search_path de execução dos serviços, clones vazios e sequência própria; executa operações e remove somente esse schema no finally. Não usar uma empresa real para testes. A auditoria UI usa API simulada e frontend local em `127.0.0.1:5186` (ou `AUDIT_FRONTEND_URL`).

Resultados: suíte unitária/regressões, auditoria SQL real e auditoria Chromium desktop/mobile executadas. A SQL cobre prévia sem escrita, duas contas Itaú, repetição, isolamento, sugestão, importação/alocação concorrentes, parcialidade, proteção de baixa/forma, reversão, lançamento rápido, retenção, trânsito 100/3/97, estorno de repasse, caixa físico e Gestão de Caixa/dashboard. Lint e compilação devem ser executados após mudanças.

Verificação após as sugestões de cartões: `npm test` — **108 aprovados, 1 ignorado, 0 falhas**, incluindo nove testes específicos do novo algoritmo. `conciliacao-db.audit.ts` — aprovado, incluindo busca por adquirente, depósito genérico e grupo de recebíveis além da primeira página. `conciliacao-ui.audit.ts` — aprovado, incluindo pesquisa Rede, revisão/cancelamento, confirmação de composição e retorno da rolagem após o modal em desktop/mobile. A regressão `quick-settlement-ui.audit.ts` foi aprovada na entrega anterior. Lint sem erros/avisos. TypeScript backend/frontend e bundle Vite aprovados com os destinos alternativos abaixo.

Builds padrão encontraram restrições de escrita já existentes em `backend/dist` e no cache TypeScript em `frontend/node_modules/.tmp`. Validação feita com backend compilado em `%TEMP%/financeiro-conciliacao-backend`, frontend com `tsc --noEmit --incremental false` e bundle Vite em `%TEMP%/financeiro-conciliacao-frontend`. Não se alteraram permissões dessas pastas.

## Limitações concretas / critérios ainda pendentes

- Homologação de arquivos reais Itaú/Cora/InfinitePay/Rede/Mercado Pago, inclusive o arquivo Rede de 198 linhas e totais do pedido. Fixtures são representativas, não esses arquivos reais.
- CSV de adquirente assume uma linha normalizada de venda/recebível. Um mesmo ID de venda repetido por parcela, relatórios mistos de venda/taxa/repasse e cronogramas precisam de adaptador/mapeamento semântico adicional. Há alocação parcial de líquido, mas não um editor de agenda de parcelas.
- Cancelamentos, chargebacks e alterações posteriores de uma venda são preservados/sinalizados e não sobrescrevem contabilização. Ainda não existe o fluxo completo de ajustes compensatórios de despesas/recebíveis já contabilizados.
- Expandir lançamento oferece documento e observações no fluxo rápido; não incorpora todas as opções do formulário normal de Contas (como parcelamento). O serviço de criação é o mesmo.
- O histórico de vínculos permite reversão segura. Reverter baixa/conta criada, estornar transferência manual, reclassificar uma origem já usada ou reabrir taxa já contabilizada ainda não têm ações dedicadas na central; não há exclusão financeira implícita.
- Configurações avançadas e contratos usam editor JSON validado; não há formulário visual completo para todos os campos de contrato/planos por categoria.
- Saldos finais OFX e campos brutos CSV são preservados nos metadados/originais. Falta a tela completa de comparação saldo inicial informado × movimentos × saldo final informado × saldo controlado. Saldos iniciais ausentes nunca são inferidos.
- Busca/paginação das duas listas compartilha página/filtros; sugestões consideram candidatos além da página, mas a seleção manual trabalha com a página visível. Anexos e transferências têm limite de consulta de 200; a prévia usa páginas de 100 linhas.
- A demonstração na página é explicativa e isolada. Os cenários financeiros persistentes são exercitados pela auditoria SQL, não por uma empresa demonstrativa gravada no banco real.
- Não há cobertura de todos os casos obrigatórios do prompt, nem validação de desempenho com arquivos reais grandes. Estes pontos impedem declarar a central integralmente pronta para uso comercial sem a continuidade da homologação/implementação.

Sugestão de commit: `feat: integrar central de conciliacao bancaria e de adquirentes`
