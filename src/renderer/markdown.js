(function (root) {
  const ENTITIES = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
  const SAFE_PROTOCOL = /^(https?:|mailto:)/i
  // Deeper quotes and lists stay plain text, so a hostile reply cannot exhaust the stack.
  const MAX_DEPTH = 12
  // A link address with up to two levels of balanced parentheses, then an optional title.
  const LINK = /\[([^\]]+)\]\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)(?:\s+[^)]*)?\)/g

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ENTITIES[ch])
  }

  function decodeEntities(value) {
    return String(value ?? '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
  }

  function safeHref(value) {
    const raw = decodeEntities(value).trim()
    if (!raw || /[\s<>]/.test(raw) || !SAFE_PROTOCOL.test(raw)) return null
    try {
      const url = new URL(raw)
      if (url.protocol !== 'http:' && url.protocol !== 'https:' && url.protocol !== 'mailto:') return null
      if (url.username || url.password) return null
      return escapeHtml(url.href)
    } catch {
      return null
    }
  }

  function fenceLanguage(value) {
    const language = decodeEntities(value).trim().toLowerCase()
    return /^[a-z0-9_+-]+$/.test(language) ? language : ''
  }

  function openEmphasis(before, mark) {
    if (mark === '**' || mark === '__' || mark === '~~')
      return ((before.match(new RegExp(mark.replace(/./g, '\\$&'), 'g')) || []).length % 2) === 1
    const singles = before.replace(mark === '*' ? /\*\*/g : /__/g, '')
    return ((singles.match(mark === '*' ? /\*/g : /_/g) || []).length % 2) === 1
  }

  // Punctuation after a bare address belongs to the sentence. A closing parenthesis stays when the address opened it.
  // Trailing emphasis marks leave the address only when they close formatting that started before it.
  function trimAddress(value, before) {
    let end = value.length
    let extra = value.split(')').length - value.split('(').length
    while (end > 0) {
      if (value[end - 1] === ')' && extra > 0) extra--
      else if (!',.;:'.includes(value[end - 1])) break
      end--
    }
    let address = value.slice(0, end)
    for (const mark of ['**','__','~~','*','_']) {
      if (address.endsWith(mark) && openEmphasis(before || '', mark)) {
        address = address.slice(0, -mark.length)
        break
      }
    }
    return address
  }

  function renderInline(escaped, slots) {
    slots = slots || []
    const hold = html => {
      const key = '\u0000' + slots.length + '\u0000'
      slots.push(html)
      return key
    }
    let text = escaped
    text = text.replace(/`([^`]+)`/g, (_, code) => hold('<code>' + code + '</code>'))
    text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt) => hold(alt))
    text = text.replace(LINK, (all, label, dest) => {
      const href = safeHref(dest)
      if (!href) return all
      return hold('<a href="' + href + '" rel="noopener noreferrer">' + renderInline(label, slots) + '</a>')
    })
    text = text.replace(/&lt;((?:https?:\/\/|mailto:)(?:[^&\s]|&amp;)+)&gt;/gi, (all, dest) => {
      const href = safeHref(dest)
      if (!href) return all
      return hold('<a href="' + href + '" rel="noopener noreferrer">' + dest + '</a>')
    })
    text = text.replace(/(^|[\s(])((?:https?:\/\/|mailto:)(?:[^\s<&\u0000]|&amp;)+)/gi, (all, lead, dest, offset, source) => {
      const trimmed = trimAddress(dest, source.slice(0, offset) + lead)
      const href = safeHref(trimmed)
      if (!href) return all
      const trail = dest.slice(trimmed.length)
      return lead + hold('<a href="' + href + '" rel="noopener noreferrer">' + trimmed + '</a>') + trail
    })
    text = text.replace(/~~(.+?)~~/g, (_, inner) => hold('<del>' + renderInline(inner, slots) + '</del>'))
    text = text.replace(/\*\*(.+?)\*\*/g, (_, inner) => hold('<strong>' + renderInline(inner, slots) + '</strong>'))
    text = text.replace(/__(.+?)__/g, (_, inner) => hold('<strong>' + renderInline(inner, slots) + '</strong>'))
    text = text.replace(/(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\*)/g, (_, lead, inner) => lead + hold('<em>' + renderInline(inner, slots) + '</em>'))
    text = text.replace(/(^|[^\w_])_(?!\s)(.+?)(?<!\s)_(?!_)/g, (_, lead, inner) => lead + hold('<em>' + renderInline(inner, slots) + '</em>'))
    return text.replace(/\u0000(\d+)\u0000/g, (_, index) => slots[Number(index)])
  }

  function splitRow(line) {
    const row = line.trim().replace(/^\|/, '')
    const cells = ['']
    for (let i = 0; i < row.length; i++) {
      if (row[i] === '\\' && row[i + 1] === '|') {
        cells[cells.length - 1] += '|'
        i++
      } else if (row[i] !== '|') cells[cells.length - 1] += row[i]
      else if (i < row.length - 1) cells.push('')
    }
    return cells.map(cell => cell.trim())
  }

  function isTableDivider(line) {
    return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line)
  }

  function alignOf(cell) {
    const value = cell.trim()
    if (value.startsWith(':') && value.endsWith(':')) return 'center'
    if (value.endsWith(':')) return 'right'
    if (value.startsWith(':')) return 'left'
    return ''
  }

  function renderTable(header, divider, rows) {
    const heads = splitRow(header)
    const aligns = splitRow(divider).map(alignOf)
    const cell = (tag, value, index) => {
      const align = aligns[index] ? ' style="text-align:' + aligns[index] + '"' : ''
      return '<' + tag + align + '>' + renderInline(value) + '</' + tag + '>'
    }
    return '<table><thead><tr>' + heads.map((value, index) => cell('th', value, index)).join('') +
      '</tr></thead><tbody>' + rows.map(row => {
        const cells = splitRow(row)
        return '<tr>' + heads.map((_, index) => cell('td', cells[index] || '', index)).join('') + '</tr>'
      }).join('') + '</tbody></table>'
  }

  function isBlockStart(line, next) {
    return !line.trim() || /^```/.test(line) || /^#{1,6}\s+\S/.test(line) || /^&gt;\s?/.test(line) ||
      /^[-*+]\s+\S/.test(line) || /^\d+\.\s+\S/.test(line) ||
      (line.includes('|') && next && isTableDivider(next))
  }

  // Reads a code block whose fence is indented by up to `indent` spaces, which are not part of the code.
  function readFence(lines, start, indent, info) {
    const body = []
    let index = start + 1
    while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) {
      const line = lines[index++]
      body.push(line.slice(Math.min(indent, line.match(/^\s*/)[0].length)))
    }
    const language = fenceLanguage(info)
    const className = language ? ' class="language-' + language + '"' : ''
    return {html: '<pre><code' + className + '>' + body.join('\n') + '</code></pre>', next: Math.min(index + 1, lines.length)}
  }

  function leadingIndent(line) {
    return ((line || '').match(/^\s*/)[0] || '').replace(/\t/g, '    ').length
  }

  function listMarker(line) {
    const match = String(line || '').match(/^(\s*)(?:([-*+])|(\d{1,9})\.)\s+(\S.*)$/)
    if (!match) return null
    return {
      indent: match[1].replace(/\t/g, '    ').length,
      ordered: Boolean(match[3]),
      start: match[3] ? Number(match[3]) : 1,
      text: match[4]
    }
  }

  function renderList(lines, start, ordered, depth = 0) {
    const items = []
    const first = listMarker(lines[start])
    const indent = first ? first.indent : 0
    let index = start
    while (index < lines.length) {
      const match = listMarker(lines[index])
      if (!match || match.indent !== indent || match.ordered !== ordered) break
      const chunks = []
      let parts = [match.text]
      const flush = () => {
        if (parts.length) chunks.push(renderInline(parts.join(' ')))
        parts = []
      }
      index++
      // Everything indented below the marker belongs to the item. Code keeps its blank lines.
      const inside = []
      while (index < lines.length) {
        // A blank line stays inside the item only when an indented block follows it.
        let next = index
        while (next < lines.length && !lines[next].trim()) next++
        const fence = (lines[next] || '').match(/^(\s+)```(.*)$/)
        if (fence && leadingIndent(lines[next]) > indent) {
          flush()
          const code = readFence(lines, next, fence[1].length, fence[2])
          chunks.push(code.html)
          index = code.next
        } else {
          inside.push(...lines.slice(index, next + 1))
          index = next + 1
        }
        const nested = listMarker(lines[next] || '')
        if (nested && nested.indent > indent && depth < MAX_QUOTES) {
          flush()
          const child = renderList(lines, next, nested.ordered, depth + 1)
          chunks.push(child.html)
          index = child.next
          continue
        }
        if (!lines[index].trim() || listMarker(lines[index]) ||
          isBlockStart(lines[index], lines[index + 1]) || leadingIndent(lines[index]) <= indent) break
        parts.push(lines[index].trim())
        index++
      }
      const parts = [match[1]]
      let from = 0
      while (from < inside.length && (depth >= MAX_DEPTH || !isBlockStart(inside[from].trim(), (inside[from + 1] || '').trim())))
        parts.push(inside[from++].trim())
      const rest = inside.slice(from)
      const first = rest.find(line => line.trim())
      const indent = first ? indentOf(first) : 0
      const nested = first ? renderBlocks(rest.map(line => line.slice(Math.min(indent, indentOf(line)))).join('\n'), depth + 1) : ''
      items.push('<li>' + renderInline(parts.join(' ')) + nested + '</li>')
    }
    const tag = ordered ? 'ol' : 'ul'
    const startAt = first && first.ordered ? first.start : 1
    return {html: '<' + tag + (startAt === 1 ? '' : ' start="' + startAt + '"') + '>' + items.join('') + '</' + tag + '>', next: index}
  }

  function renderBlocks(escaped, depth = 0) {
    const lines = escaped.split('\n')
    const html = []
    let index = 0
    while (index < lines.length) {
      const line = lines[index]
      if (!line.trim()) {
        index++
        continue
      }
      const fence = line.match(/^```(.*)$/)
      if (fence) {
        const body = []
        index++
        while (index < lines.length && !/^```\s*$/.test(lines[index])) {
          body.push(lines[index])
          index++
        }
        if (index < lines.length) index++
        const language = fenceLanguage(fence[1])
        const className = language ? ' class="language-' + language + '"' : ''
        html.push('<pre><code' + className + '>' + body.join('\n') + '</code></pre>')
        continue
      }
      const heading = line.match(/^(#{1,6})\s+(.+)$/)
      if (heading) {
        const level = heading[1].length
        html.push('<h' + level + '>' + renderInline(heading[2].replace(/\s+#+\s*$/, '')) + '</h' + level + '>')
        index++
        continue
      }
      if (line.includes('|') && isTableDivider(lines[index + 1] || '')) {
        const header = line
        const divider = lines[index + 1]
        const rows = []
        index += 2
        while (index < lines.length && lines[index].includes('|') && lines[index].trim()) {
          rows.push(lines[index])
          index++
        }
        html.push(renderTable(header, divider, rows))
        continue
      }
      if (depth < MAX_DEPTH && /^&gt;\s?/.test(line)) {
        const quoted = []
        while (index < lines.length && /^&gt;\s?/.test(lines[index])) {
          quoted.push(lines[index].replace(/^&gt;\s?/, ''))
          index++
        }
        html.push('<blockquote>' + renderBlocks(quoted.join('\n'), depth + 1) + '</blockquote>')
        continue
      }
      if (/^[-*+]\s+\S/.test(line)) {
        const list = renderList(lines, index, false, depth)
        html.push(list.html)
        index = list.next
        continue
      }
      if (/^\d+\.\s+\S/.test(line)) {
        const list = renderList(lines, index, true, depth)
        html.push(list.html)
        index = list.next
        continue
      }
      const paragraph = [line]
      index++
      while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index], lines[index + 1])) {
        paragraph.push(lines[index])
        index++
      }
      html.push('<p>' + renderInline(paragraph.join(' ')) + '</p>')
    }
    return html.join('')
  }

  function renderMarkdown(source) {
    const escaped = escapeHtml(String(source ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, ''))
    return renderBlocks(escaped)
  }

  const api = {escapeHtml, safeHref, renderMarkdown}
  // The packaged build bundles this file as a module, so app.js always needs the global.
  root.BlastoMarkdown = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
