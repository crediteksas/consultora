import test from 'node:test';
import {capture} from '../../scripts/supabase-compat/presupuesto-b2b-metas-pesos-evidence.mjs';
for(const escenario of ['upgrade','rebuild']) test(`B2B metas en pesos ${escenario}: permisos y auditoría`,async()=>{await capture(escenario)});
