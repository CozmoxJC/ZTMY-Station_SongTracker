# ZTMY TV 電台時刻表（非官方粉絲製作）

依 ZUTOMAYO「ZTMY TV」24 小時電台的固定播放順序與影片時長，推算「現在／某時間播什麼」。
與 ずっと真夜中でいいのに。及 YouTube 無關。

## 檔案
| 檔案 | 用途 |
|---|---|
| `index.html` / `style.css` / `app.js` | 網頁（結構／樣式／邏輯） |
| `data.json` | 影片、曲目、時長（**請放你自己那份有真實時長的**） |
| `fetch_durations.py` | 用 YouTube API 更新 `data.json`（需環境變數 `YT_API_KEY`） |
| `build_playlist.py` | xlsx → 最初的 `data.json`（一次性） |
| `overrides.json` | 找不到的影片手動指定 YouTube ID（可選） |
| `.github/workflows/refresh-data.yml` | 每週自動更新 `data.json` |
| `CHANGELOG.md` | 每個版本做了什麼／為什麼 |

## 本機執行
```
python -m http.server 8000      # 然後開 http://localhost:8000 （本機永遠是編輯模式）
```
手動更新資料：
```
set YT_API_KEY=你的金鑰          # Windows；Mac/Linux 用 export
python fetch_durations.py
```

## 第一次上 GitHub（逐步）
1. 安裝 Git，在專案資料夾開終端機：
   ```
   git init
   git add .
   git commit -m "v28：初始版本"
   ```
2. GitHub 網站 → New repository → 名稱 `ztmy-radio` → Public（不要勾 README）。
3. 照頁面指示：
   ```
   git remote add origin https://github.com/你的帳號/ztmy-radio.git
   git branch -M main
   git push -u origin main
   ```
4. Settings → Pages → Source 選 `Deploy from a branch`，Branch 選 `main` / `/ (root)` → Save。約 1 分鐘後得到網址。
5. 自動更新：Settings → Secrets and variables → Actions → New repository secret，名稱 `YT_API_KEY`，值貼金鑰。之後可在 Actions 頁面手動 Run workflow 測試。

## 日常更新
```
git add .
git commit -m "做了什麼／為什麼"
git push
```
同時在 `CHANGELOG.md` 加一筆。出問題可用 `git log` 找版本、`git revert` 退回。

## 編輯模式
公開網站預設隱藏「校準」「補資料」；網址後加 `#edit` 開啟、`#view` 關閉。
記錄只存在你自己的瀏覽器（localStorage）。要讓所有人生效：「備份紀錄」→ 併進 `data.json` → commit、push。

## 注意
- **金鑰絕不能寫進任何檔案或 commit。** 只放環境變數／GitHub Secrets。
- 依 YouTube API 政策，API 資料需 30 天內刷新（自動更新已涵蓋）。
