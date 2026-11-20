# ZTMY TV 電台時刻表

依 YouTube「ステーション」電台的固定播放順序與各影片時長，推算「某個時間正在播哪支影片／哪一首」，並可反查某首曲子何時會播。
**非官方粉絲製作，與ずっと真夜中でいいのに。（ZUTOMAYO）及其相關單位、YouTube 無關。**

## 1. 檔案說明

| 檔案 | 做什麼 |
|---|---|
| `index.html` | 網頁結構（分頁、頁尾的位置） |
| `style.css` | 外觀 |
| `app.js` | 全部邏輯：推算、畫面、你的紀錄、反推時長（開頭有閱讀順序） |
| `data.json` | 資料：影片順序、曲目、時長、基準點、一輪總長、API 資料更新日 |
| `fetch_durations.py` | 向 YouTube Data API 取得影片 ID／時長／曲目起點，寫回 `data.json`；內有 `LOOP_SECONDS`、`TRACKS_FIX`、`KNOWN_ADD`、`NON_SONG_NAMES` 四個可手動調整的設定 |
| `build_playlist.py` | 一次性：Excel(`ZTMY_TV.xlsx`) → `data.json`（之後不需要再跑） |
| `probe_station.py` | 實驗：API 能不能讀到「Station 現在播哪一支」 |
| `CHANGELOG.md` | 每一版改了什麼、為什麼 |

## 2. 資料怎麼流動

```
ZTMY_TV.xlsx ──build_playlist.py──▶ data.json ◀──fetch_durations.py── YouTube Data API
                                       │
                          (你在網頁「補資料」記錄 → 匯出 data.json 覆蓋)
                                       ▼
                       index.html + app.js 讀取 data.json 顯示
```
- **推算原理**：電台是固定順序循環。`位置 = (現在時間 − 基準時間) 取餘數(一輪總長)`，再用各影片累積時長查出是哪一支。
- 非公開、只存在於 Station 的影片(`#4 #6 #7 #12 #18 #41 #43 #67` 等)，時長靠你記錄「影片開始時間」反推。
- 你在網頁上的記錄存在**瀏覽器**(`localStorage`)，不會自動進入 `data.json`；要「匯出 data.json」覆蓋專案裡的檔案，才會成為正式資料。

## 2.5 影片抓錯版本（時長不對）怎麼辦

1. 跑 `python fetch_durations.py --nosearch`，看報告的「同一支影片有多個候選」與「時長不到 90 秒」。
2. 找到電台實際播的那支影片，複製網址 `v=` 後面的 ID，在專案資料夾建立／編輯 `overrides.json`：`{"17": "影片ID"}`（17 換成 `data.json` 裡的影片 id），再重跑腳本。
3. 找不到（例如電台限定版本）：到網頁「補資料」，**取消勾選「只顯示缺資料的」**，在該影片的「時長」欄手動輸入。匯出 `data.json` 後，腳本不會再覆蓋這個手動值。
4. 一輪的總時長 = 所有影片時長加總。**只要有一支抓錯，剩下未知影片的估計值就會跟著偏**，所以要先確認已知時長沒有異常。

## 3. 本機使用

```
python -m http.server 8000      # 在專案資料夾執行，然後開 http://localhost:8000
```
本機自動是「編輯模式」(有「校準」「補資料」分頁)。關機後要重新執行上面這行。

更新資料（至少每 30 天一次，見第 6 節）：
```
set YT_API_KEY=你的金鑰          # Windows cmd；Mac/Linux 用 export
python fetch_durations.py --nosearch
```

## 4. 用 Git 記錄修改（VS Code）

1. 安裝 Git：https://git-scm.com/downloads ，重開 VS Code。
2. 左側「原始檔控制」→「初始化存放庫」。
3. 在訊息欄輸入說明（例如 `v18 baseline`）→「提交」。之後每次改完都提交一次，就能在「原始檔控制」逐行看差異、退回舊版。
4. 提交前先看一下變更清單，**確認沒有金鑰**（`.gitignore` 已排除常見檔名，但仍請自己確認）。

## 5. 公開到網路（GitHub Pages，免費）

1. 註冊 GitHub 帳號。
2. VS Code「原始檔控制」→「發佈到 GitHub」→ 選 **Public**（免費方案的 GitHub Pages 需要公開儲存庫）。
3. GitHub 網頁 → 該儲存庫 → Settings → Pages → Source 選「Deploy from a branch」→ Branch 選 `main`、資料夾 `/ (root)` → Save。
4. 約 1～2 分鐘後會出現網址：`https://你的帳號.github.io/儲存庫名稱/`。手機、電腦都能開，**你的電腦不用開著**。
5. 之後更新：本機改完 → 提交 → 「同步變更／推送」，網站會自動更新。
6. **誰能改**：只有你與你在 Settings → Collaborators 邀請的人能推送變更。一般訪客只能看，他們在網頁上的記錄只存在他們自己的瀏覽器。
7. 公開網站預設隱藏「校準」「補資料」。要在手機或別台電腦記錄：網址後面加 `#edit`（關閉用 `#view`）。
- 其他選擇：Netlify、Cloudflare Pages 也能託管；若想讓程式碼不公開，需要確認該平台目前的免費方案規則（GitHub Pages 的私有儲存庫需付費方案，且網站本身仍是公開的）。

## 6. 風險與警語（請讀）

- **不是即時資料**：這是推算。電台影片未必與你看到的同步（播放器延遲可達數秒到數十秒）、記錄是手按的、部分時長仍是估計值。網站已在頁尾與黃色提示標明。
- **YouTube API 資料需定期刷新**：依 YouTube API 政策，用 API 取得的資料儲存超過 30 天需刷新或刪除。公開網站的 `data.json` 含影片 ID／時長，請**至少每 30 天重跑一次 `fetch_durations.py` 並重新上傳**。`data.json` 的 `fetched_at` 記錄更新日；超過 30 天網頁會自動顯示警告。(Station 限定影片的時長是你自己量的，不屬於 API 資料。)
- **金鑰**：API 金鑰只放在環境變數 `YT_API_KEY`，**絕對不要寫進任何檔案或上傳到 GitHub**。網站本身不需要金鑰。若金鑰曾外流，到 Google Cloud 主控台「輪替金鑰」，再更新環境變數即可，其他都不用改。
- **版權／商標**：本站只含曲名、順序、時長等事實性資訊與自製程式，不含歌詞、圖片、影片檔。請勿加入官方 logo 或圖片；不要放廣告或收費（GitHub Pages 條款限制商業使用）。以上不是法律意見。
- **隱私**：網頁載入時會向 worldtimeapi.org、timeapi.io、cloudflare.com 查詢標準時間以校正誤差，並載入 Google Fonts；對方看得到訪客 IP。頁尾已說明。
- **你的記錄會消失**：記錄只存在該瀏覽器。清除瀏覽資料、換瀏覽器或無痕視窗都看不到。請用「補資料 → 備份紀錄」定期下載 `ztmy-records.json`（已被 `.gitignore` 排除，不會被上傳）。
- **官方改順序**：電台順序若被官方更動，推算會整個偏掉；請用「校準」重設基準點、必要時調整 `data.json` 的 `videos` 順序。

## 7. 想學程式，可以這樣讀

1. 先看 `data.json` 的結構（`videos` → `tracks`），這是整個專案的「資料」。
2. 讀 `app.js` 的 `//CORE` 區塊：`build`、`locate`、`nextAt` 只有幾行，卻是整個推算的核心。
3. 再讀 `solveObs`（反推時長，數學部分）與 `applyPatch`（把你的紀錄套上去）。
4. 最後讀 `renderNow` → `init` → `main`，看資料如何變成畫面。
5. 搭配 `CHANGELOG.md` 與 Git 的歷史，看每個功能是怎麼一步步加上去的。
