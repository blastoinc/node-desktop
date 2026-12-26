const {search,words} = require('./bm25')
const {version} = require('../../package.json')
const guides = {en:require('./docs/en'),es:require('./docs/es')}

async function ask(question,language,client,token) {
  const docs = guides[language]
  const results = search(docs,question)
  const context_docs = (results.length ? results : docs).slice(0,3).map(({id,title,body})=>({id,title,body}))
  if (client) {
    try {
      const result = await client.ask(token,{question,language,app:'node-desktop',version,context_docs})
      if (typeof result.answer === 'string' && result.answer.trim()) {
        const ids = Array.isArray(result.citations) ? result.citations.map(c=>c?.id || c) : []
        const cited = docs.filter(d=>ids.includes(d.id))
        return {answer:result.answer,citations:cited.length ? cited : context_docs}
      }
    } catch (err) {
      if (['LICENSE_SUSPENDED','machine_already_claimed','FREE_PREMIUM_LIMIT'].includes(err.code)) throw err
      /* Older deployments have no help route. */
    }
  }
  const terms = new Set(words(question))
  const score = line => words(line).filter(w=>terms.has(w)).length
  const citations = context_docs.slice(0,2)
  const excerpts = citations.map(d=>d.body.split('\n').filter(s=>s && !s.startsWith('#'))
    .sort((a,b)=>score(b)-score(a))[0])
  return {local:true,answer:excerpts.join('\n\n'),citations}
}
module.exports = {guides,ask}
