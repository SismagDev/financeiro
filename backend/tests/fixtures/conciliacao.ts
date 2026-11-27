export function fixtureOfx(fitid='gasolina',value='-50.00',account='4840273082',memo='Gasolina') {
    return `<OFX><CURDEF>BRL<BANKACCTFROM><BANKID>0341<ACCTID>${account}</BANKACCTFROM><BANKTRANLIST><DTSTART>20261001<DTEND>20261031<STMTTRN><DTPOSTED>20261010120000[-3:BRT]<TRNTYPE>${Number(value)>0?'CREDIT':'DEBIT'}<TRNAMT>${value}<FITID>${fitid}<MEMO>${memo}</STMTTRN></BANKTRANLIST></OFX>`;
}
