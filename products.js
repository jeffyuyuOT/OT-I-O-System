// ============================================================
// 商品編輯——刪除/編輯商品、新增批量商品(子商品)、編輯視窗
// 內容渲染與存檔、商品照片上傳、批量商品↔主商品數量切換
// (轉換視窗跟確認邏輯),以及切換紀錄(Convert History,同一個
// 功能的歷史記錄/復原畫面,原本是獨立檔案,併進來這裡)、商品
// 編輯視窗裡「顯示於總庫存量」相關的選擇/確認邏輯。收據
// 掃描/進貨收據上傳是登記進出貨流程的一部分,不算這裡,留在主程式。
// ============================================================
// 刪除商品現在只會從「編輯商品」畫面裡呼叫(庫存總覽清單本身不再放刪除按鈕,省空間),
// 所以一律先跳確認視窗,成功之後順便關掉編輯視窗。
function deleteProduct(id){
  if(!hasCapability('cap-edit-overview')) return;
  const children = getChildProducts(id);
  const idsToDelete = [id, ...children.map(c => c.id)];
  // 倉管員不能刪除連結會計資料的商品(會計新增的、或已出現在進貨單 / Invoice / Credit Note);會計與管理者不受限
  if(!(typeof canSeeProductAcct === 'function' && canSeeProductAcct()) && productAcctLinked(idsToDelete)){
    showInfoModal(t('prodDeleteAcctLinked')); return;
  }
  const hasTx = transactions.some(t => idsToDelete.includes(t.productId));
  const warnMsg = children.length > 0
    ? `這個商品有 ${children.length} 個批量商品,刪除主商品會一併刪除所有批量商品${hasTx ? '及相關進出貨紀錄' : ''}。確定要刪除嗎?`
    : (hasTx ? '這個商品已有進出貨紀錄,刪除商品會一併刪除所有相關紀錄。確定要刪除嗎?' : t('confirmDeleteProductSimple'));
  showConfirmModal(warnMsg, async () => {
    await ensureTransactionsLoadedFrom(''); // 較早的歷史紀錄也要一併清掉,先確保都已載入
    const removed = transactions.filter(t => idsToDelete.includes(t.productId));
    transactions = transactions.filter(t => !idsToDelete.includes(t.productId));
    if(removed.length > 0) await deleteTransactions(removed);
    idsToDelete.forEach(pid => { delete productStockMap[pid]; });
    products = products.filter(p => !idsToDelete.includes(p.id));
    await saveProducts();
    closeProductEditModal();
    renderAll();
  });
}

function startEditProduct(id){
  if(!hasCapability('cap-edit-overview')) return;
  openProductEditModal(id);
}

function openProductEditModal(id){
  const p = products.find(x => x.id === id);
  if(!p) return;
  editingProductId = id;
  editingProductPhotoUrl = p.photoUrl || null;
  addingChildParentId = null;
  addingNewStandaloneProduct = false;
  pendingTotalStockBasisChoice = null;
  document.getElementById('productEditModalTitle').textContent = `${t('btnEdit')} — ${p.name}`;
  document.getElementById('productEditModalBody').innerHTML = renderProductEditModalBody(p);
  document.getElementById('productEditModalMsg').textContent = '';
  document.getElementById('productEditModalOverlay').style.display = 'flex';
}

// 新增批量商品:掛在某個主商品底下(例如百香果汁 → 百香果汁x20瓶)。
function openAddChildModal(parentId){
  if(!hasCapability('cap-edit-overview')) return;
  const parent = products.find(x => x.id === parentId);
  if(!parent) return;
  editingProductId = null;
  editingProductPhotoUrl = null;
  addingChildParentId = parentId;
  addingNewStandaloneProduct = false;
  const draft = { sku: parent.sku ? guessNextChildSku(parent) : '', name: '', unit: parent.unit || '', category: parent.category, manualAvg: null, safetyStock: null, note: '', childWeight: null, parentId };
  document.getElementById('productEditModalTitle').textContent = `新增批量商品 — ${parent.name}`;
  document.getElementById('productEditModalBody').innerHTML = renderProductEditModalBody(draft, { isChild: true, parent, isNew: true });
  document.getElementById('productEditModalMsg').textContent = '';
  document.getElementById('productEditModalOverlay').style.display = 'flex';
}

// 新增一個全新的(不掛在任何主商品底下的)獨立商品——跟「編輯商品」共用同一個視窗跟表單,
// 資訊填起來比原本分頁上那排小欄位清楚很多,也不用另外維護兩套「商品欄位長什麼樣子」的畫面。
let addingProductFromAcct = false;
function openAddNewProductFromAcct(){ openAddNewProductModal(); addingProductFromAcct = true; }
function openAddNewProductModal(){
  addingProductFromAcct = false;
  editingProductId = null;
  editingProductPhotoUrl = null;
  addingChildParentId = null;
  addingNewStandaloneProduct = true;
  pendingTotalStockBasisChoice = null;
  const draft = { sku: '', name: '', unit: '', category: '未分類', manualAvg: null, safetyStock: null, note: '', orderPageRemark: '', barcode: '', parentId: null };
  document.getElementById('productEditModalTitle').textContent = t('btnAddProduct');
  copyItemSelectedId = null;
  document.getElementById('productEditModalBody').innerHTML = copyItemPanelHtml() + '<div id="newProdFormWrap">' + renderProductEditModalBody(draft, { isNew: true }) + '</div>';
  document.getElementById('productEditModalMsg').textContent = '';
  document.getElementById('productEditModalOverlay').style.display = 'flex';
}

// ===== 新增商品視窗的「Copy Item」:勾選後可從現有商品挑一個,把資料(除了 barcode)複製進表單再手改 =====
let copyItemSelectedId = null;

function copyItemPanelHtml(){
  const cats = categoryVisibleOrder().map(c => `<option value="${c}">${catLabel(c)}</option>`).join('');
  return `
    <div class="field-block" style="border-bottom:1px solid var(--line);padding-bottom:10px;margin-bottom:12px;">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;">
        <input type="checkbox" id="copyItemChk" onchange="toggleCopyItemPanel()" />
        <span>${t('copyItemLabel')}</span>
      </label>
      <div id="copyItemPanel" style="display:none;margin-top:8px;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px;">
          <select id="copyItemCat" onchange="renderCopyItemList()" style="padding:6px;">
            <option value="">${t('catFilterAll')}</option>${cats}
          </select>
          <input type="text" id="copyItemSearch" oninput="renderCopyItemList()" placeholder="${t('copyItemSearchPh')}" style="flex:1;min-width:120px;" />
        </div>
        <div id="copyItemList" style="max-height:180px;overflow:auto;border:1px solid var(--line);border-radius:4px;"></div>
        <div style="display:flex;align-items:center;gap:8px;margin-top:8px;">
          <button type="button" class="btn" id="copyItemConfirmBtn" onclick="confirmCopyItem()" disabled>${t('copyItemConfirm')}</button>
          <span id="copyItemMsg" style="font-size:11.5px;color:var(--ink-soft);"></span>
        </div>
      </div>
    </div>`;
}

function toggleCopyItemPanel(){
  const on = document.getElementById('copyItemChk').checked;
  document.getElementById('copyItemPanel').style.display = on ? 'block' : 'none';
  if(on){ copyItemSelectedId = null; renderCopyItemList(); }
}

function renderCopyItemList(){
  const box = document.getElementById('copyItemList');
  if(!box) return;
  const cat = document.getElementById('copyItemCat').value;
  const q = document.getElementById('copyItemSearch').value.trim().toLowerCase();
  const list = products.filter(p => {
    if(cat){
      const parent = p.parentId ? products.find(x => x.id === p.parentId) : null;
      const pc = p.parentId ? (parent ? parent.category : p.category) : p.category;
      if((pc || '未分類') !== cat) return false;
    }
    if(q && !((p.name || '').toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q))) return false;
    return true;
  }).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  box.innerHTML = list.length ? list.map(p => `
    <div onclick="selectCopyItem('${p.id}')" style="padding:6px 10px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--line);${p.id === copyItemSelectedId ? 'background:var(--accent-soft, #fde8d4);font-weight:600;' : ''}">
      ${(p.name || '').replace(/</g,'&lt;')}${p.sku ? `<span style="color:var(--ink-soft);font-size:11.5px;"> · ${String(p.sku).replace(/</g,'&lt;')}</span>` : ''}
    </div>`).join('') : `<div style="padding:10px;font-size:12px;color:var(--ink-soft);">${t('copyItemNone')}</div>`;
  const btn = document.getElementById('copyItemConfirmBtn');
  if(btn) btn.disabled = !copyItemSelectedId;
}

function selectCopyItem(id){
  copyItemSelectedId = id;
  renderCopyItemList();
}

function confirmCopyItem(){
  const src = products.find(p => p.id === copyItemSelectedId);
  if(!src) return;
  const parent = src.parentId ? products.find(x => x.id === src.parentId) : null;
  const draft = {
    sku: src.sku || '', name: src.name || '', unit: src.unit || '',
    category: src.parentId ? ((parent && parent.category) || src.category || '未分類') : (src.category || '未分類'),
    manualAvg: src.manualAvg !== undefined ? src.manualAvg : null,
    safetyStock: src.safetyStock !== undefined ? src.safetyStock : null,
    note: src.note || '', orderPageRemark: src.orderPageRemark || '',
    barcode: '', // barcode 不複製
    boxLengthCm: src.boxLengthCm, boxWidthCm: src.boxWidthCm, boxHeightCm: src.boxHeightCm, weightKg: src.weightKg,
    parentId: null
  };
  editingProductPhotoUrl = src.photoUrl || null;
  document.getElementById('newProdFormWrap').innerHTML = renderProductEditModalBody(draft, { isNew: true });
  // 複製完成:取消勾選並收起挑選視窗
  const chk = document.getElementById('copyItemChk');
  if(chk) chk.checked = false;
  const panel = document.getElementById('copyItemPanel');
  if(panel) panel.style.display = 'none';
  copyItemSelectedId = null;
  const pm = document.getElementById('productEditModalMsg');
  if(pm){ pm.className = 'msg ok'; pm.textContent = tf('copyItemDone', { name: src.name }); }
}

// 猜測批量商品 SKU:主商品 SKU 後面接下一個還沒用過的英文字母(SKU005 → SKU005A、SKU005B...)。
function guessNextChildSku(parent){
  const existing = getChildProducts(parent.id).map(c => (c.sku||'').toUpperCase());
  for(let i = 0; i < 26; i++){
    const letter = String.fromCharCode(65 + i);
    const candidate = parent.sku + letter;
    if(!existing.includes(candidate.toUpperCase())) return candidate;
  }
  return parent.sku + 'X';
}

function renderProductEditModalBody(p, opts){
  opts = opts || {};
  const isChild = !!(opts.isChild || p.parentId);
  const parent = opts.parent || (p.parentId ? products.find(x => x.id === p.parentId) : null);
  const catOptions = categoryOrder.filter(c => !isCategoryHidden(c) || c === (p.category||'未分類')).map(c => `<option value="${c}" ${c === (p.category||'未分類') ? 'selected' : ''}>${catLabel(c)}</option>`).join('');
  // 「顯示於總庫存量」勾選框:只有在這個商品家族(主商品+底下的 multipack 子商品)確實有兩個以上
  // 成員可以選的情況下才顯示(自己是子商品,或自己是有 multipack 子商品的主商品),而且要儲存過的
  // 商品才有得選(新增中的商品還沒有 id,沒東西可以指定)。
  const familyParent = isChild ? parent : p;
  const showBasisToggle = !opts.isNew && !!familyParent && (isChild || getChildProducts(p.id).length > 0);
  const currentBasisId = familyParent ? (familyParent.totalStockBasisId || familyParent.id) : null;
  // 「已完成訂單匯出不顯示」勾選框:現在所有商品(不管主商品、子商品、有沒有 multipack 家族)
  // 都可以個別設定,預設不勾。如果是「有 multipack 子商品的主商品」,勾選之後還會多一個下拉選單,
  // 選擇整個家族都不顯示、還是維持原本「僅顯示切換的批量商品數量」的行為。
  const showHideFromExportToggle = !opts.isNew && hasFeature('hideFromCompletedExport');
  const hasChildrenForExportMode = !isChild && getChildProducts(p.id).length > 0;
  // 子商品自己的「已完成訂單匯出不顯示」勾選框,要不要鎖住/強制勾選,看主商品目前的設定:
  // ·主商品是「整個家族都不顯示」模式 → 子商品自己這裡強制勾選、鎖住不能改(整個家族一起隱藏,
  //   子商品沒有自己單獨顯示/不顯示的空間)
  // ·主商品是「僅顯示切換的批量商品數量」模式(或主商品根本沒勾隱藏)→ 子商品這裡鎖住不能勾選,
  //   因為這個模式本來就是要靠子商品自己顯示、去接主商品切換過來的數量,子商品如果自己也被
  //   個別隱藏掉,切換的數量會完全消失看不到,所以不開放個別勾選
  // ·主商品完全沒有勾選隱藏 → 子商品自己這裡完全自由,跟家族設定無關,正常勾選/取消
  let childExportCheckboxForceChecked = false;
  let childExportCheckboxLocked = false;
  if(isChild && parent && parent.hideFromCompletedOrderExport){
    if(parent.hideFromCompletedOrderExportMode === 'wholeFamily'){
      childExportCheckboxForceChecked = true;
      childExportCheckboxLocked = true;
    } else {
      childExportCheckboxLocked = true;
    }
  }
  const acctAdded = p.addedByAcct === true;      // 會計新增的商品:「已完成訂單匯出不顯示」鎖死不能勾選
  const showAcctTab = (typeof canSeeProductAcct === 'function') && canSeeProductAcct();
  const tabStrip = showAcctTab ? `<div style="display:flex;gap:6px;margin-bottom:12px;border-bottom:1px solid var(--line);">
      <button type="button" id="prodTabBtnWh" class="btn" style="border-radius:6px 6px 0 0;" onclick="switchProductEditTab('wh')">${t('prodTabWarehouse')}</button>
      <button type="button" id="prodTabBtnAcct" class="btn ghost" style="border-radius:6px 6px 0 0;" onclick="switchProductEditTab('acct')">${t('prodTabAccounting')}</button>
    </div>` : '';
  const acctPane = showAcctTab ? `<div id="prodPaneAcct" style="display:none;">
    <div class="field-block">
      <label>${t('fieldProductGst')}</label>
      <select id="editProdGst" ${p.noAccounting === true ? 'disabled' : ''} data-prev="${p.gst === true ? 'y' : (p.gst === false ? 'n' : '')}">
        <option value="" ${(p.noAccounting !== true && p.gst !== true && p.gst !== false) ? 'selected' : ''}>${t('paGstUnset')}</option>
        <option value="y" ${(p.noAccounting !== true && p.gst === true) ? 'selected' : ''}>${t('fieldProductGstInc')}</option>
        <option value="n" ${(p.noAccounting === true || p.gst === false) ? 'selected' : ''}>${t('paGstNone')}</option>
      </select>
      <div class="field-hint">${t('fieldProductGstHint')}</div>
    </div>
    <div class="field-block">
      <label>${t('rcFieldLabel')}</label>
      ${typeof rcSelectHtml === 'function' ? rcSelectHtml(p.reportCategory || '') : ''}
      <div class="field-hint">${t('rcFieldHint')}</div>
    </div>
    ${acctAdded ? `<p style="font-size:12px;color:var(--ink-soft);margin:8px 0 0;">${t('prodAddedByAcctNote')}</p>` : ''}
  </div>` : '';
  return `
    ${tabStrip}<div id="prodPaneWh">
    ${isChild && parent ? `
    <div class="field-block">
      <label>上層商品(主商品)</label>
      <input type="text" value="${parent.name.replace(/"/g,'&quot;')}" disabled style="width:100%;background:var(--bg);" />
    </div>
    ` : ''}
    <div class="field-block">
      <label>SKU</label>
      <input type="text" id="editProdSku" value="${p.sku ? p.sku.replace(/"/g,'&quot;') : ''}" placeholder="SKU" style="width:100%;" />
    </div>
    <div class="field-block">
      <label>${t('fieldName')}</label>
      <input type="text" id="editProdName" value="${(p.name||'').replace(/"/g,'&quot;')}" style="width:100%;" placeholder="${isChild ? t('fieldChildProductNamePlaceholderExample') : ''}" />
    </div>
    <div class="field-block">
      <label>${t('fieldUnit')}</label>
      <input type="text" id="editProdUnit" value="${p.unit||''}" placeholder="單位" data-i18n-placeholder="fieldUnit" style="width:100%;" />
    </div>
    <div class="field-block">
      <label>${t('fieldProductPhoto')}</label>
      <div id="editProdPhotoPreviewWrap" style="margin-bottom:8px;${editingProductPhotoUrl ? '' : 'display:none;'}">
        <img id="editProdPhotoPreview" src="${editingProductPhotoUrl || ''}" style="max-width:120px;max-height:120px;border-radius:4px;border:1px solid var(--line);display:block;" />
        <span class="del-link" onclick="removeProductPhoto()" style="display:inline-block;margin-top:4px;">${t('btnRemovePhoto')}</span>
      </div>
      <button type="button" class="btn ghost camera-capture-btn" onclick="openCameraCaptureModal(uploadProductPhotoFile)" style="${isCameraCaptureSupported() ? '' : 'display:none;'}">📷 ${t('btnTakePhoto')}</button>
      <div id="editProdPhotoUploadMsg" style="font-size:11.5px;margin-top:4px;"></div>
    </div>
    ${isChild ? `
    <div class="field-block">
      <label>庫存量加權數<span style="color:var(--ink-soft);font-weight:400;"> — 計算主商品庫存總量時,批量商品數量會先乘以這個數字</span></label>
      <input type="number" id="editProdWeight" min="0" step="0.01" value="${p.childWeight !== null && p.childWeight !== undefined ? p.childWeight : ''}" placeholder="例如:20" data-i18n-placeholder="fieldChildWeightPlaceholderExample" style="width:100%;" />
    </div>
    ${!opts.isNew ? `
    <div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;">
        <input type="checkbox" id="editProdAutoConvertStockIn" ${p.autoConvertOnStockIn ? 'checked' : ''} />
        <span>${t('fieldAutoConvertStockIn')}<span style="color:var(--ink-soft);font-weight:400;"> ${t('fieldAutoConvertStockInHint')}</span></span>
      </label>
    </div>
    ` : ''}
    ` : `
    <div class="field-block">
      <label>${t('fieldCategory')}</label>
      <select id="editProdCategory" style="width:100%;padding:8px;">${catOptions}</select>
      <span class="del-link" style="display:inline-block;margin-top:4px;" onclick="addCategoryInProductModal()">${t('btnAddCategory')}</span>
    </div>
    `}
    <div class="field-block">
      <label>${t('colAvgOut')} / ${t('fieldAvg')}</label>
      <input type="number" id="editProdAvg" min="0" step="0.1" value="${p.manualAvg !== null && p.manualAvg !== undefined ? p.manualAvg : ''}" placeholder="月均使用量" data-i18n-placeholder="fieldAvgMonthlyPlaceholder" style="width:100%;" />
    </div>
    <div class="field-block">
      <label>${t('fieldSafetyStockMonths')}</label>
      <input type="number" id="editProdSafety" min="0" step="0.01" value="${p.safetyStock !== null && p.safetyStock !== undefined ? p.safetyStock : ''}" placeholder="${t('fieldSafetyStockMonthsPlaceholder')}" style="width:100%;" />
      <div class="field-hint">${t('safetyStockMonthsHint')}</div>
    </div>
    <div class="field-block">
      <label>${t('colNote')}</label>
      <input type="text" id="editProdNote" value="${p.note ? p.note.replace(/"/g,'&quot;') : ''}" placeholder="備註" data-i18n-placeholder="colNote" style="width:100%;" />
    </div>
    <div class="field-block">
      <label>${t('fieldOrderPageRemark')}</label>
      <input type="text" id="editProdOrderPageRemark" value="${p.orderPageRemark ? p.orderPageRemark.replace(/"/g,'&quot;') : ''}" placeholder="${t('fieldOrderPageRemarkPlaceholder')}" style="width:100%;" />
      <div class="field-hint">${t('orderPageRemarkHint')}</div>
    </div>
    <div class="field-block">
      <label>${t('fieldBarcode')}</label>
      <input type="text" id="editProdBarcode" value="${(p.barcode || '').replace(/"/g,'&quot;')}" placeholder="${t('barcodeInputPlaceholder')}" style="width:100%;" />
      <div class="field-hint">${t('barcodeInputHint')}</div>
    </div>
    <div class="field-block">
      <label>${t('fieldBoxDimensions')}</label>
      <div class="form-grid" style="grid-template-columns:1fr 1fr 1fr;gap:8px;">
        <input type="number" id="editProdBoxL" min="0" step="0.1" value="${p.boxLengthCm !== null && p.boxLengthCm !== undefined ? p.boxLengthCm : ''}" placeholder="${t('fieldBoxLength')}" />
        <input type="number" id="editProdBoxW" min="0" step="0.1" value="${p.boxWidthCm !== null && p.boxWidthCm !== undefined ? p.boxWidthCm : ''}" placeholder="${t('fieldBoxWidth')}" />
        <input type="number" id="editProdBoxH" min="0" step="0.1" value="${p.boxHeightCm !== null && p.boxHeightCm !== undefined ? p.boxHeightCm : ''}" placeholder="${t('fieldBoxHeight')}" />
      </div>
      <div class="field-hint">${t('boxDimensionsHint')}</div>
    </div>
    <div class="field-block">
      <label>${t('fieldWeightKg')}</label>
      <input type="number" id="editProdWeightKg" min="0" step="0.001" value="${p.weightKg !== null && p.weightKg !== undefined ? p.weightKg : ''}" placeholder="kg" style="width:160px;" />
      <div class="field-hint">${t('weightKgHint')}</div>
    </div>
    ${!opts.isNew ? `
    <div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;">
        <input type="checkbox" id="editProdHidden" ${p.hidden ? 'checked' : ''} />
        <span>${t('fieldHiddenToggle')}<span style="color:var(--ink-soft);font-weight:400;"> ${t('fieldHiddenToggleHint')}</span></span>
      </label>
    </div>
    ` : ''}
    ${showBasisToggle ? `
    <div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:${p.hidden ? 'not-allowed' : 'pointer'};font-weight:400;">
        <input type="checkbox" id="editProdShowInTotal" ${currentBasisId === p.id ? 'checked' : ''} ${p.hidden ? 'disabled' : ''}
          onchange="handleShowInTotalToggle(this, '${p.id}')" />
        <span>${t('fieldShowInTotalStock')}<span style="color:var(--ink-soft);font-weight:400;"> ${p.hidden ? t('fieldShowInTotalStockHiddenHint') : t('fieldShowInTotalStockHint')}</span></span>
      </label>
    </div>
    ` : ''}
    ${isChild ? (() => { const par = products.find(x => x.id === (p.parentId || addingChildParentId)); return `<div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:not-allowed;font-weight:400;opacity:.75;">
        <input type="checkbox" disabled ${par && par.nonStock === true ? 'checked' : ''} />
        <span>${t('fieldProductNonStock')}<span style="color:var(--ink-soft);font-weight:400;"> ${tf('nonStockFollowParent', { name: par ? par.name : '' })}</span></span>
      </label>
    </div>`; })() : ''}
    ${!isChild ? `<div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;">
        <input type="checkbox" id="editProdNonStock" ${p.nonStock === true ? 'checked' : ''} onchange="onProdNonStockToggle(this)" />
        <span>${t('fieldProductNonStock')}<span style="color:var(--ink-soft);font-weight:400;"> ${t('fieldProductNonStockHint')}</span></span>
      </label>
    </div>` : ''}
    ${(typeof batchActive === 'function' && batchActive()) ? `<div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;">
        <input type="checkbox" id="editProdBatchTrack" ${(p.batchTrack === false || p.nonStock === true) ? '' : 'checked'} ${p.nonStock === true ? 'disabled' : ''} />
        <span>${t('fieldProductBatchTrack')}<span style="color:var(--ink-soft);font-weight:400;"> ${t('fieldProductBatchTrackHint')}</span></span>
      </label>
    </div>` : ''}
    ${(typeof paOn === 'function' && paOn() && !acctAdded) ? `<div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:pointer;font-weight:400;">
        <input type="checkbox" id="editProdNoAcct" ${p.noAccounting === true ? 'checked' : ''} onchange="onProdNoAcctToggle(this)" />
        <span>${t('fieldProductNoAcct')}<span style="color:var(--ink-soft);font-weight:400;"> ${t('fieldProductNoAcctHint')}</span></span>
      </label>
    </div>` : ''}
    ${showHideFromExportToggle ? `
    <div class="field-block">
      <label style="display:flex;align-items:center;gap:6px;cursor:${(childExportCheckboxLocked || acctAdded) ? 'not-allowed' : 'pointer'};font-weight:400;">
        <input type="checkbox" id="editProdHideFromExport" ${(!acctAdded && (p.hideFromCompletedOrderExport || childExportCheckboxForceChecked || p.noAccounting === true)) ? 'checked' : ''} ${(childExportCheckboxLocked || p.noAccounting === true || acctAdded) ? 'disabled' : ''} onchange="toggleHideFromExportModeVisibility(this)" />
        <span>${t('fieldHideFromCompletedExport')}</span>
      </label>
      <p id="hideFromExportNoAcctHint" style="display:${p.noAccounting === true ? 'block' : 'none'};font-size:11.5px;color:var(--ink-soft);margin:4px 0 0 22px;">${t('hideExportNoAcctHint')}</p>
      ${acctAdded ? `<p style="font-size:11.5px;color:var(--ink-soft);margin:4px 0 0 22px;">${t('prodAcctAddedExportLocked')}</p>` : ''}
      ${childExportCheckboxLocked ? `<p style="font-size:11.5px;color:var(--ink-soft);margin:4px 0 0 22px;">${childExportCheckboxForceChecked ? t('hideExportChildForcedHint') : t('hideExportChildLockedHint')}</p>` : ''}
      ${hasChildrenForExportMode ? `
      <div id="hideFromExportModeWrap" style="display:${(p.hideFromCompletedOrderExport || p.noAccounting === true) ? 'block' : 'none'};margin:8px 0 0 22px;">
        <select id="editProdHideFromExportMode" ${p.noAccounting === true ? 'disabled' : ''} onchange="toggleHideFromExportHintVisibility(this)">
          <option value="switchOnly" ${(!p.hideFromCompletedOrderExportMode || p.hideFromCompletedOrderExportMode === 'switchOnly') ? 'selected' : ''}>${t('hideExportModeSwitchOnly')}</option>
          <option value="wholeFamily" ${(p.hideFromCompletedOrderExportMode === 'wholeFamily' || p.noAccounting === true) ? 'selected' : ''}>${t('hideExportModeWholeFamily')}</option>
        </select>
        <p id="hideFromExportHint" style="display:${(!p.hideFromCompletedOrderExportMode || p.hideFromCompletedOrderExportMode === 'switchOnly') ? 'block' : 'none'};font-size:11.5px;color:var(--ink-soft);margin:6px 0 0;">${t('fieldHideFromCompletedExportHint')}</p>
      </div>
      ` : ''}
    </div>
    ` : ''}
    ${!isChild && !opts.isNew ? `
    <div class="field-block" style="display:flex;gap:16px;flex-wrap:wrap;">
      <span class="del-link" onclick="closeProductEditModal(); openAddChildModal('${p.id}');">${t('btnAddChild')}</span>
    </div>
    ` : ''}
    ${!opts.isNew ? `
    <div class="field-block">
      <span class="del-link" style="color:var(--crit);" onclick="deleteProduct('${p.id}')">${t('btnDeleteProduct')}</span>
    </div>
    ` : ''}
    </div>${acctPane}
  `;
}
function switchProductEditTab(which){
  const wh = document.getElementById('prodPaneWh'), ac = document.getElementById('prodPaneAcct');
  if(!wh || !ac) return;
  wh.style.display = which === 'acct' ? 'none' : '';
  ac.style.display = which === 'acct' ? '' : 'none';
  const bw = document.getElementById('prodTabBtnWh'), ba = document.getElementById('prodTabBtnAcct');
  if(bw) bw.className = 'btn' + (which === 'acct' ? ' ghost' : '');
  if(ba) ba.className = 'btn' + (which === 'acct' ? '' : ' ghost');
}

// 商品有沒有連結會計資料:會計新增的商品,或出現在進貨單 / Invoice / Credit Note 的品項裡
function productAcctLinked(ids){
  const set = new Set(ids);
  if(products.some(x => set.has(x.id) && x.addedByAcct === true)) return true;
  const hit = arr => (arr || []).some(r => (r.items || []).some(it => it && set.has(it.productId)));
  if(hit(typeof purchases !== 'undefined' ? purchases : [])) return true;
  if(hit(typeof invList !== 'undefined' ? invList : [])) return true;
  if(typeof arpRaw !== 'undefined' && arpRaw && hit(arpRaw.cns)) return true;
  return false;
}


function closeProductEditModal(){
  addingProductFromAcct = false;
  editingProductId = null;
  addingChildParentId = null;
  addingNewStandaloneProduct = false;
  pendingTotalStockBasisChoice = null;
  document.getElementById('productEditModalOverlay').style.display = 'none';
}

// 商品照片上傳:選好檔案就立刻上傳到 Supabase Storage(product-photos bucket),不用等按整個
// 表單的「儲存」——這樣上傳成功/失敗當下就有回饋,不用等儲存整張表單才知道結果。上傳完拿到的
// 公開網址先存在 editingProductPhotoUrl 這個暫存變數裡,真正寫進商品資料要等按「儲存」時才會
// 套用(見 saveProductEditModal)。
async function handleProductPhotoUpload(inputEl){
  const file = inputEl.files && inputEl.files[0];
  if(!file) return;
  await uploadProductPhotoFile(file);
  inputEl.value = '';
}

async function uploadProductPhotoFile(file){
  const msgEl = document.getElementById('editProdPhotoUploadMsg');
  if(!file.type.startsWith('image/')){
    msgEl.style.color = 'var(--crit)';
    msgEl.textContent = t('errPhotoMustBeImage');
    return;
  }
  const maxBytes = 5 * 1024 * 1024; // 5MB——單純避免有人選到超大原始檔拖慢上傳/日後載入速度
  if(file.size > maxBytes){
    msgEl.style.color = 'var(--crit)';
    msgEl.textContent = t('errPhotoTooLarge');
    return;
  }
  msgEl.style.color = 'var(--ink-soft)';
  msgEl.textContent = t('uploadingPhotoMsg');
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${genId()}.${ext}`;
  try{
    const { error } = await sb.storage.from('product-photos').upload(path, file, { upsert: true });
    if(error) throw error;
    const { data } = sb.storage.from('product-photos').getPublicUrl(path);
    editingProductPhotoUrl = data.publicUrl;
    document.getElementById('editProdPhotoPreview').src = editingProductPhotoUrl;
    document.getElementById('editProdPhotoPreviewWrap').style.display = '';
    msgEl.style.color = 'var(--safe)';
    msgEl.textContent = t('photoUploadedMsg');
  } catch(e){
    console.error('上傳商品照片失敗', e);
    msgEl.style.color = 'var(--crit)';
    msgEl.textContent = t('errPhotoUploadFailed');
  }
}

// 移除照片:只是把暫存的網址清掉、預覽藏起來,實際上不會去刪 Storage 裡的檔案(留著也無妨,
// 不影響任何功能,避免「不小心點到移除又要重新上傳一次」的麻煩,也不用處理刪除失敗的情況)。
// 真正生效(這個商品不再有照片)一樣要等按「儲存」。
function removeProductPhoto(){
  editingProductPhotoUrl = null;
  const wrap = document.getElementById('editProdPhotoPreviewWrap');
  if(wrap) wrap.style.display = 'none';
  const msgEl = document.getElementById('editProdPhotoUploadMsg');
  if(msgEl) msgEl.textContent = '';
}

async function saveProductEditModal(){
  const id = editingProductId;
  const isNewChild = !!addingChildParentId;
  const isNewStandalone = addingNewStandaloneProduct;
  const p = (isNewChild || isNewStandalone) ? null : products.find(x => x.id === id);
  const msg = document.getElementById('productEditModalMsg');
  if(!isNewChild && !isNewStandalone && !p) return;
  const isChild = isNewChild || !!(p && p.parentId);

  // 商品從「不做批次追蹤」改成「做批次追蹤」:先確認,再把還沒有批次的庫存量轉成起始批次(成本 = 目前平均成本)
  const trkEl0 = document.getElementById('editProdBatchTrack');
  if(p && trkEl0 && trkEl0.checked && p.batchTrack === false && typeof nbCarryPlan === 'function'){
    const plan = nbCarryPlan(p.id);
    if(plan){
      showConfirmModal(tf('nbCarryConfirm', { name: p.name, qty: plan.qty, unit: p.unit || '', cost: plan.total === null ? '–' : plan.total.toFixed(2) }), async () => {
        try{ await nbCarryRun(plan); }
        catch(e){
          console.error('起始批次建立失敗', e);
          if(msg){ msg.className = 'msg error'; msg.textContent = (typeof batchIsMissingFunctionError === 'function' && batchIsMissingFunctionError(e)) ? t('nbCarryNeedSql') : t('nbCarryFailed'); }
          return;
        }
        saveProductEditModal();
      });
      return;
    }
  }

  const sku = document.getElementById('editProdSku').value.trim();
  const name = document.getElementById('editProdName').value.trim();
  const unit = document.getElementById('editProdUnit').value.trim() || '個';
  const avgRaw = document.getElementById('editProdAvg').value.trim();
  const safetyRaw = document.getElementById('editProdSafety').value.trim();
  const note = document.getElementById('editProdNote').value.trim();
  const orderPageRemarkEl = document.getElementById('editProdOrderPageRemark');
  const orderPageRemark = orderPageRemarkEl ? orderPageRemarkEl.value.trim() : '';
  const barcodeEl = document.getElementById('editProdBarcode');
  const barcode = barcodeEl ? barcodeEl.value.trim() : '';
  const boxLRaw = document.getElementById('editProdBoxL') ? document.getElementById('editProdBoxL').value.trim() : '';
  const boxWRaw = document.getElementById('editProdBoxW') ? document.getElementById('editProdBoxW').value.trim() : '';
  const boxHRaw = document.getElementById('editProdBoxH') ? document.getElementById('editProdBoxH').value.trim() : '';
  const boxLengthCm = boxLRaw ? parseFloat(boxLRaw) : null;
  const boxWidthCm = boxWRaw ? parseFloat(boxWRaw) : null;
  const boxHeightCm = boxHRaw ? parseFloat(boxHRaw) : null;
  const weightRawEl = document.getElementById('editProdWeightKg');
  const weightKgParsed = weightRawEl && weightRawEl.value.trim() !== '' ? parseFloat(weightRawEl.value) : null;
  const weightKg = (weightKgParsed !== null && !isNaN(weightKgParsed) && weightKgParsed >= 0) ? weightKgParsed : undefined;

  if(!name){ msg.className = 'msg error'; msg.textContent = '商品名稱不能空白'; return; }
  if(products.some(x => x.id !== id && x.name === name)){ msg.className = 'msg error'; msg.textContent = '已經有另一個商品叫這個名字了'; return; }
  if(isNewStandalone && sku && products.some(x => (x.sku || '').trim().toLowerCase() === sku.toLowerCase())){ msg.className = 'msg error'; msg.textContent = t('errDuplicateSku'); return; }

  let weightVal = null;
  if(isChild){
    const weightRaw = document.getElementById('editProdWeight').value.trim();
    if(weightRaw === '' || isNaN(parseFloat(weightRaw)) || parseFloat(weightRaw) <= 0){
      msg.className = 'msg error'; msg.textContent = '請輸入批量商品的庫存量加權數(大於 0 的數字)'; return;
    }
    weightVal = parseFloat(weightRaw);
  }

  if(isNewChild){
    const parent = products.find(x => x.id === addingChildParentId);
    if(!parent){ msg.className = 'msg error'; msg.textContent = '找不到上層商品'; return; }
    products.push({
      id: genId(), sku, name, unit, category: parent.category || '未分類',
      manualAvg: avgRaw === '' ? null : parseFloat(avgRaw),
      safetyStock: safetyRaw === '' ? null : parseFloat(safetyRaw),
      note, orderable: false, parentId: parent.id, childWeight: weightVal,
      orderPageRemark: orderPageRemark || undefined,
      barcode: barcode || undefined,
      photoUrl: editingProductPhotoUrl || undefined,
      boxLengthCm: boxLengthCm !== null && !isNaN(boxLengthCm) ? boxLengthCm : undefined,
      boxWidthCm: boxWidthCm !== null && !isNaN(boxWidthCm) ? boxWidthCm : undefined,
      boxHeightCm: boxHeightCm !== null && !isNaN(boxHeightCm) ? boxHeightCm : undefined,
      weightKg
    });
  } else if(isNewStandalone){
    products.push({
      id: genId(), sku, name, unit,
      category: document.getElementById('editProdCategory').value || '未分類',
      manualAvg: avgRaw === '' ? null : parseFloat(avgRaw),
      safetyStock: safetyRaw === '' ? null : parseFloat(safetyRaw),
      note, orderable: false, parentId: null, childWeight: null,
      gst: (() => { const v = (document.getElementById('editProdGst') || {}).value; return v === 'y' ? true : (v === 'n' ? false : undefined); })(),
      reportCategory: ((document.getElementById('editProdReportCategory') || {}).value || '') || undefined,
      addedByAcct: addingProductFromAcct ? true : undefined,
      nonStock: ((document.getElementById('editProdNonStock') || {}).checked) ? true : undefined,
      batchTrack: ((document.getElementById('editProdNonStock') || {}).checked) ? false : undefined,
      orderPageRemark: orderPageRemark || undefined,
      barcode: barcode || undefined,
      photoUrl: editingProductPhotoUrl || undefined,
      boxLengthCm: boxLengthCm !== null && !isNaN(boxLengthCm) ? boxLengthCm : undefined,
      boxWidthCm: boxWidthCm !== null && !isNaN(boxWidthCm) ? boxWidthCm : undefined,
      boxHeightCm: boxHeightCm !== null && !isNaN(boxHeightCm) ? boxHeightCm : undefined,
      weightKg
    });
  } else {
    p.sku = sku;
    p.name = name;
    p.unit = unit;
    if(!isChild){
      p.category = document.getElementById('editProdCategory').value;
    } else {
      p.childWeight = weightVal;
      const autoConvertEl = document.getElementById('editProdAutoConvertStockIn');
      if(autoConvertEl) p.autoConvertOnStockIn = autoConvertEl.checked;
    }
    p.manualAvg = avgRaw === '' ? null : parseFloat(avgRaw);
    p.safetyStock = safetyRaw === '' ? null : parseFloat(safetyRaw);
    p.note = note;
    p.orderPageRemark = orderPageRemark || undefined;
    p.barcode = barcode || undefined;
    p.photoUrl = editingProductPhotoUrl || undefined;
    p.boxLengthCm = boxLengthCm !== null && !isNaN(boxLengthCm) ? boxLengthCm : undefined;
    p.boxWidthCm = boxWidthCm !== null && !isNaN(boxWidthCm) ? boxWidthCm : undefined;
    p.boxHeightCm = boxHeightCm !== null && !isNaN(boxHeightCm) ? boxHeightCm : undefined;
    p.weightKg = weightKg;
    const hiddenEl = document.getElementById('editProdHidden');
    if(hiddenEl) p.hidden = hiddenEl.checked;
    const gstEl = document.getElementById('editProdGst');
    if(gstEl){ if(gstEl.value === 'y') p.gst = true; else if(gstEl.value === 'n') p.gst = false; else delete p.gst; }
    const rcEl = document.getElementById('editProdReportCategory');
    if(rcEl){ if(rcEl.value) p.reportCategory = rcEl.value; else delete p.reportCategory; }
    const nonStockEl = document.getElementById('editProdNonStock');
    if(nonStockEl && !isChild){ if(nonStockEl.checked) p.nonStock = true; else delete p.nonStock; }
    const batchTrkEl = document.getElementById('editProdBatchTrack');
    if(p.nonStock === true) p.batchTrack = false;
    else if(batchTrkEl){ if(batchTrkEl.checked) delete p.batchTrack; else p.batchTrack = false; }
    const noAcctEl = document.getElementById('editProdNoAcct');
    if(noAcctEl){ if(noAcctEl.checked) p.noAccounting = true; else delete p.noAccounting; }
    const showInTotalEl = document.getElementById('editProdShowInTotal');
    if(showInTotalEl) applyTotalStockBasisChoice(p, showInTotalEl.checked);
    const hideFromExportEl = document.getElementById('editProdHideFromExport');
    if(hideFromExportEl){
      p.hideFromCompletedOrderExport = p.addedByAcct === true ? false : hideFromExportEl.checked;
      const modeEl = document.getElementById('editProdHideFromExportMode');
      if(modeEl) p.hideFromCompletedOrderExportMode = modeEl.value;
      // 主商品選了「整個家族都不顯示」的話,底下所有子商品自己的隱藏設定要跟著強制打勾——
      // 子商品自己的編輯畫面那個勾選框會被鎖住不能改,存檔的時候也要確保資料本身是一致的,
      // 不能出現「畫面上鎖住勾選,但資料庫裡其實沒存成勾選」這種不一致。
      if(!p.parentId && p.hideFromCompletedOrderExport && p.hideFromCompletedOrderExportMode === 'wholeFamily'){
        getChildProducts(p.id).forEach(c => { c.hideFromCompletedOrderExport = true; });
      }
    }
    // 「不入公司帳」連鎖:會計匯出自動不顯示,而且是「整個家族都不顯示」(底下的批量商品一起隱藏)
    if(p.noAccounting === true){
      p.hideFromCompletedOrderExport = true;
      if(!p.parentId){
        p.hideFromCompletedOrderExportMode = 'wholeFamily';
        getChildProducts(p.id).forEach(c => { c.hideFromCompletedOrderExport = true; });
      }
    }
  }

  await saveProducts();
  closeProductEditModal();
  renderAll();
}

// ===== 批量商品 ↔ 主商品 數量切換 =====
// 切換是指:把批量商品的數量,依加權數換算成主商品的數量,批量商品扣、主商品加。
// 這個變化不算是一般的出貨/進貨,不會影響平均出貨量的計算(computeAvgMonthlyOut / computePerOrderAvgForParty 都會排除 conversion 紀錄)。
// 切換視窗的「批次」:預設依 期初批次 → 先到期先出 → 先進貨 自動選要切換哪一批;可以點 🏷 手動指定批次與位置。
let conversionBatchPicks = [];
function conversionSourceProductId(){ return conversionMode === 'toChild' ? conversionParentId : pendingConversionChildId; }
// 批次追蹤的商品而且批次有記位置:切換出來的商品自動放在跟來源同一個位置,不需要(也不顯示)「指派位置」
function conversionUsesBatchLocation(){
  const pid = conversionSourceProductId();
  if(typeof batchIsTracked !== 'function' || !pid || !batchIsTracked(pid)) return false;
  return batchItemsOfProduct(pid).some(i => (batchItemLocRem[i.id] || []).length > 0);
}
function conversionLocPickerHtml(){
  if(conversionUsesBatchLocation()) return `<div style="font-size:12px;color:var(--ink-soft);margin-top:4px;">📍 ${t('conversionSameLocationNote')}</div>`;
  return buildLocationPickerHtml('conversionLoc', 'fieldAssignLocation');
}
function conversionBatchRowHtml(){
  const pid = conversionSourceProductId();
  if(typeof batchIsTracked !== 'function' || !pid || !batchIsTracked(pid)) return '';
  return `<div class="field-block">
    <label>${t('btnBatchPick')}</label>
    <div style="display:flex;gap:8px;align-items:center;">
      <button type="button" class="btn ghost" id="conversionBatchBtn" onclick="openConversionBatchPicker()">${batchTagIcon()}${conversionBatchPicks.length ? ' ✓' : ''}</button>
      <span style="font-size:11.5px;color:var(--ink-soft);">${t('conversionBatchHint')}</span>
    </div>
  </div>`;
}
function openConversionBatchPicker(){
  const pid = conversionSourceProductId();
  const p = products.find(x => x.id === pid);
  const qty = parseFloat(document.getElementById('conversionQty').value);
  if(!p || !(qty > 0)){ showInfoModal(t('errEnterPositiveQty')); return; }
  batchOpenPicker({
    productId: pid, qty, unit: p.unit, picks: conversionBatchPicks,
    onSave: picks => {
      conversionBatchPicks = picks;
      const btn = document.getElementById('conversionBatchBtn');
      if(btn) btn.innerHTML = batchTagIcon() + (picks.length ? ' ✓' : '');
    }
  });
}

function openConversionModal(childId){
  const child = products.find(x => x.id === childId);
  if(!child || !child.parentId) return;
  const parent = products.find(x => x.id === child.parentId);
  if(!parent) return;
  conversionMode = 'toParent';
  pendingConversionChildId = childId;
  conversionParentId = null;
  conversionBatchPicks = [];
  const childStock = computeStock(childId);
  const defaultQty = Math.min(conversionDefaultQty, childStock) || 1;
  document.getElementById('conversionModalTitle').textContent = `${t('btnConvertToParent')} —「${child.name}」→「${parent.name}」`;
  document.getElementById('conversionModalBody').innerHTML = `
    <p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 12px;">
      ${tf('convertToParentDesc', { name: child.name, stock: childStock, unit: child.unit, weight: child.childWeight || 1 })}
    </p>
    <div class="field-block">
      <label>${t('fieldConvertQtyToParent')}(${child.unit})</label>
      <input type="number" id="conversionQty" min="0" max="${childStock}" step="1" value="${defaultQty}" oninput="updateConversionPreview()" style="width:100%;" />
    </div>
    ${conversionBatchRowHtml()}
    <div class="field-block">
      <label>${t('fieldConvertResultToParent')}(${parent.unit})</label>
      <div id="conversionPreview" style="font-family:'IBM Plex Mono',monospace;font-size:16px;font-weight:600;">0 ${parent.unit}</div>
    </div>
    ${conversionLocPickerHtml()}
  `;
  document.getElementById('conversionModalMsg').textContent = '';
  document.getElementById('conversionModalOverlay').style.display = 'flex';
  updateConversionPreview();
  populateLocationPicker('conversionLoc', parent.id);
}

// 主商品 → 批量商品(組裝多入裝):跟原本的「切換」方向相反,把主商品的數量拆成批量商品的數量。
function openParentToChildConversionModal(parentId){
  const parent = products.find(x => x.id === parentId);
  if(!parent) return;
  const children = getChildProducts(parentId);
  if(children.length === 0) return;
  conversionMode = 'toChild';
  conversionParentId = parentId;
  pendingConversionChildId = children[0].id;
  conversionBatchPicks = [];
  renderParentToChildConversionBody();
  document.getElementById('conversionModalMsg').textContent = '';
  document.getElementById('conversionModalOverlay').style.display = 'flex';
}

function renderParentToChildConversionBody(){
  const parent = products.find(x => x.id === conversionParentId);
  if(!parent) return;
  const children = getChildProducts(conversionParentId);
  const selectedChild = children.find(c => c.id === pendingConversionChildId) || children[0];
  pendingConversionChildId = selectedChild.id;
  const parentStock = computeStock(parent.id);
  const defaultQty = Math.min(conversionDefaultQty, parentStock) || 1;
  document.getElementById('conversionModalTitle').textContent = `${t('btnConvertToChild')} —「${parent.name}」→「${selectedChild.name}」`;
  document.getElementById('conversionModalBody').innerHTML = `
    <p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 12px;">
      ${tf('convertToChildDesc', { name: parent.name, stock: parentStock, unit: parent.unit })}
    </p>
    ${children.length > 1 ? `
    <div class="field-block">
      <label>${t('fieldTargetChild')}</label>
      <select id="conversionTargetChild" onchange="changeConversionTargetChild(this.value)" style="width:100%;padding:8px;">
        ${children.map(c => `<option value="${c.id}" ${c.id === selectedChild.id ? 'selected' : ''}>${c.name}(×${c.childWeight || 1})</option>`).join('')}
      </select>
    </div>
    ` : ''}
    <div class="field-block">
      <label>${t('fieldConvertQtyToChild')}(${parent.unit})</label>
      <input type="number" id="conversionQty" min="0" max="${parentStock}" step="1" value="${defaultQty}" oninput="updateConversionPreview()" style="width:100%;" />
    </div>
    ${conversionBatchRowHtml()}
    <div class="field-block">
      <label>${t('fieldConvertResultToChild')}(${selectedChild.unit})</label>
      <div id="conversionPreview" style="font-family:'IBM Plex Mono',monospace;font-size:16px;font-weight:600;">0 ${selectedChild.unit}</div>
    </div>
    ${conversionLocPickerHtml()}
  `;
  updateConversionPreview();
  populateLocationPicker('conversionLoc', selectedChild.id);
}

function changeConversionTargetChild(childId){
  pendingConversionChildId = childId;
  renderParentToChildConversionBody();
}

function updateConversionPreview(){
  const qtyEl = document.getElementById('conversionQty');
  const qty = parseFloat(qtyEl.value);
  const preview = document.getElementById('conversionPreview');
  if(conversionMode === 'toChild'){
    const child = products.find(x => x.id === pendingConversionChildId);
    const weight = child ? (child.childWeight || 1) : 1;
    if(!isNaN(qty) && qty > 0){
      preview.textContent = `${(qty / weight).toLocaleString(undefined, {maximumFractionDigits: 2})} ${child ? child.unit : ''}`;
    } else {
      preview.textContent = `0 ${child ? child.unit : ''}`;
    }
    return;
  }
  const childId = pendingConversionChildId;
  const child = products.find(x => x.id === childId);
  if(!child) return;
  const parent = products.find(x => x.id === child.parentId);
  const weight = child.childWeight || 1;
  if(!isNaN(qty) && qty > 0){
    preview.textContent = `${(qty * weight).toLocaleString(undefined, {maximumFractionDigits: 2})} ${parent ? parent.unit : ''}`;
  } else {
    preview.textContent = `0 ${parent ? parent.unit : ''}`;
  }
}

function closeConversionModal(){
  pendingConversionChildId = null;
  conversionMode = null;
  conversionParentId = null;
  conversionSourceBatchProductId = null;
  conversionSourceVerifyProductId = null;
  conversionDefaultQty = 1;
  conversionBatchPicks = [];
  document.getElementById('conversionModalOverlay').style.display = 'none';
}

async function confirmConversion(){
  const msg = document.getElementById('conversionModalMsg');

  if(conversionMode === 'toChild'){
    const parent = products.find(x => x.id === conversionParentId);
    const child = products.find(x => x.id === pendingConversionChildId);
    if(!parent || !child){ closeConversionModal(); return; }
    const qty = parseFloat(document.getElementById('conversionQty').value);
    if(isNaN(qty) || qty <= 0){ msg.className = 'msg error'; msg.textContent = t('errEnterPositiveQty'); return; }
    if(!Number.isInteger(qty)){ msg.className = 'msg error'; msg.textContent = t('errConversionMustBeInteger'); return; }
    const parentStock = computeStock(parent.id);
    if(qty > parentStock){ msg.className = 'msg error'; msg.textContent = tn('errExceedParentStock', parentStock); return; }

    const weight = child.childWeight || 1;
    const convertedQty = qty / weight;
    if(!Number.isInteger(convertedQty)){
      msg.className = 'msg error';
      msg.textContent = tf('errConversionResultNotInteger', { result: convertedQty.toLocaleString(undefined, {maximumFractionDigits: 4}), unit: child.unit });
      return;
    }
    // 新增出來的批量商品如果要指派到「新增位置」,標準模式下要先檢查有沒有填完整,理由跟庫存
    // 分布頁面的「編輯位置」一樣:漏填會接出一個殘缺的位置代碼,事後看不出來哪裡漏填了。
    const destSelForChild = document.getElementById('conversionLocSelect');
    if(destSelForChild && destSelForChild.value === 'customText' && !(document.getElementById('conversionLocCustomCode').value || '').trim()){
      msg.className = 'msg error'; msg.textContent = t('errCustomLocationEmpty'); return;
    }
    if(destSelForChild && (destSelForChild.value === 'new' || destSelForChild.value === 'lastPrimary')){
      const missingFields = getMissingStandardLocationFields('conversionLoc', '');
      if(missingFields.length > 0){
        msg.className = 'msg error';
        msg.textContent = tf('errMissingLocationFields', { fields: missingFields.join(', ') });
        return;
      }
    }
    // 扣庫存之前,先問清楚主商品要從哪個位置扣——理由跟核對訂單、列印撿貨單時一樣:要是先扣了
    // 庫存,選位置的過程中使用者卻按了取消,庫存分布資料就會跟實際庫存對不起來。這裡修正的正是
    // 之前的漏洞:切換只有幫「多出來的批量商品」指派位置,卻從來沒有從主商品原本的位置扣過,
    // 導致庫存分布頁面的數字跟主商品實際庫存對不起來。
    let sourceLocationChoices;
    try{
      sourceLocationChoices = await resolveLocationChoicesForItems([{ productId: parent.id, qty, batchPicks: conversionBatchPicks.length ? conversionBatchPicks : undefined }]);
    } catch(e){ return; } // 使用者在選位置的過程中按了取消,整個轉換中止

    const dateVal = todayISO();
    const nowIso = new Date().toISOString();
    const conversionId = genId();
    const txA = {
      id: genId(), productId: parent.id, type: 'out', qty, date: dateVal, createdAt: nowIso,
      party: '', note: `轉換為批量商品「${child.name}」`, system: true, conversion: true, conversionId
    };
    const txB = {
      id: genId(), productId: child.id, type: 'in', qty: convertedQty, date: dateVal, createdAt: nowIso,
      party: '', note: `由主商品「${parent.name}」轉換而來`, system: true, conversion: true, conversionId
    };
    transactions.push(txA, txB);
    try{ await insertTransactions([txA, txB]); }
    catch(e){
      transactions = transactions.filter(t => t.id !== txA.id && t.id !== txB.id);
      msg.className = 'msg error';
      msg.textContent = '⚠ 轉換失敗,請重新整理頁面再試一次。';
      return;
    }
    const batchConv = (typeof batchConvertAfter === 'function') ? await batchConvertAfter(conversionId, txA.productId, qty, convertedQty) : null; // 批次追蹤:同批次、同有效期、同位置一出一進
    // 交易確定成功之後才處理位置變動,避免庫存扣了/位置卻沒對應更新的不一致:先把主商品
    // 原本的位置庫存扣掉,再幫轉換出來的批量商品指派位置。
    await applyLocationDeductions(sourceLocationChoices);
    // 批次追蹤的商品:切換出來的商品放在跟來源同樣的位置;沒有批次位置資料的才用視窗裡選的位置
    if(batchConv && batchConv.dest) await batchAddToProductLocations(child.id, batchConv.dest);
    else await applyConversionLocationAssignment('conversionLoc', child.id, convertedQty);
    const batchProductId = conversionSourceBatchProductId;
    const verifyProductId = conversionSourceVerifyProductId;
    closeConversionModal();
    if(batchProductId) txBatchItems = txBatchItems.filter(it => it.productId !== batchProductId);
    if(verifyProductId) verifyPageRightItems = verifyPageRightItems.filter(it => it.productId !== verifyProductId);
    renderAll();
    renderVerifyPageRightItems();
    return;
  }

  const childId = pendingConversionChildId;
  const child = products.find(x => x.id === childId);
  if(!child){ closeConversionModal(); return; }
  const parent = products.find(x => x.id === child.parentId);
  if(!parent){ msg.className = 'msg error'; msg.textContent = '找不到主商品'; return; }

  const qty = parseFloat(document.getElementById('conversionQty').value);
  if(isNaN(qty) || qty <= 0){ msg.className = 'msg error'; msg.textContent = '請輸入大於 0 的數量'; return; }
  if(!Number.isInteger(qty)){ msg.className = 'msg error'; msg.textContent = t('errConversionMustBeInteger'); return; }
  const childStock = computeStock(childId);
  if(qty > childStock){ msg.className = 'msg error'; msg.textContent = `切換數量不能超過目前批量商品庫存量(${childStock})`; return; }

  const weight = child.childWeight || 1;
  const convertedQty = qty * weight;
  if(!Number.isInteger(convertedQty)){
    msg.className = 'msg error';
    msg.textContent = tf('errConversionResultNotInteger', { result: convertedQty.toLocaleString(undefined, {maximumFractionDigits: 4}), unit: parent.unit });
    return;
  }
  // 新增出來的主商品如果要指派到「新增位置」,標準模式下一樣要先檢查有沒有填完整(同上)。
  const destSelForParent = document.getElementById('conversionLocSelect');
  if(destSelForParent && destSelForParent.value === 'customText' && !(document.getElementById('conversionLocCustomCode').value || '').trim()){
    msg.className = 'msg error'; msg.textContent = t('errCustomLocationEmpty'); return;
  }
  if(destSelForParent && (destSelForParent.value === 'new' || destSelForParent.value === 'lastPrimary')){
    const missingFields = getMissingStandardLocationFields('conversionLoc', '');
    if(missingFields.length > 0){
      msg.className = 'msg error';
      msg.textContent = tf('errMissingLocationFields', { fields: missingFields.join(', ') });
      return;
    }
  }
  // 扣庫存之前,先問清楚批量商品要從哪個位置扣(同上,避免庫存分布跟實際庫存對不起來)。
  let sourceLocationChoices;
  try{
    sourceLocationChoices = await resolveLocationChoicesForItems([{ productId: child.id, qty, batchPicks: conversionBatchPicks.length ? conversionBatchPicks : undefined }]);
  } catch(e){ return; } // 使用者在選位置的過程中按了取消,整個切換中止

  const dateVal = todayISO();
  const nowIso = new Date().toISOString();
  const conversionId = genId();
  const txA = {
    id: genId(), productId: child.id, type: 'out', qty, date: dateVal, createdAt: nowIso,
    party: '', note: `切換為主商品「${parent.name}」`, system: true, conversion: true, conversionId
  };
  const txB = {
    id: genId(), productId: parent.id, type: 'in', qty: convertedQty, date: dateVal, createdAt: nowIso,
    party: '', note: `由批量商品「${child.name}」切換而來`, system: true, conversion: true, conversionId
  };
  transactions.push(txA, txB);
  try{ await insertTransactions([txA, txB]); }
  catch(e){
    transactions = transactions.filter(t => t.id !== txA.id && t.id !== txB.id);
    msg.className = 'msg error';
    msg.textContent = '⚠ 切換失敗,請重新整理頁面再試一次。';
    return;
  }
  const batchConv = (typeof batchConvertAfter === 'function') ? await batchConvertAfter(conversionId, txA.productId, qty, convertedQty) : null; // 批次追蹤:同批次、同有效期、同位置一出一進
  // 交易確定成功之後才處理位置變動:先扣掉批量商品原本的位置庫存,再幫轉換出來的主商品
  // 指派位置。
  await applyLocationDeductions(sourceLocationChoices);
  if(batchConv && batchConv.dest) await batchAddToProductLocations(parent.id, batchConv.dest);
  else await applyConversionLocationAssignment('conversionLoc', parent.id, convertedQty);
  const batchProductId = conversionSourceBatchProductId;
  const verifyProductId = conversionSourceVerifyProductId;
  // 如果這次切換是從「訂單核對」開的(verifyProductId 有值),把這次切換記在這張訂單、這個主商品
  // 品項上——這樣「已完成訂單匯出不顯示」的主商品,匯出時才能改顯示這裡記錄的批量商品/數量,
  // 而不是完全消失看不到到底是怎麼出貨的。訂單如果因為某些原因找不到(理論上不該發生),
  // 就只是沒記到這筆,不影響切換本身已經成功完成。
  if(verifyProductId && verifyPageOrderId){
    const verifyOrder = orders.find(o => o.id === verifyPageOrderId);
    const orderItem = verifyOrder ? verifyOrder.items.find(it => it.productId === parent.id && !it.deleted) : null;
    if(orderItem){
      if(!orderItem.fulfilledViaSwitch) orderItem.fulfilledViaSwitch = [];
      orderItem.fulfilledViaSwitch.push({
        childId: child.id, childSku: child.sku || '', childName: child.name, childUnit: child.unit,
        childQty: qty, convertedQty, at: nowIso
      });
      try{ await upsertOrders([verifyOrder]); }
      catch(e){ console.error('記錄訂單切換資訊失敗', e); }
    }
  }
  closeConversionModal();
  if(batchProductId) txBatchItems = txBatchItems.filter(it => it.productId !== batchProductId);
  if(verifyProductId) verifyPageRightItems = verifyPageRightItems.filter(it => it.productId !== verifyProductId);
  renderAll();
  renderVerifyPageRightItems();
}

// 這三個原本一直沒被前幾輪任何模組收留,留在主程式裡的孤兒函式——
// toggleHideProduct/toggleOrderable 是商品欄位的小開關,exportStockQuantitySheet
// 是庫存總覽的匯出功能,都跟商品/庫存總覽這個領域比較接近,歸進這裡。
async function toggleHideProduct(id){
  if(!hasCapability('cap-edit-overview')) return;
  const p = products.find(x => x.id === id);
  if(!p) return;
  p.hidden = !p.hidden;
  await saveProducts();
  renderAll();
}

async function toggleOrderable(id){
  if(!hasCapability('cap-edit-overview')) return;
  const p = products.find(x => x.id === id);
  if(!p) return;
  p.orderable = !p.orderable;
  await saveProducts();
  renderAll();
}

// ===== 匯出庫存數量:選擇時間點/排除分店出庫紀錄的視窗 =====
// 「以哪一天的庫存為準」跟「扣除特定分店這段期間的出庫紀錄」是兩個獨立的調整,可以疊加:
// 先算出指定日期當天的庫存(把那天之後的所有進出貨都倒算回去),再把勾選分店在指定期間內的
// 出貨量加回去(當作那段期間沒有出貨給他們)。兩個都不選就等於原本「匯出今天的庫存」的行為。
function openStockExportModal(){
  const _m = document.getElementById('stockExportModeSelect'); if(_m) _m.value = 'general';
  const asOfInput = document.getElementById('stockExportAsOfDateInput');
  asOfInput.value = todayISO();
  asOfInput.max = todayISO(); // 只能選今天或更早,選未來日期沒有意義,算不出「當時」的庫存
  document.getElementById('stockExportModalMsg').textContent = '';

  const section = document.getElementById('stockExportExcludeBranchesSection');
  const showExclude = hasFeature('stockExportExcludeBranches');
  section.style.display = showExclude ? 'block' : 'none';
  if(showExclude){
    document.getElementById('stockExportExcludeToggle').checked = false;
    document.getElementById('stockExportExcludeDetail').style.display = 'none';
    document.getElementById('stockExportExcludeFromInput').value = '';
    document.getElementById('stockExportExcludeToInput').value = '';
    const wrap = document.getElementById('stockExportBranchCheckboxWrap');
    const sortedParties = shippingParties.slice().sort((a,b) => (a.name||'').localeCompare(b.name||''));
    wrap.innerHTML = sortedParties.length === 0
      ? `<div style="font-size:12px;color:var(--ink-soft);">${t('noShippingPartiesForExport')}</div>`
      : sortedParties.map(p => `
        <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;">
          <input type="checkbox" class="stockExportBranchCheckbox" value="${escapeHtmlForPrint(p.name)}" />
          <span>${escapeHtmlForPrint(p.name)}</span>
        </label>
      `).join('');
  }
  document.getElementById('stockExportModalOverlay').style.display = 'flex';
}
function closeStockExportModal(){
  document.getElementById('stockExportModalOverlay').style.display = 'none';
}
function toggleStockExportExcludeSection(checked){
  document.getElementById('stockExportExcludeDetail').style.display = checked ? 'block' : 'none';
}

// 算出某商品在某一天「當天結束時」的庫存:從目前的庫存快取(productStockMap,即時值)開始,
// 把「那天之後」發生的每一筆進出貨都倒算回去(進貨/restock 退回去要減、出貨退回去要加),
// 剩下的就是那一天當時的庫存。asOfDate 是今天的話,不用算,直接沿用即時值即可。
function computeHistoricalStock(productId, asOfDate){
  if(!asOfDate || asOfDate >= todayISO()) return computeStock(productId);
  let laterDelta = 0;
  transactions.forEach(tx => {
    if(tx.productId === productId && tx.date > asOfDate) laterDelta += txStockDelta(tx);
  });
  return computeStock(productId) - laterDelta;
}
// 跟 computeTotalStock 一樣的邏輯(主商品庫存 + 各批量子商品換算後的庫存),
// 只是每一項都改用 computeHistoricalStock 算某一天當時的量,不是即時庫存。
function computeHistoricalTotalStock(productId, asOfDate){
  const p = products.find(x => x.id === productId);
  if(!p) return 0;
  const children = getChildProducts(productId);
  let total = computeHistoricalStock(productId, asOfDate);
  children.forEach(c => {
    const w = (c.childWeight !== null && c.childWeight !== undefined && !isNaN(c.childWeight)) ? c.childWeight : 1;
    total += computeHistoricalStock(c.id, asOfDate) * w;
  });
  return total;
}
// 算某商品要「加回」多少庫存:勾選的分店,在 fromDate~toDate 這段期間內,出貨給他們的總數量
// (只算 type==='out' 的紀錄,party 要完全對上勾選的分店名稱——party 存的是文字名稱,不是 id,
// 這裡直接比對名稱字串)。
function computeExcludeBranchAddBack(productId, partyNameSet, fromDate, toDate){
  let addBack = 0;
  transactions.forEach(tx => {
    if(tx.productId !== productId || tx.type !== 'out') return;
    if(!partyNameSet.has(tx.party)) return;
    if(fromDate && tx.date < fromDate) return;
    if(toDate && tx.date > toDate) return;
    addBack += tx.qty;
  });
  return addBack;
}

async function confirmStockExport(){
  const msgEl = document.getElementById('stockExportModalMsg');
  const asOfDate = document.getElementById('stockExportAsOfDateInput').value || todayISO();
  let excludeInfo = null;
  if(hasFeature('stockExportExcludeBranches') && document.getElementById('stockExportExcludeToggle').checked){
    const checkedBoxes = Array.from(document.querySelectorAll('.stockExportBranchCheckbox:checked'));
    const partyNames = checkedBoxes.map(cb => cb.value);
    const fromDate = document.getElementById('stockExportExcludeFromInput').value;
    const toDate = document.getElementById('stockExportExcludeToInput').value;
    if(partyNames.length > 0){
      if(!fromDate || !toDate){
        msgEl.className = 'msg error';
        msgEl.textContent = t('errStockExportNoExcludeDates');
        return;
      }
      excludeInfo = { partyNameSet: new Set(partyNames), partyNames, fromDate, toDate };
    }
  }
  closeStockExportModal();
  // 「以某天為準」或「加回分店出庫」要用到較早的交易紀錄,先補載入
  const needFrom = [asOfDate < todayISO() ? asOfDate : '', excludeInfo ? excludeInfo.fromDate : ''].filter(Boolean).sort()[0];
  if(needFrom) await ensureTransactionsLoadedFrom(needFrom);
  const _modeEl = document.getElementById('stockExportModeSelect');
  exportStockQuantitySheet({ asOfDate, excludeInfo, exportMode: _modeEl && _modeEl.value === 'accountant' ? 'accountant' : 'general' });
}

// 匯出庫存總覽的庫存數量:商品照分類順序排列,每個分類前面加一列分類標題,不同分類之間
// 再用一列空白隔開;分類欄本身可以用旁邊的checkbox選擇隱藏(隱藏後靠分類標題列辨識分類)。
// 排除隱藏商品,版面(欄寬、邊界、A4 直印且自動縮放到一頁寬)設計成適合印在 A4 紙上。
// opts.asOfDate:要匯出哪一天當時的庫存(預設今天,不傳的話就是原本「匯出即時庫存」的行為)。
// opts.excludeInfo:{partyNameSet, partyNames, fromDate, toDate} — 把這些分店在這段期間的
// 出貨量加回庫存數字裡,不傳就不調整。
function exportStockQuantitySheet(opts){
  opts = opts || {};
  const asOfDate = opts.asOfDate || todayISO();
  const excludeInfo = opts.excludeInfo || null;
  const accountant = opts.exportMode === 'accountant';
  // 會計匯出:勾了「會計匯出不顯示」的商品不列出;「整個家族都不顯示」模式連底下的批量商品一起隱藏,
  // 「僅顯示切換的批量商品數量」模式只隱藏主商品本身(批量商品照常顯示)。一般匯出完全不受影響。
  const accountantHiddenIds = new Set();
  if(accountant){
    products.forEach(p => {
      if(!p.hideFromCompletedOrderExport) return;
      accountantHiddenIds.add(p.id);
      if(!p.parentId && p.hideFromCompletedOrderExportMode === 'wholeFamily') getChildProducts(p.id).forEach(c => accountantHiddenIds.add(c.id));
    });
  }
  const isHistorical = asOfDate < todayISO();
  const getStock = (pid) => {
    let v = isHistorical ? computeHistoricalStock(pid, asOfDate) : computeStock(pid);
    if(excludeInfo) v += computeExcludeBranchAddBack(pid, excludeInfo.partyNameSet, excludeInfo.fromDate, excludeInfo.toDate);
    return v;
  };
  const getTotalStock = (pid) => {
    const p = products.find(x => x.id === pid);
    if(!p) return 0;
    const children = getChildProducts(pid);
    let total = getStock(pid);
    children.forEach(c => {
      const w = (c.childWeight !== null && c.childWeight !== undefined && !isNaN(c.childWeight)) ? c.childWeight : 1;
      total += getStock(c.id) * w;
    });
    return total;
  };

  const msg = document.getElementById('stockExportMsg');
  if(typeof XLSX === 'undefined'){ msg.className = 'msg error'; msg.textContent = 'Excel 套件載入失敗,請重新整理頁面再試一次'; return; }

  if(products.length === 0){
    msg.className = 'msg error';
    msg.textContent = '目前沒有可以匯出的商品';
    return;
  }

  const dateStr = todayISO();

  // 匯出「全部」商品(不是只匯出沒被隱藏的)——包含庫存總覽裡被全域隱藏的商品,只是隱藏的商品
  // 那一列用 Excel 隱藏列處理掉,資料還在,只是預設不顯示、也不會被印出來。排序改用跟庫存總覽/
  // 訂貨頁面共用的同一套邏輯(compareProductsBySortMode),跟著系統設置的「商品排序」走,
  // 不是寫死照商品名稱排。
  // 每個商品家族(主商品+底下所有批量子商品)第一列要用哪個商品的身份代表、顯示 Total Stock Qty,
  // 要跟庫存總覽畫面完全一致(getTotalStockBasisProduct):預設是主商品自己,但如果曾經在某個
  // 家族成員的編輯畫面勾選過「顯示於總庫存量」,代表列就換成那一個(可能是主商品,也可能是某個
  // 批量子商品),Total Stock Qty 也跟著換算成代表商品自己的單位;沒被選為代表的其他家族成員
  // (可能包含主商品自己)退到代表列底下當作子列,Total Stock Qty 欄位一律顯示「—」——
  // 這樣匯出的檔案才會跟頁面上看到的主/代表列階層、數字一致。
  const familyRows = products
    .filter(p => !p.parentId)
    .map(p => {
      const basis = getTotalStockBasisProduct(p);
      const weight = getBasisWeight(basis, p);
      const rawTotal = getTotalStock(p.id); // 家族總量,永遠先用「真正主商品」的單位算出來
      const totalStock = weight === 1 ? rawTotal : Math.round((rawTotal / weight) * 100) / 100;
      const subMembers = [];
      if(basis.id !== p.id) subMembers.push(p);
      getChildProducts(p.id).forEach(c => { if(c.id !== basis.id) subMembers.push(c); });
      return { cat: p.category || '未分類', basis, totalStock, subMembers };
    })
    .sort((a,b) => {
      const ao = categoryOrder.indexOf(a.cat);
      const bo = categoryOrder.indexOf(b.cat);
      const aoN = ao === -1 ? 999 : ao;
      const boN = bo === -1 ? 999 : bo;
      if(aoN !== boN) return aoN - boN;
      return compareProductsBySortMode(a.basis, b.basis);
    });

  let totalItemCount = 0;
  const rows = [];
  familyRows.forEach(r => {
    if(!accountantHiddenIds.has(r.basis.id)){
      rows.push({ p: r.basis, cat: r.cat, stock: getStock(r.basis.id), totalStock: r.totalStock, isChild: false });
      totalItemCount++;
    }
    const children = r.subMembers.filter(c => !accountantHiddenIds.has(c.id)).sort(compareProductsBySortMode);
    children.forEach(c => {
      rows.push({ p: c, cat: r.cat, stock: getStock(c.id), isChild: true });
      totalItemCount++;
    });
  });

  // 依分類分組,相鄰同分類的商品併成一組,方便逐組插入標題列跟間隔列
  const groups = [];
  rows.forEach(r => {
    const g = groups[groups.length - 1];
    if(!g || g.cat !== r.cat) groups.push({ cat: r.cat, items: [r] });
    else g.items.push(r);
  });

  const headerRow = ['SKU','Product Name','Stock Qty','Total Stock Qty','Unit'];
  const aoa = [];
  const hiddenRows = new Set(); // 0-based row indices into aoa that should be hidden in the final sheet
  aoa.push(['Date:', isHistorical ? `${asOfDate} (as of)` : dateStr]);
  if(excludeInfo){
    aoa.push(['Excludes stock-out to:', excludeInfo.partyNames.join(', '), `${excludeInfo.fromDate} ~ ${excludeInfo.toDate}`]);
  }
  aoa.push([]);
  groups.forEach((g, gi) => {
    const groupAllHidden = g.items.every(r => r.p.hidden);
    if(gi > 0){
      const sepRowIdx = aoa.length;
      aoa.push([]); // 分類之間的空白間隔列
      if(groupAllHidden) hiddenRows.add(sepRowIdx);
    }
    const catRowIdx = aoa.length;
    aoa.push([catLabelEN(g.cat)]); // 分類標題列(保留)
    if(groupAllHidden) hiddenRows.add(catRowIdx);
    const headerRowIdx = aoa.length;
    aoa.push(headerRow.slice());
    if(groupAllHidden) hiddenRows.add(headerRowIdx);
    g.items.forEach(r => {
      const name = r.isChild ? `⧉ ${r.p.name}` : r.p.name;
      const totalStockCell = r.isChild ? '—' : r.totalStock;
      const rowIdx = aoa.length;
      aoa.push([r.p.sku || '', name, r.stock, totalStockCell, r.p.unit]); // 不含分類欄
      if(r.p.hidden) hiddenRows.add(rowIdx);
    });
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!cols'] = [{wch:14},{wch:30},{wch:10},{wch:10},{wch:8}];
  ws['!pageSetup'] = { orientation: 'portrait', fitToWidth: 1, fitToHeight: 0, paperSize: 9 }; // paperSize 9 = A4
  ws['!margins'] = { left:0.5, right:0.5, top:0.6, bottom:0.6, header:0.3, footer:0.3 };
  if(hiddenRows.size > 0){
    const rowMeta = [];
    aoa.forEach((_, i) => { rowMeta[i] = hiddenRows.has(i) ? { hidden: true } : {}; });
    ws['!rows'] = rowMeta;
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Stock Quantity');

  const filename = `stock_quantity_${asOfDate}${excludeInfo ? '_excl' : ''}${accountant ? '_accountant' : ''}.xlsx`;
  XLSX.writeFile(wb, filename);

  msg.className = 'msg ok';
  msg.textContent = `✓ 已匯出 ${totalItemCount} 項商品的庫存數量(${isHistorical ? `以 ${asOfDate} 為準` : dateStr}${excludeInfo ? `,已扣除 ${excludeInfo.partyNames.join('、')} 在 ${excludeInfo.fromDate}~${excludeInfo.toDate} 的出庫紀錄` : ''}):${filename}`;
}


// ===== 切換紀錄(Convert History)=====
function formatTimeHHMM(iso){
  if(!iso) return '';
  const d = new Date(iso);
  if(isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function getConversionRecords(){
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - 30);
  const cutoffStr = [cutoff.getFullYear(), String(cutoff.getMonth()+1).padStart(2,'0'), String(cutoff.getDate()).padStart(2,'0')].join('-');
  const byId = {};
  transactions.forEach(tx => {
    if(!tx.conversion || !tx.conversionId) return;
    if(tx.date < cutoffStr) return;
    if(!byId[tx.conversionId]) byId[tx.conversionId] = {};
    byId[tx.conversionId][tx.type] = tx;
  });
  return Object.keys(byId)
    .map(id => byId[id])
    .filter(pair => pair.out && pair.in)
    .map(pair => {
      const fromP = products.find(x => x.id === pair.out.productId);
      const toP = products.find(x => x.id === pair.in.productId);
      // createdAt 這個欄位只存在記憶體裡,沒有存進資料庫,重新整理頁面後就會不見,導致同一天
      // 好幾筆切換記錄的排序退化成只看日期(當天全部同分同秒,排序就變成不穩定)。id 本身開頭
      // 就是建立當下的時間戳記(見 genId/idCreatedTime),不管有沒有重新整理過都在,拿來排序
      // 才會穩定、精確到毫秒,不會有這個問題。
      const idTime = idCreatedTime(pair.out.id) || idCreatedTime(pair.in.id);
      const createdAt = pair.out.createdAt || pair.in.createdAt || (idTime ? idTime.toISOString() : '');
      return {
        conversionId: pair.out.conversionId,
        date: pair.out.date,
        time: formatTimeHHMM(createdAt) || (idTime ? formatHHMM(idTime) : ''),
        sortKey: (idTime ? idTime.getTime() : 0) || (createdAt ? new Date(createdAt).getTime() : 0) || new Date(pair.out.date).getTime(),
        fromName: fromP ? fromP.name : t('deletedProductLabel'),
        fromQty: pair.out.qty,
        fromUnit: fromP ? fromP.unit : '',
        toName: toP ? toP.name : t('deletedProductLabel'),
        toQty: pair.in.qty,
        toUnit: toP ? toP.unit : ''
      };
    })
    .sort((a, b) => b.sortKey - a.sortKey);
}
function renderConvertHistoryTable(){
  const container = document.getElementById('convertHistoryTable');
  if(!container) return;
  const records = getConversionRecords();
  if(records.length === 0){
    container.innerHTML = `<div class="empty-note">${t('noConvertHistory')}</div>`;
    return;
  }
  container.innerHTML = `<table class="stock-table">
      <thead><tr>
        <th>${t('colDate')}</th>
        <th>${t('convertFromLabel')}</th>
        <th>${t('convertToLabel')}</th>
      </tr></thead>
      <tbody>
        ${records.map(r => `
          <tr>
            <td style="white-space:nowrap;">${r.date}${r.time ? ` ${r.time}` : ''}</td>
            <td>${r.fromName} −${r.fromQty} ${r.fromUnit}</td>
            <td>${r.toName} +${r.toQty} ${r.toUnit}</td>
          </tr>
        `).join('')}
      </tbody>
    </table>`;
}

// ===== 商品編輯視窗:「顯示於總庫存量」=====
// 決定「庫存總覽」清單裡代表這個商品家族(主商品+底下所有 multipack 商品)的是哪一個商品:
// 優先看有沒有在某個成員的編輯畫面勾選過「顯示於總庫存量」(parent.totalStockBasisId);
// 沒勾選過(或勾選的那個商品已經被刪除了)就預設用主商品自己代表。
function getTotalStockBasisProduct(parent){
  if(!parent || parent.parentId) return parent;
  if(parent.totalStockBasisId && parent.totalStockBasisId !== parent.id){
    const chosen = getChildProducts(parent.id).find(c => c.id === parent.totalStockBasisId);
    if(chosen) return chosen;
  }
  return parent;
}

// 代表商品是主商品自己的話,權重是 1(不用換算);是某個 multipack 子商品的話,權重就是它的加權數。
function getBasisWeight(basisProduct, parent){
  if(!basisProduct || !parent || basisProduct.id === parent.id) return 1;
  const w = basisProduct.childWeight;
  return (w !== null && w !== undefined && !isNaN(w) && w > 0) ? w : 1;
}

// 決定「訂貨時自動轉換 multipack」要用哪一個 multipack 商品:優先用「顯示於總庫存量」勾選的那個
// (如果剛好勾的就是某個 multipack 子商品);沒勾選的話,主商品剛好只有一種 multipack 商品就直接用
// 那一個;有兩種以上又沒勾選,回傳 null(不自動轉換,避免系統自己亂猜要用哪一個加權數)。
function getBasisMultipackChild(p){
  if(!p || p.parentId) return null;
  const children = getChildProducts(p.id).filter(c =>
    c.childWeight !== null && c.childWeight !== undefined && !isNaN(c.childWeight) && c.childWeight > 0
  );
  if(children.length === 0) return null;
  if(p.totalStockBasisId){
    const chosen = children.find(c => c.id === p.totalStockBasisId);
    if(chosen) return chosen;
  }
  if(children.length === 1) return children[0];
  return null;
}

// 把一個數字格式化成 multipack 單位顯示用的字串:最多兩位小數,去掉多餘的尾端 0
// (例如 2.50 顯示成 2.5,3.00 顯示成 3)。
function formatMultipackQty(n){
  if(!isFinite(n)) return '—';
  const rounded = Math.round(n * 100) / 100;
  return String(rounded);
}

// 設定/取消「顯示於總覽量」:productId 可以是主商品自己的 id,也可以是它某個 multipack 子商品的 id。
// 整個商品家族(主商品+全部 multipack 子商品)共用同一個欄位(記在主商品身上),所以勾選其中一個,
// 其他成員原本的勾選會自動被取消 —— 不用另外寫同步邏輯,天生就只會有一個生效。
let showInTotalPickerCheckboxEl = null; // 「顯示於庫存總覽」選擇視窗開著的時候,記住是哪一個 checkbox 觸發的,取消選擇時要復原勾選狀態

// 商品編輯視窗裡「顯示於庫存總覽」勾選框被使用者手動切換時呼叫——切換當下就要驗證/處理,不是
// 等按下「儲存」才發現,因為取消勾選可能需要跳出視窗讓使用者選接手的商品。
function handleShowInTotalToggle(checkboxEl, productId){
  const p = products.find(x => x.id === productId);
  if(!p) return;
  if(checkboxEl.checked){
    // 勾選:隱藏商品不能被設成代表(checkbox 本來就是 disabled,這裡多一層防呆)。
    if(p.hidden){ checkboxEl.checked = false; showInfoModal(t('errHiddenCannotShowInTotal')); return; }
    pendingTotalStockBasisChoice = null;
    return;
  }
  // 取消勾選:找同一個商品家族(主商品+底下所有批量商品)裡,除了自己以外的其他成員,
  // 優先考慮還沒被隱藏的那些,決定接下來要換誰當「顯示於庫存總覽」的代表。
  const familyParent = p.parentId ? products.find(x => x.id === p.parentId) : p;
  if(!familyParent) return;
  const members = [familyParent, ...getChildProducts(familyParent.id)].filter(m => m.id !== p.id);
  const visibleCandidates = members.filter(m => !m.hidden);

  if(visibleCandidates.length === 0){
    // 沒有其他非隱藏的相關商品可以接手,不能取消——維持勾選狀態,說明原因。
    checkboxEl.checked = true;
    showInfoModal(t('errCannotUnsetShowInTotalAllHidden'));
    return;
  }
  if(visibleCandidates.length === 1){
    pendingTotalStockBasisChoice = visibleCandidates[0].id;
    return;
  }
  // 兩個以上候選,跳出視窗讓使用者自己選。選擇視窗開著期間先讓 checkbox 維持未勾選的畫面狀態,
  // 如果使用者按「取消」不選,cancelShowInTotalPicker() 會把 checkbox 復原成勾選。
  openShowInTotalPickerModal(checkboxEl, visibleCandidates);
}

// 商品視窗勾「非庫存商品」→ 批次追蹤取消勾選並鎖住;取消勾選則解鎖(不自動恢復批次追蹤)
function onProdNonStockToggle(el){
  const trk = document.getElementById('editProdBatchTrack');
  if(!trk) return;
  if(el.checked){ trk.checked = false; trk.disabled = true; }
  else { trk.disabled = false; }
}

// 商品視窗勾「不入公司帳」→ 「會計匯出不顯示」跟著勾選並鎖住,模式固定「整個家族都不顯示」;取消勾選則解鎖(不自動取消會計不匯出)
function onProdNoAcctToggle(el){
  // 不入公司帳的商品不會有 GST:勾起來時 GST 欄位鎖定(取消勾選),取消不入公司帳再恢復原本的設定
  const gst = document.getElementById('editProdGst');
  if(gst){
    if(el.checked){ gst.dataset.prev = gst.value; gst.value = 'n'; gst.disabled = true; }
    else { gst.disabled = false; gst.value = gst.dataset.prev || ''; }
  }
  const hide = document.getElementById('editProdHideFromExport');
  const mode = document.getElementById('editProdHideFromExportMode');
  const wrap = document.getElementById('hideFromExportModeWrap');
  const hint = document.getElementById('hideFromExportNoAcctHint');
  if(el.checked){
    if(hide){ hide.checked = true; hide.disabled = true; }
    if(mode){ mode.value = 'wholeFamily'; mode.disabled = true; toggleHideFromExportHintVisibility(mode); }
    if(wrap) wrap.style.display = 'block';
    if(hint) hint.style.display = 'block';
  } else {
    if(hide) hide.disabled = false;
    if(mode) mode.disabled = false;
    if(hint) hint.style.display = 'none';
  }
}
// 商品是否不入公司帳:自己勾選,或主商品勾選(批量商品跟著主商品)
function isOffBooksProduct(p){
  if(!p) return false;
  if(p.noAccounting === true) return true;
  if(p.parentId){ const par = products.find(x => x.id === p.parentId); return !!(par && par.noAccounting === true); }
  return false;
}
function toggleHideFromExportModeVisibility(checkboxEl){
  const wrap = document.getElementById('hideFromExportModeWrap');
  if(wrap) wrap.style.display = checkboxEl.checked ? 'block' : 'none';
}
function toggleHideFromExportHintVisibility(selectEl){
  const hint = document.getElementById('hideFromExportHint');
  if(hint) hint.style.display = selectEl.value === 'switchOnly' ? 'block' : 'none';
}

function openShowInTotalPickerModal(checkboxEl, candidates){
  showInTotalPickerCheckboxEl = checkboxEl;
  const body = document.getElementById('showInTotalPickerBody');
  body.innerHTML = `
    <p style="font-size:12.5px;color:var(--ink-soft);margin:0 0 12px;">${t('showInTotalPickerDesc')}</p>
    ${candidates.map(c => `
      <button class="btn ghost" style="width:100%;text-align:left;margin-bottom:8px;" onclick="chooseShowInTotalCandidate('${c.id}')">${c.name.replace(/"/g,'&quot;')}${c.sku ? ` (${c.sku})` : ''}</button>
    `).join('')}
  `;
  document.getElementById('showInTotalPickerOverlay').style.display = 'flex';
}

function chooseShowInTotalCandidate(candidateId){
  pendingTotalStockBasisChoice = candidateId;
  showInTotalPickerCheckboxEl = null;
  document.getElementById('showInTotalPickerOverlay').style.display = 'none';
}

function cancelShowInTotalPicker(){
  if(showInTotalPickerCheckboxEl) showInTotalPickerCheckboxEl.checked = true;
  showInTotalPickerCheckboxEl = null;
  pendingTotalStockBasisChoice = null;
  document.getElementById('showInTotalPickerOverlay').style.display = 'none';
}

// 儲存商品編輯視窗時真正套用「顯示於庫存總覽」的選擇。checked=true 就直接把這個商品設成代表;
// checked=false 且這個商品原本就是代表(不管是明確設定的,還是沒設定時預設用主商品自己代表),
// 就改用 handleShowInTotalToggle() 當下已經自動算好、或使用者在選擇視窗裡選好的接手商品
// (pendingTotalStockBasisChoice),而不是直接歸零——如果因為某種原因(例如使用者跳過切換直接
// 按存檔)沒有算出接手商品,就維持原狀不變更,不會讓庫存總覽突然沒有代表商品可顯示。
function applyTotalStockBasisChoice(product, checked){
  if(!product) return;
  const parent = product.parentId ? products.find(x => x.id === product.parentId) : product;
  if(!parent) return;
  if(checked){
    if(product.hidden) return;
    parent.totalStockBasisId = product.id;
    pendingTotalStockBasisChoice = null;
    return;
  }
  const isCurrentlyBasis = parent.totalStockBasisId ? (parent.totalStockBasisId === product.id) : (parent.id === product.id);
  if(isCurrentlyBasis && pendingTotalStockBasisChoice){
    parent.totalStockBasisId = pendingTotalStockBasisChoice;
  }
  pendingTotalStockBasisChoice = null;
}
