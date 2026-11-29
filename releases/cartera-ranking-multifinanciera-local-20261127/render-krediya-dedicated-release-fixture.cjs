'use strict';

// Compose the local R6 experiment without its separate activation and seal.
const {render:renderTransition}=require('./render-cartera-catalog-transition.cjs');
const {sql:endpoints}=require('./krediya-dedicated-endpoints-fixture.cjs');

const start='-- LOCAL EXPERIMENT ONLY:';
const end='\ncreate table kora_private.krediya_contract_history_fixture';
const postflight='do $cartera_reviewed_transition$';
if(endpoints.split(start).length!==2||endpoints.split(end).length!==2||endpoints.indexOf(start)>=endpoints.indexOf(end)){
 throw Error('Dedicated endpoints fixture boundaries changed');
}
const operations=endpoints.slice(endpoints.indexOf(start),endpoints.indexOf(end));

function render(refs){
 const sql=renderTransition(refs);
 if(sql.split(postflight).length!==2)throw Error('Reviewed transition postflight changed');
 return sql.replace(postflight,()=>operations+'\nselect kora_private.cartera_assert_ready();\n'+postflight);
}
module.exports={render,postflight};
