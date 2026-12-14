# Auditoria final do Financeiro

12/12/2026 · Revisão local, sem publicação

## Parecer

**Recomendo homologação controlada antes da liberação geral.** Os fluxos financeiros e de acesso exercitados passaram nos testes locais. Faltam o TXT real, os layouts dos clientes e a validação do ambiente de publicação.

Usei PostgreSQL 18 temporário com a estrutura do backup e dados fictícios. Apliquei as migrations existentes 018 e 019 somente nessa instância. Nenhuma migration nova, alteração de dados reais, push ou deploy.

## Achados e correções

| Gravidade estimada | Problema | Correção e impacto |
| --- | --- | --- |
| Alta | Troca de senha ou desativação podia persistir se a revogação de sessões falhasse. | Uma única instrução SQL altera o usuário e encerra as sessões dele. A edição de nome preserva as sessões. |
| Alta | A API aceitava criar conta parcial ou paga sem baixa correspondente e com saldo positivo. | Rejeita essas combinações e determina a situação pelo fluxo de baixa. Conta com líquido zero continua quitada. |
| Alta | Trocar o tipo ou plano de uma conta podia deixar o plano incompatível. | A edição valida plano efetivo, tipo e empresa mesmo que apenas o tipo seja enviado. O plano consultado fica protegido durante a transação. |
| Alta | Uma resposta atrasada no painel podia mostrar usuários da empresa anterior e manter a seleção ao trocar de empresa. | A troca limpa a seleção, ignora respostas antigas e bloqueia os vínculos durante a operação. Em caso de erro, oferece nova tentativa. |
| Média | Valores com fração de centavo admitiam arredondamentos divergentes. | Cadastro, edição e baixas passam pela validação monetária com precisão de centavos. |
| Média | CORS amplo em desenvolvimento, leitura global de texto até 50 MB sem consumidor identificado e mensagens técnicas de erro. | Restrição de origens, verificação de origem em escritas, remoção do leitor de texto ocioso, mensagens genéricas e cabeçalhos nosniff e DENY na API. |
| Média | Dois alertas do npm ligados ao nodemon e minimatch. | Override restrito ao nodemon com minimatch 11.0.12 no lockfile. Conferido o reconhecimento de arquivos TypeScript no Node 24. |
| Média | A busca de origens na conciliação recarregava transferências a cada tecla e mantinha a seleção anterior. | A busca limpa o recebimento selecionado, agrupa teclas próximas por 200 ms e ignora respostas antigas. |
| Baixa | Escape podia ser consumido pela lista fechada e Enter podia fechar uma busca ainda em andamento. | Escape fica disponível ao modal quando a lista está fechada. Enter durante uma busca digitada preserva a lista até a resposta. |

A gravidade indica impacto potencial. Não investiguei incidentes em produção.

## Cobertura e desempenho

A inspeção de código e os testes abrangeram autenticação, empresas, administração, cadastros, bancos, planos, formas de pagamento, lançamentos, parcelas, baixas, estornos, funcionários, vales, caixa, importações, conciliação, listagens, indicadores e relatórios. Revisei padrões de permissões, parametrização SQL, validação Zod, transações, renderização de conteúdo, modais e respostas assíncronas. A revisão visual foi direcionada. Mantive fontes, ícones e paleta.

Na conciliação, a digitação deixou de consultar transferências. Após gravar, recursos e transferências são atualizados em paralelo. O painel usa um conjunto de IDs para filtrar usuários já vinculados. São melhorias observáveis no código, sem medição ponta a ponta.

O EXPLAIN ANALYZE usou cópias temporárias com mais 6.000 contas e 36.000 baixas. Os números comparam a ausência e a presença dos índices **já existentes** da migration 010. Não medem ganhos desta alteração nem o tempo em produção.

| Consulta | Sem o índice avaliado | Com o índice |
| --- | ---: | ---: |
| Contas por período | 0,706 ms | 0,226 ms |
| Pagamentos por conta | 2,643 ms | 0,152 ms |
| Recebimentos por conta | 1,584 ms | 0,150 ms |

## Validações executadas

- npm test no backend com 116 aprovações, nenhuma falha e um teste ignorado por ausência de DAILY_CASH_TXT. As 13 regressões de segurança passaram novamente após a correção final da consulta de usuário.
- PostgreSQL e HTTP com paginação, isolamento entre empresas (218 verificações aprovadas), caixa diário, importações de caixa e Access, planos, ajustes, conciliação, preferências, bancos e revogação de sessões. As novas regressões cobrem plano incompatível, fração de centavo, situação sem baixa e falha na revogação.
- Duas criações com o mesmo UUID e duas baixas simultâneas de R$ 70 sobre R$ 100. Uma criação e uma baixa foram aceitas. As demais receberam conflito. A conta ficou parcial com R$ 30 em aberto.
- Vales com reenvio simultâneo, conflito de conteúdo, baixa, bloqueio de edição, reversão e nova edição. API compilada com origens, cabeçalhos e respostas 400, 403 e 413.
- Chromium com API simulada em modais de empresas (36 cenários), criação de contas, combobox e baixa, filtros de caixa, conciliação e painel administrativo. A resposta da empresa A chegou depois da B e a tela manteve B.
- A primeira verificação de teclado apontou uma regressão na reabertura da lista. O lint detectou uma atualização no efeito do painel e a integração de sessões detectou um parâmetro SQL incorreto durante a implementação. Corrigi os três e as verificações afetadas passaram.
- Lint do frontend, builds do backend e frontend e git diff --check aprovados. Não há script de lint no backend. npm audit sem alertas na raiz, no frontend e no backend após a correção.

## Limitações e homologação

- A cobertura foi representativa. Não exercitei todas as combinações de tela, perfil, navegador, dispositivo físico e falha de rede. Não houve teste de carga sustentada nem auditoria da infraestrutura de produção.
- O cenário de seis dias negativos depende do TXT real. Os casos sintéticos passaram. Validar também extratos e arquivos de cartões usados pelos clientes.
- Conferir FRONTEND_URL com a origem exata, inclusive protocolo e porta, sobretudo para desenvolvimento em rede local. Localhost e loopback continuam permitidos em desenvolvimento. Conferir proxy e cookies seguros em HTTPS antes de publicar. O override de desenvolvimento requer Node 20 ou 22 em diante.
- A proteção de reenvio por UUID depende da reutilização do identificador. A revisão não garante prevenção de sobrescritas em todas as edições simultâneas. Não houve saneamento retroativo de registros.

## Arquivos relevantes

- backend/src/auth/auth.controller.ts, backend/src/auth/auth.service.ts, backend/src/admin/admin.service.ts e backend/src/server.ts.
- backend/src/lancamentos/lancamentos.routes.ts, lancamentos.service.ts, launch-values.ts e backend/src/resources/settlement-resource.ts.
- frontend/src/components/Combobox.tsx, frontend/src/pages/AdminPage.tsx e frontend/src/pages/ReconciliationPage.tsx.
- backend/tests/account-improvements.audit.ts, backend/tests/session-revocation.audit.ts, backend/package.json e backend/package-lock.json.

**Commit sugerido** — Corrige validação de contas e baixas, revogação de sessões e concorrência no painel administrativo
