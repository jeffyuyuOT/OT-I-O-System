// ============================================================
// 系統設置——自動備份(排程/執行/選資料夾/從資料夾還原)、完整
// 資料備份/還原(匯出/匯入 JSON 備份檔,原本在主程式,併過來跟
// 自動備份放一起,備份相關的東西不再分散兩處)、清除全部資料/
// 重置後台紀錄跟訂單編號、會計 Email 清單、Stock Location 模式/
// 列印設定、商品排序、已完成訂單匯出格式、multipack 相關開關、
// 分類排序(拖曳調整分類順序、自動併掉大小寫/空白不同但其實是
// 同一個分類的寫法)等系統設置分頁裡的各種讀取/存檔/切換函式。
// ============================================================

// ============================================================
// 自動備份(每天固定時間,布里斯本時間;仿 OT Portal BK)
// - 備份內容跟手動「匯出完整備份」完全一樣(共用 buildFullBackupObject)
// - 一定要:電腦開著、Chrome / Edge、管理者已登入、系統頁面開著,時間到才會備份
// - 資料夾授權記在這台電腦的瀏覽器(IndexedDB);重新開啟後可能要按一次「重新授權」
// - 沒選資料夾 = 下載模式(瀏覽器自動下載到預設下載位置)
// - 備份歷史存在資料庫(app_data: autoBackupLog),任何電腦都看得到;不屬於備份檔內容,還原備份不會改動它
// ============================================================
function scheduleAutoBackup(){ /* 舊的「每次異動就備份」模式已改成每天固定時間,這裡保留空函式給原本的呼叫 */ }

let abTime = '23:00';          // 每天備份時間(布里斯本)
let abLog = [];                // [{date, ok, at, file, reason, mode, test}]
let abSince = '';              // 開啟自動備份的日期
let abRunning = false;
let abRunStartedAt = 0;        // 這次備份開始的時間;超過 AB_STUCK_MS 還沒結束,就當作卡住,允許重新跑
const AB_STUCK_MS = 3 * 60 * 1000;
let abInited = false;
let abTimerId = null;

function abNowBris(){
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Brisbane', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(new Date()).reduce((o, x) => { o[x.type] = x.value; return o; }, {});
  const hh = p.hour === '24' ? '00' : p.hour;
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${hh}:${p.minute}` };
}
function abAddDays(dateStr, n){
  const d = new Date(dateStr + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function abIsAdmin(){ return !!(currentUser && currentUser.role === 'admin'); }
function todayBackupFilename(){ return `stock_ledger_backup_${abNowBris().date}.json`; }

// ---- 資料夾授權記在瀏覽器 IndexedDB ----
function abIdb(){
  return new Promise((res, rej) => {
    const r = indexedDB.open('ot-backup', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function abIdbGet(k){ const db = await abIdb(); return new Promise((res, rej) => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
async function abIdbSet(k, v){ const db = await abIdb(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }
async function abIdbDel(k){ const db = await abIdb(); return new Promise((res, rej) => { const tx = db.transaction('kv', 'readwrite'); tx.objectStore('kv').delete(k); tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); }); }

async function abDirPermission(prompt){
  if(!backupDirHandle) return 'none';
  try{
    const opts = { mode: 'readwrite' };
    let p = await backupDirHandle.queryPermission(opts);
    if(p === 'prompt' && prompt) p = await backupDirHandle.requestPermission(opts);
    return p;
  }catch(e){ console.error('檢查資料夾權限失敗', e); return 'denied'; }
}

async function abSaveLog(){
  try{ await dbSet('autoBackupLog', JSON.stringify(abLog.slice(0, 60))); }
  catch(e){ console.error('儲存備份歷史失敗', e); }
}
function abRecord(entry){
  const sameDay = abLog.filter(x => x.date === entry.date);
  // 當天已經有成功的,後來的失敗不覆蓋它
  if(!entry.ok && sameDay.some(x => x.ok)) return;
  abLog = [entry].concat(abLog.filter(x => x.date !== entry.date)).sort((a, b) => b.date.localeCompare(a.date));
  abSaveLog();
}

// trigger: 'schedule' 時間到自動跑 | 'test' 使用者按「立即測試備份」
// 任何一步卡住(網路、授權視窗沒回應、雲端同步資料夾寫入不動)都不能讓整個備份永遠卡在「備份中」
function abWithTimeout(promise, ms, label){
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(label + ' ' + t('abErrTimeout'))), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function abRunBackup(trigger){
  if(abRunning){
    if(Date.now() - abRunStartedAt < AB_STUCK_MS) return null;
    console.warn('上一次備份超過 3 分鐘沒結束,視為卡住,重新開始');
  }
  abRunning = true;
  abRunStartedAt = Date.now();
  const today = abNowBris().date;
  const filename = `stock_ledger_backup_${today}.json`;
  const entry = { date: today, ok: false, at: new Date().toISOString(), file: filename, reason: '', mode: backupDirHandle ? 'folder' : 'download', test: trigger === 'test' };
  try{
    if(backupDirHandle){
      // 要在使用者按鈕的當下就問權限(之後 await 太久會失去「使用者操作」狀態,瀏覽器就不給授權)
      const perm = await abWithTimeout(abDirPermission(trigger === 'test'), 60 * 1000, t('abStepPermission'));
      if(perm !== 'granted') throw new Error(t('abErrNeedReauth'));
    }
    const backup = await abWithTimeout(buildFullBackupObject(), 120 * 1000, t('abStepRead'));
    const content = JSON.stringify(backup, null, 2);
    if(backupDirHandle){
      await abWithTimeout((async () => {
        const fh = await backupDirHandle.getFileHandle(filename, { create: true });
        const w = await fh.createWritable();
        await w.write(content); await w.close();
      })(), 60 * 1000, t('abStepWrite'));
    } else {
      downloadFile(filename, content, 'application/json');
    }
    entry.ok = true;
  } catch(e){
    console.error('自動備份失敗', e);
    const tag = e && e.backupTag;
    entry.reason = tag ? t('abErrPart_' + tag) : ((e && e.message) || String(e));
  }
  abRunning = false;
  abRecord(entry);
  updateAutoBackupStatus();
  return entry;
}

function abTick(){
  if(!autoBackupEnabled || !abIsAdmin() || (abRunning && Date.now() - abRunStartedAt < AB_STUCK_MS) || !abInited) return;
  const n = abNowBris();
  if(n.time < abTime) return;
  if(abLog.some(e => e.date === n.date && e.ok)) return;
  // 今天失敗過:30 分鐘後再試一次,不要每分鐘重試
  if(abLog.some(e => e.date === n.date && !e.ok && Date.now() - new Date(e.at).getTime() < 30 * 60 * 1000)) return;
  abRunBackup('schedule');
}

async function autoBackupInit(){
  if(abInited) return;
  abInited = true;
  try{ const r = await dbGet('autoBackupTime'); if(r && /^\d{2}:\d{2}$/.test(r.value)) abTime = r.value; }catch(e){}
  try{ const r = await dbGet('autoBackupLog'); if(r && r.value){ const arr = JSON.parse(r.value); if(Array.isArray(arr)) abLog = arr; } }catch(e){}
  try{ const r = await dbGet('autoBackupSince'); if(r && r.value) abSince = r.value; }catch(e){}
  if(!abSince && autoBackupEnabled){ abSince = abNowBris().date; try{ await dbSet('autoBackupSince', abSince); }catch(e){} }
  try{ if(window.indexedDB){ const h = await abIdbGet('dirHandle'); if(h) backupDirHandle = h; } }catch(e){ console.error('讀取備份資料夾授權失敗', e); }
  updateAutoBackupStatus();
  if(!abTimerId) abTimerId = setInterval(abTick, 60 * 1000);
  setTimeout(abTick, 5000);
  setTimeout(abCheckMissed, 3000);
}

// 進入系統時,檢查最近 7 天有沒有哪一天沒備份成功,有的話跳警示(只提醒一次)
function abCheckMissed(){
  if(!autoBackupEnabled || !abIsAdmin() || !abSince) return;
  let ack = ''; try{ ack = localStorage.getItem('ot_ab_ack') || ''; }catch(e){}
  const today = abNowBris().date;
  const lines = [];
  for(let i = 1; i <= 7; i++){
    const d = abAddDays(today, -i);
    if(d < abSince || d <= ack) continue;
    if(abLog.some(e => e.date === d && e.ok)) continue;
    const f = abLog.find(e => e.date === d && !e.ok);
    lines.push(d + ':' + (f ? (t('abMissFailed') + (f.reason || '')) : t('abMissNoRun')));
  }
  if(!lines.length) return;
  try{ localStorage.setItem('ot_ab_ack', abAddDays(today, -1)); }catch(e){}
  showInfoModal(t('abMissTitle') + '\n\n' + lines.join('\n'));
}

async function chooseBackupFolder(){
  if(!window.showDirectoryPicker){
    backupDirHandle = null;
    lastAutoBackupMode = 'unsupported';
    updateAutoBackupStatus();
    alert('這個瀏覽器(或目前的執行環境)不支援直接選擇資料夾寫入,將維持一般下載模式。建議改用電腦版 Chrome 或 Edge 試試看。');
    return;
  }
  try{
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    backupDirHandle = handle;
    lastAutoBackupMode = 'folder';
    try{ await abIdbSet('dirHandle', handle); }catch(e){ console.error('記住備份資料夾失敗', e); }
    updateAutoBackupStatus();
  } catch(e){
    console.error('選擇備份資料夾失敗', e);
    if(e && e.name !== 'AbortError'){
      alert('無法取得資料夾存取權限(目前的瀏覽環境可能限制此功能),將維持一般下載模式作為備援。');
    }
  }
}
async function abClearFolder(){
  backupDirHandle = null; lastAutoBackupMode = null;
  try{ await abIdbDel('dirHandle'); }catch(e){}
  updateAutoBackupStatus();
}
async function abReauth(){
  await abDirPermission(true);
  updateAutoBackupStatus();
}
async function abTestBackup(){
  const el = document.getElementById('abTestMsg');
  if(el){ el.className = 'msg'; el.textContent = t('abTesting'); }
  const e = await abRunBackup('test');
  if(el && !e){ el.className = 'msg error'; el.textContent = '⚠ ' + t('abBusy'); return; }
  if(el && e){ el.className = e.ok ? 'msg ok' : 'msg error'; el.textContent = e.ok ? tf('abTestOk', { file: e.file }) : ('⚠ ' + e.reason); }
}
async function abSaveTime(){
  const v = (document.getElementById('abTimeInput') || {}).value || '';
  if(!/^\d{2}:\d{2}$/.test(v)) return;
  abTime = v;
  try{ await dbSet('autoBackupTime', v); }catch(e){ console.error('儲存備份時間失敗', e); }
  updateAutoBackupStatus();
}

// 從一個資料夾控制代碼裡,找出檔名符合 stock_ledger_backup_YYYY-MM-DD.json 格式、日期最新的一份。
async function findLatestBackupInFolder(dirHandle){
  const pattern = /^stock_ledger_backup_(\d{4}-\d{2}-\d{2})\.json$/;
  let latestName = null;
  let latestDate = null;
  for await (const [name, handle] of dirHandle.entries()){
    if(handle.kind !== 'file') continue;
    const m = name.match(pattern);
    if(!m) continue;
    if(!latestDate || m[1] > latestDate){
      latestDate = m[1];
      latestName = name;
    }
  }
  if(!latestName) return null;
  const fileHandle = await dirHandle.getFileHandle(latestName);
  const file = await fileHandle.getFile();
  const text = await file.text();
  return { filename: latestName, text };
}

// 還原後台紀錄:用內容比對去重(見 importFullBackup 的說明),只寫入資料庫裡還沒有的紀錄。
async function restoreInventoryLogsFromBackup(logs){
  const keyOf = r => [
    new Date(r.created_at).getTime(), r.action_type || '', r.actor || '', r.description || '', r.order_no || ''
  ].join('\u0001');
  const existing = await fetchAllPages(() => sb.from('inventory_log')
    .select('id,created_at,action_type,actor,description,order_no').order('id', { ascending: true }));
  const seen = new Set(existing.map(keyOf));
  const toInsert = [];
  logs.forEach(r => {
    const k = keyOf(r);
    if(seen.has(k)) return;
    seen.add(k);   // 備份檔本身有完全相同的兩筆時,只寫一筆
    toInsert.push({ created_at: r.created_at, action_type: r.action_type, actor: r.actor || null, description: r.description, order_no: r.order_no || null });
  });
  for(let i = 0; i < toInsert.length; i += 500){
    const { error } = await sb.from('inventory_log').insert(toInsert.slice(i, i + 500));
    if(error) throw error;
  }
}

// 還原備份後,把批次資料的處理結果轉成提示文字(成功且正常就不顯示)。
function batchRestoreMsg(res){
  if(!res || res.skipped) return '';
  if(!res.ok) return ' ' + t(res.missingFn ? 'warnBatchRestoreNeedSql' : 'warnBatchRestoreFailed');
  if(res.cleared) return ' ' + t('noteBatchBackupHadNoBatches');
  return '';
}

async function restoreFromBackupFolder(){
  const msg = document.getElementById('backupMsg');
  if(!window.showDirectoryPicker){
    msg.className = 'msg error';
    msg.textContent = '這個瀏覽器(或目前的執行環境)不支援直接讀取資料夾,請改用上面「選擇備份檔」手動選 .json 檔案還原。';
    return;
  }
  let dirHandle = backupDirHandle;
  try{
    // 如果本次還沒選過資料夾(例如剛重新整理頁面),請使用者重新授權一次。
    if(!dirHandle){
      dirHandle = await window.showDirectoryPicker({ mode: 'read' });
    }
  } catch(e){
    if(e && e.name !== 'AbortError'){
      msg.className = 'msg error';
      msg.textContent = '無法取得資料夾存取權限(目前的瀏覽環境可能限制此功能)。';
    }
    return;
  }

  let found;
  try{
    found = await findLatestBackupInFolder(dirHandle);
  } catch(e){
    console.error('讀取資料夾內容失敗', e);
    msg.className = 'msg error';
    msg.textContent = '讀取資料夾內容失敗,請確認選的是有備份檔的那個資料夾。';
    return;
  }
  if(!found){
    msg.className = 'msg error';
    msg.textContent = '這個資料夾裡沒有找到 stock_ledger_backup_YYYY-MM-DD.json 格式的備份檔。';
    return;
  }

  let backup;
  try{
    backup = JSON.parse(found.text);
    if(!backup || typeof backup !== 'object' || !Array.isArray(backup.products) || !Array.isArray(backup.transactions)){
      throw new Error('格式不正確');
    }
  } catch(e){
    msg.className = 'msg error';
    msg.textContent = `檔案 ${found.filename} 不是有效的備份檔(${e.message})。`;
    return;
  }

  showConfirmModal(tf('confirmRestoreLatestBackup', { filename: found.filename, products: backup.products.length, transactions: backup.transactions.length }), async () => {
    const { forecastRestoreOk, batchRes, seqSynced } = await applyBackupData(backup);
    // 這個資料夾既然能讀,順便記起來,之後自動備份也直接寫進同一個地方。
    backupDirHandle = dirHandle;
    lastAutoBackupMode = 'folder';
    updateAutoBackupStatus();
    msg.className = seqSynced ? 'msg ok' : 'msg error';
    msg.textContent = tf('restoredFromFileMsg', { filename: found.filename, products: products.length, transactions: transactions.length, orders: orders.length })
      + (seqSynced ? '' : ' ' + t('warnOrderNoSeqSyncFailed')) + (forecastRestoreOk ? '' : ' ' + t('warnForecastRestoreFailed')) + batchRestoreMsg(batchRes);
    renderTabBar();
    renderAll();
  });
}

// 把載入進來的「訂貨自動轉換 multipack」設定值,同步到系統設置畫面上的 checkbox(checkbox 本身是
// 靜態 HTML,不會因為資料載入完成就自動變勾選,要手動同步一次)。
function updateMultipackSettingsUI(){
  const box = document.getElementById('autoConvertMultipackToggle');
  if(box) box.checked = autoConvertMultipackEnabled;
  const ddvBox = document.getElementById('disableDirectVerifyToggle');
  if(ddvBox) ddvBox.checked = disableDirectVerifyEnabled;
  const hiBox = document.getElementById('hideInvoiceToggle');
  if(hiBox) hiBox.checked = hideInvoiceEnabled;
  const dseBox = document.getElementById('disableAcctEmailToggle');
  if(dseBox) dseBox.checked = disableAccountantEmailEnabled;
  const hiCard = document.getElementById('hideInvoiceCard');
  if(hiCard) hiCard.style.display = hasFeature('hideInvoiceToggle') ? '' : 'none';
  const dseCard = document.getElementById('acctEmailSwitchCard');
  if(dseCard) dseCard.style.display = hasFeature('emailToAccountant') ? '' : 'none';
  applyAcctEmailVisibility();
  if(typeof applyInvoiceFeatureVisibility === 'function') applyInvoiceFeatureVisibility();
  const psmSelect = document.getElementById('productSortModeSelect');
  if(psmSelect) psmSelect.value = productSortMode;
  const hrSelect = document.getElementById('historyRangeSelect');
  if(hrSelect) hrSelect.value = String(historyRangeMonths);
  renderProductManualOrderPanel();
  const cefSelect = document.getElementById('completedExportFormatSelect');
  if(cefSelect) cefSelect.value = completedExportFormat;
  const hmiBox = document.getElementById('hideMultipackIconToggle');
  if(hmiBox) hmiBox.checked = hideMultipackIconOnOrderPage;
  if(typeof renderSystemCurrencySetting === 'function') renderSystemCurrencySetting();
  renderBatchExpirySetting();
  applySettingsGroup();
  if(typeof renderSellPriceSetting === 'function') renderSellPriceSetting();
  if(typeof invRenderSettings === 'function') invRenderSettings();
  renderAccountingEmailList();
  const slmSelect = document.getElementById('stockLocationModeSelect');
  if(slmSelect){
    slmSelect.value = stockLocationMode;
    onStockLocationModeSelectChange(stockLocationMode);
  }
  const fieldMap = { zone: 'stockLocationFieldZone', aisle: 'stockLocationFieldAisle', bay: 'stockLocationFieldBay', level: 'stockLocationFieldLevel', bin: 'stockLocationFieldBin' };
  Object.keys(fieldMap).forEach(k => {
    const el = document.getElementById(fieldMap[k]);
    if(el) el.checked = stockLocationEnabledFields[k] !== false;
  });
  const slpToggle = document.getElementById('stockLocationShowOnPickingSlipToggle');
  if(slpToggle) slpToggle.checked = stockLocationShowOnPickingSlip;
  if(typeof pkInit === 'function') pkInit();
  // 客製化功能模組(ot-custom-features.js)沒帶的話,對應的設置選項直接隱藏不顯示——
  // 行為固定用預設值(見 loadData() 裡對應的 else 分支)。
  const slPrintSection = document.getElementById('stockLocationPrintSection');
  if(slPrintSection) slPrintSection.style.display = hasFeature('stockLocationPickingSlipPrint') ? '' : 'none';
  const cefCard = document.getElementById('completedExportFormatCard');
  if(cefCard) cefCard.style.display = hasFeature('completedExportFormatOption') ? '' : 'none';
}

// 會計 Email 清單管理:每一列一個地址+一個「設為主要」的選項(用單選鈕實作,同一時間只能有
// 一個主要)。標記主要的那個,寄信時會放在收件人(To);其他的放副本(CC)一起寄出。清單第一次
// 新增地址的話,自動把它設成主要(不然會出現「一個地址都不是主要」這種奇怪狀態)。
function renderAccountingEmailList(){
  const wrap = document.getElementById('accountingEmailList');
  if(!wrap) return;
  if(accountingEmails.length === 0){
    wrap.innerHTML = `<p style="font-size:12px;color:var(--ink-soft);margin:0;">${t('noAccountingEmailsYet')}</p>`;
    return;
  }
  wrap.innerHTML = accountingEmails.map((e, i) => `
    <div style="display:flex;align-items:center;gap:10px;">
      <input type="email" value="${(e.email || '').replace(/"/g,'&quot;')}" placeholder="accounting@example.com"
        onchange="updateAccountingEmailAddress(${i}, this.value)" style="flex:1;max-width:280px;" />
      <label style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--ink-soft);cursor:pointer;white-space:nowrap;">
        <input type="radio" name="accountingEmailPrimary" ${e.isPrimary ? 'checked' : ''} onchange="setAccountingEmailPrimary(${i})" />
        <span data-i18n="lblPrimary">主要(To)</span>
      </label>
      <span class="del-link" onclick="removeAccountingEmailRow(${i})">${t('btnRemoveFile')}</span>
    </div>
  `).join('');
}
function addAccountingEmailRow(){
  accountingEmails.push({ email: '', isPrimary: accountingEmails.length === 0 });
  renderAccountingEmailList();
}
async function updateAccountingEmailAddress(index, value){
  if(!accountingEmails[index]) return;
  accountingEmails[index].email = (value || '').trim();
  await saveAccountingEmails();
}
async function setAccountingEmailPrimary(index){
  accountingEmails.forEach((e, i) => { e.isPrimary = (i === index); });
  renderAccountingEmailList();
  await saveAccountingEmails();
}
async function removeAccountingEmailRow(index){
  const wasPrimary = accountingEmails[index] && accountingEmails[index].isPrimary;
  accountingEmails.splice(index, 1);
  // 刪掉的剛好是主要地址的話,清單裡如果還有其他地址,自動把第一個設成主要,不留下「沒有
  // 主要地址」的狀態。
  if(wasPrimary && accountingEmails.length > 0) accountingEmails[0].isPrimary = true;
  renderAccountingEmailList();
  await saveAccountingEmails();
}
async function saveAccountingEmails(){
  try{ await dbSet('accountingEmails', JSON.stringify(accountingEmails)); }
  catch(e){ console.error('儲存會計 Email 清單失敗', e); }
}
// 給寄信流程用:回傳 { to, cc } ——主要地址當 to,其他地址合併成 cc(逗號分隔字串,沒有的話
// 是空字串)。清單是空的、或完全沒有標記主要的(理論上不該發生,防呆用)的話,to 也會是空字串,
// 呼叫端原本處理「沒有預設地址」的邏輯不用改。
function getAccountingEmailToAndCc(){
  const primary = accountingEmails.find(e => e.isPrimary && e.email);
  const others = accountingEmails.filter(e => !e.isPrimary && e.email).map(e => e.email);
  return { to: primary ? primary.email : '', cc: others.join(', ') };
}

function onStockLocationModeSelectChange(value){
  const wrap = document.getElementById('stockLocationFieldsEditWrap');
  if(wrap) wrap.style.display = value === 'standard' ? 'block' : 'none';
}

// 標準模式的「編輯格式」欄位勾選+模式一起存,按一次「儲存」兩個都存。自訂模式不用管欄位勾選,
// 選了自訂就直接存,不用等按儲存(跟原本切成自訂模式時的行為一致,只有標準模式下的欄位細節
// 才需要額外按儲存確認)。
async function saveStockLocationSettings(){
  const msgEl = document.getElementById('stockLocationSettingsMsg');
  const mode = document.getElementById('stockLocationModeSelect').value;
  stockLocationMode = mode;
  stockLocationEnabledFields = {
    zone: document.getElementById('stockLocationFieldZone').checked,
    aisle: document.getElementById('stockLocationFieldAisle').checked,
    bay: document.getElementById('stockLocationFieldBay').checked,
    level: document.getElementById('stockLocationFieldLevel').checked,
    bin: document.getElementById('stockLocationFieldBin').checked
  };
  try{
    await dbSet('stockLocationMode', mode);
    await dbSet('stockLocationEnabledFields', JSON.stringify(stockLocationEnabledFields));
    msgEl.className = 'msg ok';
    msgEl.textContent = t('settingsSavedMsg');
  } catch(e){
    console.error('儲存 Stock Location 設定失敗', e);
    msgEl.className = 'msg error';
    msgEl.textContent = '⚠ 儲存失敗,請重新整理頁面再試一次。';
  }
}

async function saveStockLocationShowOnPickingSlip(checked){
  stockLocationShowOnPickingSlip = checked;
  try{ await dbSet('stockLocationShowOnPickingSlip', checked ? 'true' : 'false'); }
  catch(e){ console.error('儲存 Stock Location 列印設定失敗', e); }
  if(typeof pkInit === 'function') pkInit();   // 欄寬模擬器跟著顯示/隱藏 Stock Location 欄
}

async function toggleAutoConvertMultipack(checked){
  autoConvertMultipackEnabled = checked;
  try{ await dbSet('autoConvertMultipack', checked ? 'true' : 'false'); }
  catch(e){ console.error('儲存訂貨自動轉換設定失敗', e); }
}

// 取消直接核對功能:勾選後,「登記進出貨→出貨→載入現有待處理訂單」下面的「直接核對」選項要隱藏,
// 逼迫使用者一定要走「載入訂單核對頁面」比對實際點貨內容才能核對確認,避免有人為了方便直接核對
// 而跳過比對這個步驟。
// 隱藏 Invoice 功能:存在 app_data hideInvoice,勾選後 Invoice 相關入口全部隱藏(資料保留)
// 寄信給會計:有 OT custom 模組(emailToAccountant)而且沒被關掉才啟用
function acctEmailOn(){ return hasFeature('emailToAccountant') && !disableAccountantEmailEnabled; }
function applyAcctEmailVisibility(){
  const on = acctEmailOn();
  const show = (id, v) => { const el = document.getElementById(id); if(el) el.style.display = v ? '' : 'none'; };
  show('btnExportEmail', on); show('acctEmailSettingsCard', on);
  const ew = document.getElementById('purchaseEmailWrap');
  if(ew) ew.style.display = (!on || (typeof paOn === 'function' && paOn())) ? 'none' : 'inline-flex';
  if(!on){
    const tg = document.getElementById('purchaseEmailToggle');
    if(tg && tg.checked){ tg.checked = false; if(typeof togglePurchaseEmailFieldVisibility === 'function') togglePurchaseEmailFieldVisibility(tg); }
    const fw = document.getElementById('purchaseEmailFieldWrap'); if(fw) fw.style.display = 'none';
  }
}
async function toggleDisableAcctEmail(checked){
  disableAccountantEmailEnabled = checked;
  try{ await dbSet('disableAccountantEmail', checked ? 'true' : 'false'); }
  catch(e){ console.error('儲存關閉寄信給會計設定失敗', e); }
  applyAcctEmailVisibility();
}
async function toggleHideInvoice(checked){
  hideInvoiceEnabled = checked;
  try{ await dbSet('hideInvoice', checked ? 'true' : 'false'); }
  catch(e){ console.error('儲存隱藏 Invoice 設定失敗', e); }
  if(typeof applyInvoiceFeatureVisibility === 'function') applyInvoiceFeatureVisibility();
}
async function toggleDisableDirectVerify(checked){
  disableDirectVerifyEnabled = checked;
  try{ await dbSet('disableDirectVerify', checked ? 'true' : 'false'); }
  catch(e){ console.error('儲存取消直接核對設定失敗', e); }
  renderTxSubmitArea();
  const directVerifyBtn = document.getElementById('btnDirectVerifyOnVerifyPage');
  if(directVerifyBtn) directVerifyBtn.style.display = disableDirectVerifyEnabled ? 'none' : '';
}

// 商品排序設置改變:存起來,並且重新畫庫存總覽(如果目前正顯示的話)、訂貨頁面,讓新的排序方式
// 立刻生效,不用等使用者自己切分頁才看到變化。
// 系統設置:歷史資料預設顯示範圍(進出貨紀錄、已完成訂單的「從」日期預設往前幾個月)
async function changeHistoryRangeMonths(v){
  const n = parseInt(v, 10);
  if(!HISTORY_RANGE_OPTIONS.includes(n)) return;
  historyRangeMonths = n;
  try{ await dbSet('historyRangeMonths', String(n)); }
  catch(e){ console.error('儲存歷史資料顯示範圍失敗', e); }
  // 立刻套用到目前畫面:兩個「從」日期改成新的預設,並視需要補載入
  const a = document.getElementById('logDateFrom'); if(a) a.value = defaultHistoryFromDate();
  const b = document.getElementById('completedOrderDateFrom'); if(b) b.value = defaultHistoryFromDate();
  await Promise.all([ensureTransactionsLoadedFrom(monthsAgoDateStr(txLoadMonths())), ensureOrdersLoadedFrom(defaultHistoryFromDate())]);
  renderLog(); renderOrders();
}

async function changeProductSortMode(mode){
  if(!['import','name','sku','manual'].includes(mode)) return;
  productSortMode = mode;
  try{ await dbSet('productSortMode', mode); }
  catch(e){ console.error('儲存商品排序設定失敗', e); }
  renderProductManualOrderPanel();
  if(document.getElementById('stockCards')) renderStockCards();
  if(document.getElementById('orderItemsTable')) renderOrderItemsTable();
}

async function changeCompletedExportFormat(mode){
  if(!['recordsOnly','fullCatalog'].includes(mode)) return;
  completedExportFormat = mode;
  try{ await dbSet('completedExportFormat', mode); }
  catch(e){ console.error('儲存已完成訂單匯出格式設定失敗', e); }
}

async function toggleHideMultipackIcon(checked){
  hideMultipackIconOnOrderPage = checked;
  try{ await dbSet('hideMultipackIconOnOrderPage', checked ? 'true' : 'false'); }
  catch(e){ console.error('儲存訂貨頁面隱藏Multipack圖示設定失敗', e); }
  if(document.getElementById('orderItemsTable')) renderOrderItemsTable();
  const cartSection = document.getElementById('orderCartSection');
  if(cartSection && cartSection.style.display !== 'none'){
    const { items } = collectOrderItems();
    renderCartTable(items);
  }
}

function updateAutoBackupStatus(){
  const el = document.getElementById('autoBackupStatus');
  const box = document.getElementById('autoBackupToggle');
  if(box) box.checked = autoBackupEnabled;
  if(!el) return;
  const esc = escapeHtmlForPrint;
  const ti = document.getElementById('abTimeInput'); if(ti && document.activeElement !== ti) ti.value = abTime;
  const folderEl = document.getElementById('abFolderState');
  const reauthBtn = document.getElementById('abReauthBtn');
  if(folderEl){
    if(!window.showDirectoryPicker){ folderEl.textContent = t('abFolderUnsupported'); }
    else if(backupDirHandle){
      folderEl.innerHTML = `<b>${esc(backupDirHandle.name || '')}</b> <span id="abPermState" style="color:var(--ink-soft);"></span>`;
      abDirPermission(false).then(p => {
        const ps = document.getElementById('abPermState');
        if(ps){ ps.textContent = p === 'granted' ? t('abPermOk') : t('abPermNeed'); ps.style.color = p === 'granted' ? 'var(--safe)' : 'var(--crit)'; }
        if(reauthBtn) reauthBtn.style.display = p === 'granted' ? 'none' : '';
      });
    } else { folderEl.textContent = t('abFolderNone'); if(reauthBtn) reauthBtn.style.display = 'none'; }
  }
  if(!autoBackupEnabled){ el.textContent = t('autoBackupOffStatus'); }
  else el.textContent = tf('abOnStatus', { since: abSince || '–', time: abTime }) + (backupDirHandle ? '' : ' ' + t('abDownloadNote'));
  const hist = document.getElementById('abHistory');
  if(hist){
    const rows = abLog.slice(0, 14);
    hist.innerHTML = rows.length ? `<table class="stock-table" style="margin-top:8px;"><thead><tr><th>${t('abColDate')}</th><th>${t('abColResult')}</th><th>${t('abColTime')}</th><th>${t('abColFile')}</th></tr></thead><tbody>
      ${rows.map(r => `<tr><td>${esc(r.date)}</td><td style="color:${r.ok ? 'var(--safe)' : 'var(--crit)'};font-weight:600;">${t(r.ok ? 'abOk' : 'abFail')}${r.test ? ' (' + t('abTestTag') + ')' : ''}</td><td>${esc(new Date(r.at).toLocaleString('zh-TW', { timeZone: 'Australia/Brisbane' }))}</td><td style="font-size:12px;">${esc(r.ok ? (r.file + (r.mode === 'download' ? ' · ' + t('abDownloadTag') : '')) : (r.reason || ''))}</td></tr>`).join('')}</tbody></table>` : '';
  }
}

async function toggleAutoBackup(checked){
  autoBackupEnabled = checked;
  try{ await dbSet('autoBackupEnabled', String(checked)); }
  catch(e){ console.error('儲存自動備份設定失敗', e); }
  if(checked && !abSince){ abSince = abNowBris().date; try{ await dbSet('autoBackupSince', abSince); }catch(e){} }
  updateAutoBackupStatus();
}

// ===== 完整資料備份/還原(匯出/匯入 JSON) =====
function openRestoreDefaultModal(){
  document.getElementById('restoreDefaultModalOverlay').style.display = 'flex';
}
function closeRestoreDefaultModal(){
  document.getElementById('restoreDefaultModalOverlay').style.display = 'none';
}

function confirmClearAllData(){
  closeRestoreDefaultModal();
  const msg = tf('confirmClearAllDataWarning', {
    products: products.length,
    transactions: transactions.length,
    orders: orders.length,
    logs: inventoryLogs.length,
    parties: shippingParties.length,
    suppliers: purchaseSuppliers.length,
    emails: accountingEmails.length
  });
  showConfirmModal(msg + '\n\n' + t('confirmClearAllSettingsNote'), async () => { await clearAllData('full'); });
}

function confirmClearDataKeepSettings(){
  closeRestoreDefaultModal();
  const msg = tf('confirmClearDataKeepWarning', {
    products: products.length, transactions: transactions.length, orders: orders.length, logs: inventoryLogs.length,
    parties: shippingParties.length, suppliers: purchaseSuppliers.length, emails: accountingEmails.length
  });
  showConfirmModal(msg, async () => { await clearAllData('keep'); });
}

function confirmClearLogsResetOrders(){
  closeRestoreDefaultModal();
  const msg = tf('confirmClearLogsResetOrdersWarning', {
    orders: orders.length,
    logs: inventoryLogs.length
  });
  showConfirmModal(msg, async () => { await clearInventoryLogsAndResetOrders(); });
}

// Clear All Data:商品主檔、進出貨紀錄、後台紀錄、訂單全部清空,訂單編號重設回 1。
// 使用者管理、出貨方名單、分類順序、分頁順序等系統設定不受影響。
async function clearAllData(mode){
  try{
    // 先確認 clear_inventory_log 這個 RPC 真的能執行成功,再動 transactions/orders/products,
    // 避免「清到一半失敗」導致部分資料表已清空、部分還留著的不一致狀態。
    await clearInventoryLogTable();        // 透過 RPC 清空 inventory_log(繞過 RLS 限制)

    const locLogCleared = await locationLogReplace([]);   // 清空庫存分布紀錄(歷史紀錄 → 庫存分布紀錄)
    try{ if(typeof psClearAll === 'function') await psClearAll(); }catch(e){ console.error('清除 Price Setting / 售價紀錄失敗', e); }
    let acctClearFailed = false;
    try{ if(typeof invClearAll === 'function') await invClearAll(); }catch(e){ acctClearFailed = true; console.error('清除 Invoice / 會計資料失敗', e); }
    await batchClearAll();                 // 清空批次追蹤三張表(batches / batch_items / batch_movements);放在動 transactions 之前,失敗時其他資料不會被清到一半
    await replaceAllTransactions([]);      // 清空 transactions 表 + 重建庫存快取為空
    await replaceAllOrders([]);            // 清空 orders 表
    await clearAllDeliveryNotes();         // 清空 delivery_notes 表(訂單都清空了,留著也是孤兒資料)
    try{ await clearAllNonSalesSlips(); await sb.rpc('reset_nso_no_seq'); }catch(e){ console.error('清空非銷售出庫單失敗(可能還沒執行 sql/non_sales_slips.sql)', e); }
    await clearAllPurchases();             // 清空 purchases 表(進出貨紀錄都清空了,留著也是孤兒資料)
    // 「Clear All Data」既然是全部重置,倉庫後台管理那幾份資料(出貨方、進貨方、庫存分布、
    // 收據掃描記憶對照表)也要一起清掉,不然商品/交易紀錄都清空了,這些指著已經不存在的商品的
    // 孤兒資料卻還留著,一來沒有意義,二來使用者會誤以為「清除全部資料」沒有真的清乾淨。
    await clearAllPurchaseSuppliers();     // 清空 purchase_suppliers 表(進貨方管理)
    await clearAllProductLocations();      // 清空 product_locations 表(庫存分布)
    await clearAllReceiptLineMappings();   // 清空 receipt_line_mappings 表(收據掃描數據庫)

    products = [];
    await saveProducts();

    // 進貨預估紀錄(預估表記錄)也一起清掉;不然商品都清空了,紀錄裡的商品是孤兒資料
    try{ forecastRecords = []; await saveForecastRecords(); if(typeof renderForecastRecords === 'function') renderForecastRecords(); }
    catch(e){ acctClearFailed = true; console.error('清除進貨預估紀錄失敗', e); }

    // 設定:完全清除('full')連偏好一起重設;保留設定('keep')只清跟商品 / 客戶綁在一起的設定(報表分類、科目代碼、MYOB 卡名稱)
    try{ if(typeof acctSettingsWipe === 'function') await acctSettingsWipe(mode === 'full'); }
    catch(e){ acctClearFailed = true; console.error('清除會計設定失敗', e); }

    shippingParties = [];
    await saveShippingParties();           // 出貨方管理整批存成一份 JSON,直接蓋成空陣列即可

    accountingEmails = [];
    await saveAccountingEmails();          // 會計 Email 清單也是整批存成一份 JSON,同樣直接蓋成空陣列

    orderCounter = 0;
    await saveOrderCounter();
    try{ await resetOrderNoSequence(); }
    catch(e){ /* RPC 可能還沒建立,已在 console 記錄錯誤,不擋住其他清除動作 */ }

    transactions = [];
    orders = [];
    deliveryNotes = [];
    purchases = [];
    purchaseSuppliers = [];
    productLocations = [];
    receiptLineMappings = [];
    productStockMap = {};

    await loadInventoryLog();  // 重新從資料庫讀一次,確認真的清空了(而不是只清本地變數自欺欺人)
    renderAll();
    renderInventoryLog();
    renderDeliveryNoteLog();
    renderSupplierManagementTable();
    renderAccountingEmailList();
    if(hasFeature('receiptScanModule')) renderOcrDbProductSelect();
    showInfoModal(t('restoreDefaultSuccessAll') + (locLogCleared ? '' : '\n\n' + t('warnLocLogNeedSql')) + (acctClearFailed ? '\n\n' + t('warnAcctClearFailed') : ''));
  } catch(e){
    console.error('Clear All Data 失敗', e);
    showInfoModal(batchIsMissingFunctionError(e) ? t('warnBatchClearNeedSql') : t('restoreDefaultError'));
  }
}

// Clear Inventory Logs & Reset Order # to 1:只清空後台紀錄跟訂單資料,商品主檔跟進出貨紀錄不受影響。
async function clearInventoryLogsAndResetOrders(){
  try{
    // 一樣先確認 RPC 能成功執行,再動 orders 表,避免清到一半失敗留下不一致狀態。
    await clearInventoryLogTable();        // 透過 RPC 清空 inventory_log(繞過 RLS 限制)
    const locLogCleared2 = await locationLogReplace([]);   // 庫存分布紀錄也是紀錄,一併清空
    await replaceAllOrders([]);            // 清空 orders 表
    await clearAllDeliveryNotes();         // 清空 delivery_notes 表(同上,訂單都清空了會變孤兒資料)

    orderCounter = 0;
    await saveOrderCounter();
    try{ await resetOrderNoSequence(); }
    catch(e){ /* RPC 可能還沒建立,已在 console 記錄錯誤,不擋住其他清除動作 */ }

    orders = [];
    deliveryNotes = [];

    await loadInventoryLog();  // 重新從資料庫讀一次,確認真的清空了(而不是只清本地變數自欺欺人)
    renderAll();
    renderInventoryLog();
    renderDeliveryNoteLog();
    showInfoModal(t('restoreDefaultSuccessLogsOrders') + (locLogCleared2 ? '' : '\n\n' + t('warnLocLogNeedSql')));
  } catch(e){
    console.error('Clear Inventory Logs & Reset Order # 失敗', e);
    showInfoModal(t('restoreDefaultError'));
  }
}

// 完整備份內容:手動匯出跟每日自動備份共用這一份,之後新增資料只要改這裡。
// 批次 / Price Setting / Invoice 讀取失敗 = 丟出錯誤(e.backupTag),寧可不產生備份,也不要產生缺資料、之後還原會清掉資料的備份。
async function buildFullBackupObject(){
  await ensureAllDataLoaded();
  await loadExportEmailLogs();
  const backup = {
    exportedAt: new Date().toISOString(),
    version: 7,
    products,
    transactions,
    orders,
    shippingParties,
    categoryOrder,
    categoryHidden,
    quickLists,
    forecastRecords,
    forecastPrefs: { unitChoice: forecastUnitChoice, boxBasis: forecastBoxBasis },
    exportEmailLogs,
    inventoryLogs,
    deliveryNotes,
    nonSalesSlips,
    purchases,
    purchaseSuppliers
  };
  try{ await loadReceiptLineMappings(); backup.receiptLineMappings = receiptLineMappings; }
  catch(e){ console.error('備份:讀取收據掃描記憶失敗,這份備份不含收據掃描記憶', e); }
  try{ backup.productLocations = await exportProductLocationsForBackup(); }
  catch(e){ console.error('備份:讀取庫存分布失敗,這份備份不含庫存分布', e); }
  try{ const bt = await batchExportForBackup(); if(bt) backup.batchTracking = bt; }
  catch(e){ console.error('備份:讀取批次資料失敗', e); e.backupTag = 'batch'; throw e; }
  try{ if(typeof psExportForBackup === 'function') backup.priceData = await psExportForBackup(); }
  catch(e){ console.error('備份:讀取 Price Setting / 售價紀錄失敗', e); e.backupTag = 'price'; throw e; }
  try{ if(typeof invExportForBackup === 'function' && currentUser && currentUser.role === 'admin'){ const iv = await invExportForBackup(); if(iv) backup.invoiceData = iv; } }
  catch(e){ console.error('備份:讀取 Invoice 失敗', e); e.backupTag = 'invoice'; throw e; }
  try{ if(typeof acctSettingsBackupExport === 'function') backup.acctSettings = await acctSettingsBackupExport(); }catch(e){ console.error('備份:讀取會計設定失敗', e); }
  return backup;
}

async function exportFullBackup(){
  const msg0 = document.getElementById('backupMsg');
  let backup;
  try{ backup = await buildFullBackupObject(); }
  catch(e){
    const warn = { batch: 'warnBatchBackupReadFailed', price: 'warnPriceBackupReadFailed', invoice: 'warnInvoiceBackupReadFailed' }[e && e.backupTag];
    if(msg0){ msg0.className = 'msg error'; msg0.textContent = warn ? t(warn) : ('匯出備份失敗:' + ((e && e.message) || e)); }
    return;
  }
  const filename = `stock_ledger_backup_${todayISO()}.json`;
  const content = JSON.stringify(backup, null, 2);
  const msg = document.getElementById('backupMsg');

  if(window.showSaveFilePicker){
    try{
      const handle = await window.showSaveFilePicker({
        suggestedName: filename,
        types: [{ description: 'JSON 備份檔', accept: { 'application/json': ['.json'] } }]
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      msg.className = 'msg ok';
      msg.textContent = tf('exportedBackupToLocationMsg', { filename: handle.name, products: products.length, transactions: transactions.length });
      return;
    } catch(e){
      if(e && e.name === 'AbortError') return; // 使用者自己取消,不用當成錯誤
      console.error('選擇儲存位置失敗,改用一般下載', e);
      // 往下走一般下載當備援
    }
  }

  downloadFile(filename, content, 'application/json');
  msg.className = 'msg ok';
  msg.textContent = tf('exportedBackupMsg', { filename, products: products.length, transactions: transactions.length });
}

// 還原備份的共用流程:手動選檔還原、從資料夾讀最新備份還原都走這裡,確保兩條路徑還原的資料一樣完整
async function applyBackupData(backup){
        products = backup.products;
        transactions = backup.transactions;
        orders = Array.isArray(backup.orders) ? backup.orders : [];
        shippingParties = Array.isArray(backup.shippingParties) ? backup.shippingParties : [];
    shippingParties.forEach(sp => { if(!Array.isArray(sp.hiddenProductIds)) sp.hiddenProductIds = []; });
    recomputeOrderCounterFromOrders();
        if(Array.isArray(backup.categoryOrder) && backup.categoryOrder.length > 0){
          categoryOrder = backup.categoryOrder;
        }
        if(Array.isArray(backup.categoryHidden)){ categoryHidden = backup.categoryHidden.filter(x => typeof x === 'string'); try{ await saveCategoryHidden(); }catch(e){ console.error(e); } }
        await saveProducts();
        await replaceAllTransactions(transactions);
        await replaceAllOrders(orders);
        await saveShippingParties();
        await saveCategoryOrder();
        try{ if(typeof acctSettingsBackupRestore === 'function') await acctSettingsBackupRestore(backup); }catch(e){ console.error('還原會計設定失敗', e); }
        await restoreQuickListsFromBackup(backup);
        const forecastRestoreOk = await restoreForecastDataFromBackup(backup);
        const batchRes = await batchRestoreFromBackup(backup);
        try{ await restoreProductLocationsFromBackup(backup); }catch(e){ console.error('還原庫存分布失敗', e); }
        try{ if(typeof psRestoreFromBackup === 'function') await psRestoreFromBackup(backup); }catch(e){ console.error('還原 Price Setting / 售價紀錄失敗', e); }
    try{ if(typeof invRestoreFromBackup === 'function') await invRestoreFromBackup(backup); }catch(e){ console.error('還原 Invoice 失敗', e); }
        await locationLogReplace(locationLogRowsFromBackup(backup));   // 庫存分布紀錄一起還原(舊備份沒有 = 清空)
        // inventory_log 是稽核用途的紀錄,故意不開放前端刪除(見 clearInventoryLogTable 旁邊的
        // 說明)——還原備份的時候也一樣不整批覆蓋,只把「資料庫裡還沒有」的紀錄補進去。
        // 這張表的 id 是由資料庫自己產生的(GENERATED ALWAYS),不能帶 id 寫入,所以改用內容
        // (時間+動作+操作者+說明+訂單號)比對有沒有重複,重複的跳過,不會覆蓋或重複新增。
        if(Array.isArray(backup.inventoryLogs) && backup.inventoryLogs.length > 0){
          try{ await restoreInventoryLogsFromBackup(backup.inventoryLogs); }
          catch(e){ console.error('還原後台紀錄失敗', e); }
        }
        if(Array.isArray(backup.deliveryNotes) && backup.deliveryNotes.length > 0){
          try{ await upsertDeliveryNotes(backup.deliveryNotes); }
          catch(e){ console.error('還原 Delivery Note 失敗', e); }
        }
        if(Array.isArray(backup.nonSalesSlips) && backup.nonSalesSlips.length > 0){
          try{ await upsertNonSalesSlips(backup.nonSalesSlips); nonSalesSlipsLoaded = false; }
          catch(e){ console.error('還原非銷售出庫單失敗', e); }
        }
        // 進貨方(舊備份沒有這個欄位 = 不動目前的進貨方,避免誤清空)
        if(Array.isArray(backup.purchaseSuppliers)){
          try{ await replaceAllPurchaseSuppliers(backup.purchaseSuppliers); }
          catch(e){ console.error('還原進貨方失敗', e); }
        }
        // 收據掃描記憶對照表(舊備份沒有這個欄位 = 不動目前的記憶)
        if(Array.isArray(backup.receiptLineMappings)){
          try{ await replaceAllReceiptLineMappings(backup.receiptLineMappings); }
          catch(e){ console.error('還原收據掃描記憶失敗', e); }
        }
        if(Array.isArray(backup.purchases) && backup.purchases.length > 0){
          try{ for(const p of backup.purchases) await upsertPurchase(p); }
          catch(e){ console.error('還原進貨單失敗', e); }
        }
        await loadInventoryLog();
        await loadDeliveryNotes();
        await loadPurchases();
        const seqSynced = await syncOrderNoSequenceAfterRestore(orders);
        return { forecastRestoreOk, batchRes, seqSynced };
}

function importFullBackup(){
  const fileInput = document.getElementById('backupImportFile');
  const msg = document.getElementById('backupMsg');
  const file = fileInput.files[0];
  if(!file){ msg.className='msg error'; msg.textContent='請先選擇備份檔'; return; }

  showConfirmModal('還原備份會完全覆蓋目前 App 裡的商品跟進出貨紀錄,確定要繼續嗎?', () => {
    if(file.size === 0){
      msg.className = 'msg error';
      msg.textContent = '這個檔案是空的(0 bytes),請確認是不是正確的備份檔';
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => {
      msg.className = 'msg error';
      msg.textContent = '讀取檔案失敗,瀏覽器無法存取這個檔案。請重新選擇檔案再試一次。';
    };
    reader.onload = async (e) => {
      try{
        const raw = e.target.result;
        if(!raw || typeof raw !== 'string' || raw.trim() === ''){
          throw new Error('檔案內容是空的');
        }
        let backup;
        try{
          backup = JSON.parse(raw);
        } catch(parseErr){
          throw new Error('不是有效的 JSON 檔案(' + parseErr.message + ')。開頭內容:' + raw.slice(0, 60));
        }
        if(!backup || typeof backup !== 'object'){
          throw new Error('這個檔案格式不正確,不是有效的備份檔');
        }
        if(!Array.isArray(backup.products) || !Array.isArray(backup.transactions)){
          throw new Error('這個檔案缺少 products 或 transactions 欄位,不是有效的備份檔');
        }
        const { forecastRestoreOk, batchRes, seqSynced } = await applyBackupData(backup);
        msg.className = seqSynced ? 'msg ok' : 'msg error';
        msg.textContent = tf('restoredBackupMsg', { products: products.length, transactions: transactions.length, orders: orders.length })
          + (seqSynced ? '' : ' ' + t('warnOrderNoSeqSyncFailed')) + (forecastRestoreOk ? '' : ' ' + t('warnForecastRestoreFailed')) + batchRestoreMsg(batchRes);
        fileInput.value = '';
        renderTabBar();
        renderAll();
        renderDeliveryNoteLog();
      } catch(err){
        msg.className = 'msg error';
        msg.textContent = '還原失敗:' + err.message;
      }
    };
    reader.readAsText(file);
  });
}

// ===== 分類排序 =====
// ensure every category actually present in products is included in categoryOrder (appended if new),
// so custom / uploaded categories are never silently hidden. "未分類" always stays last.
//
// 這個函式也會順便修正分類篩選「選項不全 / 選了分類後對應商品兜不起來」的問題:
// 分類文字如果只是大小寫或前後空白不同(例如 Excel 匯入時打成 " Tea"、"tea"、"TEA "),
// 以前會被當成好幾個不同的分類,導致同一個分類被拆成好幾筆、篩選清單看起來不完整,
// 選其中一筆又只看得到部分商品。現在會自動把這些寫法併回同一個正式分類名稱
// (以第一次出現的寫法為準),並直接修正商品資料上的分類文字。
function syncCategoryOrder(){
  const keyOf = s => s.trim().toLowerCase();

  // 1) categoryOrder 裡本身如果有「忽略大小寫/空白後其實是同一個」的重複項目,先併起來。
  const canonicalByKey = new Map();
  let order = [];
  categoryOrder.forEach(cat => {
    if(cat === '未分類') return;
    const k = keyOf(cat);
    if(!canonicalByKey.has(k)){ canonicalByKey.set(k, cat); order.push(cat); }
  });

  // 2) 把每個商品的分類文字對應回已知的正式名稱;全新的分類字串才新增一筆正式名稱。
  let changed = false;
  const present = new Set(['未分類']);
  products.forEach(p => {
    const raw = (p.category || '').trim();
    if(!raw || raw === '未分類'){
      present.add('未分類');
      if(p.category !== '未分類'){ p.category = '未分類'; changed = true; }
      return;
    }
    const k = keyOf(raw);
    let canonical = canonicalByKey.get(k);
    if(!canonical){ canonical = raw; canonicalByKey.set(k, canonical); order.push(canonical); }
    present.add(canonical);
    if(p.category !== canonical){ p.category = canonical; changed = true; }
  });

  products.forEach(p => present.add(p.category || '未分類'));

  order = order.filter(cat => present.has(cat) || categoryManual.includes(cat));   // 介面新增的分類,沒有商品也保留
  categoryOrder = [...order, '未分類'];
  if(changed) categoryNeedsResave = true;
}

async function saveCategoryOrder(){
  try{ await dbSet('categoryOrder', JSON.stringify(categoryOrder)); }
  catch(e){ console.error('儲存分類順序失敗', e); }
}

// 在介面上新增的分類(沒有商品也要保留);其他分類沒有商品就自動消失
let categoryManual = [];
// 隱藏的分類:不再出現在庫存總覽的分類篩選、商品分類下拉等日常選單,但分類和商品都還在,
// 歷史紀錄等查舊資料的地方照常看得到;可以在「商品分類排序」勾選「顯示已隱藏的分類」把它取消隱藏。
let categoryHidden = [];
let categoryPanelShowHidden = false;
async function saveCategoryHidden(){ await dbSet('categoryHidden', JSON.stringify(categoryHidden)); }
function isCategoryHidden(c){ return categoryHidden.includes(c); }
function categoryVisibleOrder(){ return categoryOrder.filter(c => !isCategoryHidden(c)); }
async function saveCategoryManual(){ await dbSet('categoryManual', JSON.stringify(categoryManual)); }
// 新增分類:名稱忽略大小寫/前後空白已存在就回傳原本的正式名稱,不重複新增
async function addCategoryByName(raw){
  const name = String(raw || '').trim();
  if(!name || name === '未分類') return null;
  syncCategoryOrder();
  const existing = categoryOrder.find(c => c !== '未分類' && c.trim().toLowerCase() === name.toLowerCase());
  if(existing) return existing;
  const prevOrder = categoryOrder.slice(), prevManual = categoryManual.slice();
  categoryOrder = [...categoryOrder.filter(c => c !== '未分類'), name, '未分類'];
  categoryManual = categoryManual.concat(name);
  try{ await dbSet('categoryOrder', JSON.stringify(categoryOrder)); await saveCategoryManual(); }
  catch(e){ console.error('新增分類失敗', e); categoryOrder = prevOrder; categoryManual = prevManual; return null; }
  return name;
}
async function addCategoryFromPanel(){
  const el = document.getElementById('newCategoryInput'); if(!el) return;
  const msg = document.getElementById('categoryOrderSaveMsg');
  const n = await addCategoryByName(el.value);
  if(n === null){ if(msg){ msg.style.color = 'var(--crit)'; msg.textContent = t('errSaveOrderFailed'); } return; }
  el.value = '';
  categoryOrderDraft = categoryOrder.filter(c => c !== '未分類');
  renderCategoryOrderPanel(); populateCategoryDropdowns(); renderStockCards();
}
async function deleteEmptyCategoryAt(index){
  const movable = (categoryOrderDraft || categoryOrder.filter(c => c !== '未分類'));
  const name = movable[index]; if(!name) return;
  if(products.some(p => (p.category || '未分類') === name)){ showInfoModal(tf('catDeleteBlocked', { name, n: products.filter(p => (p.category || '未分類') === name).length })); return; }
  showConfirmModal(tf('catDeleteConfirm', { name }), () => doDeleteCategory(name));
}
async function doDeleteCategory(name){
  if(products.some(p => (p.category || '未分類') === name)) return;
  categoryOrder = categoryOrder.filter(c => c !== name);
  categoryManual = categoryManual.filter(c => c !== name);
  categoryHidden = categoryHidden.filter(c => c !== name);
  if(categoryOrderDraft) categoryOrderDraft = categoryOrderDraft.filter(c => c !== name);
  try{ await saveCategoryOrder(); await saveCategoryManual(); await saveCategoryHidden(); }catch(e){ console.error(e); }
  renderCategoryOrderPanel(); populateCategoryDropdowns(); renderStockCards();
}
// 隱藏 / 取消隱藏分類:還有沒隱藏的商品在這個分類就不能隱藏
async function toggleCategoryHiddenAt(index){
  const movable = (categoryOrderDraft || categoryOrder.filter(c => c !== '未分類'));
  const name = movable[index]; if(!name) return;
  if(isCategoryHidden(name)){
    categoryHidden = categoryHidden.filter(c => c !== name);
  } else {
    const active = products.filter(p => (p.category || '未分類') === name && !p.hidden);
    if(active.length){ showInfoModal(tf('catHideBlocked', { name, n: active.length })); return; }
    categoryHidden = categoryHidden.concat(name);
  }
  try{ await saveCategoryHidden(); }catch(e){ console.error('儲存隱藏分類失敗', e); }
  renderCategoryOrderPanel(); populateCategoryDropdowns(); renderStockCards();
}
function toggleCategoryPanelShowHidden(v){ categoryPanelShowHidden = !!v; renderCategoryOrderPanel(); }
// 商品視窗:在分類下拉旁新增分類並直接選取
async function addCategoryInProductModal(){
  const input = window.prompt(t('promptNewCategory'), ''); if(input === null) return;
  const name = await addCategoryByName(input); if(!name) return;
  const sel = document.getElementById('editProdCategory'); if(!sel) return;
  if(!Array.from(sel.options).some(o => o.value === name)){ const o = document.createElement('option'); o.value = name; o.textContent = name; sel.appendChild(o); }
  sel.value = name;
  populateCategoryDropdowns();
}
async function loadCategoryOrder(){
  try{
    const h = await dbGet('categoryHidden');
    if(h && h.value){ const a = JSON.parse(h.value); if(Array.isArray(a)) categoryHidden = a.filter(x => typeof x === 'string'); }
  } catch(e){}
  try{
    const m = await dbGet('categoryManual');
    if(m && m.value){ const a = JSON.parse(m.value); if(Array.isArray(a)) categoryManual = a.filter(x => typeof x === 'string'); }
  } catch(e){}
  try{
    const r = await dbGet('categoryOrder');
    if(r && r.value){
      const stored = JSON.parse(r.value);
      if(Array.isArray(stored) && stored.length > 0) categoryOrder = stored;
    }
  } catch(e){ /* no stored order yet, keep default */ }
}

const IMPORTED_STOCK_DATA = [
  {"sku":"A001","name":"Concentrated Passion fruit (Local)","unit":"Boxes","qty":32.0,"avg":20.7,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A002","name":"Grape","unit":"Bottles","qty":439.0,"avg":75.9,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A003","name":"Grapefruit","unit":"Bottles","qty":761.0,"avg":174.3,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A004","name":"Guava","unit":"Bottles","qty":1171.0,"avg":181.6,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A005","name":"Kumquat","unit":"Bottles","qty":112.0,"avg":36.5,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A006","name":"Lemon","unit":"Bottles","qty":472.0,"avg":91.4,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A007","name":"Lychee","unit":"Bottles","qty":1030.0,"avg":182.5,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A008","name":"Orange","unit":"Bottles","qty":1597.0,"avg":289.2,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A009","name":"Passion fruit","unit":"Bottles","qty":2279.0,"avg":397.7,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A010","name":"Mango Puree","unit":"Bottles","qty":575.0,"avg":77.9,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A011","name":"Sweet Taro Paste","unit":"Bag","qty":1208.0,"avg":198.0,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"A012","name":"Frozen Mango Chunks (Costco 2kg)","unit":"Bag","qty":10.0,"avg":19.5,"category":"Frozen Beverages","safetyStock":3},
  {"sku":"B001","name":"Earl Grey Tea Gelato","unit":"Tub","qty":9.0,"avg":5.9,"category":"Gelato","safetyStock":3},
  {"sku":"B002","name":"Smoked Oolong Tea Gelato","unit":"Tub","qty":9.0,"avg":5.0,"category":"Gelato","safetyStock":3},
  {"sku":"B003","name":"Vanilla Gelato","unit":"Tub","qty":15.0,"avg":10.3,"category":"Gelato","safetyStock":3},
  {"sku":"B004","name":"Bayberry Tea Gelato","unit":"Tub","qty":16.0,"avg":1.4,"category":"Gelato","safetyStock":3},
  {"sku":"C001","name":"Matcha Powder","unit":"Bag","qty":87.0,"avg":24.9,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C002","name":"Wintermelon block","unit":"CTN","qty":13.0,"avg":8.7,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C003","name":"Dry Plum","unit":"Bag","qty":5.0,"avg":2.9,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C004","name":"HQ Non-dairy Creamer","unit":"CTN","qty":0.0,"avg":32.1,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C005","name":"Raw Sugar","unit":"Bag","qty":231.0,"avg":353.3,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C006","name":"Brown Sugar","unit":"CTN","qty":9.0,"avg":10.5,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C007","name":"Red Sugar","unit":"CTN","qty":10.0,"avg":8.1,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C008","name":"Sesame powder","unit":"Bag","qty":124.0,"avg":7.1,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C009","name":"Vanilla Ice powder","unit":"Bag","qty":12.0,"avg":1.8,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C010","name":"Choolate powder","unit":"Bag","qty":18.0,"avg":2.5,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"C011","name":"Dried Hawthorn Fruit","unit":"Bag","qty":38.0,"avg":54.3,"category":"Other Beverages/ Ingredients","safetyStock":3},
  {"sku":"D001","name":"Black Tea","unit":"Bag","qty":166.0,"avg":102.3,"category":"Tea","safetyStock":3},
  {"sku":"D002","name":"Mountain Green Tea","unit":"Bag","qty":26.0,"avg":72.0,"category":"Tea","safetyStock":3},
  {"sku":"D003","name":"Jasmine Green Tea","unit":"Bag","qty":30.0,"avg":98.9,"category":"Tea","safetyStock":3},
  {"sku":"D004","name":"Oolong Tea","unit":"Bag","qty":89.0,"avg":42.9,"category":"Tea","safetyStock":3},
  {"sku":"D005","name":"Buckwheat Tea","unit":"Bag","qty":22.0,"avg":38.3,"category":"Tea","safetyStock":3},
  {"sku":"D006","name":"Bayberry Tea","unit":"Bag","qty":62.0,"avg":11.8,"category":"Tea","safetyStock":3},
  {"sku":"E001","name":"Black Tapioca Pearls 2.0","unit":"CTN","qty":81.0,"avg":39.3,"category":"Toppings","safetyStock":3},
  {"sku":"E002","name":"Black Tapioca Pearls 2.5","unit":"CTN","qty":33.0,"avg":13.7,"category":"Toppings","safetyStock":3},
  {"sku":"E003","name":"Coconut Jelly","unit":"Can","qty":2.0,"avg":26.9,"category":"Toppings","safetyStock":3},
  {"sku":"E004","name":"Aloe Vera","unit":"Can","qty":169.0,"avg":99.7,"category":"Toppings","safetyStock":3},
  {"sku":"E005","name":"Grass (Herbal) Jelly Juice","unit":"Can","qty":25.0,"avg":27.0,"category":"Toppings","safetyStock":3},
  {"sku":"E006","name":"Red Bean Paste","unit":"Can","qty":60.0,"avg":27.4,"category":"Toppings","safetyStock":3},
  {"sku":"E007","name":"Sweet Taro Lump","unit":"Can","qty":40.0,"avg":30.6,"category":"Toppings","safetyStock":3},
  {"sku":"E008","name":"Fig (Aiyu) Jelly Powder","unit":"Bag","qty":73.0,"avg":3.9,"category":"Toppings","safetyStock":3},
  {"sku":"E009","name":"Konjac Jelly Powder","unit":"Bag","qty":105.0,"avg":24.1,"category":"Toppings","safetyStock":3},
  {"sku":"E010","name":"Tapioca Starch","unit":"Bag","qty":16.0,"avg":6.6,"category":"Toppings","safetyStock":3},
  {"sku":"E011","name":"12x Yolk Flavour Pudding","unit":"Bag","qty":35.0,"avg":4.9,"category":"Toppings","safetyStock":3},
  {"sku":"E012","name":"Chia Seed","unit":"Bottle","qty":17.0,"avg":2.3,"category":"Toppings","safetyStock":3},
  {"sku":"E013","name":"Oero Crumb","unit":"Bag","qty":49.0,"avg":10.0,"category":"Toppings","safetyStock":3},
  {"sku":"E014","name":"Osmanthus Jelly","unit":"Bag","qty":62.0,"avg":4.0,"category":"Toppings","safetyStock":3},
  {"sku":"E015","name":"Coffee Jelly","unit":"Can","qty":12.0,"avg":null,"category":"Toppings","safetyStock":3},
  {"sku":"F001","name":"Big Paper straw","unit":"CTN","qty":1.0,"avg":0.3,"category":"Packaging","safetyStock":3},
  {"sku":"F002","name":"Big Straw","unit":"CTN","qty":7.0,"avg":12.5,"category":"Packaging","safetyStock":3},
  {"sku":"F003","name":"Small Straw","unit":"CTN","qty":5.0,"avg":1.5,"category":"Packaging","safetyStock":3},
  {"sku":"F004","name":"Cup Sleeve","unit":"CTN","qty":6.0,"avg":0.3,"category":"Packaging","safetyStock":3},
  {"sku":"F005","name":"500cc Paper Cup","unit":"CTN","qty":42.0,"avg":0.3,"category":"Packaging","safetyStock":3},
  {"sku":"F006","name":"700cc Paper Cup","unit":"CTN","qty":99.0,"avg":1.5,"category":"Packaging","safetyStock":3},
  {"sku":"F007","name":"360cc PP Cup","unit":"CTN","qty":0.0,"avg":0.0,"category":"Packaging","safetyStock":3},
  {"sku":"F008","name":"500cc PP Cup","unit":"CTN","qty":0.0,"avg":5.5,"category":"Packaging","safetyStock":3},
  {"sku":"F009","name":"700cc PP Cup","unit":"CTN","qty":35.0,"avg":24.7,"category":"Packaging","safetyStock":3},
  {"sku":"F010","name":"90 Round Cover","unit":"CTN","qty":4.0,"avg":0.5,"category":"Packaging","safetyStock":3},
  {"sku":"F011","name":"Smart Lid (clear)","unit":"CTN","qty":5.0,"avg":0.0,"category":"Packaging","safetyStock":3},
  {"sku":"F012","name":"Sealing Film","unit":"Roll","qty":18.0,"avg":8.9,"category":"Packaging","safetyStock":3},
  {"sku":"F013","name":"Takeaway bag (4-cup)","unit":"Pack","qty":89.0,"avg":8.9,"category":"Packaging","safetyStock":3},
  {"sku":"F014","name":"Paper Tray","unit":"Pieces","qty":866.0,"avg":161.0,"category":"Packaging","safetyStock":3},
  {"sku":"F015","name":"Stamp cards","unit":"Stacks","qty":103.0,"avg":9.4,"category":"Packaging","safetyStock":3},
  {"sku":"F016","name":"Testing cup","unit":"CTN","qty":4.0,"avg":0.3,"category":"Packaging","safetyStock":3},
  {"sku":"F017","name":"700cc Paper Cup (local)","unit":"Pieces","qty":4.0,"avg":0.8,"category":"Packaging","safetyStock":3},
  {"sku":"F018","name":"500cc PP Cup (1000 pcs) - Local","unit":"Pieces","qty":20.0,"avg":5.0,"category":"Packaging","safetyStock":3}
];


// 分類順序的暫存版本:面板開著的時候上下移動只改這份暫存,按「Save Order」才會真的存檔、
// 套用到庫存總覽等地方;沒按就把面板收起來等於放棄這次調整。
let categoryOrderDraft = null;

function toggleCategoryOrderPanel(){
  const panel = document.getElementById('categoryOrderPanel');
  if(!panel) return;
  if(panel.style.display === 'none'){
    syncCategoryOrder();
    categoryOrderDraft = categoryOrder.filter(c => c !== '未分類');
    renderCategoryOrderPanel();
    panel.style.display = 'block';
  } else {
    panel.style.display = 'none';
    categoryOrderDraft = null;
  }
}

function renderCategoryOrderPanel(){
  const panel = document.getElementById('categoryOrderPanel');
  if(!panel) return;
  if(!categoryOrderDraft) categoryOrderDraft = categoryOrder.filter(c => c !== '未分類'); // 未分類 always stays last
  const movable = categoryOrderDraft;
  panel.innerHTML = `
    <div class="cat-order-panel">
      <p style="font-size:12px;color:var(--ink-soft);margin:0 0 10px;">${t('catOrderPanelDesc')}</p>
      <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;margin-bottom:8px;cursor:pointer;">
        <input type="checkbox" ${categoryPanelShowHidden ? 'checked' : ''} onchange="toggleCategoryPanelShowHidden(this.checked)" style="width:auto;" />
        <span>${t('catShowHiddenLabel')}</span>
      </label>
      ${movable.map((cat, i) => {
        const hid = isCategoryHidden(cat);
        if(hid && !categoryPanelShowHidden) return '';
        const shown = movable.map((c, k) => k).filter(k => categoryPanelShowHidden || !isCategoryHidden(movable[k]));
        const pos = shown.indexOf(i);
        const hasProducts = products.some(p => (p.category || '未分類') === cat);
        return `
        <div class="cat-order-row" ${hid ? 'style="opacity:.6;"' : ''}>
          <span class="cat-order-name">${catLabel(cat)}${hid ? ` <span style="font-size:11.5px;color:var(--ink-soft);">(${t('catHiddenTag')})</span>` : ''}</span>
          <button onclick="moveCategoryOrder(${i}, -1)" ${pos === 0 ? 'disabled' : ''} title="${t('titleMoveUp')}">↑</button>
          <button onclick="moveCategoryOrder(${i}, 1)" ${pos === shown.length - 1 ? 'disabled' : ''} title="${t('titleMoveDown')}">↓</button>
          <button class="cat-order-rename-btn" onclick="renameCategoryAt(${i})" title="${t('titleRenameCategory')}">${t('btnRenameCategory')}</button>
          <button class="cat-order-rename-btn" onclick="toggleCategoryHiddenAt(${i})">${hid ? t('btnUnhideCategory') : t('btnHideCategory')}</button>
          ${hasProducts ? '' : `<button class="cat-order-rename-btn" style="color:var(--crit);" onclick="deleteEmptyCategoryAt(${i})">${t('btnDeleteEmptyCategory')}</button>`}
        </div>`;
      }).join('')}
      <div style="display:flex;gap:8px;align-items:center;margin-top:12px;flex-wrap:wrap;">
        <input id="newCategoryInput" type="text" placeholder="${t('phNewCategory')}" onkeydown="if(event.key==='Enter')addCategoryFromPanel()" />
        <button class="btn ghost" onclick="addCategoryFromPanel()">${t('btnAddCategory')}</button>
      </div>
      <div style="display:flex;gap:10px;align-items:center;margin-top:12px;flex-wrap:wrap;">
        <button class="btn" onclick="saveCategoryOrderPanel()">${t('btnSaveOrder')}</button>
        <span id="categoryOrderSaveMsg" style="font-size:12px;"></span>
      </div>
    </div>
  `;
}

async function saveCategoryOrderPanel(){
  if(!categoryOrderDraft) return;
  const msgEl = document.getElementById('categoryOrderSaveMsg');
  const prev = categoryOrder.slice();
  categoryOrder = [...categoryOrderDraft, '未分類'];
  try{
    await dbSet('categoryOrder', JSON.stringify(categoryOrder));
  } catch(e){
    console.error('儲存分類順序失敗', e);
    categoryOrder = prev;
    if(msgEl){ msgEl.style.color = 'var(--crit)'; msgEl.textContent = t('errSaveOrderFailed'); }
    return;
  }
  renderStockCards();
  populateCategoryDropdowns();
  if(msgEl){ msgEl.style.color = 'var(--safe)'; msgEl.textContent = t('msgOrderSaved'); }
}

// 重新命名一個分類;如果輸入的新名稱(忽略大小寫/前後空白)剛好跟另一個已存在的分類相同,
// 就直接把這個分類的商品併過去那個分類,而不是留下兩筆重複的分類。
async function renameCategoryAt(index){
  // 重新命名是立刻生效的(會直接改商品資料),不屬於「Save Order」要等儲存的排序調整;面板上顯示的是
  // 暫存順序,所以這裡用暫存順序找出要改的分類,改完之後把暫存順序也跟著換成新名稱,不會丟掉還沒儲存的移動。
  const movable = (categoryOrderDraft || categoryOrder.filter(c => c !== '未分類')).slice();
  const oldName = movable[index];
  if(!oldName) return;
  const input = window.prompt(tf('renameCategoryPrompt', { name: catLabel(oldName) }), oldName);
  if(input === null) return;
  const newName = input.trim();
  if(!newName || newName === oldName) return;

  const keyOf = s => s.trim().toLowerCase();
  const existing = categoryOrder.find(c => c !== '未分類' && c !== oldName && keyOf(c) === keyOf(newName));
  const finalName = existing || newName;

  products.forEach(p => { if((p.category || '未分類') === oldName) p.category = finalName; });

  if(existing){
    categoryHidden = categoryHidden.filter(c => c !== oldName);
    categoryOrder = categoryOrder.filter(c => c !== oldName);
    if(categoryOrderDraft) categoryOrderDraft = categoryOrderDraft.filter(c => c !== oldName);
  } else {
    categoryOrder = categoryOrder.map(c => c === oldName ? finalName : c);
    categoryManual = categoryManual.map(c => c === oldName ? finalName : c);
    categoryHidden = categoryHidden.map(c => c === oldName ? finalName : c);
    if(categoryOrderDraft) categoryOrderDraft = categoryOrderDraft.map(c => c === oldName ? finalName : c);
  }

  await saveProducts();
  await saveCategoryOrder();
  try{ await saveCategoryHidden(); }catch(e){ console.error(e); }
  renderCategoryOrderPanel();
  renderAll();
}

// 只改暫存順序(不存檔),要按面板下面的「Save Order」才會真的儲存。
function moveCategoryOrder(index, direction){
  if(!categoryOrderDraft) categoryOrderDraft = categoryOrder.filter(c => c !== '未分類');
  let target = index + direction;
  // 跳過目前沒顯示的隱藏分類,一次移到下一個看得到的位置
  while(target >= 0 && target < categoryOrderDraft.length && !categoryPanelShowHidden && isCategoryHidden(categoryOrderDraft[target])) target += direction;
  if(target < 0 || target >= categoryOrderDraft.length) return;
  [categoryOrderDraft[index], categoryOrderDraft[target]] = [categoryOrderDraft[target], categoryOrderDraft[index]];
  renderCategoryOrderPanel();
}


// ===== 商品排序 → 手動調整順序 =====
// 選了「手動調整順序」才會出現:先選分類,列出這個分類底下的商品(主商品;multipack 跟著主商品走),
// 用滑鼠拖曳(手機/觸控用每列的 ↑↓ 按鈕)調整順序,按「Save Order」才會儲存。
let pmoCategory = null;   // 目前編輯的分類
let pmoDraft = [];        // 這個分類目前(還沒儲存)的主商品 id 順序
let pmoDragIndex = null;

function getProductManualOrderCategories(){
  syncCategoryOrder();
  return categoryOrder.filter(c => products.some(p => !p.parentId && (p.category || '未分類') === c));
}

function loadProductManualOrderDraft(cat){
  pmoCategory = cat;
  pmoDraft = products.filter(p => !p.parentId && (p.category || '未分類') === cat)
    .sort(compareProductsBySortMode).map(p => p.id);
}

// 設定頁只放一顆「開始調整」按鈕(商品很多時,清單直接攤在設定頁會把下面的設定擠到很遠),
// 真正的排序清單在彈出視窗裡調整。
let pmoModalOpen = false;
function renderProductManualOrderPanel(){
  const panel = document.getElementById('productManualOrderPanel');
  if(!panel) return;
  if(productSortMode !== 'manual'){
    panel.style.display = 'none'; panel.innerHTML = '';
    if(pmoModalOpen) closeProductManualOrderModal();
    return;
  }
  panel.style.display = 'block';
  panel.innerHTML = `<button class="btn" onclick="openProductManualOrderModal()">${t('btnStartManualOrder')}</button>`;
  if(pmoModalOpen) renderProductManualOrderModalBody();
}

function openProductManualOrderModal(){
  const cats = getProductManualOrderCategories();
  if(cats.length > 0 && (!pmoCategory || !cats.includes(pmoCategory))) loadProductManualOrderDraft(cats[0]);
  pmoModalOpen = true;
  document.getElementById('productManualOrderModalOverlay').style.display = 'flex';
  renderProductManualOrderModalBody();
}
function closeProductManualOrderModal(){
  pmoModalOpen = false;
  const ov = document.getElementById('productManualOrderModalOverlay');
  if(ov) ov.style.display = 'none';
}

function renderProductManualOrderModalBody(){
  const panel = document.getElementById('pmoModalBody');
  if(!panel) return;
  const cats = getProductManualOrderCategories();
  if(cats.length === 0){ panel.innerHTML = `<div class="empty-note">${t('noProductsToShow')}</div>`; return; }
  if(!pmoCategory || !cats.includes(pmoCategory)) loadProductManualOrderDraft(cats[0]);
  const prodById = Object.fromEntries(products.map(p => [p.id, p]));
  panel.innerHTML = `
    <div class="cat-order-panel">
      <p style="font-size:12px;color:var(--ink-soft);margin:0 0 10px;">${t('productManualOrderDesc')}</p>
      <div class="field" style="max-width:280px;margin-bottom:10px;">
        <select id="pmoCategorySelect" onchange="onProductManualCategoryChange(this.value)">
          ${cats.map(c => `<option value="${escapeAttr(c)}" ${c === pmoCategory ? 'selected' : ''}>${escapeHtmlText(catLabel(c))}</option>`).join('')}
        </select>
      </div>
      <div id="pmoList">
        ${pmoDraft.map((id, i) => {
          const p = prodById[id]; if(!p) return '';
          const basis = (typeof getTotalStockBasisProduct === 'function') ? getTotalStockBasisProduct(p) : p;
          return `
          <div class="cat-order-row pmo-row" draggable="true" data-index="${i}"
            ondragstart="pmoDragStart(event, ${i})" ondragover="pmoDragOver(event)" ondragleave="pmoDragLeave(event)" ondrop="pmoDrop(event, ${i})" ondragend="pmoDragEnd()">
            <span class="pmo-handle" title="${escapeAttr(t('titleDragToReorder'))}">⋮⋮</span>
            <span class="cat-order-name">${basis.sku ? `<span class="sku-badge">${escapeHtmlText(basis.sku)}</span>` : ''}${escapeHtmlText(basis.name)}${p.hidden ? ` <span style="color:var(--ink-soft);font-size:11px;">(${t('tagHiddenProduct')})</span>` : ''}</span>
            <button onclick="moveProductManualOrder(${i}, -1)" ${i === 0 ? 'disabled' : ''} title="${t('titleMoveUp')}">↑</button>
            <button onclick="moveProductManualOrder(${i}, 1)" ${i === pmoDraft.length - 1 ? 'disabled' : ''} title="${t('titleMoveDown')}">↓</button>
          </div>`;
        }).join('')}
      </div>
    </div>`;
}

function onProductManualCategoryChange(cat){
  loadProductManualOrderDraft(cat);
  renderProductManualOrderPanel();
}

function moveProductManualOrder(index, delta){
  const j = index + delta;
  if(j < 0 || j >= pmoDraft.length) return;
  const [item] = pmoDraft.splice(index, 1);
  pmoDraft.splice(j, 0, item);
  renderProductManualOrderPanel();
}

function pmoDragStart(ev, index){
  pmoDragIndex = index;
  ev.dataTransfer.effectAllowed = 'move';
  try{ ev.dataTransfer.setData('text/plain', String(index)); }catch(e){}
  ev.currentTarget.style.opacity = '0.4';
}
function pmoDragOver(ev){
  ev.preventDefault();
  ev.dataTransfer.dropEffect = 'move';
  ev.currentTarget.style.background = 'var(--yellow)';
}
function pmoDragLeave(ev){ ev.currentTarget.style.background = ''; }
function pmoDragEnd(){ pmoDragIndex = null; renderProductManualOrderPanel(); }
function pmoDrop(ev, targetIndex){
  ev.preventDefault();
  const from = pmoDragIndex;
  pmoDragIndex = null;
  if(from === null || from === targetIndex){ renderProductManualOrderPanel(); return; }
  const [item] = pmoDraft.splice(from, 1);
  pmoDraft.splice(targetIndex, 0, item);
  renderProductManualOrderPanel();
}

async function saveProductManualOrder(){
  const msgEl = document.getElementById('pmoSaveMsg');
  const prev = Object.assign({}, productManualRank);
  const catIdx = Math.max(0, categoryOrder.indexOf(pmoCategory));
  pmoDraft.forEach((id, i) => { productManualRank[id] = catIdx * 100000 + i; });
  try{
    await dbSet('productManualRank', JSON.stringify(productManualRank));
  } catch(e){
    console.error('儲存商品手動排序失敗', e);
    productManualRank = prev;
    if(msgEl){ msgEl.style.color = 'var(--crit)'; msgEl.textContent = t('errSaveOrderFailed'); }
    return;
  }
  if(document.getElementById('stockCards')) renderStockCards();
  if(document.getElementById('orderItemsTable')) renderOrderItemsTable();
  if(msgEl){ msgEl.style.color = 'var(--safe)'; msgEl.textContent = t('msgOrderSaved'); }
}


// 進貨預估記錄、預估表的單位/箱數選擇、匯出紀錄:備份檔裡有才還原(舊版備份檔沒有這幾項,不會把現有的清掉)。
// 回傳 false 表示還原過程出錯(已記在 console),呼叫端會在畫面上提示。
async function restoreForecastDataFromBackup(backup){
  try{
    if(Array.isArray(backup.forecastRecords)){ forecastRecords = backup.forecastRecords; await saveForecastRecords(); }
    if(backup.forecastPrefs && typeof backup.forecastPrefs === 'object'){
      forecastUnitChoice = backup.forecastPrefs.unitChoice || {};
      forecastBoxBasis = backup.forecastPrefs.boxBasis || {};
      await saveForecastPrefs();
    }
    if(Array.isArray(backup.exportEmailLogs)){ exportEmailLogs = backup.exportEmailLogs; await saveExportEmailLogs(); }
    if(typeof renderForecastRecords === 'function') renderForecastRecords();
    return true;
  } catch(e){
    console.error('還原進貨預估/匯出紀錄失敗', e);
    return false;
  }
}


// ============================================================
// 系統預設幣種(系統管理 → 系統設置)
// 進貨單的其他支出 / 海外採購一律換算成這個幣種,批次成本也以這個幣種記錄與顯示。預設 AUD。
// 更改只影響之後新建立的進貨單:已經建立的進貨單與批次成本保留當時的幣種,不會被換算。
// 存在 app_data 'systemCurrency'。
// ============================================================
let systemCurrency = 'AUD';
function getSystemCurrency(){ return systemCurrency || 'AUD'; }
async function loadSystemCurrency(){
  try{
    const r = await dbGet('systemCurrency');
    if(r && r.value && /^[A-Z]{3}$/.test(String(r.value).trim().toUpperCase())) systemCurrency = String(r.value).trim().toUpperCase();
  } catch(e){ /* 沒存過,維持預設 AUD */ }
}
async function renderSystemCurrencySetting(){
  const sel = document.getElementById('systemCurrencySelect');
  if(!sel) return;
  if(typeof pcEnsureLoaded === 'function'){ try{ await pcEnsureLoaded(); }catch(e){} }
  const list = Array.from(new Set(['AUD'].concat((typeof pcCurrencies !== 'undefined') ? pcCurrencies : []).concat([getSystemCurrency()])));
  sel.innerHTML = list.map(c => `<option value="${c}">${c}</option>`).join('');
  sel.value = getSystemCurrency();
  // 常用幣種清單(進貨單幣種下拉選單用):AUD 與目前的系統預設幣種不能移除
  const chips = document.getElementById('currencyListChips');
  if(chips){
    const protect = new Set(['AUD', getSystemCurrency()]);
    chips.innerHTML = list.map(c => `<span style="background:var(--bg-soft,#f5f5f0);border-radius:12px;padding:2px 10px;font-size:12px;">${c}${protect.has(c) ? '' : ` <span style="cursor:pointer;color:var(--crit);" onclick="removeCurrencyFromList('${c}')">✕</span>`}</span>`).join('');
  }
}
function addCurrencyToList(){
  const el = document.getElementById('currencyListNew');
  if(!el) return;
  const ok = (typeof pcAddCurrencyCode === 'function') ? pcAddCurrencyCode(el.value) : false;
  el.value = '';
  if(ok) renderSystemCurrencySetting();
}
function removeCurrencyFromList(code){
  if(typeof pcRemoveCurrency === 'function') pcRemoveCurrency(code);
  renderSystemCurrencySetting();
}
async function applySystemCurrency(code){
  code = String(code || '').trim().toUpperCase();
  if(!/^[A-Z]{3}$/.test(code) || code === getSystemCurrency()){ renderSystemCurrencySetting(); return; }
  showConfirmModal(tf('systemCurrencyChangeConfirm', { from: getSystemCurrency(), to: code }), async () => {
    systemCurrency = code;
    try{ await dbSet('systemCurrency', code); }
    catch(e){ console.error('儲存系統預設幣種失敗', e); }
    if(typeof pcCurrencies !== 'undefined' && !pcCurrencies.includes(code)){
      pcCurrencies.push(code);
      if(typeof pcSaveCurrencies === 'function') pcSaveCurrencies();
    }
    await renderSystemCurrencySetting();
    try{ if(typeof pcRender === 'function') pcRender(); }catch(e){}
    try{ if(typeof renderBatchTracker === 'function' && document.getElementById('batchTrackerRoot')) renderBatchTracker(); }catch(e){}
  }, () => { renderSystemCurrencySetting(); });
}
function applySystemCurrencyFromInput(){
  const el = document.getElementById('systemCurrencyOther');
  if(!el) return;
  const code = el.value.trim().toUpperCase();
  el.value = '';
  applySystemCurrency(code);
}


// ============================================================
// 批次到期提醒天數(系統管理 → 系統設置)
// 庫存總覽的到期燈號 🟠(快到期)與批次追蹤頁的到期標記,都用這個天數判斷。預設 30 天。
// 存在 app_data 'batchExpiryWarnDays'。
// ============================================================
let batchExpiryWarnDays = 30;
function getBatchExpiryWarnDays(){ return batchExpiryWarnDays; }
async function loadBatchExpiryWarnDays(){
  try{
    const r = await dbGet('batchExpiryWarnDays');
    const n = r && r.value !== undefined && r.value !== null ? parseInt(r.value, 10) : NaN;
    if(Number.isFinite(n) && n >= 1 && n <= 365) batchExpiryWarnDays = n;
  } catch(e){ /* 沒存過,維持預設 30 */ }
}
function renderBatchExpirySetting(){
  const el = document.getElementById('batchExpiryWarnDaysInput');
  if(el) el.value = String(batchExpiryWarnDays);
  const card = document.getElementById('batchExpirySettingCard');
  if(card) card.style.display = (typeof batchFeatureOn === 'function' && batchFeatureOn()) ? '' : 'none';
}
async function applyBatchExpiryWarnDays(v){
  const msg = document.getElementById('batchExpirySettingMsg');
  const n = parseInt(v, 10);
  if(!Number.isFinite(n) || n < 1 || n > 365){
    if(msg){ msg.className = 'msg error'; msg.textContent = t('batchExpiryDaysInvalid'); }
    renderBatchExpirySetting();
    return;
  }
  batchExpiryWarnDays = n;
  try{ await dbSet('batchExpiryWarnDays', String(n)); if(msg){ msg.className = 'msg ok'; msg.textContent = t('batchExpiryDaysSaved'); } }
  catch(e){ console.error('儲存到期提醒天數失敗', e); if(msg){ msg.className = 'msg error'; msg.textContent = t('batchExpiryDaysSaveFailed'); } }
  try{ if(typeof renderStockCards === 'function' && document.getElementById('stockCards')) renderStockCards(); }catch(e){}
  try{ if(typeof renderBatchTracker === 'function' && document.getElementById('batchTrackerRoot')) renderBatchTracker(); }catch(e){}
}


// ============================================================
// 系統設置:卡片分組(一次只顯示一組)。警告橫幅(沒有資料時的提示)不屬於任何組,永遠顯示。
// ============================================================
let settingsGroupCurrent = 'ui';
// 會計身分只看得到「價格與批次」「Invoice 格式」和資料維護裡的「匯入資料」;Invoice 格式只有管理者、會計看得到
function settingsGroupAllowed(g){
  // 會計用的設定(幣種、定價設定、Invoice 格式、匯入資料)已搬到「會計」分頁的「會計設定」,
  // 系統管理的設定只留給管理者與倉庫端使用,會計看不到。
  if(typeof isAccountantUser === 'function' && isAccountantUser()) return false;
  return true;
}
function settingsCardAllowed(card){
  const g = card.dataset.sgroup;
  if(!settingsGroupAllowed(g)) return false;
  return true;
}
function applySettingsGroup(){
  const gSel = document.getElementById('settingsGroupSelect');
  if(gSel) Array.from(gSel.options).forEach(o => { o.hidden = o.disabled = !settingsGroupAllowed(o.value); });
  if(!settingsGroupAllowed(settingsGroupCurrent)){
    const first = Array.from(gSel ? gSel.options : []).find(o => !o.disabled);
    settingsGroupCurrent = first ? first.value : 'ui';
  }
  document.querySelectorAll('#subtab-sys-settings .settings-card[data-sgroup]').forEach(card => {
    card.classList.toggle('sgroup-hidden', card.dataset.sgroup !== settingsGroupCurrent || !settingsCardAllowed(card));
  });
  if(gSel) gSel.value = settingsGroupCurrent;
}
function switchSettingsGroup(g){
  settingsGroupCurrent = g;
  applySettingsGroup();
}

Object.assign(I18N.zh, { warnAcctClearFailed: '⚠ 部分會計資料(Invoice / 預付款 / 進貨付款 / 其他支出 / 進貨預估紀錄)沒有清乾淨,可能是對應的 SQL 還沒執行或連線失敗。請查看 console 的錯誤訊息,或到資料庫確認。' });
Object.assign(I18N.en, { warnAcctClearFailed: '⚠ Some accounting data (invoices / prepayments / purchase payments / other expenses / purchase forecast records) was not fully cleared — the matching SQL may not have been run, or the connection failed. Check the console errors or the database.' });

Object.assign(I18N.zh, {
  btnClearDataKeepSettings: 'Clear Data, Keep Settings',
  confirmClearAllSettingsNote: '同時會把所有設定重設成預設值:報表分類與科目代碼、預設幣種、平均成本算法、Sell price 設定、Invoice 格式與公司資料等。這些設定都在完整備份裡,還原備份會回來。',
  confirmClearDataKeepWarning: '⚠ 這會清除 {products} 項商品、{transactions} 筆進出貨紀錄、{orders} 張訂單、{logs} 筆後台紀錄、{parties} 個出貨方、{suppliers} 個進貨方、{emails} 個會計 Email,以及 Invoice、Credit Note、預付款、進貨付款、其他支出、進貨預估紀錄、批次、庫存分布、收據掃描數據庫、會計報表分類與科目代碼,全部永久刪除,訂單編號會重設從 #000001 開始。\n\n會保留:預設幣種、常用幣種、平均成本算法、Sell price 設定、Invoice 格式與公司資料、批次到期警示天數。確定要繼續嗎?'
});
Object.assign(I18N.en, {
  btnClearDataKeepSettings: 'Clear Data, Keep Settings',
  confirmClearAllSettingsNote: 'All settings are also reset to defaults: report categories and account codes, default currency, average cost method, Sell price settings, Invoice format and company details, etc. These settings are included in a full backup, so restoring a backup brings them back.',
  confirmClearDataKeepWarning: '⚠ This will permanently delete {products} product(s), {transactions} transaction(s), {orders} order(s), {logs} log entry(ies), {parties} customer(ies), {suppliers} purchase supplier(s), {emails} accounting email(s), plus invoices, credit notes, prepayments, purchase payments, other expenses, purchase forecast records, batches, stock locations, the receipt-scan database, and the report categories and account codes. The order number restarts from #000001.\n\nKept: default currency, common currencies, average cost method, Sell price settings, Invoice format and company details, batch expiry warning days. Continue?'
});


// ============================================================
// Picking Slip 欄寬模擬器:設定頁拖滑桿即時預覽,存起來之後列印(orders.js)就用固定欄寬。
// 單位毫米;附註欄不設定,佔「紙張可用寬度 − 其他欄合計」(至少 PK_NOTE_MIN)。
// ============================================================
const PK_PAGE_MM = 200;   // A4 直式(210mm)扣掉左右邊界各 0.5cm 之後的可用寬度
const PK_NOTE_MIN = 20;
const PK_COLS = [
  { k: 'sku',      label: 'SKU',            def: 34, min: 12, max: 80 },
  { k: 'name',     label: 'Product Name',   def: 60, min: 20, max: 110 },
  { k: 'location', label: 'Stock Location', def: 26, min: 12, max: 70 },
  { k: 'qty',      label: 'Qty',            def: 12, min: 8,  max: 30 },
  { k: 'unit',     label: 'Unit',           def: 14, min: 8,  max: 40 },
  { k: 'check',    label: 'Check',          def: 18, min: 8,  max: 40 }
];
let pkDraft = null;
function pkDefaults(){ const d = { enabled: false, fontSize: 13 }; PK_COLS.forEach(c => { d[c.k] = c.def; }); return d; }
// 實際會印出來的欄位:Stock Location 要有勾「Picking Slip 顯示 Stock Location」;預覽跟列印用同一套判斷(箱數參考併進附註欄,沒有自己的欄位)
function pkVisibleCols(){
  return PK_COLS.filter(c => c.k !== 'location' || stockLocationShowOnPickingSlip);
}
function pkNoteWidth(w){ return Math.max(PK_NOTE_MIN, PK_PAGE_MM - pkVisibleCols().reduce((a, c) => a + (Number(w[c.k]) || 0), 0)); }
function pkInit(){
  pkDraft = Object.assign(pkDefaults(), pickingSlipColWidths || {});
  const en = document.getElementById('pkEnabled'); if(en) en.checked = !!pkDraft.enabled;
  const box = document.getElementById('pkSliders'); if(!box) return;
  const fsRow = `<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;"><span style="width:104px;font-weight:700;">${t('pkFontSize')}</span><input type="range" id="pkR_font" min="9" max="15" step="0.5" value="${pkDraft.fontSize}" oninput="pkOnFont(this.value)" style="flex:1;padding:0;" /><span id="pkV_font" style="width:48px;text-align:right;">${pkDraft.fontSize} px</span></label>`;
  box.innerHTML = fsRow + pkVisibleCols().map(c => `<label style="display:flex;align-items:center;gap:8px;font-size:12.5px;">
    <span style="width:104px;">${c.label}</span>
    <input type="range" id="pkR_${c.k}" min="${c.min}" max="${c.max}" step="1" value="${pkDraft[c.k]}" oninput="pkOnSlide('${c.k}', this.value)" style="flex:1;padding:0;" />
    <span id="pkV_${c.k}" style="width:48px;text-align:right;">${pkDraft[c.k]} mm</span></label>`).join('');
  pkRenderPreview();
}
function pkOnSlide(k, v){
  pkDraft[k] = Number(v);
  const lab = document.getElementById('pkV_' + k); if(lab) lab.textContent = v + ' mm';
  pkRenderPreview();
}
function pkOnFont(v){
  pkDraft.fontSize = Number(v);
  const lab = document.getElementById('pkV_font'); if(lab) lab.textContent = v + ' px';
  pkRenderPreview();
}
function pkOnEnabledChange(on){ pkDraft.enabled = !!on; }
function pkResetDraft(){
  const keep = pkDraft ? !!pkDraft.enabled : false;
  pkDraft = Object.assign(pkDefaults(), { enabled: keep });
  pkInit();
}
function pkSampleRows(){
  const roots = (products || []).filter(p => !p.parentId);
  const bySku = roots.slice().sort((a, b) => String(b.sku || '').length - String(a.sku || '').length)[0];
  const byName = roots.slice().sort((a, b) => String(b.name || '').length - String(a.name || '').length)[0];
  const rows = [];
  if(bySku) rows.push({ sku: bySku.sku || '', name: bySku.name || '', loc: '6號貨櫃進門左手邊底', qty: 12, unit: bySku.unit || '', note: 'Pack separately, fragile', ctn: '2 CTN & 4B' });
  if(byName && byName !== bySku) rows.push({ sku: byName.sku || '', name: byName.name || '', loc: 'A-01-02', qty: 120, unit: byName.unit || '', note: '', ctn: '' });
  rows.push({ sku: 'J-Box-Sample', name: 'Sample Product (remark)', loc: 'B-02', qty: 3, unit: 'Box', note: 'Deliver before 9am, call customer when arriving at the loading dock', ctn: '' });
  return rows;
}
function pkRenderPreview(){
  const box = document.getElementById('pkPreview'); if(!box || !pkDraft) return;
  const esc = x => String(x == null ? '' : x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const note = pkNoteWidth(pkDraft);
  const vis = pkVisibleCols(), has = k => vis.some(c => c.k === k);
  const sum = vis.reduce((a, c) => a + pkDraft[c.k], 0);
  const total = sum + note;
  const fs = Number(pkDraft.fontSize) || 13;
  const cell = 'padding:7px 10px;border:1px solid #999;font-size:' + fs + 'px;text-align:left;white-space:normal;overflow-wrap:anywhere;word-break:break-word;font-family:Arial,sans-serif;color:#111;';
  const bl = 'padding:7px 10px;font-size:' + Math.max(8, fs - 1) + 'px;color:#555;text-align:left;white-space:normal;overflow-wrap:anywhere;word-break:break-word;font-family:Arial,sans-serif;';
  const W = k => has(k) ? `<col style="width:${pkDraft[k]}mm">` : '';
  const loc = r => has('location') ? `<td style="${cell}">${esc(r.loc)}</td>` : '';
  const rows = pkSampleRows().map(r => `<tr>
    <td style="${cell}">${esc(r.sku)}</td><td style="${cell}">${esc(r.name)}</td>${loc(r)}
    <td style="${cell}text-align:right;">${esc(r.qty)}</td><td style="${cell}">${esc(r.unit)}</td><td style="${cell}"></td>
    <td style="${bl}">${esc([r.note, r.ctn].filter(Boolean).join(', '))}</td></tr>`).join('');
  const heads = ['SKU', 'Product Name'].concat(has('location') ? ['Stock Location'] : [], ['Qty', 'Unit', 'Check']);
  box.innerHTML = `<table style="table-layout:fixed;border-collapse:collapse;width:${total}mm;">
    <colgroup>${W('sku')}${W('name')}${W('location')}${W('qty')}${W('unit')}${W('check')}<col style="width:${note}mm"></colgroup>
    <thead><tr>${heads.map(h => `<th style="${cell}background:#eee;">${h}</th>`).join('')}<th style="${bl}font-weight:700;">Note</th></tr></thead>
    <tbody>${rows}</tbody></table>`;
  const info = document.getElementById('pkInfo');
  if(info){
    const over = (PK_PAGE_MM - sum) < PK_NOTE_MIN;
    info.innerHTML = tf('pkTotalInfo', { sum, note, page: PK_PAGE_MM }) + (over ? `<br><span style="color:#B23B2E;font-weight:700;">${tf('pkOverWarn', { sum, left: PK_PAGE_MM - sum, min: PK_NOTE_MIN, over: sum + PK_NOTE_MIN - PK_PAGE_MM })}</span>` : '');
  }
}
async function pkSave(){
  const msg = document.getElementById('pkMsg');
  const data = Object.assign({}, pkDraft, { enabled: !!(document.getElementById('pkEnabled') || {}).checked });
  try{
    await dbSet('pickingSlipColWidths', JSON.stringify(data));
    pickingSlipColWidths = data;
    if(msg){ msg.className = 'msg success'; msg.textContent = t('pkSaved'); setTimeout(() => { msg.textContent = ''; }, 2500); }
  } catch(e){
    console.error('儲存 Picking Slip 欄寬失敗', e);
    if(msg){ msg.className = 'msg error'; msg.textContent = '⚠ 儲存失敗,請重新整理頁面再試一次。'; }
  }
}
