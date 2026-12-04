'use strict';
window.KoraPayjoyCut = (() => {
  async function review(file,cutoff) {
    if (!file || !/\.xlsx$/i.test(file.name) || file.size < 1 || file.size > 5*1024*1024)
      throw Error('Selecciona el archivo Excel de PayJoy de hasta 5 MB.');
    const bytes = await file.arrayBuffer();
    const {rows,hash} = await new Promise((resolve,reject) => {
      const worker = new Worker('/creditek/erp/payjoy-cut-worker.js?v=1');
      const finish = (action,value) => {clearTimeout(timer);worker.terminate();action(value);};
      const timer = setTimeout(()=>finish(reject,Error('El archivo excedió el tiempo de lectura.')),30000);
      worker.onerror = ()=>finish(reject,Error('No se pudo leer el archivo de PayJoy.'));
      worker.onmessage = ({data})=>data.error ? finish(reject,Error(data.error)) : finish(resolve,data);
      worker.postMessage({bytes,cutoff},[bytes]);
    });
    return {p_request:crypto.randomUUID(),p_hash:hash,p_cutoff:cutoff,p_rows:rows,p_source_name:file.name};
  }

  function matches(stored,row) {
    return stored?.device===row.device.trim().toLowerCase() && stored.finance_order===row.financeOrder.trim().toLowerCase()
      && stored.store_as_reported===row.store.trim() && stored.sale_date===row.saleDate
      && JSON.stringify(stored.due_dates)===JSON.stringify(row.dueDates) && stored.source_row===row.sourceRow
      && stored.installment_pesos===row.installmentPesos && stored.reported_scheduled===row.reportedScheduled
      && stored.reported_missing===row.reportedMissing && stored.payment_state==='no_confirmado' && stored.arrears_state==='no_confirmada';
  }

  async function save(connection,intent) {
    return connection.withIndependent(async gateway => {
      const {data:receipt}=await gateway.rpc('cartera_payjoy_guardar',intent);
      const count=intent.p_rows.length;
      if (!receipt?.id || receipt.row_count!==count || receipt.cutoff!==intent.p_cutoff || receipt.payment_confirmed!==false ||
          receipt.status!=='observations_recorded' || typeof receipt.duplicate!=='boolean')
        throw Error('No se pudo confirmar el guardado. Reintenta con el mismo archivo.');
      for (let offset=0;offset<count;offset+=100) {
        const {data:page}=await gateway.rpc('cartera_payjoy_leer',{p_cutoff:intent.p_cutoff,p_offset:offset,p_limit:100});
        if (page?.id!==receipt.id || page.row_count!==count || page.file_sha256!==intent.p_hash || page.cutoff!==intent.p_cutoff ||
            !Array.isArray(page.observations) || page.observations.length!==Math.min(100,count-offset) ||
            page.observations.some((r,i)=>!matches(r,intent.p_rows[offset+i])))
          throw Error('El corte requiere verificación. Reintenta con el mismo archivo.');
      }
      return receipt;
    });
  }
  async function summary(connection,cutoff) {
    return connection.withIndependent(async gateway=>{
      let count=0,unknown=0,id=null,hash=null;
      const stores=new Map();
      const orders=new Set();
      for(let offset=0;offset<10000;offset+=100){
        const {data}=await gateway.rpc('cartera_payjoy_leer',{p_cutoff:cutoff,p_offset:offset,p_limit:100});
        if(offset===0 && data===null)return null;
        if(!data?.id || data.cutoff!==cutoff || !Number.isInteger(data.row_count) || data.row_count<1 || data.row_count>10000 ||
           !Array.isArray(data.observations) || data.observations.length!==Math.min(100,data.row_count-offset) ||
           (offset && (data.id!==id || data.file_sha256!==hash || data.row_count!==count)))throw Error('Consulta incompleta del corte de PayJoy.');
        id=data.id;hash=data.file_sha256;count=data.row_count;
        for(const row of data.observations){
          const store=row.store_as_reported, missing=row.reported_missing;
          if(typeof store!=='string' || !store.trim() || typeof row.finance_order!=='string' ||
             !row.finance_order || orders.has(row.finance_order) ||
             (missing!==null && (!Number.isSafeInteger(missing) || missing<0)))
            throw Error('El corte tiene observaciones ambiguas.');
          orders.add(row.finance_order);
          const item=stores.get(store) || {store,credits:0,known:0,withMissing:0};
          item.credits++;
          if(missing===null)unknown++;
          else {item.known++; if(missing>0)item.withMissing++;}
          stores.set(store,item);
        }
        if(offset+data.observations.length===count)return {count,unknown,stores:stores.size,
          ranking:[...stores.values()].sort((a,b)=>{
            if(!a.known || !b.known) return Number(!!b.known)-Number(!!a.known) || a.store.localeCompare(b.store,'es');
            return b.withMissing/b.known-a.withMissing/a.known || a.store.localeCompare(b.store,'es');
          })};
      }
      throw Error('Consulta incompleta del corte de PayJoy.');
    });
  }
  return {review,save,summary};
})();
