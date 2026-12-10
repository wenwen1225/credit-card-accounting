// 月份帳務 / 未請款延後
// 只處理現在這一期；更早已繳清的歷史資料完全不動。
// 金額優先依「實際所在 Sheet 分頁」計算，避免只看刷卡日期造成跨期錯算。
// 帳期調整暫存在 localStorage，等後端更新後再同步到雲端。

// v2：忽略前一版可能留下的本機帳期調整，重新以 Sheet 為準。
const BILLING_OVERRIDE_KEY = 'cc_billing_cycle_overrides_v2';
let billingOverrides = readBillingOverrides();
const billingDetailOpen = {};

// 使用者核對過的上一期帳單快照（只對 2026 年 10 月有效）。
// 不把前期交易加總誤認為銀行實際出帳金額。
const CC_STATEMENT_KEY='cc_verified_statements_v1';
const CC_STATEMENT_SEED={'2026-10':{'中信':62814,'國泰':23245}};
function ccLoadStatements(){try{const value=JSON.parse(localStorage.getItem(CC_STATEMENT_KEY));if(value&&typeof value==='object'&&!Array.isArray(value))return value;}catch(e){console.warn(e);}return JSON.parse(JSON.stringify(CC_STATEMENT_SEED));}
let ccStatementArchive=ccLoadStatements();
const CC_STATEMENT_DUE_SEED={'2026-11':{'台新':'2026-12-07'}};
let ccStatementDueDates=CC_STATEMENT_DUE_SEED;
let ccStatementDueSupported=false;
function ccStatementDueDate(bank,month){
  const value=ccStatementDueDates[month]?.[bank];
  return typeof value==='string' && /^20\d{2}-\d{2}-\d{2}$/.test(value)?value:'';
}
let ccStatementCloudReady=false;
let ccStatementRevision='';
let ccStatementPayments={};
let ccStatementPaymentRevision='';
let ccStatementCloudError='正在向雲端確認銀行核對金額…';
let ccStatementWriteBusy=false;
let ccStatementBackendVersion='';
// 完整帳單及繳費快照；重整不必再下載相同資料。
const CC_STATEMENT_SNAPSHOT_KEY='cc_statement_snapshot_v1';
function ccSaveStatementSnapshot(){
  if(!ccStatementCloudReady)return;
  try{localStorage.setItem(CC_STATEMENT_SNAPSHOT_KEY,JSON.stringify({archive:ccStatementArchive,dueDates:ccStatementDueDates,dueSupported:ccStatementDueSupported,payments:ccStatementPayments,revision:ccStatementRevision,paymentRevision:ccStatementPaymentRevision,version:ccStatementBackendVersion}));}catch(_){}
}
try{
  const saved=JSON.parse(localStorage.getItem(CC_STATEMENT_SNAPSHOT_KEY)||'null');
  if(saved?.archive && saved.payments && saved.revision && saved.paymentRevision && ccSupportsPaymentBackend(saved.version)){
    ccStatementArchive=saved.archive;ccStatementPayments=saved.payments;
    ccStatementDueDates=saved.dueDates||CC_STATEMENT_DUE_SEED;
    ccStatementDueSupported=saved.dueSupported===true;
    ccStatementRevision=saved.revision;ccStatementPaymentRevision=saved.paymentRevision;
    ccStatementBackendVersion=saved.version;ccStatementCloudReady=true;ccStatementCloudError='';
  }
}catch(_){}
const CC_DEVICE_TOKEN_KEY='cc_statement_device_token_v1';
function ccStatementDeviceToken(){try{return localStorage.getItem(CC_DEVICE_TOKEN_KEY)||'';}catch(_){return '';}}
function ccStatementDeviceName(){return /iPhone|iPad/i.test(navigator.userAgent||'')?'iPhone／iPad':/Mac/i.test(navigator.userAgent||'')?'Mac 瀏覽器':'私人瀏覽器';}
let ccStatementRefreshInFlight=null;
let ccStatementCheckedThisPage=false;
async function ccRefreshStatementArchive(options={}){
  if(!options.force && ccStatementCloudReady && (ccStatementDueSupported || ccStatementCheckedThisPage))return true;
  if(ccStatementRefreshInFlight)return ccStatementRefreshInFlight;
  ccStatementRefreshInFlight=(async()=>{
    let lastError=null;
    for(let attempt=0;attempt<3;attempt++){
      try{
        const response=await fetch(APP_CONFIG.apiUrl+'?action=verifiedStatements&_='+Date.now(),{cache:'no-store'});
        if(!response.ok)throw Error('HTTP '+response.status);
        const data=await response.json();
        if(!data.ok||!data.archive||!data.revision||!data.paymentRevision)
          throw Error(data.error||'帳單核對 API 回傳格式不完整');
        if(!ccSupportsPaymentBackend(String(data.version||'')))throw Error('請先部署 GAS v2.7.11；目前版本：'+String(data.version||'未知'));
        ccStatementArchive=data.archive;
        ccStatementDueDates=data.dueDates??CC_STATEMENT_DUE_SEED;
        ccStatementDueSupported=Boolean(data.dueDates);
        ccStatementCheckedThisPage=true;
        ccStatementRevision=String(data.revision);
        ccStatementPayments=data.payments&&typeof data.payments==='object'?data.payments:{};
        ccStatementPaymentRevision=String(data.paymentRevision);
        ccStatementBackendVersion=String(data.version);
        ccStatementCloudReady=true;
        ccStatementCloudError='';
        ccSaveStatementSnapshot();
        try{localStorage.setItem(CC_STATEMENT_KEY,JSON.stringify(data.archive));}catch(err){console.warn('瀏覽器快取未儲存',err);}
        lastError=null;
        break;
      }catch(err){
        lastError=err;
        console.warn('銀行帳單雲端核對失敗（第 '+(attempt+1)+' 次）',err);
      }
    }
    if(lastError){
      ccStatementCloudReady=false;
      ccStatementCloudError='無法同步銀行帳單核對金額：'+lastError.message+'。交易資料可能已更新，但銀行帳單核對資料尚未確認，請重新整理或重新核對。';
    }
    if(typeof renderBillingOverview==='function')renderBillingOverview();
    if(typeof renderAnalysis==='function')renderAnalysis();
    if(typeof renderReminders==='function')void renderReminders();
    return ccStatementCloudReady;
  })();
  try{return await ccStatementRefreshInFlight;}finally{ccStatementRefreshInFlight=null;}
}
function ccStatementForm(bank,month){
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog');
    dialog.className='cc-credit-settings';
    dialog.innerHTML=`<form method="dialog">
      <h3></h3>
      <label>銀行帳單金額（NT$）<input name="amount" inputmode="decimal" required></label>
      <label>繳費截止日<input name="due" type="date" min="2000-01-01" max="2099-12-31"></label>
      <p>可先儲存金額，再補填截止日。</p>
      <button type="button">取消</button>
      <button type="submit">儲存</button>
    </form>`;
    dialog.querySelector('h3').textContent=bank+' '+month+' 帳單';
    const form=dialog.querySelector('form');
    const amount=form.elements.namedItem('amount'),due=form.elements.namedItem('due');
    const old=ccStatementArchive[month]?.[bank];
    amount.value=old==null?'':Number(old).toLocaleString('zh-TW',{maximumFractionDigits:2});
    due.value=ccStatementDueDate(bank,month);
    due.disabled=!ccStatementDueSupported;
    if(due.disabled)form.querySelector('p').textContent='更新 GAS 至 v2.8.20 後即可儲存截止日。';
    amount.addEventListener('input',()=>amount.setCustomValidity(''));
    let result=null;
    form.querySelector('button').addEventListener('click',()=>dialog.close());
    form.addEventListener('submit',event=>{
      event.preventDefault();
      const clean=amount.value.trim().replace(/,/g,'');
      if(!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(clean)||Number(clean)>1000000000){
        amount.setCustomValidity('請輸入有效的台幣金額，最多兩位小數');
        amount.reportValidity();
        return;
      }
      result={amount:Number(clean),...(due.disabled?{}:{dueDate:due.value})};
      dialog.close();
    });
    dialog.addEventListener('close',()=>{dialog.remove();resolve(result);},{once:true});
    document.body.append(dialog);
    dialog.showModal();
  });
}
async function ccEditStatement(bank,month){
  if(ccStatementWriteBusy || document.querySelector('dialog.cc-credit-settings[open]'))return;
  if(!ccStatementCloudReady || !ccStatementDueSupported){
    await ccRefreshStatementArchive({force:true});
    if(!ccStatementCloudReady){alert(ccStatementCloudError);return;}
    if(ccStatementWriteBusy || document.querySelector('dialog.cc-credit-settings[open]'))return;
  }
  const revision=ccStatementRevision;
  const values=await ccStatementForm(bank,month);
  if(!values || ccStatementWriteBusy)return;
  ccStatementWriteBusy=true;
  try{
    const canAuthorize=ccSupportsPaymentBackend(ccStatementBackendVersion);
    let deviceToken=canAuthorize?ccStatementDeviceToken():'';
    let adminKey='';
    if(!deviceToken){
      adminKey=prompt(canAuthorize?'首次在這台裝置修改銀行帳單，請輸入一次 GAS 管理密碼以授權這台裝置。之後 180 天內不用重複輸入：':'請輸入 GAS 管理密碼：');
      if(adminKey===null)return;
      if(!adminKey)throw Error('未輸入管理密碼，已取消操作');
      if(canAuthorize){
        // 先確認此瀏覽器可以持久保存權杖，避免產生無法再使用的裝置授權。
        localStorage.setItem(CC_DEVICE_TOKEN_KEY+'_probe','ok');
        localStorage.removeItem(CC_DEVICE_TOKEN_KEY+'_probe');
        const auth=await postToApi({action:'authorizeStatementDevice',adminKey,deviceLabel:ccStatementDeviceName()});
        if(!auth?.deviceToken)throw Error('裝置授權尚未完成');
        deviceToken=auth.deviceToken;
        localStorage.setItem(CC_DEVICE_TOKEN_KEY,deviceToken);
        adminKey=''; // 不保存管理密碼
      }
    }
    const data=await postToApi({action:'updateVerifiedStatement',bank,month,...values,revision,...(deviceToken?{deviceToken}:{adminKey})});
    if(!data?.archive||!data?.revision||(Object.hasOwn(values,'dueDate')&&!data.dueDates))throw Error('雲端尚未確認儲存，請重新讀取核對金額');
    ccStatementArchive=data.archive;
    if(data.dueDates){ccStatementDueDates=data.dueDates;ccStatementDueSupported=true;}
    ccStatementRevision=data.revision;
    ccStatementCloudReady=true;
    ccStatementCloudError='';
    try{localStorage.setItem(CC_STATEMENT_KEY,JSON.stringify(data.archive));}catch(err){console.warn('本機快取寫入失敗',err);}
    ccSaveStatementSnapshot();
    renderBillingOverview();
    if(typeof renderReminders==='function')void renderReminders();
    alert('銀行帳單已儲存到雲端，可在其他裝置重新開啟網頁查看。');
  }catch(err){
    // 不確定是否已送達 GAS 時，一律重新讀取雲端；不可將本機值冒充雲端成功。
    if(/裝置授權已過期|裝置授權無效|裝置授權已.*撤銷/.test(String(err.message||''))){try{localStorage.removeItem(CC_DEVICE_TOKEN_KEY);}catch(_){}}
    await ccRefreshStatementArchive({force:true});
    alert('儲存未確認：'+err.message+'\n已重新核對雲端，請確認金額後再操作。');
  }finally{ccStatementWriteBusy=false;}
}

function readBillingOverrides(){
  try{ return JSON.parse(localStorage.getItem(BILLING_OVERRIDE_KEY) || '{}'); }
  catch(_){ return {}; }
}

function saveBillingOverrides(){
  localStorage.setItem(BILLING_OVERRIDE_KEY, JSON.stringify(billingOverrides));
}

function recordStableKey(r){
  if(r?.source?.spreadsheetId && r?.source?.sheetName && r?.source?.row){
    return `${r.bank}|${r.source.spreadsheetId}|${r.source.sheetName}|${r.source.row}`;
  }
  return `${r.bank}|${r.date}|${r.item}|${r.twd ?? ''}`;
}

function parseLocalDate(dateStr){
  const normalized = normalizeClientDate(dateStr);
  if(!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  const d = new Date(`${normalized}T12:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function inDateRange(dateStr, start, end){
  const d = parseLocalDate(dateStr);
  return Boolean(d && d >= start && d <= end);
}

function dateToInput(d){
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}

function previousCycleForBank(startDay, today, bank){
  if((bank==='富邦' && dateToInput(today)>='2026-10-02' && dateToInput(today)<='2026-10-22') || (bank==='台新' && dateToInput(today)>='2026-10-06' && dateToInput(today)<='2026-10-20'))return null;
  const active = getBankCycle(bank, dateToInput(today));
  const priorDay = new Date(active.s);
  priorDay.setDate(priorDay.getDate() - 1);
  const previous=getBankCycle(bank, dateToInput(priorDay));
  if(bank==='台新' && previous.s < new Date(2026,9,6,12))return null;
  if(bank==='富邦' && previous.s < new Date(2026,9,2,12))return null;
  return previous;
}

function activeCycleForBank(startDay, today, bank){
  return getBankCycle(bank, dateToInput(today));
}

function ccBillingFeeTotal(list){
  return Math.round(list.reduce((sum,r)=>{const fee=Number(r.overseasFee);return sum+(Number.isFinite(fee)?fee:0);},0)*100)/100;
}
function ccBillingFeeHtml(list,label='本期海外手續費合計'){
  return `<div class="billing-note cc-statement-fee-total">${label}：<strong>${ccBillingFeeTotal(list)===0?'無手續費':moneyText(ccBillingFeeTotal(list))}</strong>${ccBillingFeeTotal(list)===0?'':'<small>（已含於交易入帳總額）</small>'}</div>`;
}
function sumTwd(list){
  return list.reduce((sum, r) => {
    const amount=Number(r.twd)||0;
    return sum + (['refund','points_offset'].includes(r.transactionType) ? -Math.abs(amount) : amount);
  },0);
}

function pendingForCycle(bank, cycle){
  if(!cycle || typeof ccQueueRead!=='function') return {count:0,total:0,uncertain:0};
  try{
    const items=ccQueueRead().filter(x=>x.record?.bank===bank && inDateRange(x.record.date,cycle.s,cycle.e));
    return {count:items.length,total:sumTwd(items.map(x=>x.record)),uncertain:items.filter(x=>x.state==='uncertain').length};
  }catch(_){return {count:0,total:0,uncertain:0};}
}
function pendingCycleHtml(bank,cycle){
  const p=pendingForCycle(bank,cycle);
  return p.count ? `<div class="billing-warning">此裝置另有 ${p.count} 筆待同步（${moneyText(p.total)}），尚未計入上方已同步金額${p.uncertain?'；其中 '+p.uncertain+' 筆同步結果待確認':''}。後端恢復前請勿重複送出。</div>` : '';
}

function billingDataNotice(){
  const state=window.ccDataStatus||{kind:'loading'};
  const time=state.savedAt && typeof formatSyncTime==='function' ? formatSyncTime(state.savedAt) : '';
  if(state.kind==='confirmed-write')return `交易已由 Google Sheet 確認寫入（${time}）；若曾在 Sheet 手動修改其他資料，可按「從 Sheet 更新資料」核對。`;
  if(state.kind==='fresh')return `已從 Sheet 讀取（${time}）；本期金額為交易明細加總，仍須與結算列核對。`;
  if(state.kind==='cache')return `目前是此裝置的舊資料（${time||'時間不明'}），不代表 Sheet 最新金額。`;
  if(state.kind==='error-cache')return `Sheet 讀取失敗，目前顯示舊資料（${time||'時間不明'}）；金額可能過時。`;
  if(state.kind==='error')return 'Sheet 讀取失敗，目前無法確認最新帳務金額。';
  return '正在讀取資料；目前金額尚未核對。';
}
function cycleMismatchNotice(bank,cycle){
  const mismatch=records.filter(r=>r.bank===bank && r.source?.sheetName && inDateRange(r.date,cycle.s,cycle.e) && !belongsToCycle(r,cycle) && !String(r.note||'').includes('上期剩餘'));
  return mismatch.length ? `<div class="billing-warning">帳期核對：有 ${mismatch.length} 筆日期落在本期、但實際位於其他 Sheet 分頁的紀錄，未計入本期。請檢查分頁與帳期，勿直接修改資料。</div>` : '';
}
function moneyText(value){
  return `NT$${Number(value || 0).toLocaleString()}`;
}

function rangeText(cycle){
  // 帳務卡片統一縮短為 yy/mm/dd，避免手機畫面擠壓；不改動實際帳期日期。
  const shortDate = d => `${String(d.getFullYear()).slice(-2)}/${pad(d.getMonth()+1)}/${pad(d.getDate())}`;
  return `${shortDate(cycle.s)}～${shortDate(cycle.e)}`;
}

// 以已結帳帳期的結束日推算其下一個繳款日，不使用今天的月份。
function ccDueDateForClosedCycle(cycle,paymentDueDay){
  if(!cycle || !Number.isInteger(Number(paymentDueDay)))return null;
  const end=cycle.e;
  let due=new Date(end.getFullYear(),end.getMonth(),Number(paymentDueDay),12);
  if(due<=end)due=new Date(end.getFullYear(),end.getMonth()+1,Number(paymentDueDay),12);
  // 防止 2/30 等無效日期自動溢位。
  if(due.getDate()!==Number(paymentDueDay))return null;
  return due;
}
function ccDueDateLabel(bank,cycle){
  const due=ccStatementDueDate(bank,dateToInput(cycle.e).slice(0,7));
  return due?due.slice(5).replace('-','/')+' 繳款':'待填截止日';
}

function monthLabelFromCycle(cycle){
  return `${cycle.s.getMonth()+1}月`;
}

function isSameCalendarMonth(dateStr, target){
  const d = parseLocalDate(dateStr);
  return Boolean(d && d.getFullYear() === target.getFullYear() && d.getMonth() === target.getMonth());
}

function belongsToCycle(record, cycle){
  const sourceSheet = String(record?.source?.sheetName || '').trim();
  if(sourceSheet){
    return sourceSheet === cycle.tab;
  }
  // 沒有來源分頁資訊時才退回刷卡日期判斷。
  return inDateRange(record.date, cycle.s, cycle.e);
}

function effectiveCycleState(record){
  return billingOverrides[recordStableKey(record)] === 'next' ? 'next' : 'current';
}

let ccMoveCycleBusy=false;
let ccMoveCycleMessage='';
let ccMoveCycleMessageKind='info';
function ccMoveCycleToast(){
  let el=document.getElementById('ccMoveCycleToast');
  if(!el){
    el=document.createElement('div');
    el.id='ccMoveCycleToast';
    el.setAttribute('role','status');
    el.setAttribute('aria-live','polite');
    Object.assign(el.style,{position:'fixed',bottom:'22px',left:'50%',transform:'translateX(-50%)',width:'min(92vw,540px)',padding:'14px 18px',borderRadius:'12px',boxShadow:'0 9px 32px rgba(0,0,0,.22)',background:'#fff',color:'#24374a',border:'2px solid #a8b9d7',fontWeight:'700',fontSize:'14px',lineHeight:'1.55',zIndex:'2147483647',display:'none',pointerEvents:'none',whiteSpace:'pre-line',textAlign:'center'});
    document.body.appendChild(el);
  }
  return el;
}
function ccMoveCycleStatus(message,kind='info'){
  ccMoveCycleMessage=String(message||'');
  ccMoveCycleMessageKind=kind;
  const toast=ccMoveCycleToast();
  toast.textContent=ccMoveCycleMessage;
  toast.style.display=ccMoveCycleMessage?'block':'none';
  toast.style.borderColor=kind==='error'?'#dc7a7a':kind==='success'?'#75ad8a':'#a8b9d7';
  toast.style.background=kind==='error'?'#fff3f3':kind==='success'?'#eefaf1':'#fff';
  const existing=document.getElementById('ccMoveCycleFeedback');
  if(existing){
    existing.textContent=ccMoveCycleMessage;
    existing.style.display=ccMoveCycleMessage?'block':'none';
    existing.style.borderColor=kind==='error'?'#d58d8d':kind==='success'?'#8ebaa2':'#b7c6dd';
  }
}
function ccMoveCycleSetBusy(busy){
  ccMoveCycleBusy=busy;
  document.querySelectorAll('[data-billing-key]').forEach(btn=>{
    btn.disabled=busy;
    btn.style.opacity=busy?'0.6':'';
    btn.style.cursor=busy?'progress':'';
    if(busy){btn.dataset.originalText=btn.textContent;btn.textContent='處理中…';}
    else if(btn.dataset.originalText){btn.textContent=btn.dataset.originalText;delete btn.dataset.originalText;}
  });
}
async function toggleRecordToNext(recordKey){
  if(ccMoveCycleBusy){
    ccMoveCycleStatus('上一筆交易仍在搬移，請先確認處理結果，再操作下一筆。');
    return;
  }
  const record=records.find(r=>recordStableKey(r)===recordKey);
  if(!record?.source?.rowHash){alert('請先從 Sheet 更新資料，再搬移交易。');return;}
  if(record.status!=='刷'){alert('只有狀態為「刷」的交易可以延至下期。');return;}
  if(!navigator.onLine){alert('離線時無法搬移交易。');return;}
  if(typeof ccQueueRead==='function' && ccQueueRead().some(x=>x.record?.bank===record.bank)){alert('這家銀行仍有待同步交易，請先處理。');return;}
  if(!confirm('確定將「'+record.item+'」搬到下一期 Google Sheet？\\n原刷卡日期不變，備註加上「上期剩餘」。'))return;
  ccMoveCycleSetBusy(true);
  ccMoveCycleStatus('正在搬移「'+record.item+'」至下一期 Sheet，請勿連續點擊。');
  const originalSource=record.source;
  const year=Number(window.ccSelectedDataYear||new Date().getFullYear());
  try{
    const response=await fetch(API_URL+'?action=health&_='+Date.now(),{cache:'no-store'});
    if(!response.ok)throw Error('無法確認後端版本（HTTP '+response.status+'）');
    const health=await response.json();
    if(!health.ok || !ccSupportsPaymentBackend(String(health.version||'')))throw Error('後端版本不支援帳期搬移，未送出');
    ccMoveCycleStatus('正在寫入下一期並清除原帳期的「'+record.item+'」…');
    const result=await postToApi({action:'moveRecordToNextCycle',source:originalSource});
    if(!result?.record?.source?.rowHash)throw Error('後端未回傳完整來源驗證資料；請先檢查兩期 Sheet');
    const destination=result.record.source;
    if(destination.sheetName===originalSource.sheetName && destination.spreadsheetId===originalSource.spreadsheetId)
      throw Error('後端回傳的來源分頁未變更，請檢查 Sheet');
    if(typeof ccMarkLocalMutation==='function')ccMarkLocalMutation();
    // 先依已確認的後端回傳即時更新，避免畫面停留在已搬移的舊交易。
    const normalized=typeof mapApiRecords==='function'?mapApiRecords([result.record])[0]:null;
    if(normalized){
      const currentIndex=records.findIndex(r=>recordStableKey(r)===recordKey);
      if(currentIndex!==-1)records.splice(currentIndex,1,{...normalized,id:record.id});
      if(typeof renderCurrentRecords==='function')renderCurrentRecords('交易已搬移，正在核對 Google Sheet');
    }
    ccMoveCycleStatus('後端已搬移「'+record.item+'」，正在從 Google Sheet 重新核對…');
    try{
      // 使用真正的雲端回傳，確認來源已清空、目的分頁已出現，而非單看快取。
      const cloud=await fetchCloudRecords(year);
      const sourceKey=typeof ccSourceKey==='function'?ccSourceKey(originalSource):'';
      const targetKey=typeof ccSourceKey==='function'?ccSourceKey(destination):'';
      const sourceStillThere=cloud.records.some(r=>ccSourceKey(r.source)===sourceKey);
      const targetFound=cloud.records.some(r=>ccSourceKey(r.source)===targetKey && String(r.note||'').includes('上期剩餘'));
      if(sourceStillThere || !targetFound)throw Error(sourceStillThere?'原帳期仍讀到該筆紀錄':'下一期尚未讀到已搬移的紀錄');
      records=typeof ccAcceptCloudRecords==='function'?ccAcceptCloudRecords(cloud.records):cloud.records;
      if(typeof ccSetDataStatus==='function')ccSetDataStatus('fresh',new Date().toISOString());
      if(typeof saveRecordsCache==='function')saveRecordsCache(year,cloud.dataVersion);
      if(typeof renderCurrentRecords==='function')renderCurrentRecords('已核對兩期 Google Sheet，交易搬移成功');
      ccMoveCycleStatus('「'+record.item+'」已搬至 '+destination.sheetName+'，並確認原帳期已移除。','success');
      alert('搬移完成！\\n項目：'+record.item+'\\n下一期：'+destination.sheetName+'\\n已核對兩期 Google Sheet。');
    }catch(refreshError){
      ccMoveCycleStatus('「'+record.item+'」後端已回報搬移，但雲端重新核對尚未完成：'+refreshError.message+'。請核對兩期 Sheet，勿重複按。','error');
      alert('GAS 已回報搬移完成，但重新核對 Sheet 失敗：'+refreshError.message+'\\n請先檢查原帳期與下一期，勿重複搬移。');
    }
  }catch(err){
    ccMoveCycleStatus('「'+record.item+'」搬移尚未確認：'+err.message+'。請核對兩期 Sheet，勿直接重按。','error');
    alert('搬移未確認：'+err.message+'\\n請先檢查兩期 Sheet，勿直接重複操作。');
  }finally{
    ccMoveCycleSetBusy(false);
    renderBillingOverview();
  }
}

function toggleBillingDetail(bank){
  billingDetailOpen[bank] = !billingDetailOpen[bank];
  renderBillingOverview();
}

function renderBillingOverview(){
  const root = document.getElementById('billingOverview');
  if(!root || !Array.isArray(records)){
    if(root) root.innerHTML = '<div class="empty">目前沒有可計算的帳務資料</div>';
    return;
  }

  const now = new Date();
  const cards = [`<div class="billing-note" style="margin-bottom:12px">${esc(billingDataNotice())}</div><div id="ccMoveCycleFeedback" role="status" aria-live="polite" style="display:${ccMoveCycleMessage?'block':'none'};margin-bottom:12px;padding:12px 14px;border-radius:10px;border:1px solid ${ccMoveCycleMessageKind==='error'?'#d58d8d':ccMoveCycleMessageKind==='success'?'#8ebaa2':'#b7c6dd'};background:rgba(255,255,255,.83);font-weight:600">${esc(ccMoveCycleMessage)}</div>`];

  Object.entries(APP_CONFIG.banks).forEach(([bank, cfg]) => {
    // 尚未確認帳期的銀行才以當月交易估算。
    if(!cfg.cycleStartDay){
      const currentMonthRecords = records.filter(r => r.bank === bank && isSameCalendarMonth(r.date, now));
      const missing = currentMonthRecords.filter(r => !(Number(r.twd) > 0)).length;
      const label = `${now.getMonth()+1}月`;

      cards.push(`
        <div class="billing-card ${bankClass(bank)}">
          <div class="billing-head">
            <strong>${esc(bank)}</strong>
            <span>帳期待確認</span>
          </div>
          <div class="billing-cycle-label">${label}應繳（目前累積）</div>
          <div class="billing-amount">${moneyText(sumTwd(currentMonthRecords))}</div>
          ${ccBillingFeeHtml(currentMonthRecords)}
          ${missing ? `<div class="billing-warning">另有 ${missing} 筆尚未補台幣金額</div>` : ''}
          <div class="billing-note">目前先以 ${label} 已記錄交易估算；確認結帳日後會改成正式帳期。</div>
        </div>`);
      return;
    }

    const closedCycle = previousCycleForBank(cfg.cycleStartDay, now, bank);
    const openCycle = activeCycleForBank(cfg.cycleStartDay, now, bank);
    if(!closedCycle){
      const openRaw=records.filter(r=>r.bank===bank && belongsToCycle(r,openCycle));
      cards.push('<div class="billing-card '+bankClass(bank)+'"><div class="billing-head"><strong>'+esc(bank)+'</strong><span>結帳 '+(openCycle.e.getMonth()+1)+'/'+openCycle.e.getDate()+'｜'+ccDueDateLabel(bank,openCycle)+'</span></div><div class="billing-cycle-label">首期累積｜'+rangeText(openCycle)+'</div><div class="billing-amount">'+moneyText(sumTwd(openRaw))+'</div>'+ccBillingFeeHtml(openRaw)+cycleMismatchNotice(bank,openCycle)+pendingCycleHtml(bank,openCycle)+'<div class="billing-note">首期依實際 Google Sheet 分頁計算；前一期資訊尚未確認，不推算上一期應繳金額。</div></div>');
      return;
    }
    const snapshotKey = dateToInput(closedCycle.e).slice(0,7);
    const knownStatement = ccStatementArchive[snapshotKey]?.[bank];
    const paymentRecord=ccStatementPayments?.[snapshotKey]?.[bank];
    const bankPaid=paymentRecord?.paid===true && Number(paymentRecord.amount)===Number(knownStatement);
    const verified = typeof knownStatement === 'number' && Number.isFinite(knownStatement);
    const payableMonthLabel = monthLabelFromCycle(closedCycle);
    const accumulatingMonthLabel = monthLabelFromCycle(openCycle);

    // 重要：以實際來源 Sheet 分頁為主，而不是只依刷卡日期。
    const closedRaw = records.filter(r => r.bank === bank && belongsToCycle(r, closedCycle));
    const openRaw = records.filter(r => r.bank === bank && belongsToCycle(r, openCycle));

    const deferred = [];
    const payable = closedRaw;
    const nextAccumulated = openRaw;
    const carried = openRaw.filter(r=>String(r.note||'').includes('上期剩餘'));

    const payableMissing = payable.filter(r => r.twd === null || r.twd === '' || !Number.isFinite(Number(r.twd))).length;
    const estimatedPayable = sumTwd(payable);
    // 手續費只依該帳期實際所在 Sheet 分頁加總，不因原刷卡日期落在別月而重複計入。
    // GAS 的海外手續費已包含在台幣入帳總額中，此處僅供核對顯示，絕不再加到應繳。
    const nextMissing = nextAccumulated.filter(r => r.twd === null || r.twd === '').length;
    const isOpen = Boolean(billingDetailOpen[bank]);

    const detailRows = closedRaw.map(r => {
      const key = recordStableKey(r);
      const moved = false;
      return `
        <div class="billing-row ${moved ? 'moved' : ''}">
          <div class="billing-row-main">
            <div class="billing-row-title">${esc(r.item || '未命名項目')}</div>
            <div class="billing-row-meta">${esc(r.date)}${r.card ? `・${esc(r.card)}` : ''}</div>
          </div>
          <div class="billing-row-right">
            <strong>${r.twd === null || r.twd === '' ? '待補' : moneyText(r.twd)}</strong>
            <button type="button" class="billing-move-btn ${moved ? 'undo' : ''}" data-billing-key="${esc(key)}" ${ccMoveCycleBusy ? 'disabled aria-disabled="true"' : ''}>${moved ? `移回${payableMonthLabel}` : `延至${accumulatingMonthLabel}`}</button>
          </div>
        </div>`;
    }).join('');

    cards.push(`
      <div class="billing-card ${bankClass(bank)}">
        <div class="billing-head">
          <strong>${esc(bank)}</strong>
          <span>結帳 ${bankPaid ? openCycle.e.getMonth()+1 : closedCycle.e.getMonth()+1}/${bankPaid ? openCycle.e.getDate() : closedCycle.e.getDate()}｜${ccDueDateLabel(bank,bankPaid ? openCycle : closedCycle)}</span>
        </div>

        <div class="billing-cycle-label">${bankPaid ? `本期累積消費（${rangeText(openCycle)}）` : verified ? "上期帳單（已確認）" : "上期帳單（尚未核對）"}</div>
        <div class="billing-amount">${bankPaid ? moneyText(sumTwd(nextAccumulated)) : verified ? moneyText(knownStatement) : (payable.length && !payableMissing ? moneyText(estimatedPayable) : "待確認")}</div>
        ${ccBillingFeeHtml(bankPaid ? nextAccumulated : payable)}
        ${bankPaid ? `<div class="billing-note">上期帳單已繳；「分析」可查看各期消費統計。</div>` : ""}
        ${bankPaid && closedRaw.some(r=>(r.status||"刷")==="刷") ? `<div class="billing-note">本期交易進度尚待同步，請使用上方提醒區完成。</div>` : ""}
        ${!bankPaid && !verified && payable.length && !payableMissing ? '<div class="billing-warning">以上為 Google Sheet 上期交易明細加總（估算），尚非銀行正式帳單；請核對後再登記。</div>' : ''}
        <button type="button" data-cc-statement="${esc(bank)}" data-month="${esc(snapshotKey)}">登記／修正帳單金額與截止日</button>
        ${ccStatementCloudReady && verified && ((!bankPaid && knownStatement>0) || (bankPaid && closedRaw.some(r=>(r.status||'刷')==='刷'))) ? `<button type="button" class="billing-sync-paid" data-bank="${esc(bank)}" data-pay-month="${esc(snapshotKey)}">${bankPaid?'完成本期交易同步':'完成本期繳費'}</button>` : ''}
        <div class="billing-note">${ccStatementCloudReady ? "核對金額已由 GAS 雲端同步；不修改交易 Google Sheet。" : esc(ccStatementCloudError)}</div>
        ${!bankPaid ? `<div class="billing-note">上期交易明細淨額：<strong>${moneyText(estimatedPayable)}</strong>（依 Sheet 分頁計算；搬移後會變動，已核對銀行帳單金額不會自動改寫）</div>` : ''}
        ${payableMissing ? `<div class="billing-warning">另有 ${payableMissing} 筆尚未補台幣金額</div>` : ''}

        ${!bankPaid ? `<div class="billing-next-box">
          <div><span>本期累積消費（${rangeText(openCycle)}）｜結帳 ${openCycle.e.getMonth()+1}/${openCycle.e.getDate()}｜${ccDueDateLabel(bank,openCycle)}</span></div>
          <strong>${moneyText(sumTwd(nextAccumulated))}</strong>
        </div>${ccBillingFeeHtml(nextAccumulated,'累積帳期海外手續費合計')}` : ""}
        ${cycleMismatchNotice(bank,openCycle)}
        ${pendingCycleHtml(bank,openCycle)}
        ${nextMissing ? `<div class="billing-warning soft">${accumulatingMonthLabel}另有 ${nextMissing} 筆尚未補台幣金額</div>` : ''}
        ${carried.length ? `<div class="billing-moved-note">${accumulatingMonthLabel}含 ${carried.length} 筆上期剩餘（已存於下一期 Sheet）</div>` : ''}

        <button type="button" class="billing-detail-btn" data-billing-bank="${esc(bank)}">
          ${isOpen ? '收起詳細' : '展開詳細'}
        </button>
        <div class="billing-detail ${isOpen ? '' : 'hidden'}">
          <div class="billing-cycle-detail">
            <div><span>${payableMonthLabel}帳期</span><strong>${rangeText(closedCycle)}</strong></div>
            <div><span>${accumulatingMonthLabel}帳期</span><strong>${rangeText(openCycle)}</strong></div>
          </div>
          <div class="billing-detail-title">${payableMonthLabel}入帳明細（${closedRaw.length} 筆）</div>
          ${detailRows || `<div class="empty compact">${payableMonthLabel}沒有紀錄</div>`}
          ${carried.length ? `<div class="billing-detail-title">${accumulatingMonthLabel}上期剩餘（${carried.length} 筆）</div>`+carried.map(r=>`<div class="billing-row moved"><div class="billing-row-main"><div class="billing-row-title">${esc(r.item)}</div><div class="billing-row-meta">原刷卡日 ${esc(r.date)}・${esc(r.note)}</div></div><strong>${moneyText(r.twd)}</strong></div>`).join('') : ''}
          <div class="billing-help">本期消費由實際交易明細加總；上期帳單以銀行帳單核對金額為準。尚未同步的新增紀錄不計入。</div>
        </div>
      </div>`);
  });

  root.innerHTML = cards.join('');

  root.querySelectorAll('[data-cc-statement]').forEach(btn=>btn.addEventListener('click',()=>ccEditStatement(btn.dataset.ccStatement,btn.dataset.month)));
  root.querySelectorAll('[data-pay-month]').forEach(btn=>btn.addEventListener('click',()=>ccFinishCycleBill(btn.dataset.bank,btn.dataset.payMonth)));
  root.querySelectorAll('[data-billing-bank]').forEach(btn => {
    btn.addEventListener('click', () => toggleBillingDetail(btn.dataset.billingBank));
  });
  root.querySelectorAll('[data-billing-key]').forEach(btn => {
    btn.addEventListener('click', () => toggleRecordToNext(btn.dataset.billingKey));
  });
}

const originalRenderRecordsForBilling = renderRecords;
renderRecords = function(){
  originalRenderRecordsForBilling();
  renderBillingOverview();
};

renderBillingOverview();

// 讀取後端核對金額；GAS 尚未升級時只顯示本機舊值，絕不寫入真實交易表。
void ccRefreshStatementArchive();
