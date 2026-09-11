# Incoterms 风险可视化工具 — 实施计划

作品集用的静态单页工具，用来展示"能借助 AI 把专业想法落成可用的东西"。
纯 HTML + CSS + JS，没有构建步骤，起一个静态服务或直接打开 `index.html` 即可。

## 进度

| 文件 | 状态 |
|---|---|
| `index.html` | ✅ 已完成，结构定稿 |
| `styles.css` | ⬜ 待写 |
| `data.js` | ⬜ 待写：11 个术语的责任矩阵 |
| `app.js` | ⬜ 待写：渲染与交互（import 上面两个） |

`index.html` 里只引用了 `app.js`（`type="module"`），由 `app.js` 去 import `data.js`。

## 物流链条的 10 个节点（顺序固定，已写进 HTML）

| # | 中文标签 | `data-node` 键 |
|---|---|---|
| 1 | 卖方工厂 | `seller-factory` |
| 2 | 装货 | `loading` |
| 3 | 出口清关 | `export-clearance` |
| 4 | 承运人 | `carrier` |
| 5 | 装船 | `on-board` |
| 6 | 国际运输 | `main-carriage` |
| 7 | 目的港 | `destination-port` |
| 8 | 进口清关 | `import-clearance` |
| 9 | 缴税 | `duties` |
| 10 | 目的地 | `destination` |

## 11 个术语（Incoterms 2020，按卖方责任递增排列）

`EXW` `FCA` `FAS` `FOB` `CFR` `CIF` `CPT` `CIP` `DAP` `DPU` `DDP`

## 数据结构（`data.js`）

以术语代码为键，导出 `INCOTERMS` 与 `NODE_ORDER`：

```js
export const NODE_ORDER = [
  'seller-factory', 'loading', 'export-clearance', 'carrier', 'on-board',
  'main-carriage', 'destination-port', 'import-clearance', 'duties', 'destination',
];

export const INCOTERMS = {
  FOB: {
    name: 'Free On Board',
    nameZh: '船上交货',
    mode: 'sea',                                  // 'sea' 仅海运/内河，'any' 任何运输方式
    responsibilities: {
      'seller-factory': 'seller',
      loading: 'seller',
      'export-clearance': 'seller',
      carrier: 'seller',
      'on-board': 'seller',
      'main-carriage': 'buyer',
      'destination-port': 'buyer',
      'import-clearance': 'buyer',
      duties: 'buyer',
      destination: 'buyer',
    },
    riskTransfer: 'on-board',                     // 风险在哪一个节点由卖方转给买方
    note: '费用与风险的区别：卖方只需付到装船为止的费用；装船后费用与风险均由买方承担。',
  },
  // ……其余 10 个同构
};
```

约定：

- `responsibilities` 的取值只有 `'seller'` 和 `'buyer'`，**不要引入第三态**——
  界面只有绿/红两色，加第三态会让图例和配色失效。
- `riskTransfer` 取 `NODE_ORDER` 里的某个键。风险转移点就是该节点**之后**卖方不再担风险。
- `note` 用一两句话点明"费用划分"和"风险划分"在哪一点上不一致，这正是这个工具想讲清的事。
- 键名必须与 HTML 里的 `data-node` 完全一致，`app.js` 靠它对齐。

## `app.js` 的职责

1. 读 `data.js`，为每个术语重建 `#chain` 的内容（或用模板复用现有 DOM）。
2. 监听 `input[name="incoterm"]` 的 `change`：给每个节点加 `is-seller` / `is-buyer` 类，
   同时把 `[data-owner]` 槽位写入"卖方"/"买方"文字（**颜色之外的第二重编码**，
   照顾色觉障碍用户，不能只靠颜色）。
3. 把 `riskTransfer` 对应节点的 `[data-risk]` 移除 `hidden` 属性，其余保持隐藏。
4. 把 `note`（以及术语全称、适用运输方式）写入 `#notes-body`。
5. 初始化时用 `:checked` 的术语渲染一次。

## 验收清单（必须做完才算完成）

1. 起静态服务（`npx serve incoterms` 或 `python -m http.server`），用 Playwright 打开。
2. **逐个点击 11 个术语**，核对每个术语下的责任着色与风险转移点位置。
   重点核对 EXW（卖方责任最少）和 DDP（卖方责任最多）两端，以及 DPU 的卸货归属。
3. 用 `browser_console_messages` 确认控制台无报错。
4. `browser_resize` 切到窄视口（如 390×844）再看一遍，确认链条不溢出、可读。
5. 截图存证，用于作品集。

## 数据准确性（重要）

**不要采用 `web_search` 返回的内容。** 实测它给的 DDP 说明有两处硬错误：
说"DDP 下卖方负责卸货"（那是 DPU，DDP 与 DAP 一样由买方卸货）；
说"DDP 下卖方有强制投保义务"（Incoterms 2020 里只有 CIF 和 CIP 有此义务）。
它同时又说对了一些，对错混杂且语气笃定，不能当依据。

正确做法：用 `web_fetch` 抓权威来源（ICC 官方说明或可靠参考）逐条核对后再填矩阵，
并在 `data.js` 顶部注明来源。

## 工程约定

- **长内容一律写文件，不要贴进对话。** `max_completion_tokens` 会截断长回复，
  写文件不经过这条通道。
- 界面定位是"简洁专业、适合截图"，不要加动画和花哨装饰。
- 界面文案用中文，术语缩写保留英文原样。
