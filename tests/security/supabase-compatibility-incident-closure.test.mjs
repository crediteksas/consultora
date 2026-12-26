import assert from 'node:assert/strict';
import test from 'node:test';
import { installation, capture } from '../../scripts/supabase-compat/incident-closure.mjs';

const manager = '10000000-0000-4000-8000-000000000001';
const reporter = '10000000-0000-4000-8000-000000000002';
const other = '10000000-0000-4000-8000-000000000003';
const ticket = '20000000-0000-4000-8000-000000000001';
const second = '20000000-0000-4000-8000-000000000002';

for (const scenario of ['upgrade','rebuild']) {
  test('Cierre y lectura de respuestas por el reportante · '+scenario, async () => {
    const db = await installation(scenario);
    const rows = async (sql, params=[]) => (await db.query(sql,params)).rows;
    const actor = id => db.exec(`set test.actor='${id}'; set role authenticated`);
    const manage = (status,answer='Solución aplicada',id=ticket) => rows(
      "select public.kora_manage_incident_v1_1($1,$2,'media',$3,$4,'3.4.0',gen_random_uuid())",
      [id,status,manager,answer]);
    const notices = (id=ticket) => rows('select * from public.kora_notifications where incident_id=$1 order by created_at,id',[id]);
    try {
      await db.exec(`
        insert into public.perfiles (id,nombre,rol,tienda_codigo) values
          ('${manager}','Responsable','gerencia',null),
          ('${reporter}','Reportante A','admin_tienda','A'),
          ('${other}','Reportante B','admin_tienda','B');
        insert into public.kora_incidents
          (id,local_incident_id,incident_code,title,description,attempted_action,module,page_name,page_url,
           user_id,user_name_snapshot,role_snapshot,store_code,kora_version)
          select id,gen_random_uuid(),'CASO-'||tienda_codigo,'Prueba de cierre','Prueba aislada','Reportar',
            'TIENDA','Incidencias','/incidencias',usuario,'Prueba','admin_tienda',tienda_codigo,'3.4.0'
          from (values ('${ticket}'::uuid, '${reporter}'::uuid, 'A'), ('${second}'::uuid, '${other}'::uuid, 'B')) t(id,usuario,tienda_codigo);
        set test.actor='${manager}';
        insert into public.kora_incident_comments(incident_id,author_user_id,author_name_snapshot,author_role_snapshot,body,is_internal)
          values ('${ticket}','${manager}','Soporte','gerencia','Respuesta visible',false),
                 ('${ticket}','${manager}','Soporte','gerencia','Nota interna',true);
      `);
      assert.equal((await notices()).length,1);
      await capture(db);
      await actor(manager);
      await manage('en_revision');
      await manage('cerrado');
      await manage('cerrado'); // guardar de nuevo no es otro cierre
      await db.exec('reset role');
      const all = await notices();
      const replies = all.filter(n=>n.type==='incident_resolved');
      assert.equal(replies.length,1);
      assert.equal(replies[0].user_id,reporter);
      assert.equal(replies[0].metadata.resolution,'Solución aplicada');
      assert.equal(replies[0].metadata.internal_path,'/creditek/erp/incidencias.html?id='+ticket);
      assert.equal(replies[0].read_at,null);
      assert.equal(all.find(n=>n.type==='incident_comment').read_at,null);
      assert.ok(all.find(n=>n.type==='incident_assigned').read_at);
      assert.ok(all.find(n=>n.type==='incident_in_review').read_at);
      assert.equal((await notices(second)).length,0);
      await db.exec(`insert into public.kora_incident_comments(incident_id,author_user_id,author_name_snapshot,author_role_snapshot,body)
        values ('${ticket}','${manager}','Soporte','gerencia','Respuesta posterior al cierre')`);
      assert.equal((await notices()).filter(n=>n.type==='incident_comment' && !n.read_at).length,2);

      await actor(other);
      assert.equal((await notices()).length,0);
      assert.equal((await rows('update public.kora_notifications set read_at=now() where incident_id=$1 returning id',[ticket])).length,0);
      await assert.rejects(manage('reabierto'), /autorizado/i);
      await actor(reporter);
      const seen = await rows('update public.kora_notifications set read_at=now() where id=$1 and read_at is null returning read_at',[replies[0].id]);
      assert.ok(seen[0].read_at);
      await actor(manager);
      await manage('reabierto');
      await manage('cerrado','Nueva respuesta');
      await manage('corregido','Solución B',second);
      await manage('pendiente_validacion','Solución B',second);
      await manage('cerrado','Solución B',second);
      await db.exec('reset role');
      const cycles = (await notices()).filter(n=>n.type==='incident_resolved');
      assert.equal(cycles.length,2);
      assert.deepEqual(cycles.find(n=>n.id===replies[0].id).read_at,seen[0].read_at);
      assert.equal(cycles.find(n=>!n.read_at).metadata.resolution,'Nueva respuesta');
      const merged = (await notices(second)).filter(n=>n.type==='incident_resolved');
      assert.equal(merged.length,1);
      assert.equal(merged[0].user_id,other);
      assert.equal(merged[0].metadata.resolution,'Solución B');
      assert.ok(merged[0].metadata.closure_event);
      assert.equal(merged[0].read_at,null);
    } finally { await db.close(); }
  });
}
