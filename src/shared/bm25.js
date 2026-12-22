function words(text) {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').match(/[a-z0-9]+/g) || []
}
function search(docs,query) {
  const terms = [...new Set(words(query))]
  const rows = docs.map(doc => words(doc.title+' '+doc.title+' '+doc.body))
  const avg = rows.reduce((n,row)=>n+row.length,0)/rows.length
  const scores = rows.map(()=>0)
  for (const term of terms) {
    const counts = rows.map(row => row.filter(w=>w===term).length)
    const df = counts.filter(Boolean).length
    const idf = Math.log(1+(rows.length-df+0.5)/(df+0.5))
    counts.forEach((n,i) => {
      scores[i] += idf*n*2.2/(n+1.2*(0.25+0.75*rows[i].length/avg))
    })
  }
  return docs.map((doc,i)=>({...doc,score:scores[i]}))
    .filter(d=>!terms.length || d.score>0).sort((a,b)=>b.score-a.score)
}
module.exports = {search,words}
