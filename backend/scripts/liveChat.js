if(process.argv[2]!=='--one-live-request') throw new Error('Explicit live verification flag required.');
require('dotenv').config({path:require('node:path').join(__dirname,'../.env'),quiet:true});
const {generate}=require('../src/services/chatAnswer');
generate('What does double return?',[],'',[{path:'math.js',start:1,end:1,evidence:'E01',text:'export const double = n => n * 2;'}],{live:true})
  .then(({modelUsed})=>console.log('Validated synthetic answer with',modelUsed))
  .catch(()=>{console.error('Live answer unavailable or invalid');process.exitCode=1});
