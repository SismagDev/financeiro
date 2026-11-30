import { useId, useState, type ReactNode } from 'react';

export function ReconciliationHelp({ title, as: Heading = 'h3', control, children }: {
    title: string;
    as?: 'h2' | 'h3' | 'div';
    control?: ReactNode;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const id = useId();

    return <>
        <Heading className="recon-section-heading" aria-labelledby={control ? undefined : id + '-title'}>
            {control ?? <span id={id + '-title'}>{title}</span>}
            <button type="button" className="icon-button recon-help" aria-label={'Ajuda: ' + title}
                title={'Ajuda: ' + title} aria-expanded={open} aria-controls={id}
                onClick={() => setOpen(value => !value)}>?</button>
        </Heading>
        <div id={id} className="recon-help-content" hidden={!open}>{children}</div>
    </>;
}

export function CardFeesHelp() {
    return <>
        <p>Ao concluir o vínculo de um recebível, a Central contabiliza as taxas automaticamente no plano de despesas escolhido em <strong>Configurações</strong>.</p>
        <p>Se a venda foi de R$ 100 e a Rede depositou R$ 97, os R$ 3 comprovados no relatório viram uma despesa já quitada pelo desconto, sem uma saída separada no extrato.</p>
        <p>Use esta caixa para registrar taxas manualmente, por exemplo, de recebíveis conciliados antes da contabilização automática.</p>
    </>;
}

export function AcquirerTransitHelp() {
    return <>
        <p>Adquirente é a empresa que processa as vendas no cartão, como a Rede. O trânsito é o local onde o sistema acompanha o dinheiro entre a venda e o depósito na sua conta. Repasse é esse depósito feito pela adquirente.</p>
        <ol>
            <li>Na Central, abra <strong>Configurações</strong>. Em <strong>Adquirentes e contas de destino</strong>, cadastre a Rede e marque as contas bancárias em que ela deposita.</li>
            <li>Em <strong>Local de recursos</strong>, digite um nome como “Trânsito Rede” e escolha o tipo <strong>Trânsito da adquirente</strong>.</li>
            <li>No campo <strong>Adquirente (somente trânsito)</strong>, selecione a Rede. Deixe o campo Banco em “Não se aplica” e clique em <strong>Criar local</strong>.</li>
        </ol>
        <p>Saldo de abertura é o valor que você conferiu como ainda a receber naquela data. Se informar um saldo, preencha também a data. Se não tiver conferido, deixe os dois campos em branco.</p>
    </>;
}
