// 交互与渲染：把 data.js 的责任矩阵画到链条上，并输出说明文字
// NODE_ORDER 与 TERMS 由 data.js 声明在顶层作用域，作为经典脚本共享（原因见 data.js 注释）

const OWNER_LABEL = { seller: '卖方', buyer: '买方' }
const MODE_LABEL = { any: '任何运输方式', sea: '仅水运' }

const group = document.getElementById('term-group')
const notesBody = document.getElementById('notes-body')

const nodeEls = new Map(
  [...document.querySelectorAll('#chain [data-node]')].map((el) => [el.dataset.node, el]),
)

const make = (tag, className, text) => {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

const renderChain = (term) => {
  for (const node of NODE_ORDER) {
    const el = nodeEls.get(node)
    if (!el) continue

    const owner = term.responsibilities[node]
    el.classList.toggle('is-seller', owner === 'seller')
    el.classList.toggle('is-buyer', owner === 'buyer')
    el.querySelector('[data-owner]').textContent = OWNER_LABEL[owner]

    // 风险转移点与责任归属是两个独立维度：该节点可能同时是绿色/红色和风险点
    el.querySelector('[data-risk]').hidden = node !== term.riskTransfer

    const tag = el.querySelector('[data-tag]')
    const tagText = term.tags?.[node]
    tag.textContent = tagText ?? ''
    tag.hidden = !tagText
  }
}

const renderNotes = (code, term) => {
  const body = document.createDocumentFragment()

  body.append(make('p', 'notes__title', `${code} · ${term.nameZh}`))
  body.append(make('p', 'notes__full', term.name))
  body.append(make('span', 'notes__mode', MODE_LABEL[term.mode] ?? term.mode))
  if (term.insurance) body.append(make('span', 'notes__mode', `卖方强制投保 ${term.insurance}`))
  body.append(make('p', 'notes__text', term.note))

  const contrast = make('p', 'notes__contrast')
  contrast.append(make('strong', null, '钱与风险：'), term.contrast)
  body.append(contrast)

  notesBody.replaceChildren(body)
}

const render = (code) => {
  const term = TERMS[code]
  if (!term) {
    notesBody.textContent = `未知术语：${code}`
    return
  }
  renderChain(term)
  renderNotes(code, term)
}

group.addEventListener('change', (event) => {
  if (event.target.name === 'incoterm') render(event.target.value)
})

const initial = group.querySelector('input[name="incoterm"]:checked')
render(initial ? initial.value : 'EXW')
