const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const en = require('../src/shared/locales/en.json')
const es = require('../src/shared/locales/es.json')
const {guides} = require('../src/shared/help')
const html = fs.readFileSync('src/renderer/index.html','utf8')
const placeholders = s => (s.match(/\{\w+\}/g)||[]).sort()
test('catalogs match, including repeated substitutions',()=>{
  assert.deepEqual(Object.keys(en).sort(),Object.keys(es).sort())
  for (const key of Object.keys(en)) {
    assert.ok(en[key].trim() && es[key].trim(),key)
    assert.deepEqual(placeholders(en[key]),placeholders(es[key]),key)
  }
  for (const [,key] of html.matchAll(/data-t="([^"]+)"/g)) assert.ok(en[key],key)
  assert.equal(en.machineClaimed,'This computer already used Blasto Free with another account. Sign in to that account, or upgrade to keep going.')
  assert.equal(en.freeLimit,"You reached today's free limit. It resets at midnight UTC. Upgrade to keep going.")
  assert.equal(en.signIn,'Sign in')
  assert.equal(en.seePlans,'See plans')
  assert.match(html,/id="freeSignIn"/)
  assert.match(html,/id="seePlans"/)
  assert.match(html,/id="browser"/)
  assert.match(html,/id="login"/)
  assert.match(html,/id="blastoUrl"/)
  assert.match(html,/id="signInCore"/)
  assert.match(html,/id="signInQr"/)
  assert.match(html,/id="passwordLogin"/)
  assert.match(html,/id="linkDevice"/)
  assert.match(html,/id="moreOptions"/)
  assert.match(html,/id="retryLogin"/)
  assert.match(html,/id="accountSwitcher"/)
  assert.match(html,/id="addAccount"/)
  assert.match(html,/id="signOutAll"/)
  assert.equal(en.signInCore,'Sign in with Blasto Core')
  assert.equal(en.signInQr,'Sign in with QR code')
  assert.equal(en.linkDevice,'Link a mobile device (QR code)')
  assert.equal(en.blastoUrl,'Blasto URL')
  assert.equal(en.moreOptions,'More options')
  assert.match(html,/id="statusLine"/)
  assert.match(html,/id="setupChecklist"/)
  assert.match(html,/id="license"/)
  assert.doesNotMatch(html,/id="kind"|id="token"|id="register"|id="workerMode"|id="labels"|id="concurrency"|id="filter"|id="viewer"|id="log"/)
  assert.match(fs.readFileSync('src/renderer/app.js','utf8'),/roleGen !== gen/)
  assert.match(fs.readFileSync('src/main/index.js','utf8'),/suspended_unpaid/)
  assert.equal(en.manageLicense,'Open Blasto Admin')
  assert.equal(en.setupChecklist,'Open the setup checklist')
  assert.doesNotMatch(en.machineClaimed + en.freeLimit,/—/)
  assert.doesNotMatch(JSON.stringify(en),/Blasto Node is free/i)
})
test('seven translated guides with identical IDs',()=>{
  assert.equal(new Set(guides.en.map(d=>d.id)).size,7)
  assert.deepEqual(guides.en.map(d=>d.id),guides.es.map(d=>d.id))
  for (const docs of Object.values(guides)) for (const doc of docs) {
    assert.ok(doc.title && doc.body.length>400)
  }
})

const wordStart = String.raw`(?<![\p{L}\p{N}_])`
const wordEnd = String.raw`(?![\p{L}\p{N}_])`
const informal = [
  'tú|tu|tus|ti|contigo|tuy[oa]s?|te|puedes|quieres|tienes|decides|necesitas|debes|sabes|haces',
  'eliges|cambias|cambiáis|digas|puedas|quieras|tengas|hagas|necesites|suscribes|vuelvas|compartas',
  'cambiaste|reiniciaste|recibiste|usaste|registrarte|inténtalo|pruébalo|pégalo'
].join('|')

// Check commands at sentence, heading and clause boundaries. In running text
// the same verb can describe the app, as in "La detección automática consulta".
const commands = [
  'empieza|comienza|crea|elige|configura|contacta|instala|abre|selecciona|escribe|haz|pon',
  'revisa|guarda|pulsa|usa|vuelve|lee|descubre|conoce|conecta|desconecta|cambia|añade|agrega',
  'envía|ejecuta|conserva|toma|observa|termina|ahorra|inicia|reinicia|comparte|informa|prepara',
  'registra|continúa|comprueba|verifica|compara|cierra|detecta|introduce|evita|permite|ajusta',
  'mantén|describe|anuncia|comprende|repite|pega|protege|retira|desactiva|desinstala|confirma',
  'filtra|revoca|elimina|ten a mano|espera a que|pregunta sobre',
  // Keep noun phrases such as "Prueba gratuita" and "Descarga completada".
  String.raw`(?:prueba|descarga|consulta|activa|copia|carga)(?=\s+(?:el|la|los|las|un|una|este|esta|ahora|Blasto)${wordEnd})`
].join('|')
const clause = String.raw`(?:^|[.!?¡¿,:·]|##|${wordStart}(?:primero|y|o)\s)\s*`
const informalWord = new RegExp(`${wordStart}(?:${informal})${wordEnd}`,'iu')
const command = new RegExp(`${clause}(?:${commands})${wordEnd}`,'imu')

function checkSpanish(source,value) {
  const copy = value.normalize('NFC').replace(/\{\w+\}/g,'{}')
  assert.doesNotMatch(copy,informalWord,source)
  assert.doesNotMatch(copy,command,source)
  assert.doesNotMatch(copy.replace(/(?:^|·)\s*—\s*$/u,''),/—/u,source)
}

test('Spanish copy uses formal usted and reserves em dashes for empty values',()=>{
  for (const [key,value] of Object.entries(es)) checkSpanish('es.json '+key,value)
  // Local Help Assistant answers are excerpts from these same guides.
  for (const {id,title,body} of guides.es) {
    checkSpanish(id+' title',title)
    checkSpanish(id+' body',body)
  }
  for (const file of fs.readdirSync('build/es.lproj').filter(name=>name.endsWith('.strings'))) {
    const strings = fs.readFileSync('build/es.lproj/'+file,'utf8')
    for (const [,key,value] of strings.matchAll(/"([^"]+)"\s*=\s*"((?:\\.|[^"\\])*)"/g))
      checkSpanish(file+' '+key,value)
  }
  // The language picker and the startup problem are hardcoded so they work before the catalog loads.
  for (const [,value] of html.matchAll(/(?:<option value="es">|aria-label="English \/ |lang="es">)([^"<]+)/g))
    checkSpanish('index.html',value)
})
