from pathlib import Path
import json,hashlib,os,shutil,datetime
r=Path(__file__).resolve().parent
root=Path('/Users/oscarm/Library/Application Support/Creditek/NOVA/krediya-browser/operational')
manifest=json.loads((r/'native-manifest.json').read_text())
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
for name,m in manifest.items():
 p=root/name;c=r/'candidate/operational'/name
 if p.is_symlink() or c.is_symlink() or sha(p)!=m['before'] or sha(c)!=m['after'] or (p.stat().st_mode&0o777)!=m['mode']:raise RuntimeError('INSTALL_DRIFT: '+name)
backup=Path('/private/tmp')/('nova-krediya-1.0.22-backup-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
backup.mkdir(mode=0o700)
for name,m in manifest.items():
 p=root/name;b=backup/name;b.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(p,b)
 if sha(b)!=m['before'] or (b.stat().st_mode&0o777)!=m['mode']:raise RuntimeError('BACKUP_MISMATCH: '+name)
for name,m in manifest.items():
 p=root/name;c=r/'candidate/operational'/name
 if sha(p)!=m['before']:raise RuntimeError('CONCURRENT_CHANGE: '+name)
 tmp=p.with_name(p.name+'.nova-1.0.22.tmp')
 with tmp.open('xb') as f:f.write(c.read_bytes());f.flush();os.fsync(f.fileno())
 os.chmod(tmp,m['mode']);os.replace(tmp,p)
 if sha(p)!=m['after'] or (p.stat().st_mode&0o777)!=m['mode']:raise RuntimeError('INSTALL_VERIFY_FAILED: '+name)
receipt={'backup':str(backup),'version':'1.0.22','files':manifest,'installed':True,'loadedInChrome':False,'settingsStateJournalUntouched':True}
(r/'native-install-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
print(json.dumps({'installed':True,'files':len(manifest),'backup':str(backup),'chromeReloadRequired':True}))
