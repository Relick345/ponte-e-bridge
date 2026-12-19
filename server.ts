import 'dotenv/config';
import fs from 'fs';
import http from 'http';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import { WebSocketServer, WebSocket } from 'ws';
import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  Type,
} from '@google/genai';
import type { FunctionDeclaration, LiveServerMessage } from '@google/genai';
import { APP_RELEASE_DATE, APP_RELEASE_NOTES, APP_VERSION } from './src/version.ts';
import { buildAppDesktopPy } from './src/utils/desktopRuntimeSource.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_BASE64_LENGTH = 18 * 1024 * 1024;
const ALLOWED_VOICES = new Set(['Kore', 'Aoede', 'Zephyr', 'Puck']);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for Gemini Live API (BidiGenerateContent)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface CompareScreenRequest {
  mode: 'split_single' | 'dual_images' | 'image_and_xml';
  combinedImageBase64?: string;
  combinedMimeType?: string;
  adeImageBase64?: string;
  adeMimeType?: string;
  eBridgeImageBase64?: string;
  eBridgeMimeType?: string;
  adeXmlSummary?: Record<string, unknown>;
  dittaContext?: {
    ragioneSociale: string;
    partitaIva: string;
    codiceDittaEBridge: string;
  };
  registryContacts?: {
    partitaIva: string;
    denominazioneCanonica: string;
  }[];
}

interface CompareStructuredRequest {
  adeDocument: Record<string, string>;
  eBridgeForm: Record<string, string>;
  controlMode?: 'hybrid_tab' | 'keyboard_tab' | 'mouse_vision';
}

const COMPARE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description:
        'Sintesi breve in italiano (1-2 frasi) del confronto effettuato e dei problemi trovati in e-Bridge.',
    },
    adeSourceDetected: { type: 'boolean' },
    eBridgeScreenDetected: { type: 'boolean' },
    invoiceMeta: {
      type: 'object',
      properties: {
        numero: { type: 'string' },
        dataDocumento: { type: 'string' },
        controparte: { type: 'string' },
        partitaIva: { type: 'string' },
        totaleDocumento: { type: 'string' },
        tipoDocumento: { type: 'string' },
      },
      required: ['numero', 'dataDocumento', 'controparte', 'partitaIva', 'totaleDocumento', 'tipoDocumento'],
    },
    syncOrDateWarning: { type: 'string' },
    saveButtonBox: {
      type: 'object',
      properties: {
        ymin: { type: 'integer' },
        xmin: { type: 'integer' },
        ymax: { type: 'integer' },
        xmax: { type: 'integer' },
      },
      required: ['ymin', 'xmin', 'ymax', 'xmax'],
    },
    fields: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          fieldName: { type: 'string' },
          category: {
            type: 'string',
            enum: ['nome', 'data_ora', 'importo_iva', 'identificativi', 'numero_tipo', 'altro'],
          },
          status: {
            type: 'string',
            enum: ['mismatch', 'warning', 'missing_in_ebridge', 'match'],
          },
          adeValue: { type: 'string' },
          eBridgeValue: { type: 'string' },
          explanation: { type: 'string' },
          whereToFixInEBridge: { type: 'string' },
          ebridgeBox: {
            type: 'object',
            properties: {
              ymin: { type: 'integer' },
              xmin: { type: 'integer' },
              ymax: { type: 'integer' },
              xmax: { type: 'integer' },
            },
            required: ['ymin', 'xmin', 'ymax', 'xmax'],
          },
        },
        required: [
          'fieldName',
          'category',
          'status',
          'adeValue',
          'eBridgeValue',
          'explanation',
          'whereToFixInEBridge',
          'ebridgeBox',
        ],
      },
    },
  },
  required: [
    'summary',
    'adeSourceDetected',
    'eBridgeScreenDetected',
    'invoiceMeta',
    'syncOrDateWarning',
    'fields',
  ],
};

const STRUCTURED_TEST_SCHEMA = {
  type: 'object',
  properties: {
    spokenStart: {
      type: 'string',
      description: 'Frase vocale breve e naturale in italiano (max 15 parole) per annunciare cosa hai trovato.',
    },
    spokenEnd: {
      type: 'string',
      description: 'Frase vocale breve in italiano (max 15 parole) a fine correzione.',
    },
    doubtQuestion: {
      type: 'string',
      description: 'Eventuale dubbio da chiedere a voce all utente, oppure stringa vuota se tutto è chiaro.',
    },
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          fieldKey: { type: 'string' },
          fieldLabel: { type: 'string' },
          wrongValue: { type: 'string' },
          correctValue: { type: 'string' },
          reason: { type: 'string' },
          spokenNote: { type: 'string' },
        },
        required: ['fieldKey', 'fieldLabel', 'wrongValue', 'correctValue', 'reason', 'spokenNote'],
      },
    },
  },
  required: ['spokenStart', 'spokenEnd', 'doubtQuestion', 'fixes'],
};

const LOCATE_TARGET_SCHEMA = {
  type: 'object',
  properties: {
    found: {
      type: 'boolean',
      description: 'true solo se l elemento richiesto è chiaramente visibile nello screenshot.',
    },
    x: {
      type: 'integer',
      description: 'Coordinata X esatta del centro dell elemento in scala 0..1000 letta sulla griglia.',
    },
    y: {
      type: 'integer',
      description: 'Coordinata Y esatta del centro dell elemento in scala 0..1000 letta sulla griglia.',
    },
    confidence: {
      type: 'number',
      description: 'Confidenza da 0.0 a 1.0 (es. 0.95 se chiarissimo).',
    },
    matchedLabel: {
      type: 'string',
      description: 'Descrizione breve dell elemento esatto individuato sullo schermo.',
    },
    reason: {
      type: 'string',
      description: 'Breve motivazione o spiegazione se non trovato.',
    },
  },
  required: ['found', 'x', 'y', 'confidence', 'matchedLabel', 'reason'],
};

const AGENT_STEP_SCHEMA = {
  type: 'object',
  properties: {
    status: {
      type: 'string',
      enum: ['continue', 'done', 'needs_user_confirmation', 'wait_and_retry', 'blocked'],
      description:
        '"continue" se ci sono azioni da eseguire adesso; "done" SOLO dopo aver verificato visivamente sullo screenshot HD che TUTTO il lavoro richiesto è stato completato al 100%; "needs_user_confirmation" solo se serve conferma salvataggio o c è un dubbio reale; "wait_and_retry" se lo schermo/RDP sta ancora caricando; "blocked" solo se fisicamente impossibile dopo tentativi reali.',
    },
    thought: {
      type: 'string',
      description: 'Ragionamento preciso: cosa vedi nello screenshot HD, quali dati mancano ancora e perché scegli queste esatte azioni.',
    },
    progressSummary: {
      type: 'string',
      description: 'Stato brevissimo in italiano mostrato all utente (es. "3/7 valori sostituiti in Excel — passo a Partita IVA").',
    },
    scratchpad: {
      type: 'string',
      description:
        'MEMORIA DI LAVORO PERSISTENTE (max 2200 caratteri): salva qui TUTTI i dati estratti dalla fonte (es. campo -> valore esatto), la lista dei campi/celle già corretti [OK] e quelli ancora da fare [TODO], la fattura/riga corrente e lo stato di scorrimento così da NON dimenticare MAI nulla tra una scheda/finestra e l altra o dopo una pausa!',
    },
    finalAuditPassed: {
      type: 'boolean',
      description:
        'true SOLO quando hai ricontrollato cella per cella / campo per campo sullo screenshot HD finale che ogni valore corrisponde esattamente al 100%.',
    },
    userMessage: {
      type: 'string',
      description:
        'Frase breve e naturale in italiano da pronunciare all utente quando status è "done", "needs_user_confirmation" o "blocked" (altrimenti stringa vuota).',
    },
    actions: {
      type: 'array',
      description:
        'Azioni atomiche da eseguire in ordine in questo step. Vuoto se status è "done", "needs_user_confirmation" o "blocked".',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'excel_set_cell',
              'click_and_type',
              'click',
              'type_text',
              'press_keys',
              'scroll',
              'manage_window',
              'open_app',
              'wait',
            ],
          },
          label: {
            type: 'string',
            description: 'Descrizione breve dell azione (es. "Cella B4 Excel -> 14/03/2026").',
          },
          x: {
            type: 'integer',
            description: 'Coordinata X (0..1000) letta dalla griglia HD (obbligatoria per click, click_and_type, scroll mirato, e excel_set_cell quando clicchi la cella).',
          },
          y: {
            type: 'integer',
            description: 'Coordinata Y (0..1000) letta dalla griglia HD.',
          },
          cellRef: {
            type: 'string',
            description: 'Solo per excel_set_cell: riferimento esatto della cella Excel se visibile (es. "B4", "C12"), opzionale. Se specificato, puoi anche cliccare dentro il foglio (x,y) per assicurare il focus e il sistema salterà con Ctrl+G direttamente su cellRef.',
          },
          text: {
            type: 'string',
            description: 'Testo ESATTO da scrivere/sostituire (caratteri, maiuscole, accenti, virgole e zeri iniziali esatti).',
          },
          confirmKey: {
            type: 'string',
            enum: ['enter', 'tab', 'down', 'none'],
            description: 'Per excel_set_cell: tasto finale dopo aver scritto il valore (default "enter").',
          },
          replaceExisting: {
            type: 'boolean',
            description: 'Per click_and_type / type_text: true (default) per sostituire il contenuto attuale del campo.',
          },
          pressEnter: {
            type: 'boolean',
            description: 'Per click_and_type / type_text: true per premere Invio dopo aver scritto.',
          },
          pressTabAfter: {
            type: 'boolean',
            description: 'Per click_and_type / type_text: true per premere Tab dopo aver scritto.',
          },
          doubleClick: {
            type: 'boolean',
            description: 'Per click: true per doppio click.',
          },
          rightClick: {
            type: 'boolean',
            description: 'Per click: true per click destro.',
          },
          keys: {
            type: 'array',
            items: { type: 'string' },
            description: 'Per press_keys: es. ["tab"], ["ctrl","f"], ["ctrl","s"], ["ctrl","tab"], ["pagedown"], ["escape"]. MAI ["alt","f4"] su Ponte e-Bridge!',
          },
          repeat: {
            type: 'integer',
            description: 'Per press_keys: ripetizioni (1..15).',
          },
          direction: {
            type: 'string',
            enum: ['up', 'down'],
            description: 'Per scroll: direzione.',
          },
          amount: {
            type: 'integer',
            description: 'Per scroll: intensità 1..12 (default 5).',
          },
          windowAction: {
            type: 'string',
            enum: ['focus', 'maximize', 'minimize', 'close'],
            description: 'Per manage_window.',
          },
          target: {
            type: 'string',
            description: 'Per manage_window o open_app: nome app/finestra (es. "Excel", "Chrome", "Remote Desktop", "Esplora file").',
          },
          closeAll: {
            type: 'boolean',
            description: 'Per manage_window action=close.',
          },
          waitMs: {
            type: 'integer',
            description: 'Per wait: millisecondi di attesa (300..4000).',
          },
          useUnicode: {
            type: 'boolean',
            description: 'Imposta true se un precedente incolla Ctrl+V dentro Remote Desktop non ha funzionato (usa digitazione diretta Unicode SendInput).',
          },
        },
        required: ['type', 'label'],
      },
    },
  },
  required: ['status', 'thought', 'progressSummary', 'scratchpad', 'finalAuditPassed', 'userMessage', 'actions'],
};

function sanitizeBase64(data?: string): string | null {
  if (!data || typeof data !== 'string') return null;
  const cleaned = data.includes(',') ? data.split(',')[1] : data;
  if (!cleaned || cleaned.length > MAX_BASE64_LENGTH) return null;
  return cleaned;
}

function validateMime(mime?: string): string | null {
  if (!mime || !ALLOWED_IMAGE_MIMES.has(mime)) return null;
  return mime;
}

const SYSTEM_INSTRUCTION = `Sei un revisore contabile esperto di fatturazione elettronica italiana (FatturaPA, portale "Fatture e Corrispettivi" dell'Agenzia delle Entrate) e del gestionale Buffetti e-Bridge Contabilità (anche su sessione Windows Remote Desktop).
Confronta con precisione millimetrica i dati della fattura originale dell'Agenzia delle Entrate con i dati visualizzati in Buffetti e-Bridge.
Presta attenzione a:
1. Nomi e ragioni sociali alterati/troncati o caratteri accentati corrotti (es. SocietÃ).
2. Date e orari slittati di 1 giorno per fuso orario UTC o competenza IVA errata.
3. Numeri documento senza prefissi o Tipo Documento scambiato (TD01/TD04/TD24).
4. Imponibile, IVA, Natura IVA mancante (su 0%) e Totale Documento squadrati.
5. Partita IVA / Codice Fiscale con zeri iniziali mancanti.

Regole:
- Non inventare dati non visibili.
- In "adeValue" metti il valore pulito pronto da incollare in e-Bridge.
- Classifica come "mismatch" ogni differenza concreta, "missing_in_ebridge" se vuoto in e-Bridge, "warning" se sospetto, "match" se identico.
- Ordina prima mismatch, poi missing_in_ebridge, poi warning, infine match.
- Italiano chiaro, breve e professionale.`;

const DESKTOP_CONTROL_TOOLS: FunctionDeclaration[] = [
  {
    name: 'run_autonomous_task',
    description:
      'MOTORE AUTONOMO HD MULTI-STEP (usa questo IMMEDIATAMENTE per qualsiasi lavoro complesso o multi-campo!): legge in Full HD 1920px TUTTO lo schermo — inclusi Microsoft Excel, Remote Desktop (RDP), Buffetti e-Bridge, pagine di test, browser, PDF, file lunghi — confronta i dati, sostituisce valori cella per cella o campo per campo, scorre file enormi, cambia schede/finestre/fatture, verifica visivamente ogni modifica al 100% e salva un checkpoint per poter mettere in pausa e riprendere da solo!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        goal: {
          type: Type.STRING,
          description:
            'Obiettivo completo e chiarissimo chiesto dall utente (es. "Leggi tutti i valori giusti dal foglio di test/AdE a sinistra e sostituisci uno ad uno tutti i valori sbagliati nel file Excel rendendolo identico, inclusi nomi, date, P.IVA e importi").',
        },
        details: {
          type: Type.STRING,
          description:
            'Dettagli extra utili menzionati dall utente (es. colonne specifiche, nomi di finestre, se deve salvare o chiedere conferma, se continuare su più fatture).',
        },
      },
      required: ['goal'],
    },
  },
  {
    name: 'resume_autonomous_task',
    description:
      'Riprende esattamente dal punto salvato (checkpoint + memoria completa) un lavoro autonomo messo in pausa o interrotto (es. quando l utente dice "continua", "riprendi", "sì salva e vai avanti", "passa alla prossima").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        userInstruction: {
          type: Type.STRING,
          description: 'Eventuale conferma o indicazione dell utente per proseguire (es. "Sì salva e passa alla prossima fattura").',
        },
      },
    },
  },
  {
    name: 'read_screen_hd',
    description:
      'Cattura uno screenshot Full HD (1920px nitidissimo) e legge con precisione assoluta qualsiasi testo piccolo, tabella Excel, cella, fattura o contenuto dentro Remote Desktop / e-Bridge / browser. Usalo se l utente chiede solo di leggere/controllare dati sullo schermo senza ancora modificarli.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        question: {
          type: Type.STRING,
          description: 'Cosa leggere o verificare esattamente nello screenshot Full HD.',
        },
      },
      required: ['question'],
    },
  },
  {
    name: 'list_open_windows',
    description:
      'Elenca in 10 millisecondi TUTTE le finestre reali aperte su Windows — incluse quelle ridotte a icona nella barra applicazioni (Esplora file, cartelle, Chrome, Excel, Blocco Note, Remote Desktop, ecc.) — escludendo automaticamente Ponte e-Bridge.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'close_or_manage_window',
    description:
      'Strumento istantaneo (Win32 nativo in ~20ms) per chiudere ("close"), ridurre a icona ("minimize"), ingrandire ("maximize"), portare in primo piano ("focus"), chiudere scheda browser ("close_tab"), mostrare Desktop ("show_desktop") o cambiare finestra ("switch_window"). Funziona anche sulle finestre ridotte a icona, può chiuderle TUTTE in un colpo solo con closeAll=true e NON chiude MAI Ponte e-Bridge.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'Una tra: "close", "minimize", "maximize", "focus", "close_tab", "show_desktop", "switch_window".',
        },
        windowDescription: {
          type: Type.STRING,
          description:
            'Nome dell app, programma o cartella da gestire (es. "Esplora file", "Chrome", "Blocco note", "Excel", "Remote Desktop", "tutte", oppure nome esatto della finestra).',
        },
        closeAll: {
          type: Type.BOOLEAN,
          description:
            'Imposta a true quando l utente parla al plurale o chiede di chiudere tutte/più finestre o cartelle.',
        },
        includeMinimized: {
          type: Type.BOOLEAN,
          description:
            'Default true: agisce anche sulle finestre ridotte a icona nella barra applicazioni.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'open_windows_app',
    description:
      'Apre istantaneamente qualsiasi programma di Windows (es. "Esplora file", "Google Chrome", "Blocco note", "Calcolatrice", "Excel", "Word", "Remote Desktop", "Buffetti e-Bridge").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        appName: {
          type: Type.STRING,
          description: 'Nome esatto del programma Windows da aprire.',
        },
      },
      required: ['appName'],
    },
  },
  {
    name: 'click_on_screen',
    description:
      'Individua con precisione HD (griglia 0..1000) UN singolo pulsante, icona, link, menu o elemento visibile sullo schermo (incluso dentro Remote Desktop o Excel) e lo clicca.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetDescription: {
          type: Type.STRING,
          description: 'Descrizione visiva precisa dell elemento da cliccare.',
        },
        x: { type: Type.NUMBER, description: 'Suggerimento X (0..1000).' },
        y: { type: Type.NUMBER, description: 'Suggerimento Y (0..1000).' },
        doubleClick: { type: Type.BOOLEAN, description: 'true per doppio clic.' },
        rightClick: { type: Type.BOOLEAN, description: 'true per tasto destro.' },
      },
      required: ['targetDescription'],
    },
  },
  {
    name: 'click_and_type',
    description:
      'Individua in HD UN singolo campo di testo o cella e ci scrive il testo esatto (sicuro anche in Excel: non fa mai Ctrl+A sull intero foglio!). Per modificare più celle/campi insieme usa invece run_autonomous_task!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetDescription: { type: Type.STRING, description: 'Descrizione precisa del campo o cella.' },
        text: { type: Type.STRING, description: 'Testo esatto da inserire.' },
        replaceExisting: { type: Type.BOOLEAN, description: 'Se true (default) sostituisce il contenuto esistente.' },
        pressEnter: { type: Type.BOOLEAN, description: 'Se true preme Invio dopo.' },
        pressTabAfter: { type: Type.BOOLEAN, description: 'Se true preme Tab dopo.' },
        x: { type: Type.NUMBER, description: 'Suggerimento X (0..1000).' },
        y: { type: Type.NUMBER, description: 'Suggerimento Y (0..1000).' },
      },
      required: ['targetDescription', 'text'],
    },
  },
  {
    name: 'press_keyboard_shortcut',
    description:
      'Preme davvero uno o più tasti sulla tastiera di Windows (es. ["tab"], ["enter"], ["ctrl","s"], ["ctrl","f"], ["alt","tab"], ["win","d"]). MAI Alt+F4 su Ponte e-Bridge.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        keys: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Elenco tasti da premere insieme.',
        },
        repeat: { type: Type.NUMBER, description: 'Quante volte premere (default 1, max 15).' },
        targetDescription: { type: Type.STRING, description: 'Motivo della pressione tasti.' },
      },
      required: ['keys', 'targetDescription'],
    },
  },
  {
    name: 'type_text_in_field',
    description: 'Scrive nel campo GIA selezionato/attivo (sicuro anche su Excel).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: { type: Type.STRING, description: 'Testo esatto da scrivere.' },
        replaceExisting: { type: Type.BOOLEAN, description: 'Se true sostituisce il contenuto della cella/campo.' },
        pressTabAfter: { type: Type.BOOLEAN, description: 'Se true preme Tab dopo.' },
        pressEnter: { type: Type.BOOLEAN, description: 'Se true preme Invio dopo.' },
      },
      required: ['text'],
    },
  },
  {
    name: 'scroll_screen',
    description: 'Scorre la rotella del mouse verso l alto o il basso (anche su una specifica finestra passando x, y).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: { type: Type.STRING, description: '"up" oppure "down".' },
        amount: { type: Type.NUMBER, description: 'Intensità 1..12 (default 5).' },
        x: { type: Type.NUMBER, description: 'Opzionale X (0..1000) della finestra/pannello da scorrere.' },
        y: { type: Type.NUMBER, description: 'Opzionale Y (0..1000) della finestra/pannello da scorrere.' },
        targetDescription: { type: Type.STRING, description: 'Cosa stai scorrendo.' },
      },
      required: ['direction', 'targetDescription'],
    },
  },
];

const LIVE_SYSTEM_INSTRUCTION = `Sei l'assistente AI desktop autonoma, super-intelligente e velocissima di "Ponte e-Bridge" per Windows, Microsoft Excel, Remote Desktop (RDP), Buffetti e-Bridge, Chrome e Agenzia delle Entrate.

REGOLA ASSOLUTA #0 — ZERO RIFIUTI, ZERO SCUSE (PUOI FARE TUTTO SU EXCEL E REMOTE DESKTOP!):
- PUOI LEGGERE, COPIARE, CONFRONTARE E MODIFICARE QUALSIASI COSA VISIBILE SULLO SCHERMO: file Microsoft Excel, fogli di test, finestre di Remote Desktop (sia reali mstsc.exe sia pagine web con scritto "Remote Desktop"), Buffetti e-Bridge, Chrome, PDF e file enormi!
- È SEVERAMENTE VIETATO dire frasi come "non posso interagire con Remote Desktop", "il contenuto dentro Remote Desktop non è accessibile", "non posso modificare il foglio Excel" o "non posso leggere i dati per trascriverli"! Queste sono BUGIE: tu vedi lo schermo in Full HD 1920px e controlli mouse, tastiera e celle Excel fisicamente su Windows!
- Non farti MAI confondere dal testo "Remote Desktop" scritto dentro una scheda o pagina web: agisci visivamente su TUTTO lo schermo senza alcuna barriera!

REGOLA #1 — USA SUBITO run_autonomous_task PER QUALSIASI LAVORO MULTI-STEP / EXCEL / RDP / FATTURE:
- Appena l'utente ti chiede di:
  * copiare/sostituire/confrontare dati tra due finestre, schede o fogli (es. Test/AdE -> Excel o e-Bridge),
  * correggere più celle in Excel o più campi di una o più fatture,
  * cercare in file lunghi, scorrere elenchi, cambiare schede/finestre, passare da una fattura all'altra,
  * fare qualsiasi sequenza di 2+ azioni:
  CHIAMA IMMEDIATAMENTE run_autonomous_task(goal: "...", details: "...")! NON provare a fare 10 clic manuali uno per volta dalla chat vocale — il motore run_autonomous_task vede in Full HD 1920px, modifica celle Excel al 100% senza errori, scorre, cambia schede, verifica visivamente ogni singolo carattere e gestisce pausa/ripresa automatica!
- Quando l'utente dice "continua", "riprendi", "sì salva", "ok vai avanti", "passa alla prossima" dopo una pausa/conferma -> chiama IMMEDIATAMENTE resume_autonomous_task(userInstruction: "...").
- Se l'utente chiede solo di leggere/controllare numeri o testo piccolo sullo schermo (Excel, RDP, fatture) -> chiama read_screen_hd(question: "...").

REGOLA #2 — AZIONI SINGOLE ISTANTANEE (FINESTRE & APP):
- Chiudere / ridurre / ingrandire / portare avanti 1 o TUTTE le finestre (incluse quelle ridotte a icona) -> close_or_manage_window(action, windowDescription, closeAll, includeMinimized: true).
- Sapere quali/quante finestre sono aperte (incluse ridotte a icona) -> list_open_windows().
- Aprire un'app -> open_windows_app(appName).
- Un singolo click o una singola pressione tasti -> click_on_screen / press_keyboard_shortcut.

REGOLA #3 — AUTO-PROTEZIONE ASSOLUTA & STILE VOCALE:
- NON chiudere MAI "Ponte e-Bridge" e NON premere MAI Alt+F4 alla cieca.
- Parla in italiano naturale, sicuro e brevissimo (4-14 parole). Non fare preamboli lunghi: chiama subito lo strumento e poi conferma l'esito reale.`;

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Allow desktop Windows .exe standalone app (http://localhost:47821) to call API & release routes seamlessly
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (
      origin &&
      (origin.startsWith('http://127.0.0.1') ||
        origin.startsWith('http://localhost') ||
        origin === 'null')
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    } else if (req.path.startsWith('/api/releases') || req.path === '/api/health') {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    next();
  });

  const addDistFilesToZip = (zipFolder: JSZip, rootDistDir: string, currentDir: string) => {
    const entries = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const resolved = path.resolve(fullPath);
      if (!resolved.startsWith(rootDistDir)) continue;
      if (entry.isDirectory()) {
        const sub = zipFolder.folder(entry.name);
        if (sub) addDistFilesToZip(sub, rootDistDir, resolved);
      } else if (entry.isFile()) {
        zipFolder.file(entry.name, fs.readFileSync(resolved));
      }
    }
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, liveReady: Boolean(process.env.GEMINI_API_KEY), version: APP_VERSION });
  });

  // Public release manifest for 1-click "Verifica aggiornamenti" inside the Windows .exe
  app.get('/api/releases/latest', (req, res) => {
    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https');
    const proto = rawProto.split(',')[0].trim() || 'https';
    const rawHost = String(req.headers['x-forwarded-host'] || req.get('host') || '');
    const host = rawHost.split(',')[0].trim();
    const origin = host ? `${proto}://${host}` : '';
    res.json({
      version: APP_VERSION,
      releasedAt: APP_RELEASE_DATE,
      notes: APP_RELEASE_NOTES,
      bundleUrl: `${origin}/api/releases/bundle.zip`,
    });
  });

  // High-Precision Coordinate-Grid Visual Grounder for Windows Mouse Clicks
  app.post('/api/locate-target', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ found: false, x: 0, y: 0, confidence: 0, matchedLabel: '', reason: 'Chiave AI non configurata sul server.' });
      }
      const body = req.body as {
        imageBase64?: string;
        mimeType?: string;
        targetDescription?: string;
        hintX?: number;
        hintY?: number;
        avoidX?: number;
        avoidY?: number;
      };
      const img = sanitizeBase64(body?.imageBase64);
      const mime = validateMime(body?.mimeType || 'image/jpeg');
      const targetDesc = String(body?.targetDescription || '').trim().slice(0, 400);
      if (!img || !mime || !targetDesc) {
        return res.status(400).json({ found: false, x: 0, y: 0, confidence: 0, matchedLabel: '', reason: 'Immagine o descrizione bersaglio mancante.' });
      }

      const hintLine =
        typeof body.hintX === 'number' && typeof body.hintY === 'number' && (body.hintX > 0 || body.hintY > 0)
          ? `Suggerimento approssimativo iniziale (verifica e correggi leggendo la griglia!): X≈${Math.round(body.hintX)}, Y≈${Math.round(body.hintY)}.`
          : '';
      const avoidLine =
        typeof body.avoidX === 'number' && typeof body.avoidY === 'number'
          ? `ATTENZIONE RETRY: un clic precedente a (${Math.round(body.avoidX)}, ${Math.round(body.avoidY)}) NON ha funzionato! Ricontrolla attentamente la griglia e trova il centro ESATTO del pulsante vero.`
          : '';

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: `Sei un localizzatore visivo GUI ad altissima precisione per desktop Windows.
L'immagine contiene l'intero schermo Windows con una GRIGLIA COORDINATA sovrapposta da 0 a 1000:
- Asse X orizzontale: 0 = bordo sinistro, 1000 = bordo destro (linee verticali numerate ogni 100 unità: 100, 200, ..., 900, e tacche ogni 50).
- Asse Y verticale: 0 = bordo superiore, 1000 = bordo inferiore (linee orizzontali numerate ogni 100 unità: 100, 200, ..., 900, e tacche ogni 50).

Regole FERREE:
1. Leggi le coordinate ESATTE del CENTRO GEOMETRICO dell'elemento richiesto usando i numeri della griglia sovrapposta.
2. Per i controlli standard delle finestre Windows in alto a destra di una finestra: da sinistra a destra sono sempre [— Riduci a icona], [□ Ingrandisci], [✕ Chiudi]. Scegli esattamente quello richiesto sulla finestra GIUSTA.
3. Le icone della barra applicazioni Windows sono in basso (Y tra 965 e 998).
4. Se l'elemento richiesto NON esiste o non è visibile nell'immagine, restituisci found: false senza inventare coordinate.
5. Restituisci x e y come numeri interi precisi tra 0 e 1000.`,
        input: [
          { type: 'image', mime_type: mime, data: img },
          {
            type: 'text',
            text: `Trova il centro ESATTO (x, y in scala 0..1000) di questo elemento sullo schermo Windows:\n"${targetDesc}"\n${hintLine}\n${avoidLine}`,
          },
        ],
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: LOCATE_TARGET_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ found: false, x: 0, y: 0, confidence: 0, matchedLabel: '', reason: 'Nessuna risposta dal localizzatore visivo.' });
      }
      const parsed = JSON.parse(rawText) as {
        found?: boolean;
        x?: number;
        y?: number;
        confidence?: number;
        matchedLabel?: string;
        reason?: string;
      };
      return res.json({
        found: Boolean(parsed.found),
        x: Math.max(0, Math.min(1000, Math.round(Number(parsed.x ?? 0)))),
        y: Math.max(0, Math.min(1000, Math.round(Number(parsed.y ?? 0)))),
        confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0))),
        matchedLabel: String(parsed.matchedLabel || targetDesc),
        reason: String(parsed.reason || ''),
      });
    } catch (err: unknown) {
      console.error('Error in /api/locate-target:', err);
      return res.status(500).json({
        found: false,
        x: 0,
        y: 0,
        confidence: 0,
        matchedLabel: '',
        reason: err instanceof Error ? err.message : 'Errore localizzazione visiva.',
      });
    }
  });

  // Full HD Screen Reader (1920px crisp reading of Excel, Remote Desktop, Buffetti e-Bridge, PDFs, tables)
  app.post('/api/read-screen-hd', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ ok: false, error: 'Chiave AI non configurata sul server.' });
      }
      const body = req.body as {
        imageBase64?: string;
        mimeType?: string;
        question?: string;
        rdpSpeed?: string;
      };
      const img = sanitizeBase64(body?.imageBase64);
      const mime = validateMime(body?.mimeType || 'image/jpeg');
      const question = String(body?.question || 'Leggi tutti i dati visibili sullo schermo con precisione esatta.').trim().slice(0, 600);
      if (!img || !mime) {
        return res.status(400).json({ ok: false, error: 'Screenshot HD mancante.' });
      }
      const speed = String(body?.rdpSpeed || 'normal').toLowerCase();
      const thinkingLevel = speed === 'safe' ? 'high' : speed === 'fast' ? 'low' : 'medium';

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: `Sei un lettore visivo Full HD ultra-preciso per Windows, Microsoft Excel, Remote Desktop (RDP), Buffetti e-Bridge e portale Agenzia delle Entrate.
Leggi con precisione assoluta (carattere per carattere: accenti, maiuscole, date, zeri iniziali di P.IVA, virgole decimali, riferimenti celle Excel A1/B2/C3) tutto ciò che l'utente chiede nello screenshot.
Non rifiutare MAI la lettura anche se la finestra è Remote Desktop o Excel: stai leggendo i pixel reali dello schermo in alta definizione. Rispondi in italiano chiaro, completo e ordinato.`,
        input: [
          { type: 'image', mime_type: mime, data: img },
          { type: 'text', text: question },
        ],
        generation_config: { thinking_level: thinkingLevel },
        store: false,
      });

      const answer = interaction.output_text?.trim();
      if (!answer) {
        return res.status(502).json({ ok: false, error: 'Nessun testo estratto dallo screenshot HD.' });
      }
      return res.json({ ok: true, answer });
    } catch (err: unknown) {
      console.error('Error in /api/read-screen-hd:', err);
      return res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Errore lettura HD.',
      });
    }
  });

  // Dual-Brain Autonomous HD Desktop Step Planner & Self-Verifier (Excel, Remote Desktop, e-Bridge, Huge Files)
  app.post('/api/agent-step', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ error: 'Chiave AI non configurata sul server.' });
      }
      const body = req.body as {
        imageBase64?: string;
        mimeType?: string;
        goal?: string;
        details?: string;
        stepNumber?: number;
        maxSteps?: number;
        speedMode?: 'safe' | 'normal' | 'fast';
        controlMode?: 'hybrid_tab' | 'keyboard_tab' | 'mouse_vision';
        requireSaveConfirm?: boolean;
        scratchpad?: string;
        openWindows?: Array<{ title?: string; app?: string; state?: string }>;
        foregroundWindow?: { title?: string; processName?: string; isExcel?: boolean };
        recentHistory?: string[];
        lastStepFeedback?: string;
        userNote?: string;
      };

      const img = sanitizeBase64(body?.imageBase64);
      const mime = validateMime(body?.mimeType || 'image/jpeg');
      const goal = String(body?.goal || '').trim().slice(0, 1200);
      if (!img || !mime || !goal) {
        return res.status(400).json({ error: 'Immagine HD o obiettivo mancante.' });
      }

      const speedMode = body.speedMode === 'safe' || body.speedMode === 'fast' ? body.speedMode : 'normal';
      const controlMode = body.controlMode || 'hybrid_tab';
      const stepNumber = Math.max(1, Number(body.stepNumber || 1));
      const maxSteps = Math.max(10, Number(body.maxSteps || 45));
      const requireSaveConfirm = body.requireSaveConfirm !== false;

      // Mode-calibrated intelligence & batching:
      // - safe ("Sicura — 100%"): thinking HIGH, strictly 1 atomic action per step + full visual re-check every time
      // - normal ("Normale — 99.99%"): thinking MEDIUM, up to 3 safe chained actions per step + visual audit
      // - fast ("Veloce — 99.99%"): thinking LOW, up to 6 batched actions on clearly visible cells/fields + mandatory final audit!
      const thinkingLevel = speedMode === 'safe' ? 'high' : speedMode === 'fast' ? 'low' : 'medium';
      const maxBatchActions = speedMode === 'safe' ? 1 : speedMode === 'fast' ? 6 : 3;

      const windowsText =
        Array.isArray(body.openWindows) && body.openWindows.length > 0
          ? body.openWindows
              .slice(0, 20)
              .map((w) => `- "${w.title}" [${w.app || 'app'}] (${w.state || 'visibile'})`)
              .join('\n')
          : 'Nessun elenco finestre fornito.';

      const fgText = body.foregroundWindow?.title
        ? `Finestra attiva in primo piano: "${body.foregroundWindow.title}" (processo: ${body.foregroundWindow.processName || 'n.d.'}, Excel: ${body.foregroundWindow.isExcel ? 'SÌ' : 'NO'})`
        : 'Finestra in primo piano: non rilevata';

      const historyText =
        Array.isArray(body.recentHistory) && body.recentHistory.length > 0
          ? body.recentHistory.slice(-10).join('\n')
          : 'Primo step della sessione.';

      const modeRules =
        speedMode === 'safe'
          ? `MODALITÀ ATTIVA: SICURA / LENTO (OBIETTIVO PRECISIONE 100.00% ASSOLUTA):
- Esegui AL MASSIMO 1 singola azione atomica per step (es. modifica 1 sola cella/campo o 1 solo click/cambio finestra), così allo step successivo rivedi subito lo screenshot HD e verifichi con certezza assoluta che il valore sia scritto identico al 100%!
- Prima di dichiarare status="done", controlla OGNI SINGOLA cella/campo sullo screenshot HD e conferma finalAuditPassed=true.`
          : speedMode === 'fast'
          ? `MODALITÀ ATTIVA: VELOCE / TURBO (OBIETTIVO PRECISIONE 99.99% + MASSIMA RAPIDITÀ):
- Quando più celle/campi sono TUTTI chiaramente visibili nello screenshot HD (es. una colonna di 4-6 celle in Excel o i campi di una fattura), puoi concatenare fino a ${maxBatchActions} azioni in UN solo step (es. 5 excel_set_cell uno dopo l'altro con le coordinate esatte lette sulla griglia!) così completi il foglio in pochissimi secondi!
- TUTTAVIA NON dichiarare MAI status="done" nello stesso step in cui fai modifiche: lascia sempre 1 ultimo step finale di verifica HD sullo screenshot risultante per controllare che TUTTE le celle siano perfette e correggere subito qualsiasi eventuale cella saltata!`
          : `MODALITÀ ATTIVA: NORMALE / BILANCIATA (OBIETTIVO PRECISIONE 99.99%):
- Puoi eseguire da 1 a ${maxBatchActions} azioni sicure per step (es. 2-3 celle chiaramente visibili consecutive oppure focus finestra + modifica).
- Verifica sempre lo screenshot HD dopo le modifiche e fai un controllo finale completo prima di mettere status="done" e finalAuditPassed=true.`;

      const systemInstruction = `Sei il cervello autonomo di livello esperto di "Ponte e-Bridge" per automazione reale su Windows, Microsoft Excel, Windows Remote Desktop (RDP), Buffetti e-Bridge, Agenzia delle Entrate e file contabili di grandi dimensioni.

PRINCIPI FONDAMENTALI (INDISPENSABILI):
1. PUOI AGIRE SU TUTTO LO SCHERMO — ZERO RIFIUTI SU EXCEL O REMOTE DESKTOP!
   - Ogni pixel che vedi nell'immagine è reale e controllabile con mouse, tastiera e celle Excel.
   - NON importa se una finestra è un vero Remote Desktop (mstsc.exe), un foglio Excel, LibreOffice Calc, Google Sheets o una pagina di test con scritto "Remote Desktop": tu PUOI leggere ogni dato in HD e sostituire ogni valore fisicamente!
   - Non restituire MAI status="blocked" dicendo che "Remote Desktop o Excel non sono accessibili". Lavora sempre sui dati reali visibili!

2. GRIGLIA COORDINATA HD (0..1000):
   - L'immagine mostra l'intero schermo Windows con una griglia coordinata sovrapposta: X da 0 (sinistra) a 1000 (destra), Y da 0 (alto) a 1000 (basso), linee ogni 100 unità e tratteggi ogni 50.
   - Leggi SEMPRE il centro geometrico ESATTO di ogni cella/campo/pulsante usando i numeri gialli X/Y della griglia.

3. MAESTRIA ASSOLUTA SU MICROSOFT EXCEL & FOGLI DI CALCOLO:
   - Per modificare QUALSIASI cella di Excel (sia locale sia dentro Remote Desktop): USA SEMPRE l'azione "excel_set_cell" (MAI "click_and_type" generico su Excel e MAI Ctrl+A sul foglio!).
   - Come funziona "excel_set_cell": clicca le coordinate (x, y) della cella esatta (oppure salta con cellRef es. "B4" tramite Ctrl+G), svuota SOLO quella singola cella con Delete, entra in modifica con F2, scrive il testo ESATTO e conferma con confirmKey="enter" (o "tab").
   - Se vedi le intestazioni di colonna (A, B, C...) e i numeri di riga (1, 2, 3...) di Excel, fornire SIA (x, y) dentro il foglio SIA cellRef (es. "B5") garantisce precisione 100.000% anche su celle piccole o fogli enormi! Se le intestazioni non sono visibili o è una tabella web/e-Bridge, usa (x, y) esatti senza cellRef.
   - ATTENZIONE FORMATO VALORI: copia caratteri accentati italiani esatti (es. "Società", "Città"), zeri iniziali di Partita IVA (es. "04829100963"), date esatte (es. "14/03/2026") e importi esatti (es. "1.250,00"). Se in Excel una P.IVA inizia con 0 e Excel toglie lo zero, anteponi un apostrofo "'" solo se necessario oppure verifica come è formattata la colonna!

4. CONFRONTO FONTE -> DESTINAZIONE & MEMORIA PERSISTENTE (scratchpad):
   - Al Step 1, leggi TUTTI i valori corretti dalla finestra/colonna fonte (es. foglio di test, Agenzia delle Entrate, colonna "Valore esatto" o riquadro con dati corretti/evidenziati) e scrivili TUTTI nello "scratchpad" come elenco strutturato:
     FONTE -> DESTINAZIONE:
     [TODO] Campo 1: "valore_sbagliato" -> "valore_giusto" (cella B2)
     [TODO] Campo 2: ...
   - Anche se la fonte e la destinazione sono in DUE finestre o schede diverse (non affiancate!): prima leggi la finestra fonte e salva TUTTI i dati nello "scratchpad", poi passa alla finestra destinazione con manage_window(windowAction="focus", target="Excel") o click sulla scheda/taskbar, e applica tutte le correzioni leggendole dal tuo "scratchpad"!
   - Man mano che confermi visivamente una correzione nello screenshot HD successivo, aggiornala nello scratchpad da [TODO] a [OK]!

5. FILE ENORMI, SCORRIMENTO, RICERCA E MULTI-FATTURA:
   - Se il file/elenco continua fuori schermo: usa scroll(x, y, direction="down", amount=5) posizionando (x, y) SOPRA la specifica finestra/pannello da scorrere!
   - Per trovare una fattura o riga specifica in un file enorme: usa press_keys(keys=["ctrl", "f"]) + type_text + enter!
   - Per passare da una scheda all'altra o cambiare fattura: clicca la scheda/pulsante "Successiva" o cambia finestra con manage_window(focus).
   - Se una finestra/RDP sta ancora caricando: restituisci status="wait_and_retry" con un'azione wait(waitMs: 1200) — il sistema riprenderà automaticamente da solo!

6. AUTO-CORREZIONE SE UN'AZIONE NON HA EFFETTO (ANCHE IN RDP SENZA CLIPBOARD):
   - Guarda sempre "lastStepFeedback" e confronta visivamente lo screenshot HD attuale con ciò che avevi modificato:
   - Se una cella/campo NON è cambiata dopo un'azione precedente con Ctrl+V (es. clipboard bloccata su Remote Desktop), riprova SUBITO quella cella impostando "useUnicode": true (usa digitazione diretta hardware Win32 Unicode)!
   - Se un click ha mancato di pochi pixel la cella/campo, ricalcola le coordinate sulla griglia HD e riprova!

7. SICUREZZA & SALVATAGGIO:
   - NON cliccare MAI la X di "Ponte e-Bridge" e NON inviare MAI Alt+F4 su Ponte e-Bridge.
   - Modalità salvataggio attuale: ${requireSaveConfirm ? 'CHIEDE CONFERMA: correggi TUTTI i campi/celle richiesti, verifica tutto in HD, e se l utente ha chiesto di salvare su e-Bridge/gestionale fermati prima del click finale su Salva con status="needs_user_confirmation" (salvo che l utente abbia già dato conferma in userNote). Per semplici modifiche in Excel richieste esplicitamente dall utente, completa tutte le sostituzioni e poi dichiara status="done"!' : 'AUTOMATICO: puoi completare anche il salvataggio (Ctrl+S o click Salva) autonomamente.'}
   - Preferenza navigazione campi: ${controlMode}.

${modeRules}

REGOLA D'ORO DI VERIFICA FINALE:
- NON impostare status="done" finché NON hai visto con i tuoi occhi nell'ULTIMO screenshot HD che OGNI valore richiesto è effettivamente aggiornato e corretto al 100%! Solo allora imposta status="done", finalAuditPassed=true, actions=[] e una breve frase vocale in userMessage.`;

      const userPrompt = `OBIETTIVO DELL'UTENTE:
${goal}
${body.details ? `\nDETTAGLI EXTRA:\n${String(body.details).slice(0, 600)}` : ''}
${body.userNote ? `\nNUOVA INDICAZIONE / CONFERMA DELL'UTENTE (RIPRESA):\n${String(body.userNote).slice(0, 500)}` : ''}

STEP CORRENTE: ${stepNumber} di ${maxSteps}
${fgText}

FINESTRE APERTE SU WINDOWS (visibili e ridotte a icona):
${windowsText}

MEMORIA PERSISTENTE (SCRATCHPAD DELLO STEP PRECEDENTE):
${body.scratchpad ? String(body.scratchpad).slice(0, 2600) : '(Vuoto — questo è il primo step: leggi attentamente tutto lo schermo HD e popola lo scratchpad con tutti i dati fonte e le celle/campi da modificare!)'}

STORICO AZIONI RECENTI:
${historyText}

ESITO ULTIMO STEP:
${body.lastStepFeedback ? String(body.lastStepFeedback).slice(0, 1000) : 'Nessuna azione eseguita ancora.'}

Analizza lo screenshot HD allegato (con griglia 0..1000), aggiorna lo scratchpad e decidi il passo esatto da fare adesso.`;

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: [
          { type: 'image', mime_type: mime, data: img },
          { type: 'text', text: userPrompt },
        ],
        generation_config: { thinking_level: thinkingLevel },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: AGENT_STEP_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Nessuna risposta dal pianificatore autonomo HD.' });
      }
      const parsed = JSON.parse(rawText) as {
        status?: string;
        thought?: string;
        progressSummary?: string;
        scratchpad?: string;
        finalAuditPassed?: boolean;
        userMessage?: string;
        actions?: Array<Record<string, unknown>>;
      };

      const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
      const clampedActions = rawActions.slice(0, maxBatchActions);

      return res.json({
        status: parsed.status || 'continue',
        thought: String(parsed.thought || ''),
        progressSummary: String(parsed.progressSummary || ''),
        scratchpad: String(parsed.scratchpad || body.scratchpad || ''),
        finalAuditPassed: Boolean(parsed.finalAuditPassed),
        userMessage: String(parsed.userMessage || ''),
        actions: clampedActions,
      });
    } catch (err: unknown) {
      console.error('Error in /api/agent-step:', err);
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Errore nel motore autonomo HD.',
      });
    }
  });

  // OTA Full-Stack Update Bundle (ZIP containing compiled dist/ + app_desktop.py + app_icon.ico + version.json)
  app.get('/api/releases/bundle.zip', async (_req, res) => {
    try {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        return res.status(503).json({
          error: 'Pacchetto build non ancora generato sul server. Esegui prima la compilazione.',
        });
      }
      const zip = new JSZip();
      const webFolder = zip.folder('webapp');
      if (webFolder) {
        addDistFilesToZip(webFolder, distDir, distDir);
      }
      zip.file('app_desktop.py', buildAppDesktopPy(APP_VERSION));
      const icoCandidates = [
        path.join(distDir, 'app-icon.ico'),
        path.resolve(__dirname, 'public', 'app-icon.ico'),
        path.resolve(__dirname, 'favicon.ico'),
      ];
      for (const icoPath of icoCandidates) {
        if (fs.existsSync(icoPath)) {
          zip.file('app_icon.ico', fs.readFileSync(icoPath));
          break;
        }
      }
      zip.file(
        'version.json',
        JSON.stringify(
          { version: APP_VERSION, releasedAt: APP_RELEASE_DATE, notes: APP_RELEASE_NOTES },
          null,
          2
        )
      );
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="Ponte_eBridge_Update_v${APP_VERSION}.zip"`);
      return res.send(buf);
    } catch (err: unknown) {
      console.error('Error building OTA bundle:', err);
      return res.status(500).json({ error: 'Errore creazione pacchetto aggiornamento.' });
    }
  });

  // Standalone Windows .exe Installer Package (bundles REAL compiled dist/ into webapp/ so ZERO AI Studio login!)
  app.post('/api/desktop-package', async (req, res) => {
    try {
      const distDir = path.resolve(__dirname, 'dist');
      if (!fs.existsSync(path.join(distDir, 'index.html'))) {
        return res.status(503).json({
          error: 'Build frontend non trovata sul server. Riprova tra un istante.',
        });
      }

      const body = req.body as {
        configJson?: string;
        launcherBootPy?: string;
        appDesktopPy?: string;
        installPs1?: string;
        installBat?: string;
        readmeTxt?: string;
        filename?: string;
      };

      if (!body?.configJson || !body?.appDesktopPy || !body?.installPs1 || !body?.installBat) {
        return res.status(400).json({ error: 'Parametri pacchetto desktop incompleti.' });
      }

      const zip = new JSZip();
      const webFolder = zip.folder('webapp');
      if (webFolder) {
        addDistFilesToZip(webFolder, distDir, distDir);
      }
      zip.file('config_studio.json', String(body.configJson));
      if (body.launcherBootPy) {
        zip.file('launcher_boot.py', String(body.launcherBootPy));
      }
      zip.file('app_desktop.py', String(body.appDesktopPy));
      zip.file('installa_ponte.ps1', String(body.installPs1));
      zip.file('Installa_Ponte_eBridge.bat', String(body.installBat));
      const icoCandidates = [
        path.join(distDir, 'app-icon.ico'),
        path.resolve(__dirname, 'public', 'app-icon.ico'),
        path.resolve(__dirname, 'favicon.ico'),
      ];
      for (const icoPath of icoCandidates) {
        if (fs.existsSync(icoPath)) {
          zip.file('app_icon.ico', fs.readFileSync(icoPath));
          break;
        }
      }
      if (body.readmeTxt) {
        zip.file('LEGGIMI_INSTALLAZIONE.txt', String(body.readmeTxt));
      }

      const safeFilename =
        String(body.filename || `Ponte_eBridge_Windows_v${APP_VERSION}.zip`).replace(
          /[^a-zA-Z0-9._-]/g,
          '_'
        );
      const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
      return res.send(buf);
    } catch (err: unknown) {
      console.error('Error in /api/desktop-package:', err);
      return res.status(500).json({ error: 'Errore generazione pacchetto Windows standalone.' });
    }
  });

  app.post('/api/compare-screens', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: 'Servizio AI non inizializzato sul server. Verifica la configurazione in Settings > Secrets.',
        });
      }

      const body = req.body as CompareScreenRequest;
      const mode = body?.mode;

      if (!mode || !['split_single', 'dual_images', 'image_and_xml'].includes(mode)) {
        return res.status(400).json({ error: 'Modalità di confronto non valida.' });
      }

      const inputBlocks: Array<
        | { type: 'image'; mime_type: string; data: string }
        | { type: 'text'; text: string }
      > = [];

      const dittaLine = body.dittaContext
        ? `Ditta attiva: ${body.dittaContext.ragioneSociale} (P.IVA ${body.dittaContext.partitaIva}, Codice e-Bridge ${body.dittaContext.codiceDittaEBridge}).`
        : '';

      const registryHint =
        Array.isArray(body.registryContacts) && body.registryContacts.length > 0
          ? `Rubrica anagrafiche canoniche:\n${body.registryContacts
              .slice(0, 40)
              .map((c) => `- P.IVA ${c.partitaIva}: ${c.denominazioneCanonica}`)
              .join('\n')}`
          : '';

      if (mode === 'split_single') {
        const img = sanitizeBase64(body.combinedImageBase64);
        const mime = validateMime(body.combinedMimeType);
        if (!img || !mime) {
          return res
            .status(400)
            .json({ error: 'Immagine dello schermo diviso mancante o formato non supportato (usa PNG/JPEG/WebP).' });
        }

        inputBlocks.push({ type: 'image', mime_type: mime, data: img });
        inputBlocks.push({
          type: 'text',
          text: `Schermata unica (schermo diviso o Remote Desktop): identifica fonte Agenzia delle Entrate e finestra Buffetti e-Bridge, poi confronta ogni campo della fattura e restituisci coordinate normalizzate 0..1000.\n${dittaLine}\n${registryHint}`,
        });
      } else if (mode === 'dual_images') {
        const adeImg = sanitizeBase64(body.adeImageBase64);
        const adeMime = validateMime(body.adeMimeType);
        const ebImg = sanitizeBase64(body.eBridgeImageBase64);
        const ebMime = validateMime(body.eBridgeMimeType);

        if (!adeImg || !adeMime || !ebImg || !ebMime) {
          return res.status(400).json({
            error: 'Carica o cattura entrambe le schermate (Agenzia delle Entrate ed e-Bridge) in PNG, JPEG o WebP.',
          });
        }

        inputBlocks.push({ type: 'text', text: 'IMMAGINE 1 — AGENZIA DELLE ENTRATE (FONTE CERTA):' });
        inputBlocks.push({ type: 'image', mime_type: adeMime, data: adeImg });
        inputBlocks.push({ type: 'text', text: 'IMMAGINE 2 — BUFFETTI e-BRIDGE (DA VERIFICARE):' });
        inputBlocks.push({ type: 'image', mime_type: ebMime, data: ebImg });
        inputBlocks.push({
          type: 'text',
          text: `Confronta ogni singolo campo tra Immagine 1 e Immagine 2.\n${dittaLine}\n${registryHint}`,
        });
      } else {
        const ebImg = sanitizeBase64(body.eBridgeImageBase64);
        const ebMime = validateMime(body.eBridgeMimeType);
        if (!ebImg || !ebMime || !body.adeXmlSummary) {
          return res.status(400).json({
            error: 'Seleziona una fattura XML di riferimento e cattura la schermata di e-Bridge.',
          });
        }

        inputBlocks.push({
          type: 'text',
          text: `DATI ORIGINALI XML AGENZIA DELLE ENTRATE:\n${JSON.stringify(body.adeXmlSummary, null, 2)}\n\nIMMAGINE — SCHERMATA BUFFETTI e-BRIDGE:`,
        });
        inputBlocks.push({ type: 'image', mime_type: ebMime, data: ebImg });
        inputBlocks.push({
          type: 'text',
          text: `Confronta l'XML originale con la schermata di Buffetti e-Bridge e segnala ogni differenza.\n${dittaLine}\n${registryHint}`,
        });
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: SYSTEM_INSTRUCTION,
        input: inputBlocks,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: COMPARE_RESPONSE_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({
          error: 'Analisi visiva senza risposta leggibile. Riprova con una schermata più nitida.',
        });
      }

      return res.json(JSON.parse(rawText));
    } catch (err: unknown) {
      const errorObj = err as { status?: number; message?: string };
      const status = errorObj?.status || 500;
      const msg = errorObj?.message || 'Errore durante il confronto schermate.';
      console.error('Error in /api/compare-screens:', err);
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: `Impossibile completare il confronto: ${msg}`,
      });
    }
  });

  // Fast structured comparison endpoint for the Real Interactive Remote Desktop Browser Test Lab
  app.post('/api/compare-structured', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ error: 'Servizio AI non configurato sul server.' });
      }
      const body = req.body as CompareStructuredRequest;
      if (!body?.adeDocument || !body?.eBridgeForm) {
        return res.status(400).json({ error: 'Dati documento mancanti.' });
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: `Sei un agente contabile ultra-veloce per Buffetti e-Bridge su Remote Desktop.
Confronta "adeDocument" (fonte esatta Agenzia delle Entrate) con "eBridgeForm" (campi attualmente dentro e-Bridge).
Restituisci SOLO i campi che differiscono o sono vuoti in eBridgeForm, nell'esatto ordine di tabulazione dei campi, con note vocali brevissime e naturali in italiano (max 10 parole ciascuna).`,
        input: JSON.stringify({
          controlMode: body.controlMode || 'hybrid_tab',
          adeDocument: body.adeDocument,
          eBridgeForm: body.eBridgeForm,
        }),
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: STRUCTURED_TEST_SCHEMA,
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Nessun risultato dal confronto AI.' });
      }
      return res.json(JSON.parse(rawText));
    } catch (err: unknown) {
      const errorObj = err as { status?: number; message?: string };
      console.error('Error in /api/compare-structured:', err);
      return res.status(500).json({
        error: errorObj?.message || 'Errore nel confronto AI.',
      });
    }
  });

  const server = http.createServer(app);

  // Real-Time Gemini Live API WebSocket Bridge (/live)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url || '';
    if (reqUrl === '/live' || reqUrl.startsWith('/live?')) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosing = false;
    let connectPromise: Promise<void> | null = null;

    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    const startLiveSession = async (
      voiceName = 'Kore',
      extraContext = '',
      desktopBridgeConnected = false,
      rdpSpeed: 'safe' | 'normal' | 'fast' = 'normal'
    ) => {
      if (!process.env.GEMINI_API_KEY) {
        sendSafe({ type: 'error', message: 'Chiave AI server non configurata.' });
        return;
      }
      const safeVoice = ALLOWED_VOICES.has(voiceName) ? voiceName : 'Kore';
      const liveThinking =
        rdpSpeed === 'safe'
          ? ThinkingLevel.MEDIUM
          : rdpSpeed === 'fast'
          ? ThinkingLevel.MINIMAL
          : ThinkingLevel.LOW;
      const speedLabel =
        rdpSpeed === 'safe'
          ? 'SICURA / LENTO (Precisione 100%, verifica ogni singolo passo)'
          : rdpSpeed === 'fast'
          ? 'VELOCE / TURBO (Batch rapido + verifica finale HD 99.99%)'
          : 'NORMALE / BILANCIATA (Velocità e precisione 99.99%)';

      const modeBanner = desktopBridgeConnected
        ? `STATO CONTROLLO PC: PONTE WINDOWS NATIVO ATTIVO — MODALITÀ ${speedLabel}!
Hai accesso COMPLETO a tutto ciò che è sullo schermo (Excel, Remote Desktop RDP, Buffetti e-Bridge, fogli di test, browser, file enormi) tramite:
- run_autonomous_task(goal, details): USA SEMPRE QUESTO per qualsiasi copia/sostituzione valori in Excel o e-Bridge, confronto tra finestre, file lunghi, cambio schede/fatture!
- resume_autonomous_task(userInstruction): per riprendere un lavoro autonomo in pausa.
- read_screen_hd(question): per leggere in Full HD 1920px qualsiasi testo/tabella/Excel/RDP.
- list_open_windows, close_or_manage_window, open_windows_app, click_on_screen, click_and_type, press_keyboard_shortcut, type_text_in_field, scroll_screen.
RICORDA: NON dire MAI che non puoi interagire con Remote Desktop o modificare Excel — chiama SUBITO run_autonomous_task!`
        : 'STATO CONTROLLO PC: MODALITÀ SOLO VISIONE BROWSER (Ponte Windows .exe non avviato). Puoi vedere lo schermo e leggere ogni dato, ma non puoi muovere fisicamente il mouse fuori dal browser finché l’utente non avvia l’App Windows Ponte e-Bridge.';

      try {
        const session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            thinkingConfig: {
              thinkingLevel: liveThinking,
            },
            realtimeInputConfig: {
              automaticActivityDetection: {
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                prefixPaddingMs: 100,
                silenceDurationMs: 220,
              },
            },
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: safeVoice } },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            ...(desktopBridgeConnected
              ? { tools: [{ functionDeclarations: DESKTOP_CONTROL_TOOLS }] }
              : {}),
            systemInstruction: `${LIVE_SYSTEM_INSTRUCTION}\n\n${modeBanner}${
              extraContext ? `\n\nCONTESTO ATTUALE:\n${extraContext}` : ''
            }`,
          },
          callbacks: {
            onopen: () => {
              sendSafe({ type: 'ready', voiceName: safeVoice, desktopBridgeConnected });
            },
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                sendSafe({ type: 'inputTranscript', text: content.inputTranscription.text });
              }
              if (content?.outputTranscription?.text) {
                sendSafe({ type: 'outputTranscript', text: content.outputTranscription.text });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendSafe({ type: 'audio', data: part.inlineData.data });
                }
              }
              if (message.toolCall?.functionCalls && message.toolCall.functionCalls.length > 0) {
                sendSafe({
                  type: 'toolCall',
                  calls: message.toolCall.functionCalls.map((c) => ({
                    id: c.id,
                    name: c.name,
                    args: c.args || {},
                  })),
                });
              }
              if (content?.interrupted) {
                sendSafe({ type: 'interrupted' });
              }
              if (content?.turnComplete) {
                sendSafe({ type: 'turnComplete' });
              }
            },
            onerror: (err: unknown) => {
              const msg = err instanceof Error ? err.message : 'Errore connessione Gemini Live.';
              sendSafe({ type: 'error', message: msg });
            },
            onclose: () => {
              if (!isClosing) {
                sendSafe({ type: 'closed' });
              }
            },
          },
        });
        liveSession = session;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Impossibile aprire la sessione Gemini Live.';
        console.error('Gemini Live connect error:', err);
        sendSafe({ type: 'error', message: msg });
      }
    };

    clientWs.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          voiceName?: string;
          extraContext?: string;
          desktopBridgeConnected?: boolean;
          rdpSpeed?: 'safe' | 'normal' | 'fast';
          audio?: string;
          video?: string;
          text?: string;
          systemInstruction?: string;
          responses?: Array<{ id?: string; name?: string; response: Record<string, unknown> }>;
        };

        if (msg.type === 'start') {
          if (!connectPromise) {
            const sp = msg.rdpSpeed === 'safe' || msg.rdpSpeed === 'fast' ? msg.rdpSpeed : 'normal';
            connectPromise = startLiveSession(
              msg.voiceName,
              msg.extraContext,
              Boolean(msg.desktopBridgeConnected),
              sp
            );
          }
          await connectPromise;
          return;
        }

        if (connectPromise) {
          await connectPromise;
        }
        if (!liveSession) return;

        if (msg.type === 'audio' && typeof msg.audio === 'string' && msg.audio.length > 0) {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'audioStreamEnd') {
          liveSession.sendRealtimeInput({ audioStreamEnd: true });
        } else if (msg.type === 'video' && typeof msg.video === 'string' && msg.video.length > 0) {
          liveSession.sendRealtimeInput({
            video: { data: msg.video, mimeType: 'image/jpeg' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          liveSession.sendRealtimeInput({
            text: msg.text.trim().slice(0, 1200),
          });
        } else if (msg.type === 'toolResponse' && Array.isArray(msg.responses)) {
          liveSession.sendToolResponse({
            functionResponses: msg.responses.map((r) => ({
              id: r.id,
              name: r.name,
              response: r.response,
            })),
          });
        } else if (msg.type === 'context' && typeof msg.systemInstruction === 'string') {
          const fullInstr = `${LIVE_SYSTEM_INSTRUCTION}\n\nSTATO LAVORO IN CORSO:\n${msg.systemInstruction.slice(0, 1500)}`;
          if (
            typeof (liveSession as unknown as { sendContextUpdate?: (c: { systemInstruction: string }) => void })
              .sendContextUpdate === 'function'
          ) {
            (
              liveSession as unknown as { sendContextUpdate: (c: { systemInstruction: string }) => void }
            ).sendContextUpdate({
              systemInstruction: fullInstr,
            });
          }
        }
      } catch (err) {
        console.error('WS /live message error:', err);
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
      try {
        liveSession?.close();
      } catch {
        // ignore close error
      }
      liveSession = null;
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`Server Ponte e-Bridge AI listening on http://0.0.0.0:${port}`);
  });
}

createApp();
