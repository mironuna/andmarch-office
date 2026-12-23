/** index.html 의 스크립트를 가짜 DOM 위에 올려 buildModel·weeklyData 를 꺼낸다 (테스트 전용) */
const fs=require('fs'),vm=require('vm');
const html=fs.readFileSync(require("path").join(__dirname,"..","..","index.html"),'utf8');
const js=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const deep=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>'' :k==='length'?0:deep(),apply:()=>deep(),construct:()=>deep(),set:()=>true});
const sb={console,setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,clearInterval(){},Date,Math,JSON,Promise,URLSearchParams,Intl,
 document:deep(),window:null,location:{search:'',hash:'',pathname:'/'},history:deep(),localStorage:{getItem:()=>null,setItem(){},removeItem(){}},
 navigator:deep(),fetch:()=>new Promise(()=>{}),requestAnimationFrame:()=>0,IntersectionObserver:function(){return deep()},matchMedia:()=>deep(),addEventListener(){},AbortController};
sb.window=sb;sb.self=sb;
vm.createContext(sb);
try{vm.runInContext(js+';this.__x={buildModel,weeklyData,CORE,parseAiSummary,aiItemHtml,normalizeAiTasks};',sb)}catch(e){console.error('init error',e.message)}
module.exports=sb.__x;
