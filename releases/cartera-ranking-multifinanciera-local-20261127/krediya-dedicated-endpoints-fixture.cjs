'use strict';

// Assemble the exact client-facing signatures on fictional R6 databases only.
const {sql: fixture}=require('./krediya-r6-import-fixture.cjs');
const sql=fixture
 .replaceAll('cartera_operador_krediya_import_fixture','cartera_operador_krediya_importar')
 .replaceAll('cartera_operador_krediya_experiment','cartera_operador_krediya_leer');

module.exports={sql};
