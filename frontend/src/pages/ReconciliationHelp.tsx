export { ContextHelp as ReconciliationHelp } from "../components/ContextHelp";

export function ImportReviewHelp({category,format}:{category:string;format:string}) {
    return <>
        <p><strong>Novo</strong> será importado. <strong>Existente</strong> já foi identificado e não será incluído de novo. Um <strong>conflito</strong> ocorre quando o mesmo identificador aparece com dados de comparação diferentes. O lote não resolve conflitos.</p>
        {category==='banco'?<>
            <p>Na mesma empresa e conta, o sistema usa {format==='ofx'?<>o identificador bancário <strong>FITID</strong></>:<>a coluna <strong>Identificador</strong> mapeada no CSV</>}. Sem ele, compara o dia, o valor com sinal, {format==='ofx'?'a descrição formada por NAME e MEMO e o número do cheque (CHECKNUM)':'o histórico e o documento mapeados'}. No texto da descrição, ignora diferenças de maiúsculas, acentos e espaços repetidos.</p>
            {format==='ofx'&&<p>O saldo (LEDGERBAL) não identifica lançamentos. Uma mudança só no saldo já torna o arquivo diferente.</p>}
        </>:<>
            <p>Na mesma empresa, adquirente e estabelecimento, {format==='rede'?'o relatório da Rede usa primeiro ID Transação, depois TID e, na falta dos dois, a data com NSU/CV e número da autorização':'o CSV usa o identificador mapeado, depois o TID, se mapeado, ou a data com NSU e autorização'}.</p>
            <p>A comparação considera data, estabelecimento, situação da venda, bruto atualizado ou original, líquido, MDR, antecipação, outras taxas, total de taxas, previsão de repasse, prazo, número de parcelas, lote, bandeira e modalidade. Vendas negadas ficam fora da prévia.</p>
        </>}
        <p>Sem identificador estável, a ordem entre ocorrências iguais também conta. Por exemplo, a segunda ocorrência é comparada à segunda, mesmo que esteja em outra linha. Sem correspondência, o registro é novo.</p>
        <p><strong>Ambíguo</strong> significa que houve correspondência sem identificador estável em um arquivo de conteúdo diferente. Pode ser a mesma operação ou outra igual. Reenviar o arquivo idêntico para a mesma origem não exige essa decisão para registros já reconhecidos.</p>
        <p>Escolha <strong>É um registro já importado</strong> para não incluí-lo ou <strong>É outro registro legítimo</strong> para importar uma nova ocorrência. Uma escolha incorreta pode omitir ou duplicar um lançamento. <strong>Revisar</strong> devolve a linha às pendências.</p>
        <p>A marcação em lote considera existentes todos os ambíguos pendentes, inclusive os ocultos por filtros ou em outras páginas. Desfazer preserva escolhas individuais. Atualize a prévia e confira o resumo antes de confirmar.</p>
    </>;
}


export function ReconciliationScoreHelp({ cards, toleranceDays }: { cards: boolean; toleranceDays?: number }) {
    return <>
        <p>Use os pontos para decidir quais sugestões revisar primeiro.</p>
        {cards ? <>
            <h3>Conciliação de cartões · até 115 pontos</h3>
            <ul>
                <li><strong>60 pontos</strong> se o banco de destino coincide e os líquidos disponíveis de um ou mais recebíveis somam o saldo do depósito.</li>
                <li><strong>Data.</strong> +20 se todas as previsões coincidem com o depósito, +10 se ficam dentro da tolerância ou +5 se faltar previsão. Sem data informada, usamos o prazo em dias úteis. Se o prazo for desconhecido, usamos o primeiro dia útil após a venda.</li>
                <li><strong>+10 pontos</strong> pelo mesmo estabelecimento. Números divergentes impedem a sugestão.</li>
                <li><strong>+10 pontos</strong> se o crédito ocorrer no dia útil esperado para todas as vendas. “2 dias úteis” indica o segundo dia útil. “Até 2 dias úteis” aceita o primeiro e o segundo. A tolerância começa após o último dia do prazo.</li>
                <li><strong>+15 pontos</strong> se o histórico menciona a adquirente.</li>
            </ul>
            <p>Entram recebíveis aprovados, com saldo e sem revisão pendente. Se a sigla da Rede for reconhecida, a busca fica restrita à bandeira. Ajuste as siglas em <strong>Configurações → Bandeiras da Rede no extrato</strong>.</p>
            <p>Para o prazo de 31 dias por parcela, contamos 31, 62, 93 dias corridos e assim por diante, adiando vencimentos para o próximo dia útil. É possível receber mais de uma parcela por depósito. Em “Alocar”, informe o valor efetivamente recebido.</p>
            <p>Sem data informada, uma parcela no prazo ganha 5 pontos. Uma possível antecipação perde 1 ponto com taxa ou 15 sem taxa. Fora da previsão, descontamos 35 pontos. Em grupos, vale o menor ajuste.</p>
            <p>A análise conjunta prioriza fechar mais depósitos sem exceder os saldos. Os pontos ordenam as alternativas. Se mais de uma composição continuar possível, a sugestão fica <strong>ambígua</strong> e exige revisão. <strong>Alta confiança</strong> exige ao menos 90 pontos, busca completa e uma solução sem disputa pendente. Buscas limitadas ficam fora do lote.</p>
        </> : <>
            <h3>Conciliação bancária · até 100 pontos</h3>
            <ul>
                <li><strong>60 pontos</strong> pelos critérios obrigatórios de conta bancária, sentido (entrada ou saída) e valor disponível iguais.</li>
                <li><strong>Data.</strong> +25 no mesmo dia, +20 com um dia de diferença ou no primeiro dia útil após a baixa e +10 nos demais dias. A tolerância configurada continua valendo.</li>
                <li><strong>+15 pontos</strong> se todos os termos relevantes coincidirem ou se o nome do extrato tiver pelo menos três termos relevantes e aparecer inteiro, na mesma ordem, na descrição financeira. Coincidências parciais valem +10 por dois ou mais termos ou +3 por um. A comparação ignora acentos, números isolados e termos como PIX, enviado, boleto, pago e LTDA.</li>
                <li>Se os demais termos coincidirem, uma palavra de pelo menos seis letras pode variar em uma letra ou inverter duas letras vizinhas e manter os 15 pontos. Essa aproximação exige ao menos um termo igual e limita o total a 99 pontos.</li>
                <li>CPF ou CNPJ igual com nome compatível garante pelo menos 95 pontos. Documentos divergentes ou ambíguos limitam a nota a 79. Nomes sem confirmação suficiente exigem revisão individual.</li>
                <li>Com documento no extrato e um termo em comum, o histórico pode elevar a nota a 95. São necessários pelo menos três vínculos integrais ativos com a mesma descrição bancária, conta, sentido e descrição financeira, sem divergências.</li>
            </ul>
            <p><strong>Alta confiança</strong> exige identificação suficiente, 85 pontos ou mais e um único candidato sem disputa pendente. A busca por texto não remove concorrentes do mesmo período. Só o movimento de maior pontuação pode entrar no lote, sem empate. Vários candidatos ou uma busca limitada deixam a sugestão <strong>ambígua</strong>.</p>
        </>}
        <p>{toleranceDays !== undefined && <>Tolerância atual de <strong>{toleranceDays} {toleranceDays === 1 ? "dia" : "dias"}</strong>. </>}Confira os dados em <strong>Revisar sugestão</strong> antes de vincular.</p>
    </>;
}

export function AcquirerTransitHelp() {
    return <>
        <p>A adquirente, como a Rede, processa as vendas no cartão. O trânsito acompanha o dinheiro da venda até o repasse ao banco.</p>
        <p>Em <strong>Configurações → Adquirentes e contas de destino</strong>, cadastre a adquirente e marque as contas que recebem os repasses. O trânsito é criado ao salvar.</p>
        <p>Se já houver um valor conferido a receber, informe o saldo de abertura e a data no cadastro da adquirente.</p>
    </>;
}
