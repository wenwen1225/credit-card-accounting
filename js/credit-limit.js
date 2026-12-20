// 額度是銀行共用；核對帳單取代該帳期明細，避免重複占額。
const CC_CREDIT_BANKS=['中信','國泰','台新','富邦'];
const CC_CREDIT_SETTINGS_KEY='cc_credit_limits_v1';
function ccReadCreditLimits(){
  try{const saved=JSON.parse(localStorage.getItem(CC_CREDIT_SETTINGS_KEY)||'{}');return Object.fromEntries(CC_CREDIT_BANKS.map(bank=>[bank,Number.isFinite(saved[bank]) && saved[bank]>0?saved[bank]:null]));}
  catch(_){return Object.fromEntries(CC_CREDIT_BANKS.map(bank=>[bank,null]));}
}
let CC_CREDIT_LIMITS=ccReadCreditLimits();
let ccCreditCloudReady=false,ccCreditCloudRevision='',ccCreditCloudError='',ccCreditCloudBusy=false,ccCreditCloudChecked=0;
try{
  const revision=localStorage.getItem('cc_credit_revision_v1');
  if(revision && CC_CREDIT_BANKS.every(b=>Number.isInteger(CC_CREDIT_LIMITS[b]) && CC_CREDIT_LIMITS[b]>0)){
    ccCreditCloudRevision=revision;ccCreditCloudReady=true;
  }
}catch(_){}
function ccCreditAcceptCloud(data){
  if(!data?.limits || !data.creditRevision || CC_CREDIT_BANKS.some(b=>!Number.isInteger(data.limits[b]) || data.limits[b]<=0 || data.limits[b]>1000000000))throw Error('雲端額度回傳不完整');
  CC_CREDIT_LIMITS=Object.fromEntries(CC_CREDIT_BANKS.map(b=>[b,data.limits[b]]));
  ccCreditCloudRevision=data.creditRevision;ccCreditCloudReady=true;ccCreditCloudError='';
  try{localStorage.setItem(CC_CREDIT_SETTINGS_KEY,JSON.stringify(CC_CREDIT_LIMITS));localStorage.setItem('cc_credit_revision_v1',ccCreditCloudRevision);}catch(_){}
}
async function ccCreditCloudSync(interactive=false){
  if(!interactive && ccCreditCloudReady)return true;
  if(ccCreditCloudBusy)return false;
  ccCreditCloudBusy=true;
  try{
    let deviceToken=ccStatementDeviceToken();
    if(!deviceToken && interactive){
      const adminKey=prompt('首次在這台裝置同步信用額度，請輸入原本的 GAS 管理密碼：');
      if(adminKey===null)return false;
      if(!adminKey)throw Error('請輸入管理密碼');
      const auth=await postToApi({action:'authorizeStatementDevice',adminKey,deviceLabel:ccStatementDeviceName()});
      if(!auth?.deviceToken)throw Error('裝置授權未完成');
      localStorage.setItem(CC_DEVICE_TOKEN_KEY,auth.deviceToken);deviceToken=auth.deviceToken;
    }
    if(!deviceToken){ccCreditCloudError='請按「同步雲端額度」授權這台裝置；目前顯示本機設定。';return false;}
    ccCreditAcceptCloud(await postToApi({action:'getCreditLimits',deviceToken}));
    ccCreditCloudChecked=Date.now();
    return true;
  }catch(err){
    ccCreditCloudReady=false;
    const message=String(err.message||err);
    if(/不支援的 POST action|Unknown.*action/.test(message))ccCreditCloudError='請先部署 GAS v2.7.17，才能啟用跨裝置額度同步。';
    else ccCreditCloudError='雲端額度尚未同步：'+message;
    if(/裝置授權.*(?:無效|過期|撤銷)/.test(message)){try{localStorage.removeItem(CC_DEVICE_TOKEN_KEY);}catch(_){}}
    if(interactive)alert(ccCreditCloudError);
    return false;
  }finally{ccCreditCloudBusy=false;ccRenderCreditLimits();}
}
async function ccEditCreditLimits(){
  if(!await ccCreditCloudSync(true))return;
  const dialog=document.createElement('dialog');dialog.className='cc-credit-settings';
  const form=document.createElement('form');form.method='dialog';
  const title=document.createElement('h3');title.textContent='設定各銀行信用額度';form.append(title);
  const note=document.createElement('p');note.textContent='儲存到雲端後，其他已授權手機與電腦可同步同一份額度。';form.append(note);
  for(const bank of CC_CREDIT_BANKS){
    const label=document.createElement('label');label.textContent=bank;
    const input=document.createElement('input');input.type='text';input.name=bank;input.required=true;input.inputMode='numeric';input.autocomplete='off';input.pattern='[0-9,]+';input.value=CC_CREDIT_LIMITS[bank]===null?'':CC_CREDIT_LIMITS[bank].toLocaleString('en-US');
    input.addEventListener('input',()=>{
      const digitsBefore=input.value.slice(0,input.selectionStart??input.value.length).replace(/[^0-9]/g,'').length;
      const digits=input.value.replace(/[^0-9]/g,'').replace(/^0+(?=\d)/,'');
      input.value=digits.replace(/\B(?=(\d{3})+(?!\d))/g,',');
      let caret=0,count=0;
      while(caret<input.value.length && count<digitsBefore){if(/[0-9]/.test(input.value[caret]))count++;caret++;}
      input.setSelectionRange(caret,caret);
      const amount=Number(digits);
      input.setCustomValidity(digits && (!Number.isInteger(amount)||amount<=0||amount>1000000000)?'請輸入 1～1,000,000,000 的整數額度':'');
    });
    label.append(input);form.append(label);
  }
  const cancel=document.createElement('button');cancel.type='button';cancel.textContent='取消';cancel.addEventListener('click',()=>dialog.close());
  const save=document.createElement('button');save.type='submit';save.textContent='儲存到雲端';form.append(cancel,save);
  form.addEventListener('submit',async event=>{event.preventDefault();if(save.disabled)return;const values=Object.fromEntries(CC_CREDIT_BANKS.map(bank=>[bank,Number(form.elements.namedItem(bank).value.replace(/,/g,''))]));if(Object.values(values).some(n=>!Number.isInteger(n)||n<=0||n>1000000000))return;save.disabled=true;save.textContent='儲存中…';try{const data=await postToApi({action:'updateCreditLimits',limits:values,creditRevision:ccCreditCloudRevision,deviceToken:ccStatementDeviceToken()});ccCreditAcceptCloud(data);ccRenderCreditLimits();dialog.close();}catch(err){await ccCreditCloudSync(false);alert('額度儲存未確認：'+err.message+'。請核對雲端額度後再操作。');}finally{save.disabled=false;save.textContent='儲存到雲端';}});
  dialog.append(form);dialog.addEventListener('close',()=>dialog.remove());document.body.append(dialog);dialog.showModal();
}
const CC_CREDIT_CACHE_KEY='cc_credit_snapshot_v2';
function ccCreditReadSnapshot(){
  try{
    const value=JSON.parse(localStorage.getItem(CC_CREDIT_CACHE_KEY)||'null');
    if(value?.schema!==2 || !value.byYear || !value.archive || !value.payments || !value.savedAt)return null;
    const entries=Object.entries(value.byYear);
    if(!entries.length || entries.some(([year,part])=>!/^20\d{2}$/.test(year) || !Array.isArray(part?.rows) || typeof part.dataVersion!=='string'))return null;
    return value;
  }catch(_){return null;}
}
let ccCreditSnapshot=ccCreditReadSnapshot();
let ccCreditByYear=ccCreditSnapshot?.byYear || {};
let ccCreditRows=ccCreditSnapshot?ccUniqueSourceRecords(Object.values(ccCreditByYear).flatMap(part=>part.rows)):null;
let ccCreditError='',ccCreditLoading=false,ccCreditEpoch=ccCreditSnapshot?ccMutationEpoch:-1;
let ccCreditVerified=Boolean(ccCreditSnapshot),ccCreditLastChecked=0,ccCreditRefreshPromise=null,ccCreditForceQueued=false,ccCreditChangeTimer=null;
function ccCreditSaveSnapshot(){
  if(!ccCreditVerified || !ccStatementCloudReady || ccCreditEpoch!==ccMutationEpoch)return;
  const snapshot={schema:2,byYear:ccCreditByYear,archive:ccStatementArchive,payments:ccStatementPayments,
    statementRevision:ccStatementRevision,paymentRevision:ccStatementPaymentRevision,savedAt:new Date().toISOString()};
  ccCreditSnapshot=JSON.parse(JSON.stringify(snapshot));
  try{localStorage.setItem(CC_CREDIT_CACHE_KEY,JSON.stringify(snapshot));}catch(_){}
}

// 已由 GAS 確認寫入／修改的單筆交易，可直接更新本機額度快照。
function ccCreditAcceptConfirmedRecord(apiRecord){
  if(!ccCreditVerified || !apiRecord?.source || typeof ccSourceKey!=='function')return false;
  const source=apiRecord.source;
  const key=ccSourceKey(source);
  const match=String(source.sheetName||'').match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if(!key || !match)return false;
  const year=2000+Number(match[1]);
  const part=ccCreditByYear[year];
  if(!part || !Array.isArray(part.rows))return false;
  const row={...apiRecord};
  const index=part.rows.findIndex(r=>ccSourceKey(r.source)===key);
  if(index<0)part.rows.push(row);
  else part.rows[index]=row;
  // 此時 GAS 已確認寫入；不須等待整年度下載就可更新已占用額度。
  ccCreditRows=ccUniqueSourceRecords(Object.values(ccCreditByYear).flatMap(part=>part.rows));
  ccCreditEpoch=ccMutationEpoch;
  ccCreditVerified=true;
  ccCreditSaveSnapshot();
  ccRenderCreditLimits();
  return true;
}
function ccCreditCycleMonth(bank, tab){
  const match=String(tab||'').match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if(!match)throw Error('有交易缺少可辨識的帳期分頁');
  const cycle=getBankCycle(bank,'20'+match[1]+'-'+match[2]+'-'+match[3]);
  // 雲端核對帳單依結帳月份存放；台新／富邦繳款日落在下個月，不能用繳款月份配對。
  return dateToInput(cycle.e).slice(0,7);
}
// 舊版「下期」在原 Sheet 留有刷卡紀錄、下一期另增「上期剩餘」。
// 只有確認下一期有金額相同的承接紀錄，才排除原列占額。
function ccCreditNextTab(tab){
  const m=String(tab||'').match(/^(\d{2})\/(\d{2})\/(\d{2})$/);
  if(!m)return '';
  const d=new Date(Date.UTC(2000+Number(m[1]),Number(m[2]),Number(m[3])));
  return String(d.getUTCFullYear()).slice(-2)+'/'+String(d.getUTCMonth()+1).padStart(2,'0')+'/'+String(d.getUTCDate()).padStart(2,'0');
}
function ccCreditLegacyDeferredKeys(bank,allRows){
  const rows=allRows.filter(r=>r.bank===bank&&r.source?.sheetName);
  const carries=new Map();
  const moneyKey=r=>Math.round((Number(r.twd)||0)*100);
  for(const r of rows){
    if(!(String(r.item||'').trim()==='上期剩餘'||String(r.note||'').includes('上期剩餘')))continue;
    const key=r.source.sheetName+'|'+moneyKey(r);
    carries.set(key,(carries.get(key)||0)+1);
  }
  const ignored=new Set();
  for(const r of rows){
    if(!/(?:^|[｜\s])下期(?:$|[｜\s])|延至下期|延下期/.test(String(r.note||'')))continue;
    if((r.status||'刷')==='繳')continue;
    const next=ccCreditNextTab(r.source.sheetName);
    const key=next+'|'+moneyKey(r);
    if(next&&(carries.get(key)||0)>0){
      carries.set(key,carries.get(key)-1);
      ignored.add(ccSourceKey(r.source));
    }
  }
  return ignored;
}
function ccCreditCalculate(bank, rows, archive, payments){
  const groups=new Map();
  const sourceRows=ccUniqueSourceRecords(rows).filter(r=>r.bank===bank);
  const legacyDeferred=ccCreditLegacyDeferredKeys(bank,sourceRows);
  for(const r of sourceRows){
    const month=ccCreditCycleMonth(bank,r.source.sheetName);
    if(!groups.has(month))groups.set(month,[]);
    groups.get(month).push(r);
  }
  for(const month of Object.keys(archive||{}))if(archive[month]?.[bank]!==undefined && !groups.has(month))groups.set(month,[]);
  let billed=0, unbilled=0, missing=0;
  const dueDates=new Set();
  let missingDueDate=false;
  for(const [month,items] of groups){
    const statement=archive?.[month]?.[bank], payment=payments?.[month]?.[bank];
    const verified=typeof statement==='number' && Number.isFinite(statement) && statement>=0;
    // 銀行帳單已繳後，即使舊 Sheet 尚未完成同步也不再次占額。
    if(verified && payment?.paid===true && Number(payment.amount)===statement)continue;
    if(verified){
      billed+=statement;
      if(statement>0){const due=ccStatementDueDate(bank,month);if(due)dueDates.add(due);else missingDueDate=true;}
      continue;
    }
    const unpaid=items.filter(r=>(r.status||'刷')!=='繳' && !legacyDeferred.has(ccSourceKey(r.source)));
    missing+=unpaid.filter(r=>!['刷',''].includes(r.status||'') || r.twd===null || r.twd==='' || !Number.isFinite(Number(r.twd))).length;
    unbilled+=sumTwd(unpaid);
  }
  const used=Math.max(0,Math.round((billed+unbilled)*100)/100);
  return {billed,unbilled,used,missing,missingDueDate,dueDates:[...dueDates].sort(),available:CC_CREDIT_LIMITS[bank]-used};
}
// 卡別明細分帳期顯示；不可把上期待繳金額混入本期未出帳金額。
function ccCtbcCardTotals(rows,archive,payments,activeMonth){
  const bank='中信';
  const names=APP_CONFIG.banks[bank].cards;
  const empty=()=>({current:0,closed:0,future:0,currentMissing:0,closedMissing:0,futureMissing:0});
  const totals=new Map(names.map(name=>[name,empty()]));
  const canonical=new Map(names.map(name=>[name.toLowerCase(),name]));
  const items=ccUniqueSourceRecords(rows).filter(r=>r.bank===bank);
  const legacyDeferred=ccCreditLegacyDeferredKeys(bank,items);
  for(const r of items){
    if(r.status==='繳' || legacyDeferred.has(ccSourceKey(r.source)))continue;
    const month=ccCreditCycleMonth(bank,r.source.sheetName);
    const statement=archive?.[month]?.[bank], payment=payments?.[month]?.[bank];
    if(typeof statement==='number' && Number.isFinite(statement) && statement>=0 &&
        payment?.paid===true && Number(payment.amount)===statement)continue;
    const raw=String(r.card||'').trim();
    const name=canonical.get(raw.toLowerCase()) || raw || '未填卡別';
    if(!totals.has(name))totals.set(name,empty());
    const entry=totals.get(name);
    // 實際 Sheet 分頁（含上期剩餘）決定帳期，而非交易日期或畫面的月份篩選。
    const bucket=month===activeMonth?'current':month<activeMonth?'closed':'future';
    if(r.twd===null || r.twd===undefined || r.twd==='' || !Number.isFinite(Number(r.twd))){entry[bucket+'Missing']++;continue;}
    // 台幣入帳金額已含手續費，退刷及點數抵扣已按淨額扣除。
    entry[bucket]+=signedTwd(r);
  }
  return Array.from(totals,([name,entry])=>({name,...entry,
    current:Math.round(entry.current*100)/100,closed:Math.round(entry.closed*100)/100,future:Math.round(entry.future*100)/100}));
}
function ccCtbcCardTotalsHtml(rows,archive,payments){
  const cycle=getBankCycle('中信',dateToInput(new Date()));
  const activeMonth=dateToInput(cycle.e).slice(0,7);
  let totals=null;
  if(rows){
    try{totals=ccCtbcCardTotals(rows,archive,payments,activeMonth);}catch(e){console.warn('中信卡別統計尚未確認',e);}
  }
  const cards=totals||APP_CONFIG.banks['中信'].cards.map(name=>({name}));
  const renderAmount=(c,bucket)=>totals?moneyText(c[bucket]):'待確認';
  const missing=(c,bucket)=>c[bucket+'Missing']?'<small>另有 '+c[bucket+'Missing']+' 筆待補金額</small>':'';
  return '<section class="billing-card ctbc cc-ctbc-totals" aria-label="中信各卡別本期未出帳消費">'+
    '<div class="cc-ctbc-title">中信各卡別本期未出帳消費 <span class="cc-ctbc-period">'+esc(rangeText(cycle))+'</span></div>'+
    '<div class="cc-ctbc-grid">'+cards.map(c=>'<div class="cc-ctbc-item"><span>'+esc(c.name)+'</span><strong>'+renderAmount(c,'current')+'</strong>'+missing(c,'current')+
      '<div class="cc-ctbc-closed"><span>已結帳待繳</span><b>'+renderAmount(c,'closed')+'</b></div>'+missing(c,'closed')+
      (c.future||c.futureMissing?'<div class="cc-ctbc-closed"><span>後續帳期</span><b>'+renderAmount(c,'future')+'</b></div>'+missing(c,'future'):'')+'</div>').join('')+'</div>'+
    '<div class="billing-note">依實際帳期分頁計算淨額（含手續費）；已繳費不計入，已結帳待繳另列，不加進本期未出帳金額。</div></section>';
}
const ccCreditDetailOpen={};
let ccCreditSyncOpen=false;
function ccRenderCreditLimits(){
  const root=document.getElementById('creditLimits');if(!root)return;
  const ready=ccCreditVerified && ccCreditRows!==null && ccStatementCloudReady && ccCreditEpoch===ccMutationEpoch;
  if(ready && (ccCreditSnapshot?.statementRevision!==ccStatementRevision || ccCreditSnapshot?.paymentRevision!==ccStatementPaymentRevision))ccCreditSaveSnapshot();
  const cached=!ready && ccCreditSnapshot;
  const displayRows=ready?ccCreditRows:cached?ccUniqueSourceRecords(Object.values(cached.byYear).flatMap(part=>part.rows)):null;
  const displayArchive=ready?ccStatementArchive:cached?.archive;
  const displayPayments=ready?ccStatementPayments:cached?.payments;
  const savedTime=ccCreditSnapshot?.savedAt && typeof formatSyncTime==='function'?formatSyncTime(ccCreditSnapshot.savedAt):'';
  const syncLabel=ccCreditError?'同步需注意':ccCreditSnapshot?(ready?'已核對':'上次核對')+(savedTime?'・'+savedTime:'')+(ccCreditLoading?'・背景確認中':''):ccCreditLoading?'正在核對額度…':ccCreditCloudReady?'額度已同步':'額度尚未連接雲端';
  const syncNote=ccCreditError?'背景核對未完成，保留上次金額：'+ccCreditError:ccCreditSnapshot?'先顯示上次核對結果；資料版本有變更時才重新讀取。':'首次核對完成後，重新整理會直接顯示上次金額。';
  root.innerHTML='<details class="cc-credit-sync" id="ccCreditSyncDetails" '+(ccCreditSyncOpen?'open':'')+'><summary class="'+(ccCreditError?'cc-sync-warning':'')+'">'+esc(syncLabel)+'</summary><div class="cc-credit-sync-body"><p>'+esc(syncNote)+'</p><p>'+esc(ccCreditCloudReady?'額度設定已從雲端同步。':ccCreditCloudError||'啟用雲端同步後，手機與電腦可共用額度設定。')+'</p><button type="button" id="ccCreditCloudSync" class="chip" '+(ccCreditCloudBusy?'disabled':'')+'>'+(ccCreditCloudBusy?'同步中…':'同步雲端額度')+'</button><p>依已記錄的消費、退刷及繳費狀態估算；同銀行卡片共用額度。分期餘額、預授權與入帳時間差，請以銀行 App 為準。</p></div></details><div class="cc-credit-grid">'+Object.entries(CC_CREDIT_LIMITS).map(([bank,limit])=>{
    let result=null,error='';
    if(displayRows){try{result=ccCreditCalculate(bank,displayRows,displayArchive,displayPayments);}catch(e){error=e.message;}}
    const valid=result && !result.missing && limit!==null;
    const percent=valid?Math.min(100,result.used/limit*100):0;
    const dates=valid?result.dueDates.map(d=>'<time class="cc-credit-due-date" datetime="'+d+'" title="繳費期限：'+d.replace(/-/g,'/')+'" aria-label="繳費期限：'+d.replace(/-/g,'/')+'">'+d.slice(5).replace('-','/')+' 繳</time>').join('')+(result.missingDueDate?'<span class="cc-credit-due-date">待填截止日</span>':''):'';
    return '<div class="billing-card '+bankClass(bank)+' cc-credit-card"><div class="cc-credit-main"><div><strong>'+esc(bank)+'</strong><small>估算可用額度</small></div><div class="billing-amount">'+(valid?moneyText(result.available):'待確認')+'</div></div>'+
      (valid?'<div class="cc-credit-due-row"><span class="cc-credit-due-label">已核對待繳</span><span class="cc-credit-due-dates">'+dates+'</span><strong class="'+(result.billed>0?'cc-credit-due-amount':'')+'">'+moneyText(result.billed)+'</strong></div>'+
      '<details class="cc-credit-extra" data-credit-bank="'+esc(bank)+'" '+(ccCreditDetailOpen[bank]?'open':'')+'><summary>額度明細</summary><div class="cc-credit-detail"><span>銀行共用額度</span><strong>'+moneyText(limit)+'</strong><span>已占用</span><strong>'+moneyText(result.used)+'</strong><span>其餘未繳消費（含未出帳）</span><strong>'+moneyText(result.unbilled)+'</strong></div><progress max="100" value="'+percent+'" aria-label="'+esc(bank)+'額度使用比例"></progress></details>'+
      (result.available<0?'<div class="billing-warning">記錄金額已超過設定額度，請核對帳務。</div>':''):
      '<div class="billing-note">'+esc((limit===null?'請按「管理 → 設定額度」填入銀行共用額度':error) || (result?.missing?'有未繳交易尚未補齊金額或進度':ccCreditError || (!ccStatementCloudReady?'帳單繳費狀態尚未確認':'正在核對全部年度帳務…')))+'</div>')+'</div>';
  }).join('')+'</div>'+ccCtbcCardTotalsHtml(displayRows,displayArchive,displayPayments);
  root.querySelector('#ccCreditCloudSync')?.addEventListener('click',()=>ccCreditCloudSync(true));
  root.querySelector('#ccCreditSyncDetails')?.addEventListener('toggle',event=>{ccCreditSyncOpen=event.currentTarget.open;});
  root.querySelectorAll('[data-credit-bank]').forEach(detail=>detail.addEventListener('toggle',()=>{ccCreditDetailOpen[detail.dataset.creditBank]=detail.open;}));
  const queue=typeof ccQueueRead==='function'?ccQueueRead():[];
  if(queue.length)root.insertAdjacentHTML('beforeend','<div class="billing-warning">此裝置另有 '+queue.length+' 筆待同步交易，尚未計入額度。</div>');
}
async function ccRefreshCreditLimits(options={}){
  const force=options.force===true;
  if(ccCreditRefreshPromise){if(force)ccCreditForceQueued=true;return ccCreditRefreshPromise;}
  if(!force && ccCreditVerified && ccCreditEpoch===ccMutationEpoch){ccRenderCreditLimits();return;}
  ccCreditLoading=true;ccCreditError='';ccRenderCreditLimits();
  const epoch=ccMutationEpoch;
  const mutationChanged=ccCreditEpoch!==epoch;
  ccCreditRefreshPromise=(async()=>{
    try{
      const response=await fetch(API_URL+'?action=years&_='+Date.now(),{cache:'no-store'});
      if(!response.ok)throw Error('年度查詢失敗');
      const data=await response.json();
      if(!data.ok || !Array.isArray(data.years))throw Error('無法核對完整年度清單');
      const years=[...new Set(data.years.filter(y=>y.ready).map(y=>Number(y.year)))];
      if(!years.length || years.some(y=>!Number.isInteger(y)))throw Error('年度清單不完整');
      const versions=await Promise.all(years.map(async year=>{
        const cached=ccCreditByYear[year];
        if(force || mutationChanged || !cached?.dataVersion)return '';
        return fetchDataVersion(year);
      }));
      const byYear={};
      for(let i=0;i<years.length;i++){
        const year=years[i],cached=ccCreditByYear[year];
        if(!force && !mutationChanged && cached && versions[i] && versions[i]===cached.dataVersion){
          byYear[year]=cached;continue;
        }
        const cloud=await fetchCloudRecords(year,{cycleRead:true});
        byYear[year]={rows:cloud.records,dataVersion:cloud.dataVersion || await fetchDataVersion(year)};
      }
      if(epoch!==ccMutationEpoch){ccCreditForceQueued=true;return;}
      const all=Object.values(byYear).flatMap(part=>part.rows);
      if(all.some(r=>!ccSourceKey(r.source)))throw Error('有交易缺少來源，無法確認完整額度');
      ccCreditByYear=byYear;ccCreditRows=ccUniqueSourceRecords(all);ccCreditEpoch=epoch;
      ccCreditVerified=true;ccCreditLastChecked=Date.now();ccCreditSaveSnapshot();
    }catch(err){ccCreditError=String(err.message||err);}
    finally{ccCreditLoading=false;ccRenderCreditLimits();}
  })();
  try{await ccCreditRefreshPromise;}finally{
    ccCreditRefreshPromise=null;
    if(ccCreditForceQueued){ccCreditForceQueued=false;void ccRefreshCreditLimits({force:true});}
  }
}
function ccCreditScheduleMutation(){
  if(ccCreditEpoch===ccMutationEpoch || ccCreditLoading ||
    (typeof ccQueueBusy!=='undefined' && ccQueueBusy) ||
    (typeof ccCyclePaymentBusy!=='undefined' && ccCyclePaymentBusy))return;
  clearTimeout(ccCreditChangeTimer);
  ccCreditChangeTimer=setTimeout(()=>{void ccRefreshCreditLimits();},250);
}
const ccCreditOriginalBilling=renderBillingOverview;
renderBillingOverview=function(){ccCreditOriginalBilling();ccRenderCreditLimits();ccCreditScheduleMutation();};
const ccCreditOriginalLoad=loadRecords;
loadRecords=async function(options={}){
  if(options.force)await ccRefreshStatementArchive({force:true});
  await ccCreditOriginalLoad(options);
  await ccRefreshCreditLimits({force:options.force===true});
  if(typeof renderReminders==='function')void renderReminders();
};
document.getElementById('editCreditLimits')?.addEventListener('click',ccEditCreditLimits);
document.getElementById('refreshCreditLimits')?.addEventListener('click',async()=>{await ccRefreshStatementArchive({force:true});await ccCreditCloudSync(true);await ccRefreshCreditLimits({force:true});});
ccRenderCreditLimits();

window.addEventListener('DOMContentLoaded',()=>{void ccCreditCloudSync(false);});
function ccCreditCloudOnReturn(){
  if(document.visibilityState==='hidden' || !navigator.onLine || Date.now()-ccCreditCloudChecked<60000 || document.querySelector('.cc-credit-settings'))return;
  ccRenderCreditLimits();
}
window.addEventListener('focus',ccCreditCloudOnReturn);
window.addEventListener('visibilitychange',ccCreditCloudOnReturn);
