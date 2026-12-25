/**
 * 台北羽球冬令營 2027 — Google Apps Script 後端
 * （與足球營完全分開：請用新的 Google Sheet + 新的 Apps Script 部署）
 *
 * 部署步驟：
 * 1. Google Sheet 第一列欄位標題（共 29 欄，與下方 appendRow 順序一致）：
 *    報名時間 | 梯次 | 時段 | 學員姓名 | 性別 | 年齡 | 年級 | 收信信箱 | 緊急聯絡人 | 緊急聯絡人電話 | 繳款人姓名 | 繳款人電話 | 繳款人信箱 | 優惠身份 | 推薦人 | 午餐 | 飲食禁忌 | 狀態 | 團報成員 | 衣服尺寸 | 備註 | 照片同意 | 健康狀況 | 健康說明 | 緊急醫療授權 | 法定代理人聲明 | 繳費通知 | 行前通知 | 系統訊息
 *
 *    ⚠️ 2026-11-16 新增兩欄，若 Sheet 已有報名資料，請用「插入 1 欄」而不是改標題：
 *       ・第 17 欄「飲食禁忌」插在「午餐」與「狀態」之間
 *       ・第 28 欄「行前通知」插在「繳費通知」與「系統訊息」之間
 *
 *    ⚠️ 2026-12-23 Ryan 手動加了第 30 欄「已收款（Ryan 勾）」（打勾框）與第 31 欄
 *       「應收金額（含午餐）」（AE1 一條整欄公式）。兩欄都不由 appendRow 寫入，
 *       但 autoConfirmPaid() 靠第 30 欄的勾決定要不要寄繳費確認信。
 *
 *    ⚠️ 2026-08-17 新增第 15 欄「推薦人」。若 Sheet 已有報名資料，
 *       請用「插入 1 欄」而不是直接改標題，否則第 15 欄之後的既有資料會全部錯位。
 * 2. Sheet 上方選 擴充功能 → Apps Script，貼上本檔案全部內容
 * 3. 修改下方 CONFIG 的 SHEET_ID（網址中 /d/ 和 /edit 之間那串）
 * 4. 部署 → 新增部署作業 → 類型選「網頁應用程式」
 *    - 執行身分：我
 *    - 誰可以存取：所有人
 * 5. 複製 Web App URL，貼到 signup.html 的 GAS_URL
 *
 * 狀態欄位邏輯（2026-11-28 起：每時段上限 50，第 51 人起候補）：
 * - Ryan 2026-11-28 決定，取代 11/23 的「不設上限、一律正取」。
 *   上午時段（整天班＋早上班）與下午時段（整天班＋下午班）各上限 CONFIG.CAPACITY＝50，
 *   超過就把狀態寫「候補」，並在信裡建議改報還有名額的那個時段。
 * - CONFIG.WAITLIST_ENABLED = true 就是這件事的開關（要回到一律正取改回 false）。
 * - ⚠️ 2026-12-08 Ryan 改：對家長一律用「**候補**」，不要再寫「備取」
 * （備取聽起來像備用）。Sheet 的狀態值本來就是「候補」，兩邊現在一致（舊資料、
 *   sendPaymentNotice() 只挑「正取」、sendPromotionNotice() 都靠這個值，不要改）。
 *
 * 佔用數還是照時段算（整天班同時佔早上與下午）：
 *   早上佔用 = 早上班 + 整天班；下午佔用 = 下午班 + 整天班。
 *   這個數字用在通知信與 checkSetup()，讓自己知道哪個時段擠、該加幾位教練幾面場地。
 */
const CONFIG = {
  SHEET_ID: 'YOUR_SHEET_ID_HERE',       // TODO: 換成實際 Sheet ID（只在 Apps Script 填，不要 commit）
  SHEET_NAME: '報名名單',                 // 分頁名稱
  // 每個時段的正取上限（2026-11-28 起恢復為報名上限）。
  // 上午佔用＝整天班＋早上班；下午佔用＝整天班＋下午班；兩邊各自判定。
  CAPACITY: 50,
  // 候補制開關。true＝超過 CAPACITY 就列候補（Ryan 2026-11-28 決定）。
  // 2026-11-23～11-28 之間是 false（一律正取），改回 false 就回到那個行為。
  WAITLIST_ENABLED: true,
  CAMP_NAME: '台北羽球冬令營 2027',
  CAMP_DATE: '2027/1/25（一）– 1/28（四）',
  REPLY_EMAIL: 'stayyoung985@gmail.com',
  // 早鳥截止（含當日）。此日期前完成報名者，不限身份適用優惠價
  EARLY_BIRD_DEADLINE: '2026-11-29T23:59:59+08:00',
  // 定價（2026-08-17 起）。兩道折扣互相獨立、可以疊加：
  //   ① 優惠身份：早鳥 / 團報 / 台大教職員（三擇一，彼此不疊加）→ 轉帳時直接折抵
  //   ② 推薦人：報名表填了推薦人姓名 → 開課首日現場以現金退還，不先折抵
  //   整天 6800 → 6300（身份）→ 5800（再退推薦 500）
  //   半天 3400 → 3150（身份）→ 2900（再退推薦 250）
  PRICE: { FULL: 6800, HALF: 3400, STEP_FULL: 500, STEP_HALF: 250 },
  // 個資保留期限。報名表上寫「活動結束後六個月內刪除」，這個值就是那個承諾的到期日
  //（營期 1/28 結束 + 6 個月）。purgeOldData() 會拿它當刪除基準。
  DATA_PURGE_AFTER: '2027-07-28T00:00:00+08:00',
  // 全域流量上限：每分鐘最多幾筆報名。正常招生不可能超過，超過幾乎必然是腳本灌資料。
  MAX_SUBMITS_PER_MINUTE: 12,
  // 家長 LINE 社群邀請連結。⚠️ 真值只填在 Apps Script，不要 commit 進 public repo
  //    （這是可公開加入的邀請網址，落在公開 repo 等於任何人都能加進家長群）。
  //    維持佔位字串時，確認信會自動略過整段 LINE 說明，不會寄出壞掉的連結。
  LINE_GROUP_URL: 'YOUR_LINE_GROUP_URL_HERE',
  // ⚠️ 收款資訊：真值只填在 Apps Script，不要 commit 進 public repo
  //    （Ryan 2026-12-21 決定）。帳號本身不是鑰匙、本來也要給家長，
  //    但公開在 repo 裡可被搜到，等於幫別人做「假收款帳號」文宣省事。
  //    真值見 _Apps Script 貼上用/badminton-camp_gas-backend_已填值.js。
  //    只要任何一項還是「（測試）」開頭，sendPaymentNotice() 會拒絕寄給家長，只寄預覽給自己。
  PAYMENT: {
    BANK: '（測試）銀行尚未設定',
    ACCOUNT_NAME: '（測試）戶名尚未設定',
    ACCOUNT_NO: '（測試）帳號尚未設定',
    DEADLINE_DAYS: 5
  }
};
// 欄位索引（0-based，對應 Sheet 欄位順序）
const COL = {
  TIME: 0, SESSION: 1, SLOT: 2, STUDENT: 3, GENDER: 4, AGE: 5, GRADE: 6,
  EMAIL: 7, EMG_NAME: 8, EMG_PHONE: 9,
  PAYER_NAME: 10, PAYER_PHONE: 11, PAYER_EMAIL: 12,
  DISCOUNT: 13, REFERRER: 14, LUNCH: 15, DIET: 16, STATUS: 17, GROUP: 18, SHIRT: 19,
  NOTES: 20, PHOTO: 21,
  HEALTH: 22, HEALTH_DETAIL: 23, MEDICAL: 24, GUARDIAN: 25
};
const NOTICE_COL  = 27;   // 繳費通知（1-based）
const PRECAMP_COL = 28;   // 行前通知（1-based）

// ══════════════════════════════════════════
// 場地確認防呆（2026-11-16 新增）
//
// ✅ 2026-12-23 15:34 台大已正式核准（租借系統訂單 OE20261221042488）→ 旗標已改 true。
// 原本的用途：場地正式確認前，報名頁與確認信向家長承諾「預登記、不收取任何費用」，
// 所以繳費通知不能提早寄出；這道關卡擋的是「手滑提早執行 sendPaymentNotice()」。
// 旗標仍然保留：false 時所有對外說法會自動切回「待確認」版本（確認信、遞補信、繳費通知閘門）。
// VENUE_DEADLINE 只在 false 時才會出現在錯誤訊息裡，留著不影響現在的行為。
// ══════════════════════════════════════════
const VENUE_CONFIRMED  = true;                               // ← 場地確認後改 true
const VENUE_DEADLINE   = new Date('2026-12-25T23:59:59+08:00');  // 校方正式確認日
const SYSMSG_COL  = 29;   // 系統訊息（1-based）

// 第 30、31 欄是 Ryan 2026-12-23 手動加的人工欄位，不由 appendRow 寫入：
//   AD 已收款（Ryan 勾）    打勾框。打勾 ＝ 確認入帳，autoConfirmPaid() 只信這個勾。
//   AE 應收金額（含午餐）   AE1 一條整欄公式，只輸出到有姓名的列 —— 不要寫入、不要整欄預填。
// ⚠️ 2026-12-23 曾把 AD2:AD996 整欄預填 FALSE，appendRow 因此以為資料到第 996 列，
//    當晚兩筆新報名被寫到第 997、998 列。打勾框只在 doPost 寫完的那一列建。
const PAID_COL    = 30;   // 已收款（Ryan 勾）（1-based）
const AMOUNT_COL  = 31;   // 應收金額（含午餐）（1-based，公式欄，程式不寫）

// 標題列應有的 27 欄，順序即寫入順序。checkSetup() 會拿它逐欄比對。
const EXPECTED_HEADERS = [
  '報名時間','梯次','時段','學員姓名','性別','年齡','年級','收信信箱','緊急聯絡人','緊急聯絡人電話',
  '繳款人姓名','繳款人電話','繳款人信箱','優惠身份','推薦人','午餐','飲食禁忌','狀態','團報成員','衣服尺寸',
  '備註','照片同意','健康狀況','健康說明','緊急醫療授權','法定代理人聲明','繳費通知','行前通知','系統訊息'
];

// 第 30、31 欄：人工加的，不在 appendRow 的寫入範圍，所以跟 EXPECTED_HEADERS 分開放。
// checkSetup() 會檢查它們在不在、標題對不對；autoConfirmPaid() 也靠標題確認自己讀對欄。
const MANUAL_HEADERS = ['已收款（Ryan 勾）', '應收金額（含午餐）'];

// ⚠️ 以下字串必須與 signup.html 的 <input name="slot"> option value 逐字一致，
//    改前端選項時要同步改這裡，否則合法報名會被擋。
const SLOT_AM   = '早上班（09:00–12:00）';
const SLOT_PM   = '下午班（14:00–17:00）';
const SLOT_FULL = '整天班（09:00–17:00）';
const VALID_SLOTS = [SLOT_AM, SLOT_FULL, SLOT_PM];

/**
 * 計算各時段目前的「正取」佔用數，以及各時段的候補隊長度。
 *
 * 整天班的人同時佔用早上與下午，所以：
 *   早上佔用 = 早上班人數 + 整天班人數
 *   下午佔用 = 下午班人數 + 整天班人數
 *
 * 回傳的 am / pm / full 是「各時段各自報了幾個人」（只算正取），
 * amOcc / pmOcc 才是拿來判斷額滿的佔用數；
 * amWait / pmWait 是候補隊長度（狀態「候補」者，整天班同樣兩隊都算），
 * 用來算家長信與通知信裡的「候補第 N 位」。
 * 「已取消通知」等其他狀態兩邊都不算，等於把名額讓出來。
 */
function countSlots_(rows) {
  let am = 0, pm = 0, full = 0;
  let amW = 0, pmW = 0, fullW = 0;
  for (let i = 1; i < rows.length; i++) {
    const status = String(rows[i][COL.STATUS]).trim();
    const slot = String(rows[i][COL.SLOT]).trim();
    if (status === '正取') {
      if (slot === SLOT_AM) am++;
      else if (slot === SLOT_PM) pm++;
      else if (slot === SLOT_FULL) full++;
    } else if (status === '候補') {
      if (slot === SLOT_AM) amW++;
      else if (slot === SLOT_PM) pmW++;
      else if (slot === SLOT_FULL) fullW++;
    }
  }
  return { am: am, pm: pm, full: full,
           amOcc: am + full, pmOcc: pm + full,
           amWait: amW + fullW, pmWait: pmW + fullW };
}

/** 報這個時段會不會變成候補。WAITLIST_ENABLED=false 時永遠 false（一律正取） */
function isWaitlisted_(slot, c) {
  if (!CONFIG.WAITLIST_ENABLED) return false;
  if (slot === SLOT_AM)   return c.amOcc >= CONFIG.CAPACITY;
  if (slot === SLOT_PM)   return c.pmOcc >= CONFIG.CAPACITY;
  // 整天班要兩邊都有位子才排得進去
  return c.amOcc >= CONFIG.CAPACITY || c.pmOcc >= CONFIG.CAPACITY;
}

/** 這筆報名在該時段是第幾位（通知信用，讓自己一眼看出擠不擠） */
function seqInSlot_(slot, c) {
  if (slot === SLOT_AM)   return c.amOcc + 1;
  if (slot === SLOT_PM)   return c.pmOcc + 1;
  return Math.max(c.amOcc, c.pmOcc) + 1;
}


/**
 * 把剛寫入那一列的電話欄改成純文字並重寫一次。
 *
 * appendRow 走的是「使用者輸入」那套解析：'0912345678' 會被當成數字存成
 * 912345678，開頭的 0 就不見了 —— 之後照 Sheet 打電話會少一碼，
 * 保險名冊也會抄到錯號碼。所以寫完立刻把這幾格設成純文字格式再寫回去。
 * 2026-11-18 由 11/18 那筆真實報名（934020456）發現。
 */
function writePhonesAsText_(sheet, row, clean) {
  [
    [COL.EMG_PHONE + 1, clean.emgPhone],
    [COL.PAYER_PHONE + 1, clean.payerPhone]
  ].forEach(function (c) {
    sheet.getRange(row, c[0]).setNumberFormat('@').setValue(String(c[1]));
  });
}

/**
 * 取得報名分頁。找不到時丟出「講得出原因」的錯誤，
 * 而不是讓後續程式碰到 null 之後噴 Cannot read properties of null。
 */
function getSheet_() {
  const ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
  const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    const names = ss.getSheets().map(s => '「' + s.getName() + '」').join('、');
    throw new Error('找不到分頁「' + CONFIG.SHEET_NAME + '」。這個試算表現有的分頁是：' + names +
                    '。請把報名分頁改名為「' + CONFIG.SHEET_NAME + '」（前後不能有空白），' +
                    '或改掉 CONFIG.SHEET_NAME。');
  }
  return sheet;
}

/**
 * 設定自我檢查。部署完、改完 Sheet 之後手動執行這個，
 * 比送一筆測試報名安全（不會寫資料、不會寄信）。
 */
function checkSetup() {
  const out = [];
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
    out.push('✅ SHEET_ID 可開啟：' + ss.getName());
    const sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
    if (!sheet) {
      out.push('❌ 找不到分頁「' + CONFIG.SHEET_NAME + '」');
      out.push('   現有分頁：' + ss.getSheets().map(s => s.getName()).join('、'));
    } else {
      out.push('✅ 分頁「' + CONFIG.SHEET_NAME + '」存在');
      const lastCol = sheet.getLastColumn();
      const headers = lastCol ? sheet.getRange(1, 1, 1, lastCol).getValues()[0] : [];
      out.push((headers.length >= EXPECTED_HEADERS.length ? '✅' : '❌') +
               ' 標題列欄數 ' + headers.length + '（程式寫入 ' + EXPECTED_HEADERS.length +
               ' 欄，第 ' + PAID_COL + '、' + AMOUNT_COL + ' 欄是人工欄位）');
      EXPECTED_HEADERS.concat(MANUAL_HEADERS).forEach(function (h, i) {
        const actual = String(headers[i] == null ? '' : headers[i]).trim();
        if (actual === h) return;
        if (i >= EXPECTED_HEADERS.length && actual === '') {
          out.push('   ⚠️ 第 ' + (i + 1) + ' 欄「' + h + '」還沒加' +
                   (i + 1 === PAID_COL ? ' → Sheet 打勾不會觸發確認信' : ''));
        } else {
          out.push('   ⚠️ 第 ' + (i + 1) + ' 欄應為「' + h + '」，實際是「' + (actual || '(空白)') + '」');
        }
      });
      const n = Math.max(0, sheet.getLastRow() - 1);
      out.push('   目前資料筆數：' + n);
      if (n > 0) {
        const c = countSlots_(sheet.getDataRange().getValues());
        out.push('   正取佔用｜早上 ' + c.amOcc + '　下午 ' + c.pmOcc +
                 '　（早上班 ' + c.am + '、下午班 ' + c.pm + '、整天班 ' + c.full + '）');
        out.push('   ' + (CONFIG.WAITLIST_ENABLED
          ? '候補制：開（每時段上限 ' + CONFIG.CAPACITY + '）'
          : '候補制：關，一律正取（人力／場地參考：每時段每 10 人需 1 位教練、1 面場地）'));
      }
    }
  } catch (e) {
    out.push('❌ ' + e.message);
  }
  out.push(paymentIsPlaceholder() ? '⚠️ 收款資訊仍是測試值，繳費通知會被擋下'
                                  : '✅ 收款資訊已設定，繳費通知可正常寄出');
  try {
    const aliases = GmailApp.getAliases();
    out.push(aliases.indexOf(CONFIG.REPLY_EMAIL) >= 0
      ? '✅ 寄件別名 ' + CONFIG.REPLY_EMAIL + ' 已設定，家長信會以這個身分寄出'
      : '❌ 寄件別名 ' + CONFIG.REPLY_EMAIL + ' 不存在（目前：' + (aliases.join('、') || '無') +
        '）→ 所有家長信都會被擋下不寄');
  } catch (e) {
    out.push('❌ 讀不到寄件別名（Gmail 權限可能還沒授權）：' + e.message);
  }
  try {
    const trig = ScriptApp.getProjectTriggers().filter(function (t) {
      return t.getHandlerFunction() === 'autoConfirmPaid';
    }).length;
    out.push(trig === 1
      ? '✅ 收款確認信自動寄送已啟用（每小時檢查一次 AD 欄的勾）'
      : trig === 0
        ? '❌ autoConfirmPaid 觸發器不存在 → Sheet 打勾不會自動寄信，請執行 installAutoConfirmTrigger()'
        : '⚠️ autoConfirmPaid 觸發器有 ' + trig + ' 個（應該只有 1 個）→ 重跑 installAutoConfirmTrigger() 清乾淨');
  } catch (e) {
    out.push('❌ 讀不到觸發器清單（權限可能還沒授權）：' + e.message);
  }
  try {
    const tplSheet = SpreadsheetApp.openById(CONFIG.SHEET_ID).getSheetByName(TEMPLATE_SHEET_NAME);
    const n = ScriptApp.getProjectTriggers().filter(function (t) {
      return t.getHandlerFunction() === 'sendApprovedTemplates';
    }).length;
    out.push((tplSheet && n === 1 ? '✅' : '❌') + ' 模板回信：分頁「' + TEMPLATE_SHEET_NAME + '」' +
             (tplSheet ? '存在' : '不存在') + '、sendApprovedTemplates 觸發器 ' + n + ' 個' +
             (tplSheet && n === 1 ? '（每 15 分鐘）' : '（應為 1 個）→ 請執行 installTemplateTrigger()'));
  } catch (e) {
    out.push('❌ 讀不到模板回信的設定：' + e.message);
  }
  out.push(VENUE_CONFIRMED ? '✅ 場地已正式確認（VENUE_CONFIRMED=true），繳費通知可寄送'
                           : '⏸ 場地尚待校方正式確認（VENUE_CONFIRMED=false），繳費通知會被擋下 — 這是刻意的');
  const msg = out.join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * 確認信裡的 LINE 家長社群段落。
 * LINE_GROUP_URL 還是佔位字串時回傳空字串，整段不會出現在信裡，
 * 避免家長收到「請點選以下連結：YOUR_LINE_GROUP_URL_HERE」。
 */
function lineSection() {
  const url = String(CONFIG.LINE_GROUP_URL || '').trim();
  if (!url || url.indexOf('http') !== 0) return '';
  return '\n\n── 加入家長社群 ──\n' +
         '請加入本營隊的 LINE 家長社群，開班通知、繳費提醒與每日花絮都會在這裡發布：\n' +
         url + '\n' +
         '※ 此連結僅提供給已報名的家長，請勿轉發給無關人士。' + '\n';
}

/**
 * 寄件統一入口（Ryan 2026-12-21 定）：所有對外信件一律以 stayyoung985 的身分寄出。
 * 參數沿用 MailApp.sendEmail 的物件寫法（to / subject / body / name / bcc …），
 * 內部改用 GmailApp.sendEmail —— 只有 GmailApp 支援 from（寄件別名）。
 * 別名不存在就 throw、整封不寄：寧可寄不出去，也不要用 ryanch1109 的身分寄給家長。
 */
let ALIAS_OK_ = false;
function assertSenderAlias_() {
  if (ALIAS_OK_) return;
  const from = CONFIG.REPLY_EMAIL;
  const aliases = GmailApp.getAliases();
  if (aliases.indexOf(from) < 0) {
    throw new Error('寄件別名「' + from + '」不在這個帳號的別名清單裡（目前：' +
      (aliases.join('、') || '無') + '）。為避免用錯身分寄信給家長，已中止寄送、沒有寄出任何信。\n' +
      'Gmail 設定 → 帳戶 → 以另一個地址寄信，新增並驗證 ' + from + ' 之後再執行。');
  }
  ALIAS_OK_ = true;
}

function sendMail_(opts) {
  assertSenderAlias_();
  const o = {};
  Object.keys(opts).forEach(function (k) {
    if (k !== 'to' && k !== 'subject' && k !== 'body') o[k] = opts[k];
  });
  o.from    = CONFIG.REPLY_EMAIL;
  o.replyTo = CONFIG.REPLY_EMAIL;
  GmailApp.sendEmail(opts.to, opts.subject, opts.body, o);
}

/**
 * 新報名通知（寄給 Stay Young 自己，不是家長）。
 * 主旨開頭固定帶【羽球】，兩個營隊的通知在收件匣裡不會混淆。
 * 這封信寄失敗絕不能影響報名結果，呼叫端一律包在 try/catch 內。
 */
function notifyOwner_(data, clean, status, seq, counts) {
  const subject = '【羽球】新報名　' + status + ' 第 ' + seq + ' 位　' +
                  safeText(clean.studentName, 20);
  const sheetUrl = 'https://docs.google.com/spreadsheets/d/' + CONFIG.SHEET_ID + '/edit';
  const ref = String(clean.referrer || '—');
  const dash = function (v) { var s = safeText(v, 40); return s ? s : '—'; };
  // 兩個營隊刻意共用同一組欄位與順序，收件匣裡兩封信長得一模一樣；
  // 該營隊沒有的欄位一律填「—」，不要整行省略，否則行數會對不齊。
  const body =
    CONFIG.CAMP_NAME + '\n' +
    '─────────────────\n' +
    '狀態：' + status + '（' + (status === '候補' ? '候補順位第 ' : '該時段第 ') +
      seq + ' 位｜早上 ' + counts.amOcc +
      '、下午 ' + counts.pmOcc + (CONFIG.WAITLIST_ENABLED
        ? '，每時段上限 ' + CONFIG.CAPACITY : '，不設上限') + '）\n' +
    '梯次：' + dash(data.session) + '\n' +
    '時段：' + dash(data.slot) + '\n' +
    '─────────────────\n' +
    '學員：' + safeText(clean.studentName, 20) +
      '（' + dash(clean.gender) + '，' + dash(clean.age) + ' 歲）\n' +
    '年級：' + dash(clean.grade) + '\n' +
    '衣服尺寸：' + dash(clean.shirtSize) + '\n' +
    '健康狀況：' + dash(clean.health) +
      (String(clean.health).trim() === '有特殊狀況'
        ? '　⚠️ ' + safeText(clean.healthDetail, 200) : '') + '\n' +
    '─────────────────\n' +
    '收信信箱：' + safeText(clean.email, 254) + '\n' +
    '緊急聯絡人：' + dash(clean.emgName) + '（' + dash(clean.emgPhone) + '）\n' +
    '繳款人：' + dash(clean.payerName) + '（' + dash(clean.payerPhone) + '）\n' +
    '─────────────────\n' +
    '優惠身份：' + dash(clean.discount) + '\n' +
    '推薦人：' + safeText(ref, 20) + (ref !== '—' ? '　← 需人工核對是否也已報名' : '') + '\n' +
    '午餐：' + dash(clean.lunch) + '\n' +
    '飲食禁忌：' + dash(clean.diet) +
      (String(clean.diet).indexOf('有') === 0 ? '　⚠️ 代訂午餐要避開' : '') + '\n' +
    '團報成員：' + dash(clean.groupMembers) + '\n' +
    '備註：' + dash(clean.notes) + '\n' +
    '─────────────────\n' +
    '報名名單：' + sheetUrl;
  MailApp.sendEmail({
    to: CONFIG.REPLY_EMAIL,
    subject: subject,
    body: body,
    name: 'Stay Young 報名系統'
  });
}

/** 給 Sheet 儲存格用：前置單引號讓 Sheets 視為純文字，防公式注入 */
function safeCell(v, maxLen) {
  var s = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return s;
}
/** 給 email 內文用：拿掉換行與控制字元，限長，防信件標頭注入 */
function safeText(v, maxLen) {
  var s = String(v == null ? '' : v).replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ').trim();
  return (maxLen && s.length > maxLen) ? s.slice(0, maxLen) : s;
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return jsonResponse({ status: 'error', message: '系統忙碌中，請稍後再送出一次' });
  }
  const t0 = Date.now();
  try {
    const data = JSON.parse(e.postData.contents);
    // ── 防濫用 1：honeypot（欄名須與 signup.html 的 .hp-field 一致）──
    if (data.contact_pref_2 && String(data.contact_pref_2).trim() !== '') {
      return jsonResponse({ status: 'ok', waitlist: false });
    }
    const cache = CacheService.getScriptCache();

    // ── 防濫用 2：全域流量上限 ──
    // Web App 必須開放「所有人」才能收報名，網址又寫在公開的前端裡，
    // 等於任何人都能對這個端點灌資料。這裡擋的是「有人寫腳本狂送」，
    // 讓 Sheet 不會在幾秒內被塞進幾千筆假資料、把真報名淹掉。
    const minuteKey = 'g_' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMddHHmm');
    const inThisMinute = Number(cache.get(minuteKey) || 0);
    if (inThisMinute >= CONFIG.MAX_SUBMITS_PER_MINUTE) {
      Logger.log('全域流量上限觸發：本分鐘已達 ' + inThisMinute + ' 筆');
      return jsonResponse({ status: 'error',
        message: '系統忙碌中，請稍候一分鐘再送出一次。若持續失敗，請直接來信 ' + CONFIG.REPLY_EMAIL });
    }

    // ── 防濫用 3：重複送出保護 ──
    const rateKey = 'rl_' + [
      String(data.email || '').toLowerCase().trim(),
      String(data.studentName || '').trim(),
      String(data.session || '').trim()
    ].join('|');
    if (cache.get(rateKey)) {
      return jsonResponse({ status: 'error',
        message: '這筆報名剛剛已經送出成功了，請稍候幾分鐘再試，或直接來信確認報名狀態。' });
    }
    // ---- 基本驗證 ----
    const required = ['session', 'slot', 'studentName', 'gender', 'age', 'email',
                      'emgName', 'emgPhone', 'payerName', 'payerPhone', 'payerEmail',
                      'discount', 'lunch', 'shirtSize', 'healthStatus', 'photoConsent'];
    for (const key of required) {
      if (!data[key] || String(data[key]).trim() === '') {
        return jsonResponse({ status: 'error', message: '缺少必填欄位：' + key });
      }
    }
    if (String(data.healthStatus).trim() === '有特殊狀況' &&
        (!data.healthDetail || String(data.healthDetail).trim() === '')) {
      return jsonResponse({ status: 'error', message: '請填寫健康狀況說明' });
    }
    if (!data.medicalConsent) {
      return jsonResponse({ status: 'error', message: '請勾選緊急醫療授權' });
    }
    if (!data.guardianConsent) {
      return jsonResponse({ status: 'error', message: '請勾選法定代理人聲明' });
    }
    // ---- 信箱格式驗證 ----
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
    if (!EMAIL_RE.test(String(data.email).trim())) {
      return jsonResponse({ status: 'error', message: '信箱格式有誤，請確認後再送出' });
    }
    if (!EMAIL_RE.test(String(data.payerEmail).trim())) {
      return jsonResponse({ status: 'error', message: '繳款人信箱格式有誤，請確認後再送出' });
    }
    // ---- 時段與優惠資格白名單驗證 ----
    // ⚠️ VALID_SLOTS 定義於檔案上方（與 countSlots_ 共用同一組字串）。
    //    VALID_DISCOUNTS 須與 signup.html 的 <select id="discount"> option value 逐字一致。
    const VALID_DISCOUNTS = ['一般報名', '團報', '台大教職員'];
    if (!VALID_SLOTS.includes(String(data.slot).trim())) {
      return jsonResponse({ status: 'error', message: '報名時段資料有誤，請重新選擇後送出' });
    }
    if (data.discount && !VALID_DISCOUNTS.includes(String(data.discount).trim())) {
      return jsonResponse({ status: 'error', message: '優惠資格資料有誤，請重新選擇後送出' });
    }
    // ---- 電話格式驗證 ----
    const PHONE_RE = /^0\d{1,3}-?\d{6,8}$/;
    if (!PHONE_RE.test(String(data.emgPhone).trim())) {
      return jsonResponse({ status: 'error', message: '緊急聯絡人電話格式有誤，請確認後再送出' });
    }
    if (!PHONE_RE.test(String(data.payerPhone).trim())) {
      return jsonResponse({ status: 'error', message: '繳款人電話格式有誤，請確認後再送出' });
    }
    // ---- 淨化（比對與寫入都用這組值）----
    const clean = {
      session:      safeCell(data.session, 40),
      slot:         safeCell(data.slot, 40),
      studentName:  safeCell(data.studentName, 20),
      gender:       safeCell(data.gender, 20),
      age:          safeCell(data.age, 20),
      grade:        safeCell(data.grade, 20) || '—',
      email:        safeCell(data.email, 254),
      emgName:      safeCell(data.emgName, 20),
      emgPhone:     safeCell(data.emgPhone, 15),
      payerName:    safeCell(data.payerName, 20),
      payerPhone:   safeCell(data.payerPhone, 15),
      payerEmail:   safeCell(data.payerEmail, 254),
      discount:     safeCell(data.discount, 20),
      // 推薦人為選填。空值一律寫「—」，calcAmount 以此判定不適用推薦優惠。
      referrer:     safeCell(data.referrer, 20) || '—',
      lunch:        safeCell(data.lunch, 30),
      // 飲食禁忌：前端必填（無／有：說明）。後端不設必填，避免舊版前端送出時整筆被退。
      diet:         safeCell(data.diet, 200) || '—',
      groupMembers: safeCell(data.groupMembers, 200) || '—',
      shirtSize:    safeCell(data.shirtSize, 20),
      notes:        safeCell(data.notes, 200) || '—',
      photoConsent: safeCell(data.photoConsent, 10),
      health:       safeCell(data.healthStatus, 20),
      healthDetail: safeCell(data.healthDetail, 200) || '—',
      medical:      data.medicalConsent ? '同意' : '',
      guardian:     data.guardianConsent ? '同意' : ''
    };
    const sheet = getSheet_();
    const rows = sheet.getDataRange().getValues();
    const tRead = Date.now();
    // ---- 重複報名檢查（用淨化後的值比對）----
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][COL.EMAIL]).trim() === clean.email &&
          String(rows[i][COL.STUDENT]).trim() === clean.studentName &&
          String(rows[i][COL.SESSION]).trim() === clean.session) {
        return jsonResponse({ status: 'error', message: '此學員已使用相同信箱報名過' });
      }
    }
    // ---- 報名關閉時間檢查：1/25 開課，前一天截止 ----
    const CAMP_START = new Date('2027-01-25T00:00:00+08:00');
    // 關閉點 = 開課日前一天 23:59:59（開課日零時的前一秒）。
    // 注意：不可寫成 -24h，那會變成 1/24 00:00:00，等於整個 1/24 都不能報名。
    const CLOSE_TIME = new Date(CAMP_START.getTime() - 1000);
    const now = new Date();
    if (now > CLOSE_TIME) {
      return jsonResponse({ status: 'error', message: '很抱歉，本梯次報名已截止。如有候補需求請直接來信 stayyoung985@gmail.com' });
    }
    // ---- 判斷正取或候補（以時段為單位，整天班佔用早上＋下午）----
    const counts = countSlots_(rows);
    const isWaitlist = isWaitlisted_(clean.slot, counts);
    const status = isWaitlist ? '候補' : '正取';
    // 候補的「第 N 位」要用候補順位（跟家長信同一個算法、同一份 counts，
    // 兩封信的 N 才不會打架）；正取才是該時段的佔用序。
    const seq = isWaitlist
      ? waitRank_(waitlistContext_(clean.slot, counts), counts)
      : seqInSlot_(clean.slot, counts);
    // ---- 寫入 Sheet（共 27 欄）----
    sheet.appendRow([
      new Date(),
      clean.session, clean.slot, clean.studentName, clean.gender, clean.age, clean.grade,
      clean.email, clean.emgName, clean.emgPhone,
      clean.payerName, clean.payerPhone, clean.payerEmail,
      clean.discount, clean.referrer, clean.lunch, clean.diet,
      status,
      clean.groupMembers, clean.shirtSize, clean.notes, clean.photoConsent,
      clean.health, clean.healthDetail, clean.medical, clean.guardian,
      '', '', ''   // 繳費通知、行前通知、系統訊息
    ]);
    // Sheets 會吃掉電話開頭的 0，寫完立刻把那幾格改成純文字再寫回去
    writePhonesAsText_(sheet, sheet.getLastRow(), clean);
    // AD「已收款」：只在剛寫入的這一列建打勾框並設 false。
    // ⚠️ 絕對不要整欄預填 —— 見 PAID_COL 上方註解（2026-12-23 的第 997 列事故）。
    // 失敗不影響報名：Ryan 自己在 Sheet 上補打勾框即可。
    try {
      sheet.getRange(sheet.getLastRow(), PAID_COL).insertCheckboxes().setValue(false);
    } catch (cbErr) {
      Logger.log('AD 打勾框建立失敗（不影響報名）：' + cbErr);
    }
    const tWrite = Date.now();
    // ---- 寫入成功，此時才記錄冷卻與流量計數 ----
    cache.put(rateKey, '1', 600);
    cache.put(minuteKey, String(inThisMinute + 1), 120);
    // ---- 寄信：失敗不得讓家長看到「送出失敗」 ----
    try {
      if (isWaitlist) { sendWaitlistEmail(data, clean, counts); } else { sendConfirmEmail(data); }
    } catch (mailErr) {
      sheet.getRange(sheet.getLastRow(), SYSMSG_COL)
           .setValue('寄信失敗：' + safeCell(mailErr.message, 200));
    }
    const tParentMail = Date.now();
    // ---- 通知自己有新報名（失敗不影響報名，也不寫進系統訊息欄）----
    try {
      notifyOwner_(data, clean, status, seq, counts);
    } catch (notifyErr) {
      Logger.log('新報名通知寄送失敗：' + notifyErr);
    }
    // 效能量測：在 Apps Script 的「執行記錄」可看到每段耗時，用來判斷慢在哪
    Logger.log('doPost 耗時 ms｜讀 Sheet ' + (tRead - t0) +
               '、寫入 ' + (tWrite - tRead) +
               '、家長信 ' + (tParentMail - tWrite) +
               '、通知信 ' + (Date.now() - tParentMail) +
               '、總計 ' + (Date.now() - t0));
    return jsonResponse({ status: 'ok', waitlist: isWaitlist });
  } catch (err) {
    // 內部錯誤不原樣回給家長（可能含 Sheet 結構等資訊）；細節記進執行記錄供排查
    Logger.log('doPost 失敗：' + (err && err.stack ? err.stack : err));
    return jsonResponse({ status: 'error',
      message: '系統忙線或發生問題，請稍後再試一次，或直接來信 ' + CONFIG.REPLY_EMAIL + ' 由我們協助報名。' });
  } finally {
    lock.releaseLock();
  }
}
/** 報名確認信（正取） */
function sendConfirmEmail(data) {
  const subject = `【${CONFIG.CAMP_NAME}】報名確認信`;
  const body =
`您好：
已收到 ${safeText(data.studentName,20)} 的報名資料，報名登記完成！
── 報名資訊 ──
營隊：${CONFIG.CAMP_NAME}
梯次：${safeText(data.session,40)}
時段：${safeText(data.slot,40)}
學員：${safeText(data.studentName,20)}（${safeText(data.gender,20)}，${safeText(data.age,20)} 歲）
緊急聯絡人：${safeText(data.emgName,20)}（${safeText(data.emgPhone,15)}）
優惠身份：${safeText(data.discount,20)}
午餐：${safeText(data.lunch,30)}
飲食禁忌：${safeText(data.diet,200) || '—'}
衣服尺寸：${safeText(data.shirtSize,20)}${String(data.healthStatus).trim() === '有特殊狀況' ? '\n健康狀況：' + safeText(data.healthDetail,200) : ''}${data.notes && data.notes !== '—' ? '\n備註：' + safeText(data.notes,200) : ''}
── 接下來的流程 ──
${VENUE_CONFIRMED
? `1. 場地已確認，本營隊確定開班
2. 我們會於數日內寄送「繳費通知」至繳款人信箱，請於收到後 ${CONFIG.PAYMENT.DEADLINE_DAYS} 天內完成轉帳
3. 依通知的帳號完成轉帳繳費後即確認錄取
4. 開課前會再寄送行前通知信

在收到繳費通知之前不需要做任何事，報名資料我們都留著。`
: `1. 您目前的報名為「預登記」，尚未收取任何費用
2. 本營隊已向場地單位預定該週場地；
　 依校方場地借用作業規定，正式使用確認須於 12/25 回覆
3. 場地正式確認且達開班標準後，我們才會寄送「繳費通知」至繳款人信箱
4. 依通知的帳號完成轉帳繳費後即確認錄取
5. 開課前會再寄送行前通知信

※ 若校方屆時無法完成確認，本營隊將取消辦理；
　 由於繳費於場地確認後才進行，不涉及任何退費。
　 場地進度將於官網與 IG 公告，敬請留意。

場地正式確認與開班確認前不會收取任何費用，請安心等候通知。`}
若有任何問題，歡迎直接回覆本信。${lineSection()}
Stay Young 台北羽球冬令營
${CONFIG.REPLY_EMAIL}`;
  sendMail_({
    to: data.email,
    subject: subject,
    body: body,
    replyTo: CONFIG.REPLY_EMAIL,
    name: 'Stay Young 台北羽球冬令營'
  });
}
/**
 * 哪一個時段把這筆報名擠成候補，以及另一個時段還有沒有名額。
 *
 * 回傳 { fullLabel, otherSlot }：
 *   fullLabel ＝ 要跟家長說「已經額滿」的那個時段（「上午」或「下午」）
 *   otherSlot ＝ 還有名額、可以建議家長改報的半天班全名；兩邊都滿就是 null
 * 整天班同時佔早上與下午，所以兩邊只要有一邊滿就會候補；
 * 這時建議改報的是「還沒滿的那個半天」。
 */
function waitlistContext_(slot, c) {
  const amFull = c.amOcc >= CONFIG.CAPACITY;
  const pmFull = c.pmOcc >= CONFIG.CAPACITY;
  if (slot === SLOT_AM) {
    return { fullLabel: '上午', bothFull: false, otherSlot: pmFull ? null : SLOT_PM };
  }
  if (slot === SLOT_PM) {
    return { fullLabel: '下午', bothFull: false, otherSlot: amFull ? null : SLOT_AM };
  }
  // 整天班
  if (amFull && pmFull) return { fullLabel: '上午與下午', bothFull: true, otherSlot: null };
  if (amFull)           return { fullLabel: '上午', bothFull: false, otherSlot: SLOT_PM };
  return { fullLabel: '下午', bothFull: false, otherSlot: SLOT_AM };
}

/**
 * 候補順位 N（2026-11-29 Ryan 核准）。
 *
 * 同一個額滿時段排同一隊：
 *   上午隊 ＝ 早上班 ＋ 整天班 裡狀態「候補」的人
 *   下午隊 ＝ 下午班 ＋ 整天班 裡狀態「候補」的人
 * Sheet 本來就按報名時間往下長，所以「隊伍長度 + 1」就是報名順序裡的順位。
 * counts 是在寫入這一筆之前算的（doPost 先讀後寫），所以不含本筆 —— 這點不能改，
 * 一旦改成寫入後再算，第一位候補就會變成「第 2 位」。
 * 整天班兩邊都滿時取兩隊較大者：兩隊都得排到才遞補得上，對家長要說慢的那個。
 */
function waitRank_(ctx, c) {
  const amWait = c.amWait || 0;
  const pmWait = c.pmWait || 0;
  if (ctx.bothFull) return Math.max(amWait, pmWait) + 1;
  if (ctx.fullLabel === '上午') return amWait + 1;
  if (ctx.fullLabel === '下午') return pmWait + 1;
  return Math.max(amWait, pmWait) + 1;
}

/**
 * 候補通知信（某個時段額滿）。
 * 文案為 Ryan 2026-11-29 14:36 核准的正式版（取代 11-28 那版口語稿），
 * 分「報名資訊／候補說明／另一時段名額」三段，並附候補順位。
 * ⚠️ 對家長一律說「候補」（2026-12-08 Ryan 改，以前寫「備取」）。Sheet 的狀態值也是「候補」，兩邊一致。
 * ⚠️ 這封信是核准過的文案，不要順手改字；要改先回日誌問 Ryan。
 * counts 可以省略（極端防護），省略就不附順位、也不附「另一時段名額」那段。
 */
function sendWaitlistEmail(data, clean, counts) {
  const name = safeText(data.studentName, 20);
  const slotText = safeText(data.slot, 40);
  const slotKey = String((clean && clean.slot) || data.slot).trim();
  const ctx = counts ? waitlistContext_(slotKey, counts)
                     : { fullLabel: '該', bothFull: false, otherSlot: null };
  const rank = counts ? waitRank_(ctx, counts) : null;
  const subject = `【${CONFIG.CAMP_NAME}】報名結果通知（候補）`;
  // 兩邊都滿要寫「皆已額滿」，單邊滿才是「已額滿」
  const fullClause = ctx.bothFull
    ? `由於本營隊${ctx.fullLabel}時段名額皆已額滿，`
    : `由於本營隊${ctx.fullLabel}時段名額已額滿，`;
  // 算不出順位時寧可不寫，也不要寫一個假的「第 1 位」
  const rankText = rank ? `（目前為${ctx.fullLabel}時段候補第 ${rank} 位）` : '';
  // 整天班改半天班是「換方案」，費用會從全天價變半天價 —— 這句一定要講，
  // 不能讓家長答應之後才在繳費通知上看到金額變了。半天換半天則同價，不用提。
  const feeNote = (slotKey === SLOT_FULL) ? '改為半天班後，費用將依半天班收費標準計算。' : '';
  // 另一個時段也滿 → 整段「另一時段名額」不出現（含最後那句「無需回覆」）
  const switchBlock = ctx.otherSlot
    ? `
── 另一時段名額 ──
目前${ctx.otherSlot}尚有名額，課程同樣涵蓋基本練習至實戰，並提供 08:00–18:00 彈性接送。如您希望改報此時段，請直接回覆本信告知，我們將為您更改並列為正取。${feeNote}
若您希望維持原時段候補，無需回覆。
`
    : '';
  const body =
`您好：

感謝您為 ${name} 報名「${CONFIG.CAMP_NAME}」，我們已收到您的報名資料。

${fullClause}${name} 報名的${slotText}目前列為候補。報名資訊如下：

── 報名資訊 ──
營隊：${CONFIG.CAMP_NAME}（${safeText(data.session, 40)}）
學員：${name}
報名時段：${slotText}
報名結果：候補${rankText}

── 候補說明 ──
1. 候補期間不收取任何費用。
2. 正取學員若未於繳費期限內完成繳費，我們將依候補順位，以 email 通知遞補；順位可能因其他家長改報或取消而提前，實際遞補以通知為準。
3. 收到遞補通知後，請於通知所載期限內完成繳費，即完成錄取。
${switchBlock}
如有任何疑問，歡迎回覆本信與我們聯繫。

Stay Young 台北羽球冬令營
${CONFIG.REPLY_EMAIL}`;
  sendMail_({
    to: data.email,
    subject: subject,
    body: body,
    replyTo: CONFIG.REPLY_EMAIL,
    name: 'Stay Young 台北羽球冬令營'
  });
}

/**
 * 預覽候補信：只寄範例給自己，不讀 Sheet、不動任何資料、不送測試報名。
 * 四種情境各寄一封，確認文案、候補順位、以及「另一時段名額」那段的開關都對。
 * 第四封刻意用「整天班、只有上午滿」，驗證半天班的費用說明句會出現。
 */
function previewWaitlistEmail() {
  const sample = { studentName: '王小華（範例）', session: '第一梯 2027/1/25–1/28',
                   email: CONFIG.REPLY_EMAIL };
  const cases = [
    ['上午滿、下午還有位（候補第 3 位）',       SLOT_AM,   { amOcc: 50, pmOcc: 30, amWait: 2, pmWait: 0 }],
    ['下午滿、上午還有位（候補第 2 位）',       SLOT_PM,   { amOcc: 44, pmOcc: 50, amWait: 0, pmWait: 1 }],
    ['整天班、兩邊都滿（候補第 6 位、無改報段）', SLOT_FULL, { amOcc: 50, pmOcc: 50, amWait: 3, pmWait: 5 }],
    ['整天班、只有上午滿（候補第 1 位、含費用說明）', SLOT_FULL, { amOcc: 50, pmOcc: 30, amWait: 0, pmWait: 0 }]
  ];
  cases.forEach(function (cs) {
    const d = { studentName: sample.studentName, session: sample.session,
                slot: cs[1], email: sample.email };
    sendWaitlistEmail(d, { slot: cs[1] }, cs[2]);
  });
  return '已寄出 ' + cases.length + ' 封預覽候補信到 ' + CONFIG.REPLY_EMAIL +
         '\n（情境：' + cases.map(function (c) { return c[0]; }).join('／') + '）';
}
/** 統一 JSON 回應 */
function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
/**
 * doGet 保留給之後的後台（?admin）使用
 * 細節等後台設計討論時再實作
 */
// ══════════════════════════════════════════
// 版本指紋（2026-11-16 新增）
//
// 為什麼要這個：doGet 原本三站都回一樣的 'API alive'，所以「線上跑的是哪一版」
// 從外面完全驗不出來。清大羽球因此從 8/29 一路跑第 13 版到 11/16 23:15，
// 綁著舊 Sheet 與舊 LINE 群組，靠 3 筆真實報名掉進舊表才暴露。
//
// 改版 SOP：改完程式 → 把 SCRIPT_VERSION 改成當天日期 → 部署新版本。
// 之後用瀏覽器打 /exec（GET）就能一眼看出：哪一版、幾欄、綁哪張 Sheet、LINE 連結對不對。
//
// 指紋是 SHA-256 的前 8 碼，不可逆 → 不會洩漏 Sheet ID 或 LINE 邀請連結本身。
// doGet 是公開端點（誰可以存取＝所有人），所以這裡只放不敏感的值。
// ══════════════════════════════════════════
const SCRIPT_VERSION = '2026-12-25';

/** 取字串的 SHA-256 前 8 碼（16 進位）。空值或仍是佔位字串回 'unset' */
function fingerprint_(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s || s.indexOf('YOUR_') === 0) return 'unset';
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  let hex = '';
  for (let i = 0; i < 4; i++) {
    hex += ('0' + (bytes[i] & 0xFF).toString(16)).slice(-2);
  }
  return hex;
}

function doGet(e) {
  const out = {
    status: 'ok',
    message: 'API alive',
    camp: CONFIG.CAMP_NAME,
    version: SCRIPT_VERSION,
    cols: EXPECTED_HEADERS.length,
    sheetFp: fingerprint_(CONFIG.SHEET_ID),
    lineFp: fingerprint_(CONFIG.LINE_GROUP_URL),
    paymentLocked: paymentIsPlaceholder()
  };
  out.venueConfirmed = VENUE_CONFIRMED;
  out.waitlist = CONFIG.WAITLIST_ENABLED;
  // 每時段上限。名額規則是公開資訊，放這裡是為了讓「線上跑哪一版規則」驗得出來。
  out.capacity = CONFIG.CAPACITY;
  return jsonResponse(out);
}

// ══════════════════════════════════════════
// 繳費通知信
// NOTICE_COL / SYSMSG_COL 定義於檔案上方
// ══════════════════════════════════════════

/** 收款資訊是否還是測試值 */
function paymentIsPlaceholder() {
  const p = CONFIG.PAYMENT;
  return [p.BANK, p.ACCOUNT_NAME, p.ACCOUNT_NO]
    .some(v => String(v).indexOf('（測試）') === 0);
}

/**
 * 依報名時間、時段、優惠身份、推薦人、午餐計算應繳金額。
 *
 * ⚠️ 午餐費「有」併入轉帳總額：本營隊金流不經學校、不被抽成，與足球營相反。
 *
 * ⚠️ 推薦人優惠不在轉帳金額內先折抵，改為「開課首日現場以現金退還」。
 *    原因：A 推薦 B 時，A 往往已經先繳費了，當下無法預先折抵；
 *    改成報到當天一次結清，不必事後往返核對與匯款。
 *    因此一律先收未折推薦的金額，refundable 為當天要退的現金。
 *    推薦人「不自動查證」，只看欄位有沒有填；若查證不成立，把 Sheet 上
 *    該格清成「—」再重跑即可。
 */
function calcAmount(row) {
  const regTime = row[COL.TIME];
  const early = (regTime instanceof Date) &&
                regTime <= new Date(CONFIG.EARLY_BIRD_DEADLINE);
  const d = String(row[COL.DISCOUNT] || '');
  const hasStatus = early || d === '團報' || d === '台大教職員';
  const ref = String(row[COL.REFERRER] || '').trim();
  const hasReferrer = ref !== '' && ref !== '—';
  // 精確比對（值已於 doPost 通過白名單驗證，格式固定）
  const fullDay = String(row[COL.SLOT] || '').trim() === SLOT_FULL;

  const listPrice = fullDay ? CONFIG.PRICE.FULL : CONFIG.PRICE.HALF;
  const step      = fullDay ? CONFIG.PRICE.STEP_FULL : CONFIG.PRICE.STEP_HALF;
  const base      = listPrice - (hasStatus ? step : 0);
  const refundable = hasReferrer ? step : 0;

  const breakdown = [];
  if (hasStatus) {
    breakdown.push((early ? '早鳥優惠' : '優惠身份（' + d + '）') + '　−NT$ ' + step);
  }

  const meal = (fullDay && String(row[COL.LUNCH] || '').indexOf('代訂') >= 0) ? 400 : 0;
  return { listPrice: listPrice, base: base, meal: meal, total: base + meal,
           refundable: refundable, hasReferrer: hasReferrer, referrer: ref,
           slotLabel: fullDay ? '整天班' : '半天班', breakdown: breakdown,
           label: hasStatus ? (early ? '早鳥優惠價' : '優惠價') : '原價' };
}

/** 組繳費通知信內容 */
function buildPaymentBody(studentName, session, slot, amt) {
  const p = CONFIG.PAYMENT;
  const due = new Date();
  due.setDate(due.getDate() + p.DEADLINE_DAYS);
  const dueStr = Utilities.formatDate(due, 'Asia/Taipei', 'yyyy/MM/dd');
  return `您好：

${CONFIG.CAMP_NAME} 場地已確認、確定開班！
以下是 ${studentName} 的繳費資訊，敬請於期限內完成轉帳。

── 費用明細 ──
梯次：${session}
時段：${slot}
原價：NT$ ${amt.listPrice}
${amt.breakdown.length ? amt.breakdown.map(x => '　' + x).join('\n') + '\n' : ''}營隊費用：NT$ ${amt.base}${amt.meal ? '\n代訂午餐：NT$ ' + amt.meal + '（四天）' : ''}
應繳總額：NT$ ${amt.total}
${amt.hasReferrer ? '\n── 推薦人優惠 ──\n您填寫的推薦人：' + amt.referrer + '\n經確認推薦人也完成報名後，可折抵 NT$ ' + amt.refundable + '。\n※ 這筆優惠「不含」在上方轉帳金額內，請先依上方總額轉帳。\n　 折抵金額將於「開課第一天」在報到處以現金退還，不需另外申請。\n' : ''}
── 轉帳資訊 ──
銀行：${p.BANK}
戶名：${p.ACCOUNT_NAME}
帳號：${p.ACCOUNT_NO}
轉帳時請於備註欄填寫學員姓名；兄弟姊妹可合併一筆轉帳。

繳費期限：${dueStr}（收到通知後 ${p.DEADLINE_DAYS} 天內）
※ 因需保留時間讓候補學員遞補，繳費期限為 ${p.DEADLINE_DAYS} 天，敬請見諒。

── 完成轉帳後 ──
請直接回覆本信，告知「轉帳帳號末五碼」與「轉帳日期」（合併轉帳請列出所有學員姓名），
我們核帳後會回覆確認，即完成報名程序。

如有任何問題，請直接回覆本信。
本營隊無法開立統一發票，如需收據請回信告知。

Stay Young 台北羽球冬令營
${CONFIG.REPLY_EMAIL}`;
}

/** 預覽：只寄一封範例信給自己，不讀 Sheet、不動任何資料 */
function previewPaymentNotice() {
  const amt = { listPrice: CONFIG.PRICE.FULL, base: 6300, meal: 400, total: 6700,
                refundable: 500, hasReferrer: true, referrer: '陳小美（範例）',
                slotLabel: '整天班', breakdown: ['早鳥優惠　−NT$ 500'],
                label: '早鳥優惠價' };
  const body = buildPaymentBody('王小華（範例）', '第一梯 2027/1/25–1/28',
                                SLOT_FULL, amt);
  sendMail_({
    to: CONFIG.REPLY_EMAIL,
    subject: `【預覽】${CONFIG.CAMP_NAME} 繳費通知信`,
    body: (paymentIsPlaceholder()
            ? '⚠️ 目前收款資訊仍是測試值，正式寄送會被擋下。\n\n───────────\n\n'
            : '✅ 收款資訊已設定，正式寄送不會被擋。\n\n───────────\n\n') + body,
    replyTo: CONFIG.REPLY_EMAIL,
    name: 'Stay Young 台北羽球冬令營'
  });
  return '預覽信已寄至 ' + CONFIG.REPLY_EMAIL;
}

/** 正式寄送：挑出「正取」且尚未寄過繳費通知的人，寄信並回填時間 */
function sendPaymentNotice() {
  if (!VENUE_CONFIRMED) {
    throw new Error('台大場地尚未取得正式確認，已中止寄送繳費通知。\n' +
      '報名頁與確認信都向家長承諾「正式確認前不收取任何費用」，提早寄出等於失信。\n' +
      '校方正式確認日為 ' + Utilities.formatDate(VENUE_DEADLINE, 'Asia/Taipei', 'yyyy/MM/dd') +
      '；確認後請把 VENUE_CONFIRMED 改成 true 並重新部署（新版本）再執行。\n' +
      '（若校方屆時無法完成確認，本營隊取消辦理，不需寄送也不涉退費。）');
  }
  if (paymentIsPlaceholder()) {
    throw new Error('收款資訊仍是測試值，已中止。請先把 CONFIG.PAYMENT 換成真實資料，' +
                    '或改用 previewPaymentNotice() 預覽。');
  }
  const sheet = getSheet_();
  const rows = sheet.getDataRange().getValues();
  let sent = 0, skipped = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[COL.STATUS]).trim() !== '正取') { skipped++; continue; }
    if (String(r[NOTICE_COL - 1] || '').trim() !== '') { skipped++; continue; }
    const payerEmail = String(r[COL.PAYER_EMAIL] || '').trim();
    if (!payerEmail) { skipped++; continue; }
    const amt = calcAmount(r);
    const body = buildPaymentBody(r[COL.STUDENT], r[COL.SESSION], r[COL.SLOT], amt);
    const opts = {
      to: payerEmail,
      subject: `【${CONFIG.CAMP_NAME}】確定開班・繳費通知`,
      body: body,
      replyTo: CONFIG.REPLY_EMAIL,
      name: 'Stay Young 台北羽球冬令營'
    };
    const notifyEmail = String(r[COL.EMAIL] || '').trim();
    if (notifyEmail && notifyEmail !== payerEmail) opts.bcc = notifyEmail;
    sendMail_(opts);
    sheet.getRange(i + 1, NOTICE_COL)
         .setValue(Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm'));
    sent++;
  }
  return '已寄送 ' + sent + ' 封，略過 ' + skipped + ' 筆。';
}

// ══════════════════════════════════════════
// 繳費確認信
//
// 手動版 sendPaymentConfirm('姓名')：核對完某一筆入帳，單獨補寄。
// 自動版 autoConfirmPaid()：每小時掃 AD 欄的勾，把還沒寄的寄掉（Ryan 2026-12-23 定）。
// 兩邊共用下面這兩支，文案只有一份。
// ══════════════════════════════════════════

/**
 * 推薦人算不算數：名字要真的出現在報名名單上，而且狀態是「正取」。
 * Ryan 2026-12-23 定：確認信裡那句「開課第一天現金退還」是對家長的承諾，
 * 只在查得到推薦人的時候才寫，不要先承諾了再回頭說不算。
 * calcAmount() 只看欄位有沒有填，不做這層查證 —— 轉帳金額本來就不含這筆折抵。
 */
function referrerIsValid_(rows, refName) {
  const ref = String(refName == null ? '' : refName).trim();
  if (!ref || ref === '—') return false;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][COL.STUDENT] || '').trim() === ref &&
        String(rows[i][COL.STATUS]  || '').trim() === '正取') return true;
  }
  return false;
}

/**
 * 繳費確認信內文。文案 Ryan 2026-12-23 定稿。
 * @param {string} payerName 繳款人姓名
 * @param {Array}  items     同一位繳款人要合併寄的孩子 [{name, slot, total, refundable}]
 *                           一個孩子＝單人版；兩個以上一人一行再給總額（例：許以澄＋許以臻）
 * @param {string} paidStr   收款日期 yyyy/MM/dd
 */
function buildPaidConfirmBody_(payerName, items, paidStr) {
  const names  = items.map(function (x) { return x.name; }).join('、');
  const sum    = items.reduce(function (a, x) { return a + x.total; }, 0);
  const refund = items.reduce(function (a, x) { return a + x.refundable; }, 0);
  const detail = items.length === 1
    ? '時段：' + items[0].slot + '\n' +
      '實收金額：NT$ ' + items[0].total + '\n'
    : items.map(function (x) {
        return '　' + x.name + '　' + x.slot + '　NT$ ' + x.total;
      }).join('\n') + '\n' +
      '實收總額：NT$ ' + sum + '\n';
  return (payerName ? payerName + ' 您好：' : '您好：') + '\n' +
'\n' +
'已收到 ' + names + ' 的營隊費用，報名程序完成，正式錄取！\n' +
'\n' +
'── 報名資訊 ──\n' +
'營隊：' + CONFIG.CAMP_NAME + '\n' +
'日期：' + CONFIG.CAMP_DATE + '\n' +
detail +
'收款日期：' + paidStr + '\n' +
(refund
  ? '\n※ 推薦人優惠 NT$ ' + refund + ' 未含在上方金額內，將於開課第一天在報到處以現金退還。\n'
  : '') +
'\n' +
'── 接下來 ──\n' +
'之後的上課通知、注意事項與每日照片，都會在 LINE 家長群組公告，請留意群組訊息；\n' +
'開營前一週也會再寄一封行前通知信。在那之前不需要做任何事。\n' +
'\n' +
'本營隊無法開立統一發票，如需收據請直接回覆本信。\n' +
'如有任何問題，也歡迎直接回覆本信。\n' +
'\n' +
'Stay Young 台北羽球冬令營\n' +
CONFIG.REPLY_EMAIL;
}

// ══════════════════════════════════════════
// 繳費確認信（收到轉帳後手動執行）
//
// 繳費通知裡向家長承諾「我們核帳後會回覆確認」。這支就是那封確認。
// 用法：sendPaymentConfirm('張小明')
// 先自行核對銀行入帳，再執行；本函式不碰金額、不判定是否真的收到錢。
// 重跑保護：寄過會在「系統訊息」留註記，再跑會直接擋下。
// ══════════════════════════════════════════
/**
 * @param {string} studentName Sheet 上的學員姓名（完全一致）
 * @param {string|Date} [paidDate] 實際收款日期，例如 '2026/12/23'；未傳就用執行當天
 */
function sendPaymentConfirm(studentName, paidDate) {
  if (!studentName) throw new Error('請傳入學員姓名，例如 sendPaymentConfirm("張小明")');
  const paid = paidDate ? new Date(paidDate) : new Date();
  if (isNaN(paid.getTime())) throw new Error('收款日期看不懂：' + paidDate + '　請用 2026/12/23 這種格式。');
  const paidStr = Utilities.formatDate(paid, 'Asia/Taipei', 'yyyy/MM/dd');
  const sheet = getSheet_();
  const rows  = sheet.getDataRange().getValues();
  const MARK  = '繳費確認信已寄';
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[COL.STUDENT]).trim() !== String(studentName).trim()) continue;
    const sysmsg = String(r[SYSMSG_COL - 1] || '');
    if (sysmsg.indexOf(MARK) >= 0) {
      return '⏸ ' + studentName + ' 的繳費確認信先前已寄過（系統訊息有註記），這次不重寄。';
    }
    const to = String(r[COL.PAYER_EMAIL] || '').trim() || String(r[COL.EMAIL] || '').trim();
    if (!to) return '❌ 找到 ' + studentName + '，但沒有可寄送的信箱。';
    const amt = calcAmount(r);
    const item = {
      name: safeText(r[COL.STUDENT], 20),
      slot: safeText(r[COL.SLOT], 40),
      total: amt.total,
      refundable: referrerIsValid_(rows, r[COL.REFERRER]) ? amt.refundable : 0
    };
    const body = buildPaidConfirmBody_(safeText(r[COL.PAYER_NAME], 20), [item], paidStr);
    sendMail_({
      to: to,
      subject: '【' + CONFIG.CAMP_NAME + '】繳費確認・正式錄取',
      body: body,
      replyTo: CONFIG.REPLY_EMAIL,
      name: 'Stay Young 台北羽球冬令營'
    });
    sheet.getRange(i + 1, SYSMSG_COL).setValue(
      (sysmsg ? sysmsg + '；' : '') + MARK + ' ' +
      Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm'));
    return '✅ 繳費確認信已寄給 ' + to + '（' + studentName + '，NT$ ' + amt.total +
           '，收款日期 ' + paidStr + '）';
  }
  return '❌ 找不到學員「' + studentName + '」。請確認姓名與 Sheet 上完全一致。';
}

// ══════════════════════════════════════════
// 收款確認信自動寄送（Ryan 2026-12-23 同意）
//
// Ryan 在 Sheet 的 AD 欄「已收款（Ryan 勾）」打勾 ＝ 他已核對銀行入帳。
// 這支每小時跑一次，把打了勾、還沒寄過確認信的正取學員寄一寄，
// 讓家長從打勾到收信不超過一小時，不必等人有空、也不管家長有沒有回信。
//
// 刻意不做的事：
// ・不自己判斷錢有沒有進來 —— 只信那個勾。程式碰不到銀行。
// ・AA 欄（繳費通知）開頭是「手動」的列不自動寄：金額是人工談的（例：簡廷宇 1,700），
//   calcAmount() 算出來的數字會跟實收不一樣。這種只在回傳值列出來叫人處理。
// ・一次最多 AUTO_CONFIRM_MAX 封，避免一次爆掉整批或撞 Gmail 配額。
// ・寄失敗不註記，下一輪會再試；註記寫在寄出成功之後。
//
// 讀錯欄位的後果是整批亂寄，所以開頭先核對第 30 欄的標題，不對就中止。
// ══════════════════════════════════════════
const AUTO_CONFIRM_MARK = '繳費確認信已寄';
const AUTO_CONFIRM_MAX  = 30;

function autoConfirmPaid() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return '⏸ 另一個執行正在進行，這次跳過。';
  try {
    const sheet = getSheet_();
    const rows  = sheet.getDataRange().getValues();
    const head30 = String((rows[0] || [])[PAID_COL - 1] || '').trim();
    if (head30 !== MANUAL_HEADERS[0]) {
      throw new Error('第 ' + PAID_COL + ' 欄的標題是「' + (head30 || '(空白)') + '」，不是「' +
        MANUAL_HEADERS[0] + '」。欄位可能被插入或搬動過 —— 為免讀錯欄位把確認信亂寄，已中止，' +
        '沒有寄出任何信。請先修正 Sheet，或更新程式裡的 PAID_COL。');
    }
    const paidStr = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd');
    const groups = {};      // 繳款人信箱（小寫）→ 這次要合併成一封的資料
    const order  = [];
    const manual = [];
    let picked = 0;

    for (let i = 1; i < rows.length && picked < AUTO_CONFIRM_MAX; i++) {
      const r = rows[i];
      if (String(r[COL.STUDENT] || '').trim() === '') continue;
      if (String(r[COL.STATUS]  || '').trim() !== '正取') continue;
      if (r[PAID_COL - 1] !== true) continue;                 // 只認真正的勾，字串 'TRUE' 不算
      if (String(r[SYSMSG_COL - 1] || '').indexOf(AUTO_CONFIRM_MARK) >= 0) continue;
      const who = String(r[COL.STUDENT]).trim();
      if (String(r[NOTICE_COL - 1] || '').trim().indexOf('手動') === 0) {
        manual.push(who + '（繳費通知是手動談的金額）');
        continue;
      }
      const to = String(r[COL.PAYER_EMAIL] || '').trim() || String(r[COL.EMAIL] || '').trim();
      if (!to) { manual.push(who + '（沒有可寄送的信箱）'); continue; }
      const key = to.toLowerCase();
      if (!groups[key]) {
        groups[key] = { to: to, payerName: safeText(r[COL.PAYER_NAME], 20),
                        items: [], rows: [], bcc: {} };
        order.push(key);
      }
      const amt = calcAmount(r);
      groups[key].items.push({
        name: safeText(r[COL.STUDENT], 20),
        slot: safeText(r[COL.SLOT], 40),
        total: amt.total,
        refundable: referrerIsValid_(rows, r[COL.REFERRER]) ? amt.refundable : 0
      });
      groups[key].rows.push(i + 1);
      const notifyEmail = String(r[COL.EMAIL] || '').trim();
      if (notifyEmail && notifyEmail.toLowerCase() !== key) groups[key].bcc[notifyEmail] = 1;
      picked++;
    }

    let mails = 0, people = 0;
    const failed = [];
    order.forEach(function (key) {
      const g = groups[key];
      const who = g.items.map(function (x) { return x.name; }).join('＋');
      try {
        const opts = {
          to: g.to,
          subject: '【' + CONFIG.CAMP_NAME + '】繳費確認・正式錄取',
          body: buildPaidConfirmBody_(g.payerName, g.items, paidStr),
          replyTo: CONFIG.REPLY_EMAIL,
          name: 'Stay Young 台北羽球冬令營'
        };
        const bcc = Object.keys(g.bcc);
        if (bcc.length) opts.bcc = bcc.join(',');
        sendMail_(opts);
        mails++;
      } catch (mailErr) {
        failed.push(who + '：' + mailErr.message);
        return;                      // 沒寄出去就不註記，下一輪再試
      }
      const stamp = AUTO_CONFIRM_MARK + ' ' +
        Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm') + '（自動）';
      g.rows.forEach(function (rowNo) {
        const cell = sheet.getRange(rowNo, SYSMSG_COL);
        const old  = String(cell.getValue() || '');
        cell.setValue((old ? old + '；' : '') + stamp);
        people++;
      });
    });

    const msg = '寄出 ' + mails + ' 封（' + people + ' 位學員）' +
      (manual.length ? '｜需人工處理：' + manual.join('、') : '') +
      (failed.length ? '｜寄送失敗：' + failed.join(' / ') : '') +
      (picked >= AUTO_CONFIRM_MAX
        ? '｜已達單次上限 ' + AUTO_CONFIRM_MAX + ' 位，剩下的下一輪再寄' : '');
    Logger.log(msg);
    return msg;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 安裝「每小時跑一次 autoConfirmPaid」的時間觸發器。
 * 先刪掉同名舊觸發器，所以重複執行不會疊出第二個、不會重複寄信。
 * ⚠️ 需要「管理指令碼觸發器」權限：重貼後第一次執行會跳 Google 授權，要按同意，
 *    不同意就不會有觸發器，Sheet 打勾也不會自動寄信。
 */
function installAutoConfirmTrigger() {
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'autoConfirmPaid') { ScriptApp.deleteTrigger(t); removed++; }
  });
  ScriptApp.newTrigger('autoConfirmPaid').timeBased().everyHours(1).create();
  const msg = '✅ 已建立每小時執行 autoConfirmPaid 的觸發器' +
              (removed ? '（先刪掉 ' + removed + ' 個舊的同名觸發器）' : '') +
              '。下一步：在 Sheet 的 AD 欄打勾，一小時內家長就會收到確認信。';
  Logger.log(msg);
  return msg;
}

// ══════════════════════════════════════════
// 家長常見來信：模板回信（Ryan 2026-12-25 核可文字與流程）
//
// 流程：Claude 每小時檢查信箱 → 在「模板待寄」分頁寫一列並通報 Ryan
//       → Ryan 點頭（把「核准」打勾）→ 這支每 15 分鐘跑一次，用 985 回在家長原信串裡，
//         並在「報名名單」該學員的備註附加一句。
//
// 刻意不做的事：
// ・不自己判斷該不該回 —— 只認「核准」欄真正的勾，字串 'TRUE' 不算。
// ・只寄給報名名單上登記的信箱：姓名＋家長信箱要對得到同一列。信裡可能有健康資訊，
//   所以原信串裡也只回「這個信箱寄來的那一封」；找不到就另寄新信到家長信箱。
// ・寄出前先在「系統訊息」寫「寄送中」。執行到一半被中斷的列會停在這個狀態、不會自動重寄，
//   要人看過寄件備份再決定（清掉系統訊息＝允許重寄）。寧可少寄，不要重複寄。
// ・「核准」打勾框只補在有資料的那一列，不整欄預填（見 PAID_COL 上方的第 997 列事故）。
// ══════════════════════════════════════════
const TEMPLATE_SHEET_NAME = '模板待寄';
const TEMPLATE_HEADERS = ['建立時間', 'threadId', '家長信箱', '學員', '類型',
                          '帶入1', '帶入2', '核准（打勾）', '寄出時間', '系統訊息'];
const TCOL = { TIME: 0, THREAD: 1, EMAIL: 2, STUDENT: 3, TYPE: 4,
               ARG1: 5, ARG2: 6, APPROVED: 7, SENT_AT: 8, SYSMSG: 9 };
const TEMPLATE_MAX     = 20;         // 一次最多寄幾封
const TEMPLATE_SENDING = '寄送中';

/**
 * 四種模板。body 是稱呼與署名之間的內文，note 是附加到報名名單備註欄的那一句。
 * needArg：帶入1 空白就不寄，避免寄出「接送人：。」這種信。
 */
const TEMPLATES = {
  '借球拍': {
    body: function (x) {
      return '收到，已幫 ' + x.student + '（' + x.arg1 + '）登記借用羽球拍，' +
             '營隊期間現場會準備好球拍，當天不需要另外攜帶。\n' +
             '如有其他問題，歡迎直接回覆本信。';
    },
    note: function () { return '借拍'; }
  },
  '接送': {
    needArg: '接送人姓名',
    body: function (x) {
      return '收到，已記下 ' + x.student + ' 的接送人：' + x.arg1 + '。' +
             '接送時請接送人向教練報上學員姓名；若臨時有變動，再麻煩回信或在 LINE 群組告知。';
    },
    note: function (x) { return '接送人：' + x.arg1; }
  },
  '身體狀況': {
    needArg: '狀況描述',
    body: function (x) {
      return '收到，已將 ' + x.student + ' 的狀況（' + x.arg1 + '）記錄下來，並轉告帶班教練。' +
             '營隊期間若有任何狀況，我們會第一時間與您聯絡。';
    },
    note: function (x) { return '身體：' + x.arg1 + '（已轉教練）'; }
  },
  '收據': {
    body: function (x) {
      return '收到，我們會為 ' + x.student + ' 開立收據（本營隊無法開立統一發票），' +
             '收據會在營隊期間於接送時現場交給您。\n' +
             '如有其他問題，歡迎直接回覆本信。';
    },
    note: function () { return '需收據'; }
  }
};

/** 取得「模板待寄」分頁，沒有就建立（只寫標題列，不預填任何資料列） */
function getTemplateSheet_() {
  const ss = SpreadsheetApp.openById(CONFIG.SHEET_ID);
  let sheet = ss.getSheetByName(TEMPLATE_SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(TEMPLATE_SHEET_NAME, ss.getNumSheets());
    sheet.getRange(1, 1, 1, TEMPLATE_HEADERS.length).setValues([TEMPLATE_HEADERS]);
    sheet.setFrozenRows(1);
    // threadId 是 16 進位字串，像 19400000000000e5 會被當成科學記號 → 整欄設純文字格式。
    // 只設格式不寫值，不會影響 getLastRow()。
    sheet.getRange(1, TCOL.THREAD + 1, sheet.getMaxRows(), 1).setNumberFormat('@');
  }
  return sheet;
}

/** 標題列與預期不符就 throw。讀錯欄位的後果是寄錯人，寧可整批不寄 */
function assertTemplateHeaders_(tplHead, regHead) {
  TEMPLATE_HEADERS.forEach(function (h, i) {
    const actual = String(tplHead[i] == null ? '' : tplHead[i]).trim();
    if (actual !== h) {
      throw new Error('「' + TEMPLATE_SHEET_NAME + '」第 ' + (i + 1) + ' 欄應為「' + h +
        '」，實際是「' + (actual || '(空白)') + '」。已中止，沒有寄出任何信。');
    }
  });
  [COL.STUDENT, COL.EMAIL, COL.PAYER_NAME, COL.PAYER_EMAIL, COL.NOTES].forEach(function (c) {
    const actual = String(regHead[c] == null ? '' : regHead[c]).trim();
    if (actual !== EXPECTED_HEADERS[c]) {
      throw new Error('「' + CONFIG.SHEET_NAME + '」第 ' + (c + 1) + ' 欄應為「' + EXPECTED_HEADERS[c] +
        '」，實際是「' + (actual || '(空白)') + '」。已中止，沒有寄出任何信。');
    }
  });
}

/** 用姓名＋家長信箱（收信信箱或繳款人信箱）找報名列，回傳 0-based 索引；找不到回 -1 */
function findStudentRow_(rows, student, email) {
  const mail = String(email).trim().toLowerCase();
  if (!student || !mail) return -1;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][COL.STUDENT] || '').trim() !== student) continue;
    if (String(rows[i][COL.EMAIL] || '').trim().toLowerCase() === mail ||
        String(rows[i][COL.PAYER_EMAIL] || '').trim().toLowerCase() === mail) return i;
  }
  return -1;
}

/** 從「王媽媽 <a@b.com>」取出小寫的 a@b.com */
function bareEmail_(v) {
  const s = String(v == null ? '' : v);
  const m = s.match(/<([^<>]+)>\s*$/);
  return (m ? m[1] : s).trim().toLowerCase();
}

/**
 * 信串裡最後一封由這位家長寄來的信；沒有就回 null。
 * 不用 thread.reply()：它回的是「最後一封信的寄件人」，如果我們自己回過，就會寄給自己。
 */
function lastMessageFrom_(threadId, email) {
  if (!threadId) return null;
  let thread = null;
  try { thread = GmailApp.getThreadById(threadId); } catch (e) { Logger.log('讀不到信串：' + e); }
  if (!thread) return null;
  const mail = String(email).trim().toLowerCase();
  const msgs = thread.getMessages();
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (bareEmail_(msgs[i].getFrom()) !== mail) continue;
    const replyTo = bareEmail_(msgs[i].getReplyTo());
    if (!replyTo || replyTo === mail) return msgs[i];
  }
  return null;
}

/** 在備註欄附加一句。「—」是報名時的空值，直接取代；已經有同一句就不重複加 */
function appendNote_(sheet, rowNo, note) {
  const cell = sheet.getRange(rowNo, COL.NOTES + 1);
  const old  = String(cell.getDisplayValue() || '').trim();
  const parts = old.split('；').map(function (s) { return s.trim(); });
  if (parts.indexOf(note) >= 0) return;
  const next = (old && old !== '—') ? old + '；' + note : note;
  cell.setValue(/^[=+\-@]/.test(next) ? "'" + next : next);   // 防公式注入，同 safeCell
}

/**
 * 掃「模板待寄」，把「核准」打勾且還沒寄的列寄出去。由觸發器每 15 分鐘執行，也可手動執行。
 */
function sendApprovedTemplates() {
  const tpl = getTemplateSheet_();
  const isPending = function (r) {
    return r[TCOL.APPROVED] === true && String(r[TCOL.SENT_AT]).trim() === '';
  };
  const lacksTick = function (r) {
    return r[TCOL.APPROVED] === '' && String(r[TCOL.STUDENT]).trim() !== '';
  };
  // 先不拿鎖看一眼：這把鎖跟 doPost 共用，沒事做的時候不要擋到家長報名。
  const peek = tpl.getDataRange().getValues().slice(1);
  if (!peek.some(function (r) { return isPending(r) || lacksTick(r); })) return '沒有待寄的模板回信。';

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return '⏸ 另一個執行正在進行，這次跳過。';
  try {
    const range = tpl.getDataRange();
    const vals  = range.getValues();
    const text  = range.getDisplayValues();     // threadId 等欄位一律讀畫面上的文字
    const reg   = getSheet_();
    const rows  = reg.getDataRange().getValues();
    assertTemplateHeaders_(text[0], rows[0] || []);

    let sent = 0;
    const skipped = [];
    for (let i = 1; i < vals.length; i++) {
      const rowNo = i + 1;
      // insertCheckboxes() 會把值設成 false，所以只對空白的核准欄做
      if (lacksTick(vals[i])) { tpl.getRange(rowNo, TCOL.APPROVED + 1).insertCheckboxes(); continue; }
      if (!isPending(vals[i])) continue;
      if (sent >= TEMPLATE_MAX) { skipped.push('已達單次上限 ' + TEMPLATE_MAX + ' 封，其餘下一輪再寄'); break; }

      const student = text[i][TCOL.STUDENT].trim();
      const email   = text[i][TCOL.EMAIL].trim();
      const type    = text[i][TCOL.TYPE].trim();
      const sysmsg  = text[i][TCOL.SYSMSG].trim();
      const sysCell = tpl.getRange(rowNo, TCOL.SYSMSG + 1);
      const skip = function (why) {
        if (sysmsg !== why) sysCell.setValue(why);
        skipped.push((student || '第 ' + rowNo + ' 列') + '：' + why);
      };

      if (sysmsg.indexOf(TEMPLATE_SENDING) === 0) {
        skipped.push(student + '：上次寄到一半中斷，請查寄件備份；確定沒寄出再清空系統訊息');
        continue;
      }
      const t = Object.prototype.hasOwnProperty.call(TEMPLATES, type) ? TEMPLATES[type] : null;
      if (!t) { skip('類型看不懂：' + safeText(type, 20)); continue; }
      const regIdx = findStudentRow_(rows, student, email);
      if (regIdx < 0) { skip('對不到學員'); continue; }
      const x = {
        student: safeText(student, 20),
        // 借球拍沒填時段就用報名名單上的
        arg1: safeText(text[i][TCOL.ARG1], 200) ||
              (type === '借球拍' ? safeText(rows[regIdx][COL.SLOT], 40) : '')
      };
      if (t.needArg && !x.arg1) { skip('帶入1 沒填（' + t.needArg + '）'); continue; }

      const parent = safeText(rows[regIdx][COL.PAYER_NAME], 20) || '家長';
      const body = parent + ' 您好：\n' + t.body(x) + '\n\n' +
                   'Stay Young 台北羽球冬令營\n' + CONFIG.REPLY_EMAIL;
      let how;
      try {
        assertSenderAlias_();
        const msg = lastMessageFrom_(text[i][TCOL.THREAD].trim(), email);
        sysCell.setValue(TEMPLATE_SENDING);
        SpreadsheetApp.flush();
        if (msg) {
          msg.reply(body, { from: CONFIG.REPLY_EMAIL, replyTo: CONFIG.REPLY_EMAIL,
                            name: 'Stay Young 台北羽球冬令營' });
          how = '已回在原信串';
        } else {
          sendMail_({ to: email, subject: 'Re: 【台北羽球冬令營】', body: body,
                      name: 'Stay Young 台北羽球冬令營' });
          how = '找不到原信串，已另寄新信';
        }
      } catch (mailErr) {
        skip('寄送失敗，下一輪再試：' + safeText(mailErr.message, 150));
        continue;
      }
      sent++;
      tpl.getRange(rowNo, TCOL.SENT_AT + 1).setValue(
        Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm'));
      try {
        appendNote_(reg, regIdx + 1, t.note(x));
      } catch (noteErr) {
        how += '；備註沒寫進報名名單，請手動補：' + t.note(x);
        Logger.log('備註寫入失敗：' + noteErr);
      }
      sysCell.setValue(how);
      SpreadsheetApp.flush();
    }

    const msg = '模板回信寄出 ' + sent + ' 封' +
                (skipped.length ? '｜' + skipped.join(' / ') : '');
    Logger.log(msg);
    return msg;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 安裝「每 15 分鐘跑一次 sendApprovedTemplates」的觸發器，並確保「模板待寄」分頁存在。
 * 只刪同名的舊觸發器，不動 autoConfirmPaid 與 dailyBackup。
 */
function installTemplateTrigger() {
  getTemplateSheet_();
  let removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sendApprovedTemplates') { ScriptApp.deleteTrigger(t); removed++; }
  });
  ScriptApp.newTrigger('sendApprovedTemplates').timeBased().everyMinutes(15).create();
  const msg = '✅ 已建立每 15 分鐘執行 sendApprovedTemplates 的觸發器' +
              (removed ? '（先刪掉 ' + removed + ' 個舊的同名觸發器）' : '') + '。';
  Logger.log(msg);
  return msg;
}

// ══════════════════════════════════════════
// 候補遞補通知（有人取消、釋出名額時手動執行）
//
// 候補信向家長承諾「若有名額釋出，我們將立即以 email 通知您」。這支就是那封。
// 用法：① 先把該列「狀態」從「候補」改成「正取」 ② sendPromotionNotice('張小明')
// 刻意要求先改狀態再寄：寄信與名額是兩件事，先改狀態才不會寄完發現名額又被搶走。
// 重跑保護：寄過會在「系統訊息」留註記。
// ══════════════════════════════════════════
function sendPromotionNotice(studentName) {
  if (!studentName) throw new Error('請傳入學員姓名，例如 sendPromotionNotice("張小明")');
  const sheet = getSheet_();
  const rows  = sheet.getDataRange().getValues();
  const MARK  = '遞補通知已寄';
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[COL.STUDENT]).trim() !== String(studentName).trim()) continue;
    const status = String(r[COL.STATUS]).trim();
    if (status !== '正取') {
      return '⏸ ' + studentName + ' 目前狀態是「' + (status || '(空白)') + '」。\n' +
             '請先把「狀態」欄改成「正取」再執行，這樣才不會通知完名額又被佔走。';
    }
    const sysmsg = String(r[SYSMSG_COL - 1] || '');
    if (sysmsg.indexOf(MARK) >= 0) {
      return '⏸ ' + studentName + ' 的遞補通知先前已寄過，這次不重寄。';
    }
    const to = String(r[COL.EMAIL] || '').trim();
    if (!to) return '❌ 找到 ' + studentName + '，但「收信信箱」是空的。';
    const venuePending = !VENUE_CONFIRMED;
    const body =
'您好：\n' +
'\n' +
safeText(r[COL.STUDENT], 20) + ' 的候補已遞補成功，正式取得 ' +
  safeText(r[COL.SLOT], 40) + ' 的名額。\n' +
'\n' +
'── 報名資訊 ──\n' +
'營隊：' + CONFIG.CAMP_NAME + '\n' +
'日期：' + CONFIG.CAMP_DATE + '\n' +
'時段：' + safeText(r[COL.SLOT], 40) + '\n' +
'狀態：正取（由候補遞補）\n' +
'\n' +
'── 接下來的流程 ──\n' +
(venuePending
  ? '1. 本營隊已向場地單位預定該週場地；依校方場地借用作業規定，\n' +
    '　 正式使用確認須於 12/25 回覆。在此之前不會收取任何費用\n' +
    '2. 場地正式確認且達開班標準後，我們才會寄送「繳費通知」至繳款人信箱\n' +
    '3. 依通知的帳號完成轉帳繳費後即確認錄取\n' +
    '4. 開課前會再寄送行前通知信\n'
  : '1. 我們會寄送「繳費通知」至繳款人信箱\n' +
    '2. 依通知的帳號完成轉帳繳費後即確認錄取\n' +
    '3. 開課前會再寄送行前通知信\n') +
'\n' +
'您報名時填寫的資料我們都留著，不需要重新填表。\n' +
'若這段時間已經另有安排、不再需要這個名額，請回覆本信告知，\n' +
'我們會把名額讓給下一位候補的孩子。' + lineSection() + '\n' +
'Stay Young 台北羽球冬令營\n' +
CONFIG.REPLY_EMAIL;
    sendMail_({
      to: to,
      subject: '【' + CONFIG.CAMP_NAME + '】候補遞補成功通知',
      body: body,
      replyTo: CONFIG.REPLY_EMAIL,
      name: 'Stay Young 台北羽球冬令營'
    });
    sheet.getRange(i + 1, SYSMSG_COL).setValue(
      (sysmsg ? sysmsg + '；' : '') + MARK + ' ' +
      Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm'));
    return '✅ 遞補通知已寄給 ' + to + '（' + studentName + '）';
  }
  return '❌ 找不到學員「' + studentName + '」。請確認姓名與 Sheet 上完全一致。';
}

// ══════════════════════════════════════════
// 行前通知信（開課前 3 天手動執行，不設自動觸發）
//
// ⚠️ PRECAMP_ENTRY_NOTE 是「進場動線提醒」。留空字串整段會自動省略，
//    不會寄出「待填」字樣。拿到實際動線後填進去就好。
// ══════════════════════════════════════════
const PRECAMP_ENTRY_NOTE = '';

/** 時段 → 當日時間文字 */
function slotScheduleText_(s) {
  if (s === SLOT_AM)   return '早上班 09:00–12:00';
  if (s === SLOT_PM)   return '下午班 14:00–17:00';
  if (s === SLOT_FULL) return '整天班 09:00–17:00（含午休）';
  return String(s || '');
}

/** 行前信的 LINE 段落（未填真值整段省略，與 lineSection() 同策略） */
function preCampLineSection_() {
  const url = String(CONFIG.LINE_GROUP_URL || '').trim();
  if (!url || url.indexOf('http') !== 0) return '';
  return '\n■ 家長 LINE 社群\n' +
         '每天課後會分享訓練重點與照片，還沒加入請點：\n' + url + '\n';
}

/**
 * 組行前通知信內容。純粹吃一列資料，不碰 Sheet、不寄信，方便單獨驗證。
 * 回傳 { subject, body }
 */
function buildPreCampMail(row) {
  const student = safeText(row[COL.STUDENT], 20);
  const payer   = safeText(row[COL.PAYER_NAME], 20) || '家長';
  const slot    = String(row[COL.SLOT] || '').trim();
  const fullDay = slot === SLOT_FULL;
  const lunch   = String(row[COL.LUNCH] || '');
  const diet    = String(row[COL.DIET] || '').trim();
  // 本營隊午餐費已併入轉帳金額 → 第一天不用帶現金（與清大兩站相反）
  const hasMeal = fullDay && lunch.indexOf('代訂') >= 0;
  const ref     = String(row[COL.REFERRER] || '').trim();
  const hasRef  = ref !== '' && ref !== '—';
  const entryNote = String(PRECAMP_ENTRY_NOTE || '').trim();

  const body =
payer + ' 您好：\n' +
'\n' +
student + ' 報名的台北羽球冬令營（' + slotScheduleText_(slot) + '）即將開始，\n' +
'以下是開課前需要知道的事。\n' +
'\n' +
'■ 日期與時間\n' +
CONFIG.CAMP_DATE + '，共四天\n' +
'您的時段：' + slotScheduleText_(slot) + '\n' +
'每日 08:30 開放報到。\n' +
'最早 08:00 可送達、最晚 18:00 前接回，延長時段由教練在場照管，不另收費。\n' +
'\n' +
'■ 上課地點\n' +
'國立台灣大學 綜合體育館（台北市大安區羅斯福路四段 1 號）\n' +
(entryNote ? entryNote + '\n' : '') +
'全程室內，不受天候影響。\n' +
'\n' +
'■ 請準備\n' +
'・好活動的運動服\n' +
'・室內運動鞋（請勿穿外出鞋進場）\n' +
'・水壺\n' +
'・球拍可自備；沒有的話現場有球拍可借，羽球由營隊提供\n' +
'\n' +
'■ 第一天請記得\n' +
(hasMeal
  ? '・您已代訂午餐，費用已併入先前的轉帳金額，第一天不需準備現金\n'
  : (fullDay ? '・整天班請自行準備午餐，或安排外出用餐\n' : '')) +
(hasRef
  ? '・推薦人優惠將於報到處以現金退還，不需另外申請\n'
  : '') +
'・營隊紀念衫於第一天發放\n' +
'・第一天由教練現場看程度分組，第一次拿拍也沒問題\n' +
(diet && diet !== '—' && diet !== '無'
  ? '・您填寫的飲食禁忌（' + safeText(diet, 200) + '）已交給現場人員，如有變動請報到時告知\n'
  : '') +
'・身體狀況如有變動，請報到時告知教練\n' +
preCampLineSection_() +
'\n' +
'■ 停課與請假\n' +
'颱風、天災依台北市政府停班停課公告辦理。\n' +
'臨時請假請回信告知。\n' +
'\n' +
'如有任何問題，請回信至 ' + CONFIG.REPLY_EMAIL + '。\n' +
'球場見！\n' +
'\n' +
'Stay Young 台北羽球冬令營';

  return { subject: '【台北羽球冬令營】行前通知｜1/25（一）開課，請先看這封', body: body };
}

/** 預覽：拿第一位「正取」的資料組信，只寄給自己。不寫 Sheet。永遠安全。 */
function previewPreCampNotice() {
  const rows = getSheet_().getDataRange().getValues();
  let sample = null;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][COL.STATUS]).trim() === '正取') { sample = rows[i]; break; }
  }
  if (!sample) throw new Error('目前沒有狀態為「正取」的報名，無法產生預覽。');
  const mail = buildPreCampMail(sample);
  const to = Session.getEffectiveUser().getEmail();
  sendMail_({
    to: to,
    subject: '【預覽】' + mail.subject,
    body: '這是預覽，只寄給你自己，Sheet 沒有被寫入任何資料。\n' +
          '取樣對象：' + safeText(sample[COL.STUDENT], 20) +
          '（' + safeText(sample[COL.SLOT], 40) + '）\n' +
          '───────────\n\n' + mail.body,
    replyTo: CONFIG.REPLY_EMAIL,
    name: 'Stay Young 台北羽球冬令營'
  });
  return '預覽信已寄至 ' + to;
}

/** 正式寄送：挑「正取」且尚未寄過行前通知的人，寄到收信信箱並回填時間戳。重跑不重寄。 */
function sendPreCampNotice() {
  const sheet = getSheet_();
  const rows = sheet.getDataRange().getValues();
  let sent = 0, skipped = 0, failed = 0;
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (String(r[COL.STATUS]).trim() !== '正取') { skipped++; continue; }
    if (String(r[PRECAMP_COL - 1] || '').trim() !== '') { skipped++; continue; }
    const to = String(r[COL.EMAIL] || '').trim();
    if (!to) { skipped++; continue; }
    const mail = buildPreCampMail(r);
    try {
      sendMail_({
        to: to,
        subject: mail.subject,
        body: mail.body,
        replyTo: CONFIG.REPLY_EMAIL,
        name: 'Stay Young 台北羽球冬令營'
      });
    } catch (err) {
      // 寄失敗就不回填，下次重跑會再試一次
      Logger.log('行前通知寄送失敗（第 ' + (i + 1) + ' 列）：' + err);
      failed++;
      continue;
    }
    sheet.getRange(i + 1, PRECAMP_COL)
         .setValue(Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm'));
    sent++;
  }
  const msg = '行前通知：已寄 ' + sent + ' 封，略過 ' + skipped + ' 筆' +
              (failed ? '，失敗 ' + failed + ' 筆（詳見執行記錄，未回填，重跑會再試）' : '') + '。';
  Logger.log(msg);
  return msg;
}

// ══════════════════════════════════════════
// 每日自動備份
//
// 安裝方式（擇一）：
//   A. 【建議】在上方函式下拉選單選 installDailyBackupTrigger 按執行，一次就裝好。
//   B. 手動：左側「觸發條件」→ 新增 → dailyBackup／時間驅動／日計時器／23:00–00:00
// ══════════════════════════════════════════

/**
 * 一鍵安裝每日備份觸發條件（每天 23:00–00:00 之間跑一次 dailyBackup）。
 * 會先刪掉既有的 dailyBackup 觸發條件，重複執行不會裝出兩個。
 */
function installDailyBackupTrigger() {
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyBackup') { ScriptApp.deleteTrigger(t); removed++; }
  });
  ScriptApp.newTrigger('dailyBackup').timeBased().atHour(23).everyDays(1).create();
  var msg = '已安裝每日備份觸發條件（每天 23:00–00:00）' +
            (removed ? '，並清掉 ' + removed + ' 個舊的。' : '。');
  Logger.log(msg);
  return msg;
}

/** 檢查目前裝了哪些觸發條件（隨時可安全執行） */
function listTriggers() {
  var lines = ScriptApp.getProjectTriggers().map(function (t) {
    return t.getHandlerFunction() + '（' + t.getEventType() + '）';
  });
  var msg = lines.length ? '目前的觸發條件：\n' + lines.join('\n') : '目前沒有任何觸發條件。';
  Logger.log(msg);
  return msg;
}

/** 備份資料夾名稱。必須與另外兩站分開，否則各站的 slice(14) 會互刪對方的備份 */
const BACKUP_FOLDER_NAME = 'StayYoung 報名備份_羽球';

/** 取得備份資料夾；新建時直接設成私有 */
function getBackupFolder_() {
  const it = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  if (it.hasNext()) return it.next();
  const folder = DriveApp.createFolder(BACKUP_FOLDER_NAME);
  folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
  return folder;
}

function dailyBackup() {
  const folder = getBackupFolder_();
  const src = DriveApp.getFileById(CONFIG.SHEET_ID);
  const stamp = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyyMMdd');
  const copy = src.makeCopy('【備份】台北羽球冬令營報名_' + stamp, folder);

  // ⚠️ 備份副本會繼承來源 Sheet 的共用設定。來源如果曾經開過「知道連結的人可查看」，
  //    副本就會跟著開，等於把整份報名個資多複製一份到外面看得到的地方。
  //    這裡每次都明確壓成私有，不倚賴繼承。
  copy.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);

  const files = folder.getFiles();
  const list = [];
  while (files.hasNext()) list.push(files.next());
  list.sort((a, b) => b.getDateCreated() - a.getDateCreated());
  list.slice(14).forEach(f => f.setTrashed(true));
  return copy.getId();
}

// ══════════════════════════════════════════
// 個資保護：權限稽核與保留期限
//
// 這一區的函式都可以隨時手動執行。
// checkPrivacy() 唯讀，不動任何東西；
// lockDownSharing() 會改共用設定；
// purgeOldData() 會刪資料，預設是試算模式。
// ══════════════════════════════════════════

/** 把 Drive 的共用設定翻成看得懂的字，並判斷是否安全 */
function describeSharing_(file) {
  var access, perm;
  try {
    access = String(file.getSharingAccess());
    perm = String(file.getSharingPermission());
  } catch (e) {
    return { safe: false, text: '讀不到共用設定：' + e.message };
  }
  // PRIVATE 以外都代表「不用被邀請也可能看得到」，對報名個資來說一律視為不安全
  var safe = (access === 'PRIVATE');
  return { safe: safe, access: access, permission: perm, text: access + ' / ' + perm };
}

/**
 * 個資保護稽核。唯讀，不寫不刪不寄信，隨時可以跑。
 *
 * 檢查三件事：
 * 1. 報名 Sheet 有沒有被設成「知道連結的人可以看」
 * 2. 每日備份的副本有沒有跟著外流
 * 3. 除了你自己以外，還有誰有存取權
 */
function checkPrivacy() {
  const out = ['── 個資保護稽核 ──'];

  // 1. 報名 Sheet
  try {
    const sheetFile = DriveApp.getFileById(CONFIG.SHEET_ID);
    const s = describeSharing_(sheetFile);
    out.push((s.safe ? '✅' : '🔴') + ' 報名 Sheet 共用狀態：' + s.text);
    if (!s.safe) {
      out.push('   ⚠️ 任何拿到連結的人都可能看到全部報名個資。請執行 lockDownSharing() 收緊。');
    }
    const editors = sheetFile.getEditors().map(function (u) { return u.getEmail(); });
    const viewers = sheetFile.getViewers().map(function (u) { return u.getEmail(); });
    out.push('   個別授權：編輯者 ' + editors.length + ' 人' +
             (editors.length ? '（' + editors.join('、') + '）' : '') +
             '、檢視者 ' + viewers.length + ' 人' +
             (viewers.length ? '（' + viewers.join('、') + '）' : ''));
    out.push('   ※ 這些是被個別邀請的帳號，確認每一個都是現在還需要看資料的人。');
  } catch (e) {
    out.push('🔴 無法讀取報名 Sheet：' + e.message);
  }

  // 2. 備份資料夾與副本
  try {
    const it = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
    if (!it.hasNext()) {
      out.push('⚠️ 找不到備份資料夾「' + BACKUP_FOLDER_NAME + '」——每日備份可能還沒跑過。');
    } else {
      const folder = it.next();
      const f = describeSharing_(folder);
      out.push((f.safe ? '✅' : '🔴') + ' 備份資料夾共用狀態：' + f.text);
      const files = folder.getFiles();
      let total = 0, bad = 0;
      const badNames = [];
      while (files.hasNext()) {
        const file = files.next();
        total++;
        const d = describeSharing_(file);
        if (!d.safe) { bad++; if (badNames.length < 5) badNames.push(file.getName()); }
      }
      out.push((bad === 0 ? '✅' : '🔴') + ' 備份副本 ' + total + ' 份，其中 ' + bad + ' 份是對外可見的' +
               (badNames.length ? '（例如：' + badNames.join('、') + '）' : ''));
      if (bad > 0) out.push('   ⚠️ 執行 lockDownSharing() 會把它們全部壓成私有。');
    }
  } catch (e) {
    out.push('🔴 無法檢查備份：' + e.message);
  }

  // 3. 保留期限
  try {
    const sheet = getSheet_();
    const n = Math.max(0, sheet.getLastRow() - 1);
    const purgeAt = new Date(CONFIG.DATA_PURGE_AFTER);
    const days = Math.ceil((purgeAt - new Date()) / 86400000);
    out.push('ℹ️ 目前保有 ' + n + ' 筆報名個資；依報名表的告知，應於 ' +
             Utilities.formatDate(purgeAt, 'Asia/Taipei', 'yyyy/MM/dd') + ' 前刪除（' +
             (days >= 0 ? '還有 ' + days + ' 天' : '已逾期 ' + (-days) + ' 天') + '）。');
    if (days < 0) out.push('   🔴 已超過告知的保留期限，請執行 purgeOldData(true) 刪除。');
  } catch (e) {
    out.push('⚠️ 無法統計筆數：' + e.message);
  }

  // 4. 提醒無法從程式端檢查的部分
  out.push('');
  out.push('以下無法用程式檢查，請自行確認：');
  out.push('  · Apps Script 部署的「誰可以存取」必須是「所有人」，報名才收得到。');
  out.push('    這是必要的，但它只開放「送出報名」，本後端沒有任何讀取個資的對外端點。');
  out.push('  · 招生狀況查詢（action:progress）只回各時段人數，不含任何個資。');

  const msg = out.join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * 一鍵收緊共用設定：報名 Sheet、備份資料夾、所有備份副本一律改成「只有我」。
 *
 * 不會動「個別邀請」的編輯者／檢視者——那是你自己加的人，要移除請到 Sheet 上手動處理，
 * 程式亂踢人會把協作者一起踢掉。
 */
function lockDownSharing() {
  const done = [];
  try {
    DriveApp.getFileById(CONFIG.SHEET_ID)
            .setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    done.push('✅ 報名 Sheet 已設為私有');
  } catch (e) {
    done.push('🔴 報名 Sheet 設定失敗：' + e.message);
  }
  try {
    const it = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
    if (!it.hasNext()) {
      done.push('⚠️ 沒有備份資料夾，略過');
    } else {
      const folder = it.next();
      folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
      let n = 0;
      const files = folder.getFiles();
      while (files.hasNext()) {
        files.next().setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
        n++;
      }
      done.push('✅ 備份資料夾與 ' + n + ' 份副本已設為私有');
    }
  } catch (e) {
    done.push('🔴 備份設定失敗：' + e.message);
  }
  const msg = done.join('\n');
  Logger.log(msg);
  return msg;
}

/**
 * 依報名表的個資告知刪除報名資料（活動結束後六個月內）。
 *
 * ⚠️ 這是不可逆操作，所以預設只試算不刪：
 *      purgeOldData()      → 只告訴你會刪幾筆，不動資料
 *      purgeOldData(true)  → 真的刪
 *
 * 刪除範圍：報名 Sheet 的所有資料列（不含標題）＋ 備份資料夾內所有副本。
 * 只有在超過 CONFIG.DATA_PURGE_AFTER 之後才會真的執行，避免營期中誤觸。
 */
function purgeOldData(reallyDelete) {
  const purgeAt = new Date(CONFIG.DATA_PURGE_AFTER);
  const now = new Date();
  const sheet = getSheet_();
  const rows = Math.max(0, sheet.getLastRow() - 1);

  let backupCount = 0;
  const it = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  const folder = it.hasNext() ? it.next() : null;
  if (folder) {
    const files = folder.getFiles();
    while (files.hasNext()) { files.next(); backupCount++; }
  }

  const header = '保留期限：' + Utilities.formatDate(purgeAt, 'Asia/Taipei', 'yyyy/MM/dd') +
                 '\n報名資料 ' + rows + ' 筆、備份副本 ' + backupCount + ' 份';

  if (now < purgeAt) {
    const msg = header + '\n\n⛔ 尚未到期，不執行刪除。' +
                '\n（真的要提前刪除，請先改 CONFIG.DATA_PURGE_AFTER）';
    Logger.log(msg);
    return msg;
  }
  if (!reallyDelete) {
    const msg = header + '\n\n🔍 試算模式：上述資料「會」被刪除。' +
                '\n確認無誤後，執行 purgeOldData(true) 才會真的刪。';
    Logger.log(msg);
    return msg;
  }

  if (rows > 0) sheet.deleteRows(2, rows);
  if (folder) {
    const files = folder.getFiles();
    while (files.hasNext()) files.next().setTrashed(true);
  }
  const msg = header + '\n\n🗑 已刪除：報名資料 ' + rows + ' 筆、備份副本 ' + backupCount + ' 份。' +
              '\n（Drive 的檔案在垃圾桶內仍可救回，確定不需要請一併清空垃圾桶。）';
  Logger.log(msg);
  return msg;
}

// ══════════════════════════════════════════
// 取消開班通知（未達開班門檻時手動執行）
//
// 用法：sendCancelNotice('上午班（09:00–12:00）')
//       只通知該時段的報名者；不傳參數會擋下來，避免誤發給全部人。
// ══════════════════════════════════════════

// ══════════════════════════════════════════
// 取消開班通知（未達開班門檻時手動執行）
// ══════════════════════════════════════════
function sendCancelNotice(sessionName) {
  if (!sessionName) throw new Error('請傳入梯次名稱，例如 sendCancelNotice("第一梯 2027/1/25–1/28")');
  const sheet = getSheet_();
  const rows = sheet.getDataRange().getValues();
  let sent = 0;
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][COL.SESSION]).trim() !== String(sessionName).trim()) continue;
    if (String(rows[i][COL.STATUS]).trim() === '已取消通知') continue;
    sendMail_({
      to: rows[i][COL.EMAIL],
      subject: '【' + CONFIG.CAMP_NAME + '】' + sessionName + ' 未達開班人數通知',
      body:
'您好：\n\n' +
'感謝您為 ' + rows[i][COL.STUDENT] + ' 報名 ' + CONFIG.CAMP_NAME + '（' + sessionName + '）。\n\n' +
'很遺憾，本梯次報名人數未達開班標準，經評估後將不予開班，在此向您致上最深的歉意。\n\n' +
'由於本營隊採「確認開班後才收費」的方式，您並未被收取任何費用，無需辦理退費手續。\n\n' +
'若後續有加開梯次或其他營隊資訊，我們會第一時間通知您。\n' +
'造成您的不便，我們深感抱歉。\n\n' +
'Stay Young 運動團隊\n' + CONFIG.REPLY_EMAIL,
      replyTo: CONFIG.REPLY_EMAIL,
      name: 'Stay Young 運動團隊'
    });
    sheet.getRange(i + 1, COL.STATUS + 1).setValue('已取消通知');
    sent++;
  }
  return sent + ' 封已寄出';
}
