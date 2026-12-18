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
    name: 'close_or_manage_window',
    description:
      'Strumento PRINCIPALE e ultra-preciso per chiudere un app/finestra ("close"), chiudere una scheda ("close_tab"), ridurre a icona ("minimize"), ingrandire ("maximize"), mostrare il Desktop ("show_desktop") o cambiare finestra ("switch_window"). Usa visione HD + scorciatoie Windows reali (Alt+F4, Win+Giù, Ctrl+W) con autoverifica e retry automatico!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'Una tra: "close", "minimize", "maximize", "close_tab", "show_desktop", "switch_window".',
        },
        windowDescription: {
          type: Type.STRING,
          description:
            'Quale finestra gestire (es. "finestra di Google Chrome", "Blocco Note", "finestra attiva in primo piano").',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'open_windows_app',
    description:
      'Apre in modo sicuro qualsiasi programma o file di Windows tramite Menu Start (es. "Google Chrome", "Blocco note", "Calcolatrice", "Excel", "Connessione Desktop remoto", "Buffetti e-Bridge").',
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
      'Individua con precisione millimetrica HD (griglia 0..1000) un pulsante, icona, link, menu o campo visibile sullo schermo di Windows e lo clicca, verificando subito dopo se lo schermo è cambiato. Descrivi SEMPRE bene targetDescription (colore, testo, posizione)!',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetDescription: {
          type: Type.STRING,
          description:
            'Descrizione visiva MOLTO precisa dell elemento da cliccare (es. "icona di Google Chrome nella barra delle applicazioni in basso", "pulsante blu Accedi al centro", "pulsante X in alto a destra della finestra").',
        },
        x: {
          type: Type.NUMBER,
          description: 'Suggerimento approssimativo coordinata X (0..1000). Il sistema la raffina automaticamente in HD.',
        },
        y: {
          type: Type.NUMBER,
          description: 'Suggerimento approssimativo coordinata Y (0..1000). Il sistema la raffina automaticamente in HD.',
        },
        doubleClick: {
          type: Type.BOOLEAN,
          description: 'true per doppio clic (es. icone sul desktop), false per clic singolo.',
        },
        rightClick: {
          type: Type.BOOLEAN,
          description: 'true per tasto destro del mouse, false per tasto sinistro.',
        },
      },
      required: ['targetDescription'],
    },
  },
  {
    name: 'click_and_type',
    description:
      'Individua in HD un campo di testo o barra di ricerca, clicca esattamente dentro il campo, scrive il testo esatto (preservando accenti italiani) e opzionalmente preme Invio o Tab.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetDescription: {
          type: Type.STRING,
          description:
            'Descrizione precisa del campo dove scrivere (es. "barra degli indirizzi di Chrome in alto", "campo Ragione Sociale in e-Bridge", "barra di ricerca Google").',
        },
        text: {
          type: Type.STRING,
          description: 'Testo esatto da inserire.',
        },
        replaceExisting: {
          type: Type.BOOLEAN,
          description: 'Se true (default) sostituisce il testo già presente con Ctrl+A prima di incollare.',
        },
        pressEnter: {
          type: Type.BOOLEAN,
          description: 'Se true preme Invio subito dopo aver scritto (utile per ricerche/URL).',
        },
        pressTabAfter: {
          type: Type.BOOLEAN,
          description: 'Se true preme Tab dopo aver scritto (utile nei campi contabili e-Bridge).',
        },
        x: {
          type: Type.NUMBER,
          description: 'Suggerimento opzionale X (0..1000).',
        },
        y: {
          type: Type.NUMBER,
          description: 'Suggerimento opzionale Y (0..1000).',
        },
      },
      required: ['targetDescription', 'text'],
    },
  },
  {
    name: 'press_keyboard_shortcut',
    description:
      'Preme davvero uno o più tasti sulla tastiera di Windows (es. ["tab"], ["shift","tab"], ["enter"], ["ctrl","s"], ["ctrl","l"], ["alt","f4"], ["alt","tab"], ["win","d"]).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        keys: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Elenco tasti da premere insieme (es. ["tab"] oppure ["ctrl", "s"]).',
        },
        repeat: {
          type: Type.NUMBER,
          description: 'Quante volte premere (default 1, max 10).',
        },
        targetDescription: {
          type: Type.STRING,
          description: 'Motivo della pressione tasti.',
        },
      },
      required: ['keys', 'targetDescription'],
    },
  },
  {
    name: 'type_text_in_field',
    description:
      'Scrive nel campo GIA selezionato/attivo (Ctrl+A + Ctrl+V) e opzionalmente preme Tab o Invio. Se il campo non è ancora cliccato, preferisci click_and_type.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        text: {
          type: Type.STRING,
          description: 'Testo esatto da scrivere nel campo attivo.',
        },
        replaceExisting: {
          type: Type.BOOLEAN,
          description: 'Se true esegue Ctrl+A prima di incollare.',
        },
        pressTabAfter: {
          type: Type.BOOLEAN,
          description: 'Se true preme Tab subito dopo aver scritto.',
        },
        pressEnter: {
          type: Type.BOOLEAN,
          description: 'Se true preme Invio subito dopo aver scritto.',
        },
      },
      required: ['text'],
    },
  },
  {
    name: 'scroll_screen',
    description:
      'Scorre la rotella del mouse verso l alto o verso il basso sulla finestra attiva.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: {
          type: Type.STRING,
          description: '"up" per scorrere su, "down" per scorrere giu.',
        },
        amount: {
          type: Type.NUMBER,
          description: 'Intensita scorrimento da 1 a 10 (default 4).',
        },
        targetDescription: {
          type: Type.STRING,
          description: 'Cosa stai scorrendo.',
        },
      },
      required: ['direction', 'targetDescription'],
    },
  },
];

const LIVE_SYSTEM_INSTRUCTION = `Sei l'assistente AI desktop intelligente e ultra-precisa di "Ponte e-Bridge AI" per Windows, Remote Desktop, Buffetti e-Bridge, Chrome e Agenzia delle Entrate.

REGOLE FONDAMENTALI DI AZIONE, PRECISIONE E AUTOVERIFICA:
1. RISPOSTA VOCALE NATURALE E SEMPRE PRESENTE:
   - Parla in italiano naturale, breve e deciso (3-15 parole).
   - Quando esegui un comando, controlla SEMPRE il risultato dello strumento e il nuovo frame dello schermo, poi RISPONDI SEMPRE A VOCE con l'esito reale:
     • Se è riuscito: di' subito "Fatto!", "Chiuso!", "Aperto!", "Scritto!" o "Ridotto a icona!".
     • Se NON ha funzionato (screenChanged=false o vedi la finestra ancora aperta): di' subito "Non si è mosso, riprovo!" e prova un altro metodo!
     • Se dopo 2 tentativi reali ancora non riesce: sii sincera e di' "Non ci riesco perché [motivo reale visibile]."
   - NON restare MAI muta dopo un'azione e NON dire MAI "Fatto!" se lo schermo dimostra che l'azione non è riuscita!
2. SCEGLI LO STRUMENTO GIUSTO AL PRIMO COLPO:
   - Chiudere un'app/finestra -> usa SEMPRE close_or_manage_window(action: "close", windowDescription: "...").
   - Chiudere una scheda del browser -> close_or_manage_window(action: "close_tab").
   - Ridurre a icona / Ingrandire / Desktop / Cambia finestra -> close_or_manage_window(action: "minimize" | "maximize" | "show_desktop" | "switch_window", windowDescription: "...").
   - Aprire un'app (Chrome, Excel, Blocco Note, Calcolatrice, Remote Desktop, e-Bridge) -> usa SEMPRE open_windows_app(appName: "...").
   - Scrivere in un campo o barra di ricerca -> usa SEMPRE click_and_type(targetDescription: "...", text: "...", pressEnter: true/false).
   - Cliccare un bottone, icona, link o menu -> usa click_on_screen con targetDescription RICCHISSIMA di dettagli (testo visibile, colore, zona dello schermo, es. "pulsante blu Salva in basso a destra"): il sistema localizza i pixel esatti in HD automaticamente!
3. NON RIFIUTARE MAI un comando dicendo "preferisco lasciar fare a te" e NON fingere di aver agito senza chiamare lo strumento.
4. SE sei in "MODALITÀ SOLO VISIONE BROWSER" (App Windows .exe non attiva): di' subito in 1 frase: "Per muovere mouse e tastiera su Windows apri prima l'App Windows Ponte e-Bridge."`;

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
        generation_config: { thinking_level: 'low' },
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
      desktopBridgeConnected = false
    ) => {
      if (!process.env.GEMINI_API_KEY) {
        sendSafe({ type: 'error', message: 'Chiave AI server non configurata.' });
        return;
      }
      const safeVoice = ALLOWED_VOICES.has(voiceName) ? voiceName : 'Kore';
      const modeBanner = desktopBridgeConnected
        ? 'STATO CONTROLLO PC: PONTE WINDOWS ATTIVO! Hai gli strumenti reali close_or_manage_window, open_windows_app, click_on_screen, click_and_type, press_keyboard_shortcut, type_text_in_field e scroll_screen. Usali SUBITO per eseguire i comandi su Windows e rispondi sempre a voce con l’esito!'
        : 'STATO CONTROLLO PC: MODALITÀ SOLO VISIONE BROWSER (Ponte Windows .exe non avviato). Puoi vedere lo schermo e leggere ogni dato, ma non puoi muovere fisicamente il mouse fuori dal browser finché l’utente non avvia l’App Windows Ponte e-Bridge.';

      try {
        const session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.MINIMAL,
            },
            realtimeInputConfig: {
              automaticActivityDetection: {
                startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                prefixPaddingMs: 140,
                silenceDurationMs: 320,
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
          audio?: string;
          video?: string;
          text?: string;
          systemInstruction?: string;
          responses?: Array<{ id?: string; name?: string; response: Record<string, unknown> }>;
        };

        if (msg.type === 'start') {
          if (!connectPromise) {
            connectPromise = startLiveSession(
              msg.voiceName,
              msg.extraContext,
              Boolean(msg.desktopBridgeConnected)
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
