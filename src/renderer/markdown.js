(function (root) {
  const ENTITIES = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
  const SAFE_PROTOCOL = /^(https?:|mailto:)/i
  // Deeper quotes stay plain text, so a hostile reply cannot exhaust the stack.
  const MAX_QUOTES = 12
  // A link address with up to two levels of balanced parentheses, then an optional title.
  const LINK = /\(((?:[^()\s]|\((?:[^()\s]|\([^()\s]*\))*\))+)(?:\s+[^)]*)?\)/y
  const IMAGE = /\(([^)]+)\)/y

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

  // Finished parts wait as placeholders between \u0000 and \u0001, and text never holds those marks.
  // An escape such as \* waits as its character code, so nothing reads it as formatting.
  function holdEscapes(text) {
    return text.replace(/\\(&(?:amp|lt|gt|quot|#39);|[!-/:-@[-`{-~])/g, (_, mark) =>
      '\u0000E' + decodeEntities(mark).charCodeAt(0) + '\u0001')
  }

  function restoreEscapes(text) {
    return text.replace(/ ?\u0000E10\u0001 ?/g, '<br>').replace(/\u0000E(\d+)\u0001/g, (_, code) => escapeHtml(String.fromCharCode(Number(code))))
  }

  // Two spaces or a backslash at the end of a line ask for a line break. Any other line end is a space.
  // A break waits as the character code of a new line.
  function joinLines(lines) {
    return lines.map((line, i) => {
      const text = line.trim()
      if (i === lines.length - 1) return text
      if (line.endsWith('  ')) return text + ' \u0000E10\u0001 '
      return /(^|[^\\])(\\\\)*\\$/.test(line) ? text.slice(0, -1) + ' \u0000E10\u0001 ' : text + ' '
    }).join('')
  }

  // A code span closes only with a run of backticks as long as the one that opened it.
  function holdCode(text, hold) {
    const runs = [...text.matchAll(/`+/g)]
    const places = new Map()
    runs.forEach((run, at) => {
      if (!places.has(run[0].length)) places.set(run[0].length, [])
      places.get(run[0].length).push(at)
    })
    let html = '', from = 0
    for (let at = 0; at < runs.length; at++) {
      // After a backslash the first backtick is plain text.
      let slashes = 0
      while (runs[at].index - slashes > from && text[runs[at].index - slashes - 1] === '\\') slashes++
      const skip = slashes % 2
      const size = runs[at][0].length - skip
      const same = places.get(size) || []
      while (same.length && same[0] <= at) same.shift()
      if (!same.length) continue
      const start = runs[at].index + skip, end = runs[same[0]].index
      html += holdEscapes(text.slice(from, start)) + hold('<code>' + text.slice(start + size, end).replace(/ \u0000E10\u0001 /g, ' ') + '</code>')
      from = end + size
      at = same[0]
    }
    return html + holdEscapes(text.slice(from))
  }

  // Pairs each [ with its own ], so a label can hold brackets. A link inside a label wins over the outer one.
  function bracketEnds(text) {
    const ends = new Map()
    let open = []
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '[') open.push(i)
      else if (text[i] === ']' && open.length) {
        const start = open.pop()
        ends.set(start, i)
        if (text[i + 1] === '(' && text[start - 1] !== '!') open = []
      }
    }
    return ends
  }

  // Replaces each [label](address) that starts with `mark`. `make` returns null to leave it as written.
  function replaceLabels(text, mark, address, make) {
    const ends = bracketEnds(text)
    let html = '', from = 0
    for (const start of [...ends.keys()].sort((a, b) => a - b)) {
      const at = start + 1 - mark.length
      if (at < from || !text.startsWith(mark, at)) continue
      address.lastIndex = ends.get(start) + 1
      const found = address.exec(text)
      // Rendering a label uses the same pattern, so its end is read first.
      const end = address.lastIndex
      const made = found && make(text.slice(start + 1, ends.get(start)), found[1])
      if (made == null) continue
      html += text.slice(from, at) + made
      from = end
    }
    return html + text.slice(from)
  }

  // `linked` is set inside a link label, where an address must stay plain text.
  function renderInline(escaped, slots, linked) {
    slots = slots || []
    const restore = html => restoreEscapes(html).replace(/\u0000(\d+)\u0001/g, (_, index) => slots[Number(index)])
    const hold = html => {
      const key = '\u0000' + slots.length + '\u0001'
      slots.push(restore(html))
      return key
    }
    let text = escaped
    text = holdCode(text, hold)
    text = replaceLabels(text, '![', IMAGE, alt => hold(alt))
    text = replaceLabels(text, '[', LINK, (label, dest) => {
      const href = label && safeHref(restoreEscapes(dest).replace(/^&lt;(.*)&gt;$/, '$1'))
      if (!href) return null
      return hold('<a href="' + href + '" rel="noopener noreferrer">' + renderInline(label, slots, true) + '</a>')
    })
    if (!linked) {
      text = text.replace(/&lt;((?:https?:\/\/|mailto:)(?:[^&\s]|&amp;)+)&gt;/gi, (all, dest) => {
        const href = safeHref(restoreEscapes(dest))
        if (!href) return all
        return hold('<a href="' + href + '" rel="noopener noreferrer">' + dest + '</a>')
      })
      text = text.replace(/(^|[\s(])((?:https?:\/\/|mailto:)(?:[^\s<&\u0000\u0001]|&amp;|\u0000E\d+\u0001)+)/gi, (all, lead, dest, offset, source) => {
        const trimmed = trimAddress(dest, source.slice(0, offset) + lead)
        const href = safeHref(restoreEscapes(trimmed))
        if (!href) return all
        const trail = dest.slice(trimmed.length)
        return lead + hold('<a href="' + href + '" rel="noopener noreferrer">' + trimmed + '</a>') + trail
      })
    }
    text = text.replace(/~~(.+?)~~/g, (_, inner) => hold('<del>' + renderInline(inner, slots, linked) + '</del>'))
    text = text.replace(/\*\*\*(?!\s)([^*]*[^*\s])\*\*\*(?!\*)/g, (_, inner) => hold('<em><strong>' + renderInline(inner, slots, linked) + '</strong></em>'))
    text = text.replace(/\*\*(?!\s)((?:[^*]|\*(?!\*)|\*(?=\*\*(?!\*)))+)(?<!\s)\*\*/g, (_, inner) => hold('<strong>' + renderInline(inner, slots, linked) + '</strong>'))
    text = text.replace(/__(.+?)__/g, (_, inner) => hold('<strong>' + renderInline(inner, slots, linked) + '</strong>'))
    text = text.replace(/(^|[^\w*])\*(?![\s*])(.+?)(?<!\s)\*(?!\*)/g, (_, lead, inner) => lead + hold('<em>' + renderInline(inner, slots, linked) + '</em>'))
    text = text.replace(/(^|[^\w_])_(?!\s)(.+?)(?<!\s)_(?!_)/g, (_, lead, inner) => lead + hold('<em>' + renderInline(inner, slots, linked) + '</em>'))
    return restore(text)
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
    return /^\s*\|?(\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line) || /^\s*\|\s*:?-+:?\s*\|\s*$/.test(line)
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
    return !line.trim() || (fenceOf(line) && leadingIndent(line) <= 3) || /^ {0,3}#{1,6}\s+\S/.test(line) || /^ {0,3}&gt;\s?/.test(line) ||
      Boolean(listMarker(line)) ||
      (line.includes('|') && next && isTableDivider(next))
  }

  // Three backticks followed by another backtick on the same line are a code span, not a fence.
  function fenceOf(line) {
    return String(line || '').match(/^(\s*)(`{3,}(?!.*`)|~{3,})(.*)$/)
  }

  // Reads a code block whose fence is indented by up to `indent` spaces, which are not part of the code.
  // It closes only at a fence at least as long as the opening one, so it can hold shorter fences.
  // Inside a list item, code without a closing fence ends at the first line indented no more than `itemIndent`.
  function readFence(lines, start, indent, ticks, info, itemIndent = -1) {
    const closing = new RegExp('^\\s{0,' + (indent + 3) + '}' + ticks[0] + '{' + ticks.length + ',}\\s*$')
    const body = []
    let index = start + 1
    let closed = false
    while (index < lines.length && !(closed = closing.test(lines[index]))) {
      const line = lines[index]
      if (line.trim() && leadingIndent(line) <= itemIndent) break
      body.push(line.slice(Math.min(indent, line.match(/^\s*/)[0].length)))
      index++
    }
    if (!closed && itemIndent >= 0) {
      while (body.length && !body[body.length - 1].trim()) {
        body.pop()
        index--
      }
    }
    const language = fenceLanguage(info)
    const className = language ? ' class="language-' + language + '"' : ''
    return {html: '<pre><code' + className + '>' + body.join('\n') + '</code></pre>', next: closed ? index + 1 : index}
  }

  function leadingIndent(line) {
    return ((line || '').match(/^\s*/)[0] || '').replace(/\t/g, '    ').length
  }

  function listMarker(line) {
    const match = String(line || '').match(/^(\s*)(?:([-*+])|(\d{1,9})\.)\s+(\S[^]*)$/)
    if (!match) return null
    return {
      indent: match[1].replace(/\t/g, '    ').length,
      ordered: Boolean(match[3]),
      start: match[3] ? Number(match[3]) : 1,
      text: match[4]
    }
  }

  function dropIndent(line, size) {
    const lead = line.match(/^\s*/)[0]
    return lead.replace(/\t/g, '    ').slice(size) + line.slice(lead.length)
  }

  // Reads the rest of a list item as blocks: paragraphs, headings, quotes, tables and code.
  // After a blank line, four more spaces than the item's text needs make code.
  function readItemBlocks(lines, start, indent, width, depth) {
    const first = leadingIndent(lines[start])
    const size = first >= width + 4 ? width : first
    const body = []
    let index = start
    while (index < lines.length && (!lines[index].trim() || leadingIndent(lines[index]) > indent)) {
      body.push(dropIndent(lines[index], size))
      index++
    }
    while (!body[body.length - 1].trim()) {
      body.pop()
      index--
    }
    return {html: renderBlocks(body.join('\n'), depth + 1), next: index}
  }

  function renderList(lines, start, ordered, depth = 0, floor = 0) {
    const items = []
    const first = listMarker(lines[start])
    // Where the current item's marker and text start. Markers left of `floor` belong to an outer list.
    let indent = first ? first.indent : 0
    let textColumn = Infinity
    let index = start
    while (index < lines.length) {
      const match = listMarker(lines[index])
      if (!match || match.ordered !== ordered || match.indent < floor || match.indent >= textColumn) break
      indent = match.indent
      textColumn = indent + lines[index].trimStart().length - match.text.length
      const chunks = []
      let parts = [match.text]
      const flush = () => {
        if (parts.length) chunks.push(renderInline(joinLines(parts)))
        parts = []
      }
      const width = lines[index].length - match.text.length
      // Code can open right after the marker.
      const opened = fenceOf(match.text)
      if (opened) {
        const code = readFence(lines, index, width, opened[2], opened[3], indent)
        parts = []
        chunks.push(code.html)
        index = code.next
      } else index++
      while (index < lines.length) {
        // A blank line stays inside the item only when an indented block follows it.
        let next = index
        while (next < lines.length && !lines[next].trim()) next++
        const fence = fenceOf(lines[next])
        if (fence && leadingIndent(lines[next]) > indent) {
          flush()
          const code = readFence(lines, next, fence[1].length, fence[2], fence[3], indent)
          chunks.push(code.html)
          index = code.next
          continue
        }
        const nested = listMarker(lines[next] || '')
        // A marker of the same kind left of this item's text starts the next item, not a list inside this one.
        const isNextItem = nested && nested.ordered === ordered && nested.indent < textColumn
        const isCode = nested && next > index && nested.indent >= textColumn + 4
        if (nested && nested.indent > indent && !isNextItem && !isCode && depth < MAX_QUOTES) {
          flush()
          const child = renderList(lines, next, nested.ordered, depth + 1, Math.min(textColumn, nested.indent))
          chunks.push(child.html)
          index = child.next
          continue
        }
        if (next >= lines.length || (nested && !isCode)) break
        if (leadingIndent(lines[next]) <= indent) {
          // Text on the very next line still belongs to the item.
          if (next > index || !parts.length || isBlockStart(lines[index], lines[index + 1])) break
          parts.push(lines[index])
          index++
          continue
        }
        const inner = lines.slice(next, next + 2).map(line => dropIndent(line, leadingIndent(lines[next])))
        if (next > index || isBlockStart(inner[0], inner[1])) {
          if (depth >= MAX_QUOTES) break
          flush()
          const rest = readItemBlocks(lines, next, indent, next > index ? textColumn : leadingIndent(lines[next]), depth)
          chunks.push(rest.html)
          index = rest.next
          continue
        }
        parts.push(lines[index])
        index++
      }
      flush()
      items.push('<li>' + chunks.join('') + '</li>')
      // Blank lines between two items keep them in one list, so the numbering continues.
      let after = index
      while (after < lines.length && !lines[after].trim()) after++
      if (listMarker(lines[after])) index = after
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
      // Four spaces or a tab before text make it code, unless it continues a paragraph.
      if (leadingIndent(line) >= 4 && !(lines[index - 1]?.trim() && html[html.length - 1]?.startsWith('<p>'))) {
        const body = []
        while (index < lines.length && (!lines[index].trim() || leadingIndent(lines[index]) >= 4)) {
          body.push(dropIndent(lines[index], 4))
          index++
        }
        while (!body[body.length - 1].trim()) {
          body.pop()
          index--
        }
        html.push('<pre><code>' + body.join('\n') + '</code></pre>')
        continue
      }
      // Up to three spaces before a block do not change what it is.
      const fence = fenceOf(line)
      if (fence && leadingIndent(line) <= 3) {
        const code = readFence(lines, index, fence[1].length, fence[2], fence[3])
        html.push(code.html)
        index = code.next
        continue
      }
      const heading = line.match(/^ {0,3}(#{1,6})\s+(.+)$/)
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
        while (index < lines.length && lines[index].includes('|') && !isBlockStart(lines[index])) {
          rows.push(lines[index])
          index++
        }
        html.push(renderTable(header, divider, rows))
        continue
      }
      if (depth < MAX_QUOTES && /^ {0,3}&gt;\s?/.test(line)) {
        const quoted = []
        while (index < lines.length && /^ {0,3}&gt;\s?/.test(lines[index])) {
          quoted.push(lines[index].replace(/^ {0,3}&gt;\s?/, ''))
          index++
        }
        html.push('<blockquote>' + renderBlocks(quoted.join('\n'), depth + 1) + '</blockquote>')
        continue
      }
      // The list reader uses the same test, so a list always takes at least one line.
      const marker = listMarker(line)
      if (marker) {
        const list = renderList(lines, index, marker.ordered, depth)
        if (list.next > index) {
          html.push(list.html)
          index = list.next
          continue
        }
      }
      const paragraph = [line]
      index++
      while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index], lines[index + 1])) {
        paragraph.push(lines[index])
        index++
      }
      html.push('<p>' + renderInline(joinLines(paragraph)) + '</p>')
    }
    return html.join('')
  }

  function renderMarkdown(source) {
    const escaped = escapeHtml(String(source ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000\u0001]/g, ''))
    return renderBlocks(escaped)
  }

  const api = {escapeHtml, safeHref, renderMarkdown}
  // The packaged build bundles this file as a module, so app.js always needs the global.
  root.BlastoMarkdown = api
  if (typeof module === 'object' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
