"""Replay the reviewed coverage harness plus the KrediYA release candidate.

Runs only in the harness's disposable internal Docker network. The recorded
production references in the candidate are replaced by separately measured
fictional references. The source file stays unchanged.
"""
from pathlib import Path
import hashlib

original_runner = Path(__file__).resolve().parents[1] / 'cobra-cobertura-historica-20261127/native-http-proof.py'
parent_source = original_runner.read_text()
anchor = " result={'passed':True,'scenario':scenario,'checks':checks,"

def run_release():
    global catalog
    # The previous proof temporarily pins the test clock. Restore its original definition.
    sql(original_guard + ';')
    capture('after_prior_release')
    source_path = Path(sys.argv[9])
    source = source_path.read_text()
    old = sql('select fingerprint from kora_private.cartera_contract', 'postgres')
    before = sql('select kora_private.cartera_catalog_fingerprint()', 'postgres')
    pins = [
        ('public.kora_confirmacion_deuda_pre_request()', '9bed256af7305c4752bdde1a865bcb6e'),
        ('kora_private.exigir_confirmacion_deuda_api()', 'a8aad0e67f70551625e9ede1937b92cd'),
    ]
    local = source
    for signature, pin in pins:
        actual = sql("select md5(pg_get_functiondef('" + signature + "'::regprocedure))", 'postgres')
        check('fictional dependency measured ' + signature, len(actual) == 32 and pin in local)
        local = local.replace(pin, actual)

    import re
    replacements = (
        (r"(kora.reviewed_cartera_catalog',')[a-f0-9]{64}", before),
        (r"(where singleton and not enabled and fingerprint=')[a-f0-9]{64}", old),
    )
    for pattern, digest in replacements:
        local, count = re.subn(pattern, lambda hit: hit[1] + digest, local)
        check('fictional catalog reference replaced ' + pattern[:24], count == 1 and len(digest) == 64)
    readiness_body = sql("select md5(prosrc) from pg_proc where oid='kora_private.cartera_assert_ready()'::regprocedure", 'postgres')
    local, count = re.subn(r"(where oid='kora_private.cartera_assert_ready\(\)'::regprocedure\) is distinct from ')[a-f0-9]{32}",
                           lambda hit: hit[1] + readiness_body, local)
    check('fictional readiness definition measured', count == 1 and len(readiness_body) == 32)

    marker = 'do $cartera_reviewed_transition$'
    check('single catalog postflight in the reviewed source', local.count(marker) == 1)
    projected = sql(local.split(marker, 1)[0] + 'select kora_private.cartera_catalog_fingerprint();rollback;', 'postgres')
    check('fictional projection produces a new seal', len(projected) == 64 and projected != before)
    local, count = re.subn(r"((?:cartera_catalog_fingerprint\(\) is distinct from|set fingerprint=)\s*')[a-f0-9]{64}",
                           lambda hit: hit[1] + projected, local)
    check('projected seal appears at the assertion and update', count == 2)
    sql(local, 'postgres')
    check('release installed, dedicated contract remains disabled',
          sql('select not enabled and fingerprint=kora_private.cartera_catalog_fingerprint() from kora_private.cartera_contract', 'postgres') == 't')
    old_query = catalog
    root = original_runner.parents[2]
    catalog = subprocess.run(
        ['node','-e',"process.stdout.write(require('./releases/cartera-ranking-multifinanciera-local-20261127/krediya-catalog-query.cjs').sql)"],
        cwd=root,text=True,capture_output=True,check=True
    ).stdout
    try:
        capture('after_dedicated_release')
    finally:
        catalog = old_query
    sql("update public.perfiles set rol='operador_cartera' where id='" + people[0]['id'] + "';"
        "insert into kora_private.cobra_cobertura_autorizados(user_id) values('" + people[0]['id'] + "');"
        "select kora_private.cartera_activate(fingerprint) from kora_private.cartera_contract;notify pgrst,'reload schema';", 'postgres')
    dedicated = rt.signin(people[0]['email'],people[0]['password'])
    deadline = time.time() + 15
    while time.time() < deadline:
        status, listing = request('/rpc/cartera_operador_krediya_leer',{'p_dataset':'krediya_cuts'},dedicated)
        if status != 404:
            break
        time.sleep(.25)
    check('dedicated import surface is visible after schema reload', status == 200 and listing.get('items') == [])
    columns = {
        'store':'Fiction A','created':'2026-09-01','customer':'Fictional customer','document':'12345678',
        'financed_cents':30000000,'fee_cents':5000000,'total':12,'cycled':2,'paid':1,'overdue':1,
    }
    rows = [{**columns,'credit':'fiction_%04d'%i,'status':'cancelled_approved' if i<2 else 'signed_approved'} for i in range(101)]
    args = {'p_request':'10000000-0000-4000-8000-000000000001','p_hash':'a'*64,'p_cohort':'2026-09-01',
            'p_cutoff':'2026-11-27','p_source_name':'septiembre-ficticio.xlsx','p_rows':rows}
    counts = "select concat_ws(',',(select count(*) from public.liquidation_operations),(select count(*) from public.credit_repayments),(select count(*) from public.origenes))"
    financial_before = sql(counts)
    first = value('/rpc/cartera_operador_krediya_importar',args,dedicated)
    repeated = value('/rpc/cartera_operador_krediya_importar',args,dedicated)
    check('101 observations and same-cut retry without payments', first['row_count'] == 101 and not first['payments_registered'] and repeated['id'] == first['id'] and repeated['duplicate'])
    first_page = value('/rpc/cartera_operador_krediya_leer',{'p_dataset':'krediya_cut','p_id':first['id']},dedicated)
    last_page = value('/rpc/cartera_operador_krediya_leer',{'p_dataset':'krediya_cut','p_id':first['id'],'p_after':first_page['next_after']},dedicated)
    check('two pages preserve both canceled observations',
          len(first_page['observations'])+len(last_page['observations']) == 101 and
          sum(o['status']=='cancelled_approved' and o['active_overdue']==0 for o in first_page['observations']) == 2)
    note = {'p_cut_id':first['id'],'p_credit':'fiction_0002','p_request':'20000000-0000-4000-8000-000000000001','p_type':'note','p_channel':'internal','p_note':'Fictional follow-up'}
    event = value('/rpc/cartera_operador_krediya_gestion',note,dedicated)
    check('dedicated note is recorded without a payment or message', not event['payment_created'] and not event['message_sent'])
    history = value('/rpc/cartera_operador_krediya_gestion',{'p_cut_id':first['id'],'p_credit':'fiction_0002','p_limit':100},dedicated)
    check('verified history includes the registered note',len(history['items'])==1 and history['items'][0]['request_id']==note['p_request'])
    check('financial row counts unchanged', financial_before == sql(counts))
    status, _ = request('/rpc/cartera_operador_krediya_importar',args,ordinary)
    check('ordinary identity has no direct execution grant on dedicated import',status in (401,403,404))
    result = {'scenario':scenario,'checks':len(checks),'production_operations':0,
              'catalog_source_sha256':hashlib.sha256(source.encode()).hexdigest(),
              'fixture_sql_sha256':hashlib.sha256(local.encode()).hexdigest()}
    (OUT/'combined-result.json').write_text(json.dumps(result,indent=2)+'\n')

if parent_source.count(anchor) != 1:
    raise RuntimeError('The previous release harness anchor changed')
scope = globals()
__file__ = str(original_runner)
exec(compile(parent_source.replace(anchor, ' run_release()\n'+anchor),str(original_runner),'exec'),scope)
