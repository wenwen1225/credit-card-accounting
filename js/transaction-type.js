// 消費 / 退刷前端支援
// 目前只處理畫面、顯示與統計；真正寫入 Google Sheet 等後端更新時再接上。

const transactionTypeSel = document.getElementById('transactionTypeSel');
const transactionTypeHint = document.getElementById('transactionTypeHint');
const addBox = document.querySelector('#addPage .box');

function recordTransactionType(record){
  if(['points_offset','抵扣點數','點數抵扣'].includes(record?.transactionType)) return 'points_offset';
  if(record?.transactionType === 'refund') return 'refund';
  if(Number(record?.twd) < 0) return 'refund';
  return 'purchase';
}

function signedTwd(record){
  if(record?.twd === null || record?.twd === '' || record?.twd === undefined) return 0;
  const amount = Math.abs(Number(record.twd) || 0);
  return ['refund','points_offset'].includes(recordTransactionType(record)) ? -amount : amount;
}

function transactionMoneyText(record){
  if(record?.twd === null || record?.twd === '' || record?.twd === undefined) return '待補';
  const amount = Math.abs(Number(record.twd) || 0).toLocaleString();
  return ['refund','points_offset'].includes(recordTransactionType(record)) ? `-NT${amount}` : `NT${amount}`;
}

function updateTransactionTypeUi(){
  const isRefund = transactionTypeSel?.value === 'refund';
  const isPoints = transactionTypeSel?.value === 'points_offset';
  addBox?.classList.toggle('refund-mode', isRefund || isPoints);
  if(transactionTypeHint){
    transactionTypeHint.textContent = isRefund
      ? '退刷金額請照正常輸入正數，之後統計會自動扣除。'
      : isPoints ? '請輸入實際折抵的台幣金額（正數）。本期應繳與淨消費都會扣除，原始消費紀錄不變。' : '一般刷卡消費。';
  }
  if(twdInp){
    twdInp.placeholder = isRefund ? '例如：1280（不用輸入負號）' : '請輸入台幣金額（必填）';
  }
  const saveText = isRefund ? '儲存退刷紀錄' : isPoints ? '儲存點數抵扣' : '儲存刷卡紀錄';
  if(saveBtn) saveBtn.textContent = saveText;
}

// 舊 GAS 會把未知交易類型當消費；確認後端已升級才開放新增。
let ccPointsBackendReady = false;
async function ccCheckPointsBackend(){
  try {
    const response = await fetch('/api/gas?action=health',{cache:'no-store'});
    const data = await response.json();
    const v = String(data.version||'').split('.').map(Number);
    ccPointsBackendReady = !!data.ok && v.length>=3 && (v[0]>2 || v[0]===2 && (v[1]>8 || v[1]===8 && v[2]>=18));
  }catch(_){ccPointsBackendReady=false;}
  document.querySelectorAll('option[value="points_offset"]').forEach(option=>{
    option.disabled = !ccPointsBackendReady;
    option.textContent=ccPointsBackendReady?'抵扣點數':'抵扣點數（需更新後端）';
  });
  return ccPointsBackendReady;
}
ccCheckPointsBackend();
transactionTypeSel?.addEventListener('change', updateTransactionTypeUi);
updateTransactionTypeUi();

// 讓月份統計把退刷當作負數。
renderRecords = function(){
  if(!records.length){
    countVal.textContent='0'; totalVal.textContent='NT$0';
    recordList.innerHTML='<div class="empty">目前沒有讀到紀錄</div>';
    if(typeof renderBillingOverview === 'function') renderBillingOverview();
    return;
  }

  const q = searchInp.value.trim().toLowerCase();
  let list = records.filter(r => monthKey(r.date) === currentMonth && (bankFilter === '全部' || r.bank === bankFilter));
  if(q) list = list.filter(r => (`${r.item} ${r.note} ${r.card} ${recordTransactionType(r) === 'refund' ? '退刷 退款' : '消費'}`).toLowerCase().includes(q));

  countVal.textContent = list.length;
  const total = list.reduce((sum, r) => sum + signedTwd(r), 0);
  totalVal.textContent = `${total < 0 ? '-' : ''}NT$${Math.abs(total).toLocaleString()}`;

  if(!list.length){
    recordList.innerHTML=`<div class="empty">這個條件下沒有紀錄<br><small>目前月份：${esc(currentMonth || '無')}</small></div>`;
    if(typeof renderBillingOverview === 'function') renderBillingOverview();
    return;
  }

  recordList.innerHTML = list.map(r => {
    const isRefund = recordTransactionType(r) === 'refund';
    return `
      <div class="record ${bankClass(r.bank)} ${isRefund ? 'refund-record' : ''}">
        <div class="rtop">
          <div>
            <div class="date">${esc(ccDateWithWeekday(r.date))}</div>
            <div class="item">${isRefund ? '<span class="refund-badge">退刷</span>' : ''}${esc(r.item)}</div>
          </div>
          <div class="bank">${esc(r.bank)}${r.card?'・'+esc(r.card):''}</div>
        </div>
        <div class="money ${isRefund ? 'refund-money' : ''}">${transactionMoneyText(r)}</div>
        ${r.foreign ? `<div class="meta">${isRefund ? '-' : ''}${esc(r.currency)} ${Math.abs(Number(r.foreign)).toLocaleString()}</div>` : ''}
        ${r.note ? `<div class="meta">備註：${esc(r.note)}</div>` : ''}
        <div class="rfoot">
          <span class="status ${isRefund ? 'refund-status' : ''}">${isRefund ? '退刷' : esc(r.status || '刷')}</span>
          <div class="actions"><button class="mini edit" onclick="openEdit(${r.id})">修改</button><button class="mini del" onclick="deleteRec(${r.id})">刪除</button></div>
        </div>
      </div>`;
  }).join('');

  if(typeof renderBillingOverview === 'function') renderBillingOverview();
};

renderPending = function(){
  const list = records.filter(r => Number(r.foreign) !== 0 && !(Math.abs(Number(r.twd)) > 0));
  if(!list.length){ pendingList.innerHTML='<div class="empty">目前沒有待補台幣金額</div>'; return; }
  pendingList.innerHTML = list.map(r => {
    const isRefund = recordTransactionType(r) === 'refund';
    return `<div class="record ${bankClass(r.bank)} ${isRefund ? 'refund-record' : ''}"><div class="date">${esc(ccDateWithWeekday(r.date))}</div><div class="item">${isRefund ? '<span class="refund-badge">退刷</span>' : ''}${esc(r.item)}</div><div class="money ${isRefund ? 'refund-money' : ''}">${isRefund ? '-' : ''}${esc(r.currency)} ${Math.abs(Number(r.foreign)).toLocaleString()}</div><div class="meta">${esc(r.bank)}・待補台幣</div><div class="rfoot"><span class="status">待補</span><button class="mini edit" onclick="openEdit(${r.id})">補金額</button></div></div>`;
  }).join('');
};

// billing-current.js 使用這個函式計算月份帳務；改成支援退刷扣抵。
if(typeof sumTwd === 'function'){
  sumTwd = function(list){
    return list.reduce((sum, record) => sum + signedTwd(record), 0);
  };
}

// 若資料已載入，立即套用新版顯示。
if(Array.isArray(records) && records.length){
  renderRecords();
  renderPending();
}
