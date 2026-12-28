/** The bound Apps Script is versioned with the app so read and write protocols agree. */
export function renderCompanySheetScript(secret: string): string {
  return `const CHIAVE = ${JSON.stringify(secret)};\n` + String.raw`
const MEMORIA = 'Memoria Ponte';

function configuraPonte() {
  const file = SpreadsheetApp.getActiveSpreadsheet();
  if (!file) throw new Error('Apri Apps Script dal foglio Ponte Aziende.');
  if (!file.getSheetByName('Aziende') && !file.getSheetByName('TABELLONE')) {
    throw new Error('Manca la scheda Aziende o TABELLONE.');
  }
  if (!file.getSheetByName(MEMORIA)) {
    const tab = file.insertSheet(MEMORIA);
    tab.appendRow(['Data','Codice','Tipo','Osservazione','Origine','ID']);
    tab.setFrozenRows(1);
    tab.setColumnWidth(4, 520);
  }
  PropertiesService.getScriptProperties().setProperty('PONTE_FILE_ID', file.getId());
}

function risposta_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

function filePonte_() {
  const id = PropertiesService.getScriptProperties().getProperty('PONTE_FILE_ID');
  if (!id) throw new Error('Esegui configuraPonte nell’editor Apps Script.');
  return SpreadsheetApp.openById(id);
}

function numero_(value) {
  return String(value || '').trim().replace(/^0+/, '');
}

function registro_(file) {
  const tab = file.getSheetByName(MEMORIA);
  if (!tab) throw new Error('Manca la scheda Memoria Ponte.');
  return tab;
}

function memoria_(tab, limit) {
  const last = tab.getLastRow();
  const start = Math.max(2, last - limit + 1);
  return last < start ? [] : tab.getRange(start, 1, last - start + 1, 6).getDisplayValues();
}

function doGet(e) {
  if (!e || !e.parameter || e.parameter.k !== CHIAVE) return risposta_({ok:false, error:'chiave'});
  try {
    const file = filePonte_();
    const sheet = file.getSheetByName('Aziende') || file.getSheetByName('TABELLONE');
    const journal = registro_(file);
    const history = memoria_(journal, journal.getLastRow());
    const latest = Object.create(null);
    const grid = sheet.getDataRange().getDisplayValues();
    const codeHeader = grid.find(row => row.includes('Codice'));
    const validCodes = new Set(codeHeader ? grid.map(row => numero_(row[codeHeader.indexOf('Codice')])) : []);
    history.forEach(row => {
      if (!validCodes.has(numero_(row[1]))) return;
      const byType = latest[numero_(row[1])] || (latest[numero_(row[1])] = {});
      if (['Appunto', 'Da verificare', 'Controllo'].includes(row[2])) byType[row[2]] = row[3];
    });
    return risposta_({ok:true, url:file.getUrl(), rows:grid,
      memoryWritable:true, latest:latest});
  } catch (error) {
    return risposta_({ok:false, error:error.message});
  }
}

function doPost(e) {
  let payload;
  try { payload = JSON.parse(e.postData.contents); } catch (_) { return risposta_({ok:false, error:'Richiesta non valida.'}); }
  if (!payload || payload.k !== CHIAVE) return risposta_({ok:false, error:'chiave'});
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(8000);
    return risposta_(scriviMemoria_(filePonte_(), payload));
  } catch (error) {
    return risposta_({ok:false, error:error.message});
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function scriviMemoria_(file, payload) {
  const code = numero_(payload.code);
  const id = String(payload.id || '');
  const kind = payload.kind;
  let note = String(payload.note || '').trim();
  if (!/^\d{1,15}$/.test(code) || !/^[a-zA-Z0-9:_-]{1,120}$/.test(id) ||
      !['Appunto','Da verificare','Controllo'].includes(kind) || note.length > 700) {
    throw new Error('Codice, tipo o testo non valido.');
  }
  const sheet = file.getSheetByName('Aziende') || file.getSheetByName('TABELLONE');
  const grid = sheet.getDataRange().getDisplayValues();
  const header = grid.findIndex(row => row.includes('Codice'));
  if (header < 0) throw new Error('Manca la colonna Codice.');
  const fields = grid[header].map(v => v.toLowerCase());
  const codeCol = fields.indexOf('codice');
  const nameCol = Math.max(fields.indexOf('nominativi'), fields.indexOf('ragione sociale'));
  const matches = [];
  for (let i = header + 1; i < grid.length; i++) {
    if (numero_(grid[i][codeCol]) === code) matches.push(i);
  }
  if (matches.length !== 1 || nameCol < 0 || !grid[matches[0]][nameCol]) throw new Error('Ditta non trovata o codice duplicato.');
  const tab = registro_(file);
  const history = memoria_(tab, 1500);
  if (history.some(row => row[5] === id)) return {ok:true};
  if (kind === 'Controllo') {
    const index = matches[0];
    const column = fields.indexOf('n. ultima fattura');
    const number = String(payload.number || '');
    const date = data_(payload.date);
    const checked = data_(payload.checked);
    if (column < 0 || fields[column+1] !== 'data ultima ft' || fields[column+2] !== 'ultimo controllo' ||
        grid[index][nameCol].trim() !== String(payload.name || '').trim() ||
        !/^\d{1,15}$/.test(number) || date > checked || date.getUTCFullYear() !== checked.getUTCFullYear()) {
      throw new Error('Riga azienda o dati del registro da verificare.');
    }
    const previous = grid[index][column];
    if (previous && (!/^\d{1,15}$/.test(previous) || Number(previous) > Number(number))) {
      throw new Error('Numero precedente incompatibile o con più serie.');
    }
    const existing = sheet.getRange(index + 1, column + 1, 1, 3);
    const old = existing.getValues()[0];
    if (existing.getFormulas()[0].some(Boolean) || [date,checked].some((value,i) => {
      const prior = old[i+1];
      if (!prior) return false;
      const asIso = prior instanceof Date ? Utilities.formatDate(prior,file.getSpreadsheetTimeZone(),'yyyy-MM-dd') : String(prior);
      return !/^\d{4}-\d{2}-\d{2}$/.test(asIso) || asIso > value.toISOString().slice(0,10);
    })) throw new Error('Il tabellone contiene formule o date successive o non confrontabili.');
    const zone = file.getSpreadsheetTimeZone();
    const localDate = d => Utilities.parseDate(d.toISOString().slice(0,10), zone, 'yyyy-MM-dd');
    existing.setNumberFormats([['@','dd/mm/yyyy','dd/mm/yyyy']]);
    existing.setValues([[number,localDate(date),localDate(checked)]]);
    note = 'Ultima fattura ' + number + '. ' + note;
  } else if (!note) {
    throw new Error('Scrivi un appunto.');
  }
  if (kind === 'Da verificare' && history.slice().reverse().find(row => numero_(row[1]) === code && row[2] === kind)?.[3] === note) {
    return {ok:true};
  }
  tab.appendRow([new Date(), "'" + code, kind, "'" + note, kind === 'Appunto' ? 'Operatore' : 'Ponte', id]);
  SpreadsheetApp.flush();
  return {ok:true};
}

function data_(value) {
  const input = String(value || '');
  if (!/^\d{8}$/.test(input)) throw new Error('Data non valida.');
  const iso = input.slice(4) + '-' + input.slice(2,4) + '-' + input.slice(0,2);
  const date = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== iso) throw new Error('Data non valida.');
  return date;
}
`;
}
