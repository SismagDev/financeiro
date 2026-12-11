export { ContextHelp as ReconciliationHelp } from "../components/ContextHelp";

export function ReconciliationScoreHelp({ cards, toleranceDays }: { cards: boolean; toleranceDays?: number }) {
    return <>
        <p>Use os pontos para decidir quais sugestões revisar primeiro.</p>
        {cards ? <>
            <h3>Conciliação de cartões · até 95 pontos</h3>
            <ul>
                <li><strong>60 pontos</strong> se o banco de destino coincide e os líquidos disponíveis de um ou mais recebíveis somam o saldo do depósito.</li>
                <li><strong>Data.</strong> +20 se todas as previsões coincidem com o depósito, +10 se ficam dentro da tolerância ou +5 se faltar previsão. Sem previsão, vale a data da venda, até o dia do depósito e dentro da tolerância.</li>
                <li><strong>+15 pontos</strong> se o histórico menciona a adquirente.</li>
            </ul>
            <p>Entram recebíveis aprovados, com saldo e sem revisão pendente. Se a sigla da Rede for reconhecida, a busca fica restrita à bandeira. Ajuste as siglas em <strong>Configurações → Bandeiras da Rede no extrato</strong>.</p>
            <p><strong>Alta confiança</strong> exige 90 pontos ou mais, combinação única e busca completa. Múltiplas combinações ou recebíveis sugeridos para outro depósito deixam a sugestão <strong>ambígua</strong>. Com busca limitada, uma sugestão sem ambiguidade fica como possível correspondência.</p>
        </> : <>
            <h3>Conciliação bancária · até 100 pontos</h3>
            <ul>
                <li><strong>60 pontos</strong> pelos critérios obrigatórios de conta bancária, sentido (entrada ou saída) e valor disponível iguais.</li>
                <li><strong>Data.</strong> +25 no mesmo dia ou +10 em outro dia dentro da tolerância.</li>
                <li><strong>+15 pontos</strong> por uma palavra em comum com mais de duas letras. A comparação ignora maiúsculas e acentos.</li>
            </ul>
            <p><strong>Alta confiança</strong> exige 85 pontos ou mais e um único candidato. Vários candidatos ou uma busca limitada deixam a sugestão <strong>ambígua</strong>.</p>
        </>}
        <p>{toleranceDays !== undefined && <>Tolerância atual de <strong>{toleranceDays} {toleranceDays === 1 ? "dia" : "dias"}</strong>. </>}Confira os dados em <strong>Revisar sugestão</strong> antes de vincular.</p>
    </>;
}

export function CardFeesHelp() {
    return <>
        <p>Ao conciliar todo o recebível, as taxas comprovadas no relatório vão para o plano de despesas de <strong>Configurações</strong>. A despesa fica quitada pelo desconto no repasse.</p>
        <p>Marque esta caixa para lançar taxas manualmente, por exemplo, de recebíveis conciliados antes da automação.</p>
    </>;
}

export function AcquirerTransitHelp() {
    return <>
        <p>A adquirente, como a Rede, processa as vendas no cartão. O trânsito acompanha o dinheiro da venda até o repasse ao banco.</p>
        <ol>
            <li>Em <strong>Configurações → Adquirentes e contas de destino</strong>, cadastre a Rede e marque as contas que recebem os repasses.</li>
            <li>Em <strong>Local de recursos</strong>, crie “Trânsito Rede” com o tipo <strong>Trânsito da adquirente</strong>. Selecione a Rede e deixe <strong>Banco</strong> em “Não se aplica”.</li>
        </ol>
        <p>Preencha o saldo de abertura e a data juntos, quando tiver conferido o valor a receber.</p>
    </>;
}
