from pathlib import Path
import json,hashlib
r=Path(__file__).resolve().parent
rows=json.loads((r/'sql-before.json').read_text())+json.loads((r/'writers-before.json').read_text())+json.loads((r/'query-writer-before.json').read_text())
old={x['proname']:x for x in rows};sql=(r/'schema.sql').read_text()+'\n'
checks=[];replacements={}
for name in ['nova_retail_save','nova_retail_review','nova_retail_confirm_delivery','nova_retail_request_queries','kora_nova_finalize']:
 s=old[name]['definition'];b=s
 if name=='nova_retail_save':
  anchor=' select * into r from public.nova_retail_cases where source_id=p_source for update;'
  patch="\n if (p_summary->>'editVersion') is distinct from (public.nova_pending_edit_effective(p_source)->>'version') then raise exception 'EDIT_EVIDENCE_CHANGED';end if;"
  assert b.count(anchor)==1;b=b.replace(anchor,anchor+patch)
 elif name in ['nova_retail_review','nova_retail_confirm_delivery','nova_retail_request_queries']:
  anchor=' select * into strict r from public.nova_retail_cases where source_id=p_source for update;'
  patch=" perform pg_advisory_xact_lock(hashtextextended('nova-retail-customer:'||(select cliente_id from public.kora_nova_sources where solicitud_id=p_source)::text,0));\n"
  assert b.count(anchor)==1;b=b.replace(anchor,patch+anchor)
 else:
  anchor='  if e.solicitud_id is not null then'
  patch="""  -- Existing dispatch keeps its immutable snapshot. Normalize only audited document pointers.
  -- With no existing outbox, corrected evidence enters the first and only initial dispatch.
  if e.solicitud_id is not null and snap is distinct from e.snapshot
   and public.nova_retail_consent_current(p_solicitud_id) is true
   and kora_private.nova_pending_snapshot_documents(snap)=(select after_documents from kora_private.nova_pending_edits where source_id=p_solicitud_id order by seq desc limit 1)
   and exists(select 1 from kora_private.nova_pending_edits a where a.source_id=p_solicitud_id and kora_private.nova_pending_snapshot_documents(e.snapshot) in (a.before_documents,a.after_documents))
  then snap:=jsonb_set(snap,'{documents}',e.snapshot->'documents');end if;
"""
  assert b.count(anchor)==1;b=b.replace(anchor,patch+anchor)
 replacements[name]=b+';\n'
 # Native exact-upgrade precondition; does not hide divergent production SQL.
 checks.append("if md5(pg_get_functiondef('public."+name+"("+{'nova_retail_save':'uuid,text,jsonb,jsonb','nova_retail_review':'uuid,integer,uuid,text,text','nova_retail_confirm_delivery':'uuid,uuid,integer','nova_retail_request_queries':'uuid,uuid,boolean','kora_nova_finalize':'uuid'}[name]+")'::regprocedure)) <> '"+hashlib.md5(s.encode()).hexdigest()+"' then raise exception 'UNEXPECTED_DEFINITION_"+name+"';end if;")
guard='do $upgrade$ begin\n'+'\n'.join(checks)+'\nend $upgrade$;\n'
# Guard runs before any creation. CREATE OR REPLACE preserves each existing owner/ACL.
result=guard+sql+'\n'+'\n'.join(replacements.values())
(r/'migration.sql').write_text(result)
(r/'replacement-functions.json').write_text(json.dumps(replacements,indent=2)+'\n')
target=r.parents[1]/'supabase/migrations/20261201172901_nova_pending_self_corrections.sql';assert target.exists();target.write_text(result)
print('Generated exact guarded upgrade and additive private correction schema')
