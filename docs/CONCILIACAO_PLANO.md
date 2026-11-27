# Central de Conciliação — plano de implementação

Código inspecionado: serviços de contas/baixas, Caixa Diário, composição da Gestão de Caixa, autenticação por sessão, middleware de empresa, migrations 003–016 e componentes React. Checkout inicialmente limpo.

1. **Dados**: migration 017 incremental; anexos privados no PostgreSQL; movimentos em centavos, vínculos parciais, adquirentes/estabelecimentos, locais de recursos, transferências, taxas e auditoria. Separar retenção de saída bancária. Substituir somente o índice de nomes bancários que impede várias contas. Aceite: dados antigos preservados e constraints por empresa.
2. **Importadores** (depende de 1 para persistência): OFX SGML/XML, UTF-8/1252; CSV com mapeamento reutilizável e Rede por nomes de colunas apresentados. Prévia sem escrita. Aceite: validação de conta, datas, moeda, identidades e conflitos sem sobrescrita.
3. **Conciliação bancária**: sugestões determinísticas, seleção manual múltipla/parcial, baixa de conta pendente e lançamento rápido pelos serviços existentes, histórico e reversão de vínculo. Aceite: transação única e impossibilidade de dupla alocação.
4. **Recursos/cartões**: locais bancários, físico e adquirente; transferências sem resultado; taxas quitadas por retenção sem saída de banco; repasses por alocação de líquido. Aceite: receita bruta nunca criada pelo módulo, taxa contabilizada uma vez.
5. **Interface**: empresa única, bancos por agência/conta, listas simultâneas, anexos com prévia, cartões, configurações e histórico. Aceite: trocar empresa desmonta todo estado anterior; filtros e paginação; demonstração isolada.
6. **Validação/documentação**: testes de parser e regras, integração PostgreSQL em schema isolado, concorrência e interface com API sintética; lint/build e regressões existentes. Não lançar dados de teste nas empresas reais.

Riscos: não foram anexados OFX/CSV reais; layouts descritos exigem validação posterior com arquivos do cliente. Histórico do Caixa Diário não identifica automaticamente o numerário físico disponível ou a adquirente de cada recebimento: vínculos de trânsito devem ser explícitos, sem reclassificar histórico. Saldos de recursos precisam de abertura conferida; ausência de abertura não pode ser apresentada como saldo real.

Migrations devem ser verificadas em schema isolado antes de aplicar ao banco configurado. O executor atual reaplica todos os arquivos; a 014 precisa respeitar a evolução do índice feita pela 017.
