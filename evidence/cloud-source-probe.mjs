const paths = [
['original','https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq'],
['encoded','https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh600519%2Cday%2C%2C%2C320%2Cqfq'],
['official-proxy','https://proxy.finance.qq.com/ifzqgtimg/appstock/app/fqkline/get?param=sh600519,day,,,320,qfq'],
['browser-param','https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?_var=kline_dayqfq&param=sh600519,day,,,320,qfq'],
['unadjusted','https://web.ifzq.gtimg.cn/appstock/app/kline/kline?param=sh600519,day,,,320'],
];
for (const [name,url] of paths) { try { const r=await fetch(url,{signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Mozilla/5.0','Referer':'https://gu.qq.com/','Accept':'application/json, text/plain, */*'}});const text=await r.text();console.log('[source-probe] '+JSON.stringify({name,url,status:r.status,length:text.length,head:text.slice(0,140)})); }catch(e){ console.log('[source-probe] '+JSON.stringify({name,error:e.message})); } }
