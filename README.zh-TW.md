<div align="center">

<h1>jankback ⏪</h1>

<p align="center">
  <img src="https://img.shields.io/badge/%E9%81%A9%E7%94%A8-Phaser%20%C2%B7%20three.js%20%C2%B7%20canvas%20%E9%81%8A%E6%88%B2-c0392b?style=for-the-badge" alt="適用: Phaser · three.js · canvas 遊戲">
  <img src="https://img.shields.io/badge/%E9%8C%84%E8%A3%BD%E6%AA%94-%E4%B8%80%E5%80%8B%E5%B0%8F%20JSON%20%E6%AA%94-2f81c1?style=for-the-badge" alt="錄製檔: 一個小 JSON 檔">
  <img src="https://img.shields.io/badge/%E6%B8%AC%E8%A9%A6%E8%80%85%E8%A6%81%E5%AE%89%E8%A3%9D-%E4%B8%8D%E7%94%A8-3d8b5f?style=for-the-badge" alt="測試者要安裝: 不用">
  <img src="https://img.shields.io/badge/%E6%8E%88%E6%AC%8A-MIT-30363d?style=for-the-badge" alt="授權: MIT">
</p>

<h3><a href="README.md">English</a> | 繁體中文</h3>

測試者玩你的網頁遊戲，遇到 bug，傳<b>一個小檔案</b>給你。<br>
你打開它，就能在執行中的遊戲裡逐格看同一個 bug 再發生一次。

<br>

![播放器：遊戲停在分數剛變成 Infinity 之後，下方時間軸有按鍵、標記和每格時間](docs/player.png)

</div>

錄製檔不是影片。它記的是玩家做了什麼，以及遊戲得到了什麼：操作、亂數、每一格的長度、每個檔案何時載入完成。重播時會用這些資料執行你真正的遊戲，所以你可以停在任何一格，用瀏覽器的開發者工具查看。

適用 Phaser、three.js，以及其他用 canvas 繪圖的遊戲。測試者不用安裝任何東西。

## 功能特色 🎯

- [x] 頁面只要加**一行 script**，沒有人錄製時它什麼都不做
- [x] 測試者在出問題的當下按「**壞掉了！**」，再補幾句話
- [x] **重新執行真正的遊戲**，可以用除錯工具查，不只是看畫面
- [x] **一格一格**前後走，或用 0.1 到 4 倍速播放
- [x] **時間軸**列出按鍵、標記、錯誤、變慢的地方、檔案載入完成的時間
- [x] **監看你自己的數值**，錄製時和現在並排
- [x] **重播走樣時會說**，並指出第一個不同的格
- [x] **檔案小又看得懂**：Phaser 範例 7 秒大約 15 KB，就是一般的 JSON
- [x] 檔案裡**沒有畫面、沒有打的字、沒有 cookie**

## 畫面 📺

**測試者**玩的時候，角落會有一條小工具列：

![正在錄製的 Phaser 範例，角落有「It broke!」和「Save」按鈕](docs/recording.png)

**你**拿到的是正在執行的遊戲，發生過的事都在時間軸上：

![同一份錄製檔在播放器裡，監看的數值列出錄製時和現在的值](docs/replay-zh.png)

## 運作方式 🧭

```mermaid
sequenceDiagram
    participant T as 測試者的瀏覽器
    participant F as 錄製檔
    participant Y as 你的瀏覽器
    T->>T: 網址加上 ?jankback=record 開始玩
    T->>F: 按鍵、游標、亂數、<br>每格時間、檔案載入時間
    Note over T: 按「壞掉了！」
    F->>Y: 用信件或聊天軟體傳過來
    Y->>Y: 用錄到的操作<br>重新執行真正的遊戲
    Y-->>Y: 每一格都和錄製時比對
```

兩次執行時，遊戲的時間、亂數、計時器和載入完成的檔案都來自 [`src/world.js`](src/world.js)，並且都在某個編號的格子開頭給出。錄製時記下每件事發生在哪一格；重播時等到那一格才給，檔案還沒到就讓遊戲停下來等。

有一個副作用：檔案會比沒有 jankback 時最多晚一格交給遊戲，`await` 之後的程式碼會在那一格的最後執行。

## 設定 🚀

1. 把 [`dist/jankback.js`](dist/jankback.js) 和 [`dist/jankback.html`](dist/jankback.html) 放進遊戲頁面所在的資料夾。用 Vite 的話放 `public/`。
2. 讓它成為頁面上**第一個** script：

```html
<script src="jankback.js"></script>
```

網址沒有 `?jankback=record` 時，它不會改動任何東西，可以留在測試版裡。

## 使用 🎮

**測試者**在遊戲網址加上 `?jankback=record`，開始玩。出問題時按**壞掉了！**（或 F9），再按**存檔**（或 F8）。他可以用自己的話寫下出了什麼問題，然後把檔案存下來傳給你。手機瀏覽器能分享檔案的話，按「**傳出去…**」會直接打開分享選單。

只給測試者的版本可以寫 `<script src="jankback.js" data-record></script>`，每次開啟都會錄，不用加 `?jankback=record`。

**你**用本機網頁伺服器開啟遊戲旁邊的 `jankback.html`，把檔案拖進去。

- 測試者寫的話在旁邊清單的最上面，下面列出每個標記和錯誤，按一下就跳過去。
- 用 0.1 到 4 倍速播放，或一格一格走（← →，按住 Shift 一次十格）。
- 時間軸會顯示按住的按鍵、標記、錯誤、變慢的地方，以及檔案載入完成的時間。
- 往回跳會從頭重新執行遊戲。最近 120 格會留下畫面，所以往回退幾格是立即的。

### 監看你自己的數值

```js
window.jankback?.watch('player.x', () => player.x)
window.jankback?.mark('boss 出現')
```

播放器會並列每個數值錄製時和現在的樣子。

## 重播和錄製時不一樣的時候 🔀

重播可能會偏移。也許遊戲改過了，也許遊戲用了 jankback 管不到的東西。**jankback 會告訴你，不會假裝沒事**。它每一格都和錄製檔比對，指出第一個不同的格子，以及哪裡不同：

- 遊戲取用了幾次亂數
- 畫出來的所有東西，每格濃縮成一個數字（圖片位置、矩陣、文字）
- 你監看的數值
- 載入了哪些檔案，以及檔案大小

那一格之後的時間軸會畫上斜線。如果你已經修好 bug，正該看到這個結果：兩次執行從 bug 那一格開始分開。

繪圖比對的是遊戲送給 canvas 的內容，不是像素，所以手機錄的檔案可以在你的電腦上比對。如果兩邊顯示卡的規格上限不同，就不比對繪圖，播放器會說明。

## 哪些東西會造成偏移 🧨

播放器會列出它在你的遊戲裡發現的項目。

- Web Worker、AudioWorklet、`MessageChannel`，以及遊戲執行中才載入的程式碼
- 伺服器：WebSocket、WebRTC、會變動的 API 回應。**這個工具是給單人遊戲用的。**
- CSS 動畫、`<video>` 和 `<audio>` 元素
- IndexedDB 和 cookie
- 不同的瀏覽器。`Math.sin` 這類函式的最後一位可能不同，物理運算會把差距放大。
- WebGPU：可以重播，但不比對繪圖
- 會熱更新的開發伺服器。請用建置好的版本。

有些東西在重播時完全無效：輸入框裡打的字（見下方），以及會檢查 `event.isTrusted` 的遊戲。

## 檔案裡有什麼 🔒

純 JSON，可以直接打開看。Phaser 範例 Teacup Rush 錄 7 秒大約 15 KB，游標移動多的話會更大。

- **有**：測試者寫的話、按鍵、游標、觸控、滾輪、手把、每格時間、載入檔案的名稱和大小、瀏覽器名稱與版本、語言、時區、視窗大小、錯誤訊息、你監看的數值、頁面名稱和網址的 `?` 參數。
- **沒有**：畫面、聲音、輸入框裡打的字、密碼、cookie、檔案內容。
- **遊戲存檔**（`localStorage`）不會放進去，播放器會提醒。要包含的話，寫成 `<script src="jankback.js" data-storage>`，並先確認你的遊戲在裡面存了什麼。

錄製時 `Math.random` 和 `crypto.getRandomValues` 的結果可以預測，不要在那個分頁產生真正的金鑰或密碼。

重播時用的是自己的空白存檔區，而且沒有聲音，不會動到你的存檔。

## 試玩範例 🧪

```sh
git clone https://github.com/jackychenlu/jankback
cd jankback
npm install
npm start
```

- <http://localhost:8080/phaser/?jankback=record>：**Teacup Rush**，分數有時會變成 `Infinity`。
- <http://localhost:8080/three/?jankback=record>：**Marble Alley**，彈珠有時會穿牆。

接著打開同一個資料夾的 `jankback.html`。`npm test` 執行測試，`npm run build` 產生 `dist/`。

## 目前狀態 ✅

這是第一版，**還沒有真人動手試過**。為了這份說明，在 Linux 的 Chromium 158 裡錄製並重播過一次 Phaser 範例：63 格，沒有找到差異。以下是自動測試過的部分：

| | |
|---|---|
| Phaser 4.3（WebGL 和 canvas）、three.js 0.188（WebGL 2） | 兩個小遊戲各有一個 bug，用不平均的每格時間和很慢的檔案錄製。重播的每一格像素都和錄製時相同 |
| 時鐘、計時器、亂數、檔案先後、按鍵、游標、觸控、滾輪、錯誤 | 小型測試頁 |
| 手把、分享選單、聲音時鐘、鎖定游標、失去焦點 | 用模擬的替身，不是真的裝置 |
| 播放器頁面 | 按鈕、時間軸和文字。這份說明的第一張圖不是用瀏覽器排版的，另外兩張是在 Chromium 裡拍的 |

測試在 Node 裡用 [jsdom](https://github.com/jsdom/jsdom) 執行，WebGL 是真的，在 CPU 上運算。沒試過：Firefox、Safari、手機、真的聲音、其他引擎、Phaser 3，以及用 WebAssembly 的物理引擎。

## 常見問題 🤔

### ❓ 重播停住不動

錄製時在這一格載入完成的檔案還沒載入，它會讓遊戲等。請把播放器放在同一個版本的遊戲旁邊，用網頁伺服器打開，不要直接開檔案。

### ❓ 我沒改東西，它卻說不一樣

先看[哪些東西會造成偏移](#哪些東西會造成偏移-)。如果你是修好了 bug，那本來就會在有 bug 的那一格分開。

### ❓ 可以留在正式版裡嗎？

網址沒有 `?jankback=record` 時它不會改動任何東西，可以留在測試版裡。正式版要不要讓玩家錄製，由你決定。

## 類似的工具 🧰

| | 用途 |
|---|---|
| [rrweb](https://github.com/rrweb-io/rrweb) | 重播網頁 HTML 的變化，不會重新執行遊戲 |
| [playproof](https://github.com/EmirhanOzl/playproof) | 照你寫的腳本玩遊戲，檢查動畫、當機和版面 |
| [playonce](https://github.com/chodingcoder/playonce) | 和這個最接近：真人玩一次，讓 AI 寫程式工具看重播。它是命令列工具，錄製的電腦要有 Node 和 Chrome，固定每秒 60 格，用文字和靜態圖片回報 |
| [playtape](https://github.com/jackychenlu/playtape) | 照腳本錄宣傳短片 |

jankback 適合「發現 bug 的人」和「修 bug 的人」不是同一個人的情況。它保留真實的、忽快忽慢的每格時間，因為有些 bug 只在電腦卡頓時出現。

## 授權 📝

MIT，見 [LICENSE](LICENSE)。
