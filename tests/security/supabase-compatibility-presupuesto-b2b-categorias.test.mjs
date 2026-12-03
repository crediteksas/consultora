import test from 'node:test';
import {capture} from '../../scripts/supabase-compat/presupuesto-b2b-categorias-evidence.mjs';
for(const scenario of ['upgrade','rebuild']) test(`Presupuesto B2B ${scenario}: permisos, auditoría y conservación`,async()=>{await capture(scenario)});
