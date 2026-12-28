import { hash } from './importadores';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { attachCurrentUser, requireRole } from '../middlewares/auth';
import { requireEmpresa } from '../middlewares/empresa';
import { SettlementError } from '../lancamentos/settlement.service';
import { formatarErroZod } from '../utils/zod';
import * as schema from './conciliacao.schemas';
import * as service from './conciliacao.service';

const router=Router();
router.use(attachCurrentUser,requireEmpresa);
router.use((req,res,next)=> {if(req.query.empresas!==undefined) return res.status(400).json({message:'Conciliação exige uma única empresa'});next();});
const write=requireRole('admin','contador','comum');
const uuid=z.string().uuid();
function action(fn:(req:Request,res:Response)=>Promise<unknown>) {
    return async(req:Request,res:Response)=>{try{await fn(req,res);}catch(e){
        if(e instanceof z.ZodError) return res.status(400).json(formatarErroZod(e));
        if(e instanceof SettlementError) return res.status(e.status).json({message:e.message});
        const code=(e as {code?:string}).code;
        if(code && ['23505','23503','23514','P0001','40001','40P01'].includes(code)) return res.status(409).json({message:code==='P0001'?(e as Error).message:'Os dados foram alterados, estão vinculados ou são incompatíveis. Atualize a página e revise a operação.'});
        console.error('Conciliação:',e instanceof Error?e.message:'Erro interno');
        return res.status(500).json({message:'Não foi possível concluir a conciliação. A operação financeira foi revertida.'});
    }};
}
router.get('/dados',action(async(req,res)=>res.json(await service.dadosIniciais(req.empresaId!))));
router.get('/recursos',action(async(req,res)=>res.json(await service.recursos(req.empresaId!))));
router.get('/origens',action(async(req,res)=>res.json(await service.origensDisponiveis(req.empresaId!,z.string().max(200).default('').parse(req.query.busca)))));
router.get('/transferencias',action(async(req,res)=>res.json(await service.listarTransferencias(req.empresaId!))));
router.post('/origens',write,action(async(req,res)=>{const p=z.object({recebimento_id:uuid,local_id:uuid}).strict().parse(req.body);res.json(await service.classificarOrigem(req.empresaId!,req.currentUser!.id,p.recebimento_id,p.local_id));}));
router.post('/transferencias/:id/entrada',write,action(async(req,res)=>res.json(await service.confirmarEntrada(req.empresaId!,req.currentUser!.id,uuid.parse(req.params.id),z.object({data:z.string().date()}).strict().parse(req.body).data))));
router.get('/',action(async(req,res)=>{
    const result = await service.listar(req.empresaId!,schema.listSchema.parse(req.query));
    const lote = result.loteBanco ?? result.lote;
    res.json(lote ? {lote, previa:hash(JSON.stringify(lote))} : result);
}));
router.get('/cartoes',action(async(req,res)=>res.json(await service.listarCartoes(req.empresaId!,schema.listSchema.parse(req.query)))));
router.get('/cartoes/resumo',action(async(req,res)=>res.json(await service.resumoCartoes(req.empresaId!,schema.listSchema.parse(req.query)))));
router.get('/historico',action(async(req,res)=>{const q=schema.listSchema.parse(req.query);res.json(await service.historico(req.empresaId!,q.pagina,q));}));
router.get('/auditoria',action(async(req,res)=>res.json(await service.auditoria(req.empresaId!,z.coerce.number().int().min(1).max(100000).default(1).parse(req.query.pagina)))));
router.get('/anexos',action(async(req,res)=>res.json(await service.anexos(req.empresaId!))));
router.get('/anexos/:id',action(async(req,res)=>{
    const r=await service.arquivo(req.empresaId!,uuid.parse(req.params.id));
    res.setHeader('Content-Type','application/octet-stream'); res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','no-store');
    res.setHeader('Content-Disposition',`attachment; filename*=UTF-8''${encodeURIComponent(r.nome)}`);res.send(r.conteudo);
}));
router.post('/importar',write,action(async(req,res)=>res.json(await service.importar(req.empresaId!,req.currentUser!.id,schema.importSchema.parse(req.body)))));
router.post('/vinculos',write,action(async(req,res)=>{
    const input = schema.linkSchema.parse(req.body);
    res.status(201).json(await service.vincular(req.empresaId!,req.currentUser!.id,'alocacoes' in input ? input.alocacoes : input,'alocacoes' in input ? input.revisao_cartoes : undefined));
}));
router.post('/sugestoes/rejeitar',write,action(async(req,res)=>{const p=z.object({movimento_id:uuid,alvo_id:uuid,origem:z.enum(['movimentacoes','recebimentos','lancamentos'])}).strict().parse(req.body);res.json(await service.rejeitarSugestao(req.empresaId!,req.currentUser!.id,p.movimento_id,p.alvo_id,p.origem));}));
router.post('/lancar',write,action(async(req,res)=>res.status(201).json(await service.lancar(req.empresaId!,req.currentUser!.id,schema.quickSchema.parse(req.body)))));
router.post('/vinculos/:id/desfazer',write,action(async(req,res)=>res.json(await service.desfazer(req.empresaId!,req.currentUser!.id,uuid.parse(req.params.id),schema.reverseSchema.parse(req.body).motivo))));
router.post('/movimentos/:id/revisar',write,action(async(req,res)=>res.json(await service.revisar(req.empresaId!,req.currentUser!.id,uuid.parse(req.params.id),schema.reverseSchema.parse(req.body).motivo,false))));
router.post('/movimentos/:id/ignorar',write,action(async(req,res)=>res.json(await service.revisar(req.empresaId!,req.currentUser!.id,uuid.parse(req.params.id),schema.reverseSchema.parse(req.body).motivo,true))));
router.post('/transferencias',write,action(async(req,res)=>res.status(201).json(await service.transferir(req.empresaId!,req.currentUser!.id,schema.transferSchema.parse(req.body)))));
router.post('/adquirentes',write,action(async(req,res)=>res.status(201).json(await service.salvarAdquirente(req.empresaId!,req.currentUser!.id,schema.acquirerSchema.parse(req.body)))));
router.put('/adquirentes/:id',write,action(async(req,res)=>res.json(await service.salvarAdquirente(req.empresaId!,req.currentUser!.id,schema.acquirerSchema.parse(req.body),uuid.parse(req.params.id)))));
router.post('/locais',write,action(async(req,res)=>res.status(201).json(await service.salvarLocal(req.empresaId!,req.currentUser!.id,schema.localSchema.parse(req.body)))));
router.put('/config',write,action(async(req,res)=>res.json(await service.salvarConfig(req.empresaId!,req.currentUser!.id,schema.settingsSchema.parse(req.body)))));
router.post('/taxas',write,action(async(req,res)=>res.status(201).json(await service.contabilizarTaxas(req.empresaId!,req.currentUser!.id,schema.feeSchema.parse(req.body)))));
router.post('/cartoes/:id/revisar',write,action(async(req,res)=>res.json(await service.revisarCartao(req.empresaId!,req.currentUser!.id,uuid.parse(req.params.id),schema.cardReviewSchema.parse(req.body)))));
router.post('/anexos/:id/arquivar',write,action(async(req,res)=>res.json(await service.arquivar(req.empresaId!,req.currentUser!.id,uuid.parse(req.params.id),schema.reverseSchema.parse(req.body).motivo))));
export default router;
