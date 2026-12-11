"""Prepare release copies of the NOVA portal and its restricted database proxy."""
from pathlib import Path
import sys

def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError('La versión del portal cambió. Revisa el punto de integración.')
    return source.replace(old, new)

def portal(source):
    old = """controls.append(button('Confirmar entrega',async()=>{await api({action:'deliver',id:selected,revision:c.revision});say('Entrega registrada.');await load();await open(selected);}));"""
    new = """{const lender=document.createElement('input'),contract=document.createElement('input');
lender.placeholder='Financiera del contrato';lender.setAttribute('aria-label',lender.placeholder);lender.maxLength=80;
contract.placeholder='Número de contrato definitivo';contract.setAttribute('aria-label',contract.placeholder);contract.maxLength=150;
const help=document.createElement('p');help.textContent='Copia ambos datos del contrato firmado. Si faltan, la entrega quedará por verificar en Cartera.';
controls.append(help,lender,contract,button('Confirmar entrega',async()=>{const finance=lender.value.trim(),number=contract.value.trim();
if(Boolean(finance)!==Boolean(number)){say('Completa ambos datos o deja ambos vacíos.');return;}
await api({action:'deliver',id:selected,revision:c.revision,...(finance?{lender:finance,contract:number}:{})});say('Entrega registrada.');await load();await open(selected);}));}"""
    # The deployed Worker embeds its HTML as a single JS literal.
    source = once(source,old,new.replace('\n',' '))
    old = 'const delivered = await rpc(env, "nova_retail_confirm_delivery", { p_source: b.id, p_actor: actor.id, p_revision: b.revision });'
    new = """const withContract = Object.hasOwn(b, 'contract') || Object.hasOwn(b, 'lender');
        if (withContract && (typeof b.lender !== 'string' || !b.lender.trim() || b.lender.length>80 ||
            typeof b.contract !== 'string' || !b.contract.trim() || b.contract.length>150)) throw Error('INVALID_DELIVERY_CONTRACT');
        const args={p_source:b.id,p_actor:actor.id,p_revision:b.revision};
        const delivered = withContract
          ? await rpc(env,'nova_retail_confirm_delivery_contract',{...args,p_lender:b.lender,p_contract:b.contract})
          : await rpc(env,'nova_retail_confirm_delivery',args);"""
    return once(source,old,new)

def proxy(source):
    return once(source,'"nova_retail_request_queries", "nova_retail_confirm_delivery"', '"nova_retail_request_queries", "nova_retail_confirm_delivery", "nova_retail_confirm_delivery_contract"')

if __name__ == '__main__':
    origin,dest=map(Path,sys.argv[1:])
    for module,transform in [('creditek-nova',portal),('creditek-clientes',proxy)]:
        filename='candidate.mjs' if (origin/module/'candidate.mjs').is_file() else 'index.mjs'
        target=dest/module/filename
        target.parent.mkdir(parents=True,exist_ok=True)
        base=origin/module/filename
        if module=='creditek-clientes':
            base=origin.parent/'integrated-candidate'/module/filename
            (target.parent/'form.html').write_bytes((base.parent/'form.html').read_bytes())
        target.write_text(transform(base.read_text()))
