"""Genera una consulta de solo lectura. Argumento: carpeta releases de NOVA."""
import json
import pathlib
import sys

root = pathlib.Path(__file__).resolve().parents[2]
releases = pathlib.Path(sys.argv[1])
migration = root / 'supabase/migrations/20261127025816_cartera_dedicated_session_access.sql'
body = migration.read_text().split('create function kora_private.cartera_catalog_fingerprint()', 1)[1].split('as $$', 1)[1].split('$$;', 1)[0].strip().removesuffix(';')
old = {}
for name in ('writers', 'sql', 'query-writer'):
    entries = json.loads((releases / 'nova-pending-edit-20261201' / (name + '-before.json')).read_text())
    old.update({e['proname']: e['definition'] for e in entries if e['proname'] not in ('kora_nova_claim', 'kora_nova_retail_resume')})
old['nova_retail_notification_claim'] = (releases / 'nova-store-notice-copy-20261201/claim-original.sql').read_text().rstrip() + '\n'
assert set(old) == {'nova_retail_notification_claim', 'nova_retail_confirm_delivery', 'nova_retail_review', 'nova_retail_save', 'nova_retail_request_queries', 'kora_nova_finalize'}
def literal(value):
    return "'" + value.replace("'", "''") + "'"
cases = ' '.join("when n.nspname='public' and p.proname=" + literal(n) + " then " + literal(d) for n, d in old.items())
functions = "n.nspname in('public','kora_private','kora_cartera_policy','storage','realtime') or(p.oid='auth.uid()'::regprocedure)"
edits = {
    "where n.nspname not in('pg_catalog','information_schema')": "where not(n.nspname='kora_private' and c.relname in('nova_pending_edits','nova_pending_edits_seq_seq')) and n.nspname not in('pg_catalog','information_schema')",
    "case when p.prokind in('f','p')": "case " + cases + " when p.prokind in('f','p')",
    'where ' + functions: "where not ((n.nspname='public' and p.proname in('nova_pending_edit_effective','nova_pending_edit_context','nova_pending_edit_commit','nova_pending_edit_receipt')) or (n.nspname='kora_private' and p.proname in('nova_pending_edits_immutable','nova_pending_snapshot_documents'))) and (" + functions + ")",
}
prior = body
for source, replacement in edits.items():
    assert prior.count(source) == 1
    prior = prior.replace(source, replacement)
print("begin read only; set local search_path=''; select (" + body + ")=kora_private.cartera_catalog_fingerprint() as reproduce_actual, (" + prior + ")=(select fingerprint from kora_private.cartera_contract where singleton) as dos_cambios_explican_diferencia; rollback;")
