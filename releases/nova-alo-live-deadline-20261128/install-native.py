from pathlib import Path
import hashlib,json,os,stat,shutil,datetime
p=Path(__file__).resolve().parent
runtime=Path('/Users/oscarm/Library/Application Support/Creditek/NOVA/alo')
state=json.loads((runtime/'browser-status.json').read_text())
if state.get('active')!=0 or state.get('browserState')!='ready' or state.get('paused') is not False:raise RuntimeError('ALO_NOT_IDLE')
manifest=json.loads((p/'native-manifest.json').read_text());sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
before=json.loads((p/'baseline/extension/manifest.json').read_text());after=json.loads((p/'candidate/extension/manifest.json').read_text())
if {k:v for k,v in before.items() if k!='version'}!={k:v for k,v in after.items() if k!='version'}:raise RuntimeError('UNEXPECTED_EXTENSION_PERMISSIONS_OR_ID_CHANGE')
for name,e in manifest.items():
 target=runtime/'browser-extension'/name
 if (sha(target) if target.exists() else None)!=e['before'] or sha(p/'candidate/extension'/name)!=e['after']:raise RuntimeError('NATIVE_BASELINE_DRIFT')
 if target.exists() and stat.S_IMODE(target.stat().st_mode)!=e['mode']:raise RuntimeError('NATIVE_MODE_DRIFT')
backup=Path('/private/tmp/nova-alo-native-backup-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'));backup.mkdir(mode=0o700)
for name,e in manifest.items():
 target=runtime/'browser-extension'/name
 if target.exists():
  shutil.copy2(target,backup/name)
  if sha(backup/name)!=e['before'] or stat.S_IMODE((backup/name).stat().st_mode)!=e['mode']:raise RuntimeError('BACKUP_NOT_VERIFIED')
for name,e in manifest.items():
 target=runtime/'browser-extension'/name
 if (sha(target) if target.exists() else None)!=e['before']:raise RuntimeError('NATIVE_CONCURRENT_CHANGE')
 temp=target.with_name('.'+name+'.nova-new');temp.write_bytes((p/'candidate/extension'/name).read_bytes());os.chmod(temp,e['mode']);os.replace(temp,target)
 if sha(target)!=e['after'] or stat.S_IMODE(target.stat().st_mode)!=e['mode']:raise RuntimeError('INSTALL_NOT_VERIFIED')
(p/'native-install-receipt.json').write_text(json.dumps({'at':datetime.datetime.now(datetime.timezone.utc).isoformat(),'version':'0.2.15','backup':str(backup),'files':manifest,'onlyExtensionCodeChanged':True,'samePermissionsAndId':True},indent=2)+'\n')
print('Installed verified Aló0.2.15 code; same permissions and identity; backup verified.')
