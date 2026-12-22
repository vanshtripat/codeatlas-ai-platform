const assert=require('node:assert/strict');
const {terms,build,retrieve}=require('../src/services/retrieval');
const {architecture}=require('../src/services/architecture');
const {validate}=require('../src/services/chatAnswer');
const files=[
  ['README.md','# Storefront\nInventory and checkout service'],
  ['server.js',"import './db';\napp.listen(3000)"],
  ['db.js',"import mongoose from 'mongoose';\nmongoose.connect(uri)"],
  ['auth/login.js',"import bcrypt from 'bcrypt';\nexport function login(input){ return bcrypt.compare(input, digest) }"],
  ['auth/session.js','export function expireSession(user){ return sessions.delete(user) }'],
  ['routes/products.js',"router.get('/products',listProducts)"],
  ['routes/cart.js',"router.post('/cart',addItem)"],
  ['models/Order.js','export class Order { total(){ return calculateTotal(this.items) } }'],
  ['services/billing.js','export function chargeCard(order){ return gateway.charge(order) }'],
  ['services/email.js','export function sendReceipt(address){ return mail(address) }'],
  ['components/Checkout.jsx','export function Checkout(){ return <button>Pay</button> }'],
  ['components/Inventory.jsx','export function Inventory(){return <table/>}'],
  ['util/date.js','export function formatDate(timestamp){return new Date(timestamp)}'],
  ['cache.py','def clear_cache():\n    cache.clear()'],
  ['server/logger.js','export function logError(error){console.error(error)}'],
  ['docs/shipping.md','# Freight\nShipping zones and parcel tracking'],
  ['.env','private excluded'],
  ['unsafe.js','const password="fake-credential"']
].map(([path,content])=>({path,content}));
const cases=[
 ['What does this project do?',0],['Where does execution start?',1],['Where is the database connected?',2],
 ['How does authentication work?',3],['Where is a password compared?',3],['Which function expires a session?',4],
 ['Show the /products API',5],['Where are cart items added?',6],['Where is order total calculated?',7],
 ['Explain chargeCard',8],['Which service sends a receipt?',9],['Find Checkout.jsx',10],
 ['What renders the inventory table?',11],['How is a date formatted?',12],['Where can I clear cache?',13],
 ['Which module logs an error?',14],['Where is parcel tracking documented?',15],
 ['Does this use Kubernetes?',null],['Where are websocket notifications?',null],['How is Redis configured?',null]
];
assert.deepEqual(terms('camelCase PascalCase snake_case kebab-case'),['camel','case','pascal','case','snake','case','kebab','case']);
const long=Array.from({length:25},(_,i)=>({path:i+'.js',content:'// hello\n'.repeat(50)+'function sample(){return 1}\n'+'// sample data\n'.repeat(150)}));
const idx=build(long,architecture(long));
const hits=retrieve(idx,'sample');
assert.equal(hits[0].start,51);
assert.equal(new Set(hits.map(h=>h.path+':'+h.start)).size,hits.length);
assert(new Set(hits.map(h=>h.path)).size<=12 && JSON.stringify(hits).length<=24000);
assert.throws(()=>validate({answer:'bad',inferred:false,evidenceIds:['E99']},hits));
assert.deepEqual(retrieve(idx,'sample'),hits);
for(const n of [0,150]) {
  const fixture=files.concat(Array.from({length:n},(_,i)=>({path:'modules/report'+i+'.js',
    content:'export function report'+i+'(){return records.map(row=>row.value)}\n'+'// aggregate daily metrics and record counts\n'.repeat(100)})));
  const t=performance.now();
  const index=build(fixture,architecture(fixture));
  assert(!index.chunks.some(c=>['unsafe.js','.env'].includes(c.path)));
  const start=performance.now();
  let h3=0,h5=0,rr=0,empty=0;
  for(const [q,id] of cases){
    const paths=[...new Set(retrieve(index,q).map(m=>m.path))];
    if(id===null){empty+=!paths.length;continue}
    const rank=paths.indexOf(files[id].path)+1;
    if(!rank||rank>1) console.log(q,rank);
    if(rank) {h3+=rank<=3;h5+=rank<=5;rr+=1/rank}
  }
  const count=cases.filter(c=>c[1]!==null).length;
  console.log({files:fixture.length,chunks:index.chunks.length,buildMs:start-t,meanMs:(performance.now()-start)/cases.length,hit3:h3/count,hit5:h5/count,mrr:rr/count,empty});
  assert(h3/count>=.8 && empty===3);
}
