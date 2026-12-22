import { parseAppOrder } from './src/services/desktopAppSequence.ts';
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
  Type,
} from '@google/genai';
import type { FunctionDeclaration, LiveServerMessage } from '@google/genai';
import Anthropic from '@anthropic-ai/sdk';
import { APP_RELEASE_DATE, APP_RELEASE_NOTES, APP_VERSION } from './src/version.ts';
import { buildAppDesktopPy } from './src/utils/desktopRuntimeSource.ts';
import { selectActiveSkillPlugins } from './src/utils/agentSkills.ts';
import { INVOICE_CYCLE_INSTRUCTIONS } from './src/utils/invoiceWorkflow.ts';
import type { AgentQueueItem, ForegroundControlBox } from './src/utils/agentSkills.ts';
import { mapCropLocalToGlobal } from './src/utils/microZoomMath.ts';
import type { CropBoundsNorm } from './src/utils/microZoomMath.ts';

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

// Secondary planner provider (opt-in): used ONLY as an automatic fallback for /api/agent-step
// when Gemini fails or times out twice in a row. Absent ANTHROPIC_API_KEY, behavior is 100%
// identical to the Gemini-only path (no new failure modes introduced).
// ANTHROPIC_BASE_URL is optional: it lets this same client talk to ANY Anthropic-Messages-API
// compatible local proxy/router (e.g. a self-hosted multi-model gateway) instead of api.anthropic.com —
// just point it at the proxy's host root (no trailing "/v1", the SDK appends "/v1/messages" itself).
const normalizedAnthropicBaseUrl = process.env.ANTHROPIC_BASE_URL
  ? process.env.ANTHROPIC_BASE_URL.trim().replace(/\/+$/, '').replace(/\/v1$/i, '')
  : '';
const anthropicApiKey = process.env.ANTHROPIC_API_KEY?.trim() || '';
const anthropicClient = anthropicApiKey
  ? new Anthropic({
      apiKey: anthropicApiKey,
      ...(normalizedAnthropicBaseUrl
        ? {
            baseURL: normalizedAnthropicBaseUrl,
            defaultHeaders: {
              Authorization: `Bearer ${anthropicApiKey}`,
            },
          }
        : {}),
    })
  : null;
const CLAUDE_PLANNER_MODEL =
  process.env.CLAUDE_PLANNER_MODEL?.trim() ||
  (normalizedAnthropicBaseUrl ? 'auto' : 'claude-sonnet-5-5');

/**
 * Runs one autonomous-agent planning step on Claude, used as a fallback when the Gemini
 * planner fails or times out. Mirrors the Gemini call's inputs/outputs so the caller can
 * treat both providers interchangeably (same `{ output_text }` shape, same JSON contract
 * enforced purely via the shared system/user prompt).
 */
async function runClaudeAgentStep(
  systemInstruction: string,
  userPrompt: string,
  imgBase64: string,
  mimeType: string
): Promise<{ output_text: string }> {
  if (!anthropicClient) {
    throw new Error('Claude non configurato (ANTHROPIC_API_KEY mancante sul server).');
  }
  const safeMediaType = (
    ['image/jpeg', 'image/png', 'image/webp'] as const
  ).includes(mimeType as 'image/jpeg' | 'image/png' | 'image/webp')
    ? (mimeType as 'image/jpeg' | 'image/png' | 'image/webp')
    : 'image/jpeg';

  const response = await anthropicClient.messages.create({
    model: CLAUDE_PLANNER_MODEL,
    max_tokens: 1500,
    system: systemInstruction,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: safeMediaType, data: imgBase64 },
          },
          {
            type: 'text',
            text: `${userPrompt}\n\nRispondi ESCLUSIVAMENTE con un oggetto JSON valido (nessun markdown, nessun testo fuori dal JSON).`,
          },
        ],
      },
    ],
  });

  const textBlock = response.content.find((block) => block.type === 'text');
  const output_text = textBlock && 'text' in textBlock ? textBlock.text : '';
  return { output_text };
}

// Third planner provider (opt-in, free-friendly): any OpenAI-compatible /chat/completions
// endpoint with vision — e.g. OpenRouter ":free" Qwen-VL models or a local Ollama
// ("http://127.0.0.1:11434/v1"). Used only as the LAST fallback, after Gemini (and Claude if set).
// shortcut: free tiers are rate-limited (OpenRouter ~20 req/min, 50/day), so it is a rescue path, not the main planner.
const OPENAI_COMPAT_BASE_URL = (process.env.OPENAI_COMPAT_BASE_URL || '').trim().replace(/\/+$/, '');
const OPENAI_COMPAT_API_KEY = (process.env.OPENAI_COMPAT_API_KEY || '').trim();
const OPENAI_COMPAT_MODEL = (process.env.OPENAI_COMPAT_MODEL || '').trim();
const openAiCompatEnabled = Boolean(OPENAI_COMPAT_BASE_URL && OPENAI_COMPAT_MODEL);

async function runOpenAiCompatAgentStep(
  systemInstruction: string,
  userPrompt: string,
  imgBase64: string,
  mimeType: string
): Promise<{ output_text: string }> {
  if (!openAiCompatEnabled) {
    throw new Error('Fallback OpenAI-compatibile non configurato (OPENAI_COMPAT_BASE_URL / OPENAI_COMPAT_MODEL).');
  }
  const res = await fetch(`${OPENAI_COMPAT_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(OPENAI_COMPAT_API_KEY ? { Authorization: `Bearer ${OPENAI_COMPAT_API_KEY}` } : {}),
    },
    body: JSON.stringify({
      model: OPENAI_COMPAT_MODEL,
      max_tokens: 1500,
      temperature: 0.2,
      messages: [
        { role: 'system', content: systemInstruction },
        {
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:${mimeType || 'image/jpeg'};base64,${imgBase64}` } },
            {
              type: 'text',
              text: `${userPrompt}\n\nRispondi ESCLUSIVAMENTE con un oggetto JSON valido (nessun markdown, nessun testo fuori dal JSON).`,
            },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`OpenAI-compat HTTP ${res.status}: ${body.slice(0, 200)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: unknown } }> };
  const content = data.choices?.[0]?.message?.content;
  return { output_text: typeof content === 'string' ? content : '' };
}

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

const FORM_FIELDS_SCHEMA = {
  type: 'object',
  properties: {
    header: { type: 'string' },
    fields: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          value: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
        },
        required: ['label', 'value', 'x', 'y'],
      },
    },
  },
  required: ['fields'],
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

function extractJsonObject(rawText: string): Record<string, unknown> | null {
  const trimmed = (rawText || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Try extracting fenced or embedded JSON object
  }
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch?.[1]) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // continue
    }
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timeout ${label} (${ms}ms)`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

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
    name: 'read_window_fields',
    description:
      'VIA VELOCE (~0,3 s, nessuno screenshot): legge da Windows i campi di una finestra come TESTO ESATTO — etichetta, valore attuale e id di ogni campo (e-Bridge, moduli, pagina AdE nel browser) più il testo della pagina in ordine di lettura. Funziona anche su una finestra che sta dietro. Usalo PRIMA di confrontare o correggere. Su Remote Desktop (e-Bridge) legge la finestra con la visione ad alta risoluzione in una sola chiamata (~3 s): windowTitle "e-Bridge" trova da solo la finestra Desktop remoto.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        windowTitle: {
          type: Type.STRING,
          description: 'Parte del titolo o del processo della finestra (es. "e-Bridge", "Agenzia", "chrome"). Vuoto = finestra in primo piano.',
        },
      },
    },
  },
  {
    name: 'set_field_value',
    description:
      'VIA VELOCE: scrive un valore in UN campo trovato per etichetta o fieldId (da read_window_fields), al centro esatto dato da Windows, poi lo RILEGGE per verificare. Niente screenshot, niente AI: ~0,3 s. Non salva e non preme Invio: per Salva/Registra usa click_on_screen dopo aver chiesto conferma.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        label: { type: Type.STRING, description: 'Etichetta del campo (es. "Imponibile", "Data documento").' },
        fieldId: { type: Type.STRING, description: 'Id del campo letto con read_window_fields (es. "f7"), se l etichetta manca o è doppia.' },
        value: { type: Type.STRING, description: 'Valore da scrivere, nel formato mostrato dal programma (es. "1.250,00").' },
        windowTitle: { type: Type.STRING, description: 'Finestra da portare davanti prima di scrivere (es. "e-Bridge"). Vuoto = quella in primo piano.' },
        pressTabAfter: { type: Type.BOOLEAN, description: 'Premi Tab dopo la scrittura per confermare il campo (molti gestionali lo richiedono).' },
      },
      required: ['value'],
    },
  },
  {
    name: 'compare_invoice',
    description:
      'Confronta la fattura AdE con la maschera e-Bridge aperta, corregge le differenze sicure e verifica, tutto in una chiamata e con confronto esatto fatto dal codice. Non salva mai. Se in e-Bridge c è un altra fattura non scrive niente e lo dice. Preferiscilo sempre al confronto a occhio.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        filePath: { type: Type.STRING, description: '"ultimo" = il file .xml/.p7m appena scaricato dal portale AdE nei Download, oppure percorso o nome del file.' },
        numero: { type: Type.STRING, description: 'Numero della fattura voluta, per essere sicuri che il file sia quello giusto.' },
        windowTitle: { type: Type.STRING, description: 'Finestra di e-Bridge. Vuoto = "e-Bridge" (trova da sola anche Remote Desktop).' },
        invoiceDirection: { type: Type.STRING, description: '"passiva" = acquisto, "attiva" = vendita. Solo se il confronto lo chiede.' },
        fix: { type: Type.BOOLEAN, description: 'false = solo confronto, non scrive nulla. true = corregge anche.' },
      },
      required: ['filePath', 'fix'],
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
      'Strumento istantaneo (Win32 nativo in ~20ms) per chiudere ("close"), ridurre a icona ("minimize"), ingrandire ("maximize"), portare in primo piano ("focus"), affiancare a META schermo a sinistra ("snap_left") o a destra ("snap_right") per confrontare due finestre fianco a fianco (es. Agenzia delle Entrate a sinistra ed e-Bridge a destra), chiudere scheda browser ("close_tab"), mostrare Desktop ("show_desktop") o cambiare finestra ("switch_window"). Funziona anche sulle finestre ridotte a icona, può chiuderle TUTTE in un colpo solo con closeAll=true e NON chiude MAI Ponte e-Bridge.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'Una tra: "close", "minimize", "maximize", "focus", "snap_left", "snap_right", "close_tab", "show_desktop", "switch_window". Per confrontare 2 finestre: chiama 2 volte, una con "snap_left" sulla prima finestra e una con "snap_right" sulla seconda.',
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
        appNames: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Una voce per app, in ordine. Mai concatenare i nomi.' },
        appName: {
          type: Type.STRING,
          description: 'Nome esatto di una sola app Windows.',
        },
      },
      required: [],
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

REGOLA #0.5 — PRIMA LA VIA VELOCE (TESTO DA WINDOWS), POI LA VISIONE:
- Tu vedi già lo schermo in diretta (video). Per LEGGERE dati precisi di una finestra locale (e-Bridge, pagina AdE nel browser, moduli) chiama read_window_fields(windowTitle): in 0,3 s hai etichette e valori ESATTI, senza OCR.
- Confronto AdE vs e-Bridge: se la fattura è scaricata (o si può scaricare) usa compare_invoice(filePath:"ultimo", fix): confronto esatto fatto dal codice. fix:true solo se l'utente ha chiesto di correggere. Senza file: read_window_fields sul browser e su "e-Bridge", poi di' le differenze in breve.
- Per CORREGGERE un campo: set_field_value(label o fieldId, value, windowTitle) — istantaneo e verificato. Uno per campo, in fila, senza chiedere conferma per ogni campo se l'utente ha già chiesto di correggere.
- Salva / Registra / Invia / Elimina: SOLO dopo conferma esplicita dell'utente.
- e-Bridge dentro Remote Desktop: read_window_fields("e-Bridge") legge la finestra RDP con la visione UNA volta; poi set_field_value(fieldId) per ogni correzione (senza rileggere), e alla fine UNA rilettura per verificare. Se non trova i campi o serve navigare tra maschere: run_autonomous_task.

REGOLA #1 — run_autonomous_task PER LAVORI LUNGHI DI NAVIGAZIONE / EXCEL / RDP:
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
- Aprire app -> open_windows_app(appName) per una sola app, oppure open_windows_app(appNames:[...]) per un elenco ordinato. Usa un nome per voce. Non digitare i nomi nella ricerca Windows.
- Un singolo click o una singola pressione tasti -> click_on_screen / press_keyboard_shortcut.

REGOLA #3 — AUTO-PROTEZIONE ASSOLUTA & STILE VOCALE:
- NON chiudere MAI "Ponte e-Bridge" e NON premere MAI Alt+F4 alla cieca.
- Parla in italiano naturale, sicuro e brevissimo (4-14 parole). Non fare preamboli lunghi: chiama subito lo strumento e poi conferma l'esito reale usando le informazioni ricevute (se c'è un errore specifico nello strumento, riferisci il motivo reale in 1 frase chiara invece di dire vagamente "errore di sistema").`;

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
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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

  // 2-Stage Micro-Zoom 4x Sub-Pixel Target Locator (receives lossless crop with local 0..1000 grid + bounds)
  app.post('/api/micro-zoom-locate', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ found: false, x: 0, y: 0, localX: 0, localY: 0, confidence: 0, reason: 'Chiave AI non configurata.' });
      }
      const body = req.body as {
        imageBase64?: string;
        mimeType?: string;
        targetDescription?: string;
        bounds?: CropBoundsNorm;
      };
      const img = sanitizeBase64(body?.imageBase64);
      const mime = validateMime(body?.mimeType || 'image/jpeg');
      const targetDesc = String(body?.targetDescription || '').trim().slice(0, 400);
      const bounds = body?.bounds;
      if (!img || !mime || !targetDesc || !bounds) {
        return res.status(400).json({ found: false, x: 0, y: 0, localX: 0, localY: 0, confidence: 0, reason: 'Parametri micro-zoom mancanti.' });
      }

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: `Sei un localizzatore visivo MICRO-ZOOM 4x ad altissima precisione (errore < 2 pixel).
L'immagine è un INGRANDIMENTO 4x nitido di una regione dello schermo Windows con una GRIGLIA LOCALE sovrapposta da 0 a 1000 (X da 0 sinistra a 1000 destra, Y da 0 alto a 1000 basso).
Individua il CENTRO GEOMETRICO ESATTO dell'elemento richiesto dentro questo riquadro ingrandito e restituisci (x, y) nella scala LOCALE 0..1000 della griglia sovrapposta.
Se l'elemento non è visibile nel ritaglio, restituisci found: false.`,
        input: [
          { type: 'image', mime_type: mime, data: img },
          {
            type: 'text',
            text: `Trova il centro ESATTO nella griglia locale 0..1000 di questo bersaglio ingrandito:\n"${targetDesc}"`,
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

      const parsed = extractJsonObject(interaction.output_text || '');
      if (!parsed) {
        return res.status(502).json({ found: false, x: 0, y: 0, localX: 0, localY: 0, confidence: 0, reason: 'Risposta micro-zoom vuota.' });
      }

      const localX = Math.max(0, Math.min(1000, Math.round(Number(parsed.x ?? 500))));
      const localY = Math.max(0, Math.min(1000, Math.round(Number(parsed.y ?? 500))));
      const globalPt = mapCropLocalToGlobal(bounds, localX, localY);

      return res.json({
        found: Boolean(parsed.found),
        localX,
        localY,
        x: globalPt.x,
        y: globalPt.y,
        confidence: Math.max(0, Math.min(1, Number(parsed.confidence ?? 0))),
        matchedLabel: String(parsed.matchedLabel || targetDesc),
        reason: String(parsed.reason || ''),
      });
    } catch (err: unknown) {
      console.error('Error in /api/micro-zoom-locate:', err);
      return res.status(500).json({
        found: false,
        x: 0,
        y: 0,
        localX: 0,
        localY: 0,
        confidence: 0,
        reason: err instanceof Error ? err.message : 'Errore micro-zoom.',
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
      const thinkingLevel: 'minimal' | 'low' | 'medium' =
        speed === 'safe' ? 'medium' : speed === 'fast' ? 'minimal' : 'low';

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

  // Vision field map for windows Windows cannot read as text (Remote Desktop): one call reads the
  // whole form, so the agent then types every correction with no further AI round-trip.
  app.post('/api/read-form-fields', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({ ok: false, error: 'Chiave AI non configurata sul server.' });
      }
      const body = req.body as { imageBase64?: string; mimeType?: string; hint?: string };
      const img = sanitizeBase64(body?.imageBase64);
      const mime = validateMime(body?.mimeType || 'image/jpeg');
      if (!img || !mime) {
        return res.status(400).json({ ok: false, error: 'Immagine mancante.' });
      }
      const hint = String(body?.hint || '').slice(0, 300);
      const interaction = await withTimeout(
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: `Sei un lettore di moduli gestionali (Buffetti e-Bridge, anche dentro Remote Desktop) e di pagine Agenzia delle Entrate.
Estrai OGNI campo visibile del modulo: etichetta e valore ESATTO carattere per carattere (zeri iniziali di P.IVA e numeri documento, virgole decimali, date GG/MM/AAAA, accenti). Un campo vuoto ha value "".
Per le griglie (castelletto IVA, righe contabili, scadenze) crea un campo per cella con etichetta "<colonna> riga N".
x,y = centro della CASELLA DEL VALORE (dove si clicca per scrivere), in 0..1000 di QUESTA immagine.
header = una riga con ditta, tipo maschera e documento visibili. Non inventare campi che non vedi.${hint ? `\nNota utente: ${hint}` : ''}`,
          input: [
            { type: 'image', mime_type: mime, data: img },
            { type: 'text', text: 'Estrai tutti i campi del modulo.' },
          ],
          generation_config: { thinking_level: 'low' },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: FORM_FIELDS_SCHEMA,
          },
          store: false,
        }),
        25000,
        'read-form-fields'
      );
      const parsed = extractJsonObject(interaction.output_text?.trim() || '');
      if (!parsed || !Array.isArray((parsed as { fields?: unknown }).fields)) {
        return res.status(502).json({ ok: false, error: 'Lettura modulo non valida.' });
      }
      return res.json({ ok: true, ...(parsed as Record<string, unknown>) });
    } catch (err: unknown) {
      console.error('Error in /api/read-form-fields:', err);
      return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Errore lettura modulo.' });
    }
  });

  // Ultra-fast Direct Voice Command Router (Outside-the-box safety net: guarantees voice commands
  // ALWAYS launch the HD Autonomous Engine even if Gemini Live hesitates or refuses!)
  app.post('/api/route-voice-command', async (req, res) => {
    try {
      const body = req.body as {
        transcript?: string;
        hasPausedTask?: boolean;
      };
      const transcript = String(body?.transcript || '').trim().slice(0, 1200);
      if (!transcript || transcript.length < 4) {
        return res.json({ intent: 'chat', goal: '' });
      }

      if (parseAppOrder(transcript).length) return res.json({ intent: 'autonomous', goal: transcript });
      if (!process.env.GEMINI_API_KEY) return res.status(503).json({ intent: 'chat', goal: '' });

      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: `Sei un classificatore ultra-veloce di comandi vocali per l'assistente desktop Windows "Ponte e-Bridge".
Analizza la frase dell'utente e restituisci SOLO un JSON valido:
{
  "intent": "autonomous" | "resume" | "window" | "open_app" | "read_hd" | "chat",
  "goal": "Obiettivo chiaro e completo da passare al motore autonomo HD (se intent=autonomous o read_hd)",
  "windowAction": "close" | "minimize" | "maximize" | "focus" | "",
  "target": "Nome finestra o app (se intent=window o open_app)",
  "closeAll": false
}
Regole FERREE:
- Se l'utente chiede di copiare, sostituire, correggere, sincronizzare, scrivere, inserire, spostare file/cartelle, rinominare, confrontare documenti, elaborare più file/fatture in sequenza, rendere identici dati in gestionale / Remote Desktop / Buffetti e-Bridge / Agenzia delle Entrate / fogli / moduli / schede, oppure di cliccare/scorrere/cercare/compilare qualsiasi cosa -> intent = "autonomous" e in "goal" riformula in italiano nitido tutto ciò che l'utente vuole ottenere!
- Se l'utente dice "continua", "riprendi", "vai avanti", "sì salva", "ok procedi" (e hasPausedTask=true) -> intent = "resume".
- Se l'utente chiede di chiudere/ridurre/ingrandire/portare avanti una o tutte le finestre/cartelle -> intent = "window" (closeAll=true se al plurale o "tutte").
- Se l'utente chiede di aprire un solo programma -> intent = "open_app". Più app o più operazioni -> intent = "autonomous". Tieni i nomi separati e preserva l'ordine.
- Se l'utente chiede solo di leggere/controllare un dato piccolo sullo schermo senza modificare nulla -> intent = "read_hd".
- Se l'utente sta solo salutando, ringraziando ("grazie", "ok", "ciao") o facendo una chiacchierata generica senza chiedere azioni sul PC -> intent = "chat".`,
        input: JSON.stringify({ transcript, hasPausedTask: Boolean(body?.hasPausedTask) }),
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
        store: false,
      });

      const parsed = extractJsonObject(interaction.output_text || '');
      if (!parsed) {
        return res.json({ intent: 'chat', goal: '' });
      }
      const validIntents = new Set(['autonomous', 'resume', 'window', 'open_app', 'read_hd', 'chat']);
      const rawIntent = String(parsed.intent || 'chat');
      return res.json({
        intent: validIntents.has(rawIntent) ? rawIntent : 'chat',
        goal: String(parsed.goal || transcript).trim(),
        windowAction: String(parsed.windowAction || ''),
        target: String(parsed.target || ''),
        closeAll: Boolean(parsed.closeAll),
      });
    } catch (err: unknown) {
      console.error('Error in /api/route-voice-command:', err);
      return res.status(500).json({ intent: 'chat', goal: '' });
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
        foregroundWindow?: {
          title?: string;
          processName?: string;
          isExcel?: boolean;
          isDesktopExcel?: boolean;
          isBrowser?: boolean;
        };
        foregroundControls?: ForegroundControlBox[];
        rememberedHints?: Array<{ label?: string; x?: number; y?: number; note?: string }>;
        learnedKnowledge?: {
          appKey?: string;
          displayName?: string;
          hints?: Array<{
            label?: string;
            kind?: string;
            x?: number;
            y?: number;
            projectedFromWindow?: boolean;
            confidence?: number;
            hits?: number;
            note?: string;
          }>;
        };
        continuousLoop?: boolean;
        pendingInvoiceWrite?: { id: string; label: string };
        queueState?: AgentQueueItem[];
        stuckCount?: number;
        episodicMemory?: string[];
        lastReadBack?: string;
        lastFileContent?: string;
        cursorPos?: { x?: number; y?: number; screenW?: number; screenH?: number };
        recentHistory?: string[];
        lastStepFeedback?: string;
        userNote?: string;
        secretsAvailable?: string[];
      };

      const img = sanitizeBase64(body?.imageBase64);
      const mime = validateMime(body?.mimeType || 'image/jpeg');
      const goal = String(body?.goal || '').trim().slice(0, 1400);
      if (!img || !mime || !goal) {
        return res.status(400).json({ error: 'Immagine HD o obiettivo mancante.' });
      }

      const speedMode = body.speedMode === 'safe' || body.speedMode === 'fast' ? body.speedMode : 'normal';
      const controlMode = body.controlMode || 'hybrid_tab';
      const stepNumber = Math.max(1, Number(body.stepNumber || 1));
      const maxSteps = Math.max(10, Number(body.maxSteps || 60));
      const requireSaveConfirm = body.requireSaveConfirm !== false;
      const stuckCount = Math.max(0, Number(body.stuckCount || 0));
      const episodicMemory = Array.isArray(body.episodicMemory) ? body.episodicMemory.slice(-8) : [];
      const incomingQueue: AgentQueueItem[] = Array.isArray(body.queueState)
        ? body.queueState
            .filter((q) => q && typeof q === 'object' && typeof q.name === 'string')
            .slice(0, 40)
            .map((q, idx) => ({
              id: String(q.id || idx + 1),
              name: String(q.name).slice(0, 140),
              status:
                q.status === 'active' || q.status === 'done' || q.status === 'failed'
                  ? q.status
                  : 'pending',
              ...(q.note ? { note: String(q.note).slice(0, 140) } : {}),
            }))
        : [];

      // Smart adaptive reasoning depth (1.2-4.5s per step) + Automatic Reflexion escalation:
      // - fast: 'minimal' (~1.2-2.2s, batch up to 10)
      // - normal: 'low' on Step 1 / stuck / fresh file comparison; 'minimal' on smooth routine continuation steps (~1.3-2.5s, batch up to 6)
      // - safe: 'medium' on Step 1 / Reflexion, 'low' on verified single-action steps (~2.5-5s, 1 atomic action)
      // - stuckCount >= 2 (Reflexion): 'medium' + 1 surgical action (never 60s 'high'!)
      const hasFreshFileContext = Boolean(body.lastFileContent && String(body.lastFileContent).trim().length > 0);
      const thinkingLevel: 'minimal' | 'low' | 'medium' =
        stuckCount >= 2
          ? 'medium'
          : speedMode === 'safe'
          ? stepNumber === 1
            ? 'medium'
            : 'low'
          : speedMode === 'fast'
          ? 'minimal'
          : stepNumber === 1 || stuckCount >= 1 || hasFreshFileContext
          ? 'low'
          : 'minimal';
      const maxBatchActions =
        stuckCount >= 2 || speedMode === 'safe' ? 1 : speedMode === 'fast' ? 10 : 6;

      const windowsText =
        Array.isArray(body.openWindows) && body.openWindows.length > 0
          ? body.openWindows
              .slice(0, 15)
              .map((w) => `- "${w.title}" [${w.app || 'app'}] (${w.state || 'visibile'})`)
              .join('\n')
          : 'Nessuna finestra elencata.';

      const fgText = body.foregroundWindow?.title
        ? `Finestra attiva: "${body.foregroundWindow.title}" (${body.foregroundWindow.processName || 'n.d.'}, Excel=${body.foregroundWindow.isExcel ? 'SÌ' : 'NO'}, Browser=${body.foregroundWindow.isBrowser ? 'SÌ' : 'NO'})`
        : 'Finestra attiva: n.d.';

      const controlsText =
        Array.isArray(body.foregroundControls) && body.foregroundControls.length > 0
          ? body.foregroundControls
              .slice(0, 40)
              .map(
                (c) =>
                  `- [${c.id}] ${c.className}${c.text ? ` "${c.text}"` : ''}${c.value ? ` = "${c.value}"` : ''} (${c.x},${c.y} ${c.w}x${c.h})${c.enabled === false ? ' [OFF]' : ''}`
              )
              .join('\n')
          : '(Usa griglia 0..1000 o Micro-Zoom 4x)';

      const learnedHints = Array.isArray(body.learnedKnowledge?.hints)
        ? body.learnedKnowledge!.hints.slice(0, 24)
        : [];
      const learnedDisplayName = String(body.learnedKnowledge?.displayName || '').trim();
      const hintsText =
        learnedHints.length > 0
          ? learnedHints
              .map((h) => {
                const coords =
                  typeof h.x === 'number' && typeof h.y === 'number'
                    ? ` -> (${h.x},${h.y})${h.projectedFromWindow ? ' [adattato finestra]' : ''}`
                    : '';
                const meta = ` [${h.kind || 'button'}, conf ${h.confidence ?? 75}%, usi ${h.hits ?? 1}]`;
                return `- "${h.label || ''}"${coords}${meta}${h.note ? ` — ${h.note}` : ''}`;
              })
              .join('\n')
          : Array.isArray(body.rememberedHints) && body.rememberedHints.length > 0
          ? body.rememberedHints
              .slice(0, 20)
              .map((h) => `- "${h.label || ''}" -> (${h.x},${h.y})${h.note ? ` (${h.note})` : ''}`)
              .join('\n')
          : '';

      const queueText =
        incomingQueue.length > 0
          ? incomingQueue
              .map((q) => `- [${q.status.toUpperCase()}] #${q.id} ${q.name}${q.note ? ` (${q.note})` : ''}`)
              .join('\n')
          : '(Nessuna coda: se ci sono 2+ file/fatture da fare in sequenza, popola "queueState"!)';

      const historyText =
        Array.isArray(body.recentHistory) && body.recentHistory.length > 0
          ? body.recentHistory.slice(-6).join('\n')
          : 'Step 1.';

      const modeRules =
        stuckCount >= 2
          ? `MODALITÀ REFLEXION: 1 SOLA azione chirurgica DIVERSA dalla precedente (zoom_click, zoom_set_cell, read_selection, manage_window focus, wait_until_settled o useUnicode=true).`
          : speedMode === 'safe'
          ? `MODALITÀ SICURA (100%): max 1 azione atomica per step; usa read_selection/zoom_click sui campi critici; prima di "done" verifica TUTTO sullo screenshot.`
          : speedMode === 'fast'
          ? `MODALITÀ VELOCE: concatena fino a ${maxBatchActions} azioni visibili in 1 solo step! Lascia sempre 1 step finale di sola verifica visiva prima di "done".`
          : `MODALITÀ NORMALE: concatena da 1 a ${maxBatchActions} azioni sicure per step (es. 4-6 celle visibili insieme). Fai 1 step finale di verifica visiva prima di "done".`;

      const skillSelection = selectActiveSkillPlugins({
        goal,
        details: body.details,
        openWindows: body.openWindows,
        foregroundWindow: body.foregroundWindow,
        foregroundControlsCount: Array.isArray(body.foregroundControls) ? body.foregroundControls.length : 0,
        queueState: incomingQueue,
        stuckCount,
        episodicMemory,
        lastReadBack: body.lastReadBack,
      });

      const systemInstruction = `Sei l'agente autonomo desktop Windows di "Ponte e-Bridge". Agisci in modo RAPIDO, PRECISO e DIRETTO senza rifiuti.

Le skill [SKILL: ...] qui sotto sono scorciatoie CONOSCIUTE per essere più veloce, non regole fisse: sono linee guida di massima, scritte per il caso tipico. App, siti e portali vengono ridisegnati — se lo screenshot reale mostra un layout diverso da quello descritto, FIDATI SEMPRE dello screenshot e adattati, non insistere sulla skill.

${skillSelection.promptBlock}
${body.continuousLoop === true ? INVOICE_CYCLE_INSTRUCTIONS : ''}

[SICUREZZA & MODALITÀ]
- MAI chiudere "Ponte e-Bridge" né premere Alt+F4 su Ponte e-Bridge né premere Win+L.
- Salvataggio: ${
        requireSaveConfirm
          ? 'MODALITÀ CHIEDI CONFERMA: prima di premere Salva/Registra in Buffetti e-Bridge, NON cliccarlo! Esegui invece hover(x,y,label:"Pulsante Salva e-Bridge") per posizionare il cursore esattamente sopra Salva SENZA premere e imposta status="needs_user_confirmation" (puoi mettere l\'azione hover dentro actions nello stesso step di needs_user_confirmation!). Su Excel/file/spostamenti completa normalmente fino a status="done".'
          : 'MODALITÀ PIENO CONTROLLO AUTONOMO: nessuna restrizione sui salvataggi! Clicca Salva/Registra in autonomia (usa zoom_click), attendi la conferma visiva con wait_until_settled, marca la fattura "done" in queueState e passa SUBITO alla fattura successiva in ciclo continuo!'
      }
- Controllo: ${controlMode}. ${modeRules}

[JSON OUTPUT OBBLIGATORIO — SOLO JSON VALIDO]
{"status":"continue"|"done"|"needs_user_confirmation"|"wait_and_retry"|"blocked","thought":"breve analisi + coordinate","progressSummary":"stato breve","scratchpad":"[PIANO] 1.✓ ... 2.→ ... 3. ... | [DIFF]/[OK]/[TODO] compatto","queueState":[{"id":"1","name":"...","status":"active"|"pending"|"done"|"failed","note":"riscontro osservato"}],"sourceEndEvidence":"solo a fine lotto","learnedInsights":[{"op":"save"|"fix"|"forget","label":"Nome stabile tasto/campo/regola","kind":"button"|"field"|"tab"|"menu"|"shortcut"|"workflow","x":500,"y":300,"note":"Breve nota riutilizzabile"}],"finalAuditPassed":false,"userMessage":"solo se done/needs_user_confirmation/blocked","actions":[...]}

[AZIONI DISPONIBILI]
- browser_search: {type,label,target:"google"|"youtube",text:"query"} (ricerca nel browser già davanti); youtube_fullscreen: {type,label} sul video aperto. Terminano lo step.
- compare_invoice_xml: {type,label,filePath,bodyNumber?:1} (rilegge XML o .p7m e confronta i campi della fattura e-Bridge in primo piano; bodyNumber seleziona un corpo in file multipli, anche su read_local_file).
- list_local_files: {type,label,folder?:"desktop"|"downloads"|"documents"|path,pattern?}
- read_local_file: {type,label,filePath,sheetName?} (legge nativamente .xlsx/.xml/.p7m FatturaPA/.csv/.txt al 100%!)
- excel_com_read: {type,label} (legge tutte le celle del Microsoft Excel Desktop aperto!)
- type_secret: {type,label,secret:"ade_user"|"ade_password"|"ade_pin",targetId? o x,y,pressEnter?} scrive una credenziale salvata nell'app nel campo indicato: TU non vedi mai il valore, non scriverlo mai con type_text/click_and_type. Credenziali disponibili: ${(Array.isArray(body.secretsAvailable) ? body.secretsAvailable.filter((n) => /^ade_(user|password|pin)$/.test(String(n))) : []).join(', ') || 'nessuna (se serve il login chiedi all utente)'}.
- read_window_fields: {type,label,target?} (target = parte del titolo finestra, vuoto = primo piano). Legge in 0,3 s etichette e VALORI ESATTI dei campi da Windows (e-Bridge, pagina AdE nel browser) senza OCR: usalo per confrontare AdE vs e-Bridge prima di correggere. Su Remote Desktop (target:"e-Bridge" trova da solo la finestra mstsc) legge il ritaglio della finestra in alta risoluzione con UNA chiamata: poi correggi con fill_fields.
- compare_invoice: {type,label,filePath?:"ultimo"|percorso .xml/.p7m,expected?:{tipoDocumento,numero,data,importoTotaleDocumento,cedenteDenominazione,cedentePartitaIVA,cessionarioDenominazione,cessionarioPartitaIVA,riepiloghiIVA:[{aliquotaIVA,natura,imponibile,imposta}]},numero?,invoiceDirection?:"passiva"|"attiva",fix?:true} FA TUTTO DA SOLO in un'azione: legge la fattura AdE dal file (filePath:"ultimo" = appena scaricato nei Download) o dai valori che hai letto sulla pagina (expected), legge la maschera e-Bridge aperta, confronta al centesimo, scrive le correzioni sicure e rilegge per verificare. NON salva mai e non tocca nulla se in e-Bridge c'è un'altra fattura. NON confrontare tu le cifre a occhio: usa questa. fix:false = solo confronto. Può seguire il clic di download nello stesso step; poi lo step finisce. Se resta un dubbio risulta ERR: NON salvare. Se è OK, Salva allo step dopo.
- fill_fields: {type,label,target:"e-Bridge",fields:[{fieldId?|label?,text}]} scrive più campi della stessa maschera in un colpo e li verifica tutti con una sola rilettura. Usa i fieldId dell'ultima lettura. Se un campo non è certo non scrive niente.
- excel_com_write: {type,label,updates:[{cell:"B4",value:"..."}],save?:false} (scrive istantaneamente su Excel Desktop!)
- tab_fill: {type,label,x?,y?,fields:[{text,tabsBefore?:0,confirmKey?:"tab"|"enter"|"down"|"none",replaceExisting?:true}]} (navigazione logica a TAB in e-Bridge/RDP!)
- excel_set_cell: {type,label,x,y,text,cellRef?(SOLO Excel Desktop, MAI browser!),confirmKey?:"enter"|"tab"|"down"|"none",useUnicode?}
- zoom_set_cell / zoom_click: {type,label(descrizione visiva!),x,y,text?,doubleClick?,tripleClick?,rightClick?,confirmKey?,useUnicode?} (Micro-Zoom 4x sub-pixel per tasti piccoli, icone, X, celle!)
- hover: {type,label,x,y} (sposta il cursore in modo fluido SENZA cliccare: per menu a tendina hover o per posizionare il mouse sul tasto Salva in modalità Chiedi conferma!)
- click_and_type: {type,label,x,y,text,replaceExisting?,tripleClick?:false,pressEnter?,pressTabAfter?,useUnicode?} (imposta tripleClick:true per selezionare SOLO il testo del campo in web/e-Bridge/RDP senza rischiare Ctrl+A sull'intera pagina!)
- click: {type,label,x,y,doubleClick?,tripleClick?,rightClick?}
- targetId (su click / zoom_click / click_and_type / hover / zoom_set_cell): se il bersaglio è nella lista CONTROLLI qui sotto, passa targetId:"c3" invece di stimare x,y — il click va al centro ESATTO dato da Windows, senza Micro-Zoom. Usa x,y solo per ciò che non è nella lista. Gli id valgono solo per questo step.
- drag: {type,label,fromX,fromY,toX,toY,duration?:0.3}
- read_selection: {type,label,x?,y?,doubleClick?}
- wait_until_settled: {type,label,expectChange?:true,maxWaitMs?:12000}
- type_text: {type,label,text,replaceExisting?,pressEnter?,pressTabAfter?,useUnicode?}
- press_keys: {type,label,keys:["ctrl","f"],repeat?:1} (supporta tutte le scorciatoie Windows/Chrome/YouTube/Esplora File/e-Bridge: f, k, space, ctrl+l, alt+d, f1, f2, win+e, pagedown, home, end, f1..f12!)
- key_sequence: {type,label,steps:[{keys?:["ctrl","l"],text?:string,repeat?:1,waitMs?:80}]} (TURBO: esegue una catena rapida di tasti e testi in UN SOLO passaggio senza round-trip AI! Es. Ctrl+L -> digita URL -> Invio, oppure F2 -> Down -> Invio in e-Bridge!)
- scroll: {type,label,x,y,direction:"down"|"up"|"left"|"right",amount?:5} (passa SEMPRE x,y dentro il riquadro esatto da scorrere!)
- manage_window: {type,label,windowAction:"focus"|"maximize"|"minimize"|"close"|"snap_left"|"snap_right",target,closeAll?:false} (snap_left/snap_right affiancano la finestra a META schermo — usali per confrontare AdE ed e-Bridge fianco a fianco!)
- remember_location: {type,label,x,y,note?} (SALVA PERMANENTEMENTE su disco la posizione 0..1000 di un campo/pulsante appena trovato con successo, es. label:"pulsante salva fattura". La chiave dell'app viene rilevata automaticamente dalla finestra realmente in primo piano, non va indicata. La prossima volta che vedi "LIBRERIA POSIZIONI CONOSCIUTE" nel prompt con questo label, vacci DIRETTAMENTE invece di rifare vision da zero!)
- open_app: {type,label,target} | wait: {type,label,waitMs:1000}

PIANO (come Agent S / UFO: prima scomponi, poi esegui): se la richiesta ha più di un passaggio, allo Step 1 scrivi nello scratchpad "[PIANO]" con i sotto-obiettivi numerati (es. 1. Chrome in primo piano 2. nuova scheda 3. apri YouTube 4. cerca "ricette carbonara"). A ogni step marca ✓ quelli fatti e → quello in corso, e fai SOLO quello in corso. Se lo screenshot smentisce il piano, riscrivilo.

MAI status="done" finché esistono elementi pending/active in queueState o senza verifica visiva finale (finalAuditPassed:true, actions:[]).`;

      const cursorText =
        body.cursorPos && typeof body.cursorPos.x === 'number' && typeof body.cursorPos.y === 'number'
          ? ` | CURSORE REALE: (${Math.round(body.cursorPos.x)},${Math.round(body.cursorPos.y)})${
              body.cursorPos.screenW && body.cursorPos.screenH
                ? ` su schermo ${body.cursorPos.screenW}x${body.cursorPos.screenH}`
                : ''
            }`
          : '';

      const userPrompt = `OBIETTIVO: ${goal}
${body.details ? `DETTAGLI: ${String(body.details).slice(0, 450)}\n` : ''}${body.userNote ? `NOTA UTENTE: ${String(body.userNote).slice(0, 350)}\n` : ''}STEP: ${stepNumber}/${maxSteps} (Stuck=${stuckCount}) | ${fgText}${cursorText}
${body.pendingInvoiceWrite ? 'REGISTRAZIONE IN ATTESA DI RISCONTRO: ' + JSON.stringify(body.pendingInvoiceWrite).slice(0, 250) + '. Cerca il documento senza registrarlo ancora. Se presente verifica dati ed esito e aggiorna la voce. Solo se la ricerca nella ditta e nel periodo corretti prova che manca, restituisci verifiedAbsentId uguale al suo id con actions:[] e il riscontro nello scratchpad.' : ''}
FINESTRE:\n${windowsText}
${Array.isArray(body.foregroundControls) && body.foregroundControls.length > 0 ? `CONTROLLI (id, tipo, testo, centro 0..1000 — usa targetId per cliccarli al pixel; su Edit/ComboBox il testo o "= ..." è il VALORE ATTUALE letto da Windows, più affidabile dell OCR per confrontare):\n${controlsText}\n` : ''}${hintsText ? `MEMORIA VISIVA & OPERATIVA APPRESA${learnedDisplayName ? ` PER "${learnedDisplayName}"` : ''} (più usi l'app più è precisa — usala subito verificando lo screenshot!):\n${hintsText}\n` : ''}CODA:\n${queueText}
${body.lastFileContent ? `DATI FILE/EXCEL LETTI NATIVAMENTE:\n${String(body.lastFileContent).slice(0, 8000)}\n` : ''}${body.lastReadBack ? `READ-BACK: "${String(body.lastReadBack).slice(0, 500)}"\n` : ''}SCRATCHPAD:\n${body.scratchpad ? String(body.scratchpad).slice(0, 1800) : '(Vuoto — Step 1: leggi file reali o confronta sorgente/destinazione, annota differenze e agisci subito!)'}
STORICO:\n${historyText}
ULTIMO STEP: ${body.lastStepFeedback ? String(body.lastStepFeedback).slice(0, 600) : 'Avvio.'}`;

      const runPlannerInteraction = async (
        level: 'minimal' | 'low' | 'medium',
        instruction: string = systemInstruction
      ) =>
        ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: instruction,
          input: [
            { type: 'image', mime_type: mime, data: img },
            { type: 'text', text: userPrompt },
          ],
          generation_config: { thinking_level: level },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
          },
          store: false,
        });

      let interaction: { output_text?: string };
      let plannerProvider: 'gemini' | 'claude' | 'openai-compat' = 'gemini';
      try {
        const primaryBudgetMs = thinkingLevel === 'minimal' ? 24000 : 18000;
        interaction = await withTimeout(
          runPlannerInteraction(thinkingLevel),
          primaryBudgetMs,
          `agent-step(${thinkingLevel})`
        );
      } catch (firstErr: unknown) {
        console.warn(
          `Primary /api/agent-step (${thinkingLevel}) failed or timed out, falling back immediately to minimal:`,
          firstErr instanceof Error ? firstErr.message : firstErr
        );
        // Retry with the app-specific skill libraries stripped out: the core rules still describe
        // every action, but the prompt drops by several thousand characters, so the model that
        // just timed out on the full one has a real chance of answering inside the budget.
        // Function replacer, not a string: a "$&" or "$'" appearing in a skill prompt would
        // otherwise be expanded as a replacement pattern and corrupt the instruction.
        const compactSkillBlock = selectActiveSkillPlugins({
          goal,
          details: body.details,
          openWindows: body.openWindows,
          foregroundWindow: body.foregroundWindow,
          queueState: incomingQueue,
          stuckCount,
          episodicMemory,
          maxDynamicSkills: 0,
        }).promptBlock;
        const compactSystemInstruction = systemInstruction.replace(
          skillSelection.promptBlock,
          () => compactSkillBlock
        );
        try {
          interaction = await withTimeout(
            runPlannerInteraction('minimal', compactSystemInstruction),
            24000,
            'agent-step(minimal-fallback)'
          );
        } catch (secondErr: unknown) {
          if (!anthropicClient && !openAiCompatEnabled) throw secondErr;
          console.warn(
            'Gemini planner failed twice in /api/agent-step, trying fallback providers:',
            secondErr instanceof Error ? secondErr.message : secondErr
          );
          const claudeTry = anthropicClient
            ? await withTimeout(
                runClaudeAgentStep(compactSystemInstruction, userPrompt, img, mime),
                30000,
                'agent-step(claude-fallback)'
              ).then(
                (out) => ({ out, err: null as unknown }),
                (err: unknown) => ({ out: null, err })
              )
            : { out: null, err: null as unknown };
          if (claudeTry.out) {
            interaction = claudeTry.out;
            plannerProvider = 'claude';
          } else {
            if (!openAiCompatEnabled) throw claudeTry.err ?? secondErr;
            interaction = await withTimeout(
              runOpenAiCompatAgentStep(compactSystemInstruction, userPrompt, img, mime),
              30000,
              'agent-step(openai-compat-fallback)'
            );
            plannerProvider = 'openai-compat';
          }
        }
      }

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        return res.status(502).json({ error: 'Nessuna risposta dal pianificatore autonomo HD.' });
      }
      const parsed = extractJsonObject(rawText);
      if (!parsed) {
        console.error('Unparseable JSON from /api/agent-step:', rawText.slice(0, 400));
        return res.status(502).json({ error: 'Risposta JSON non valida dal pianificatore HD.' });
      }

      const validStatuses = new Set(['continue', 'done', 'needs_user_confirmation', 'wait_and_retry', 'blocked']);
      const rawStatus = String(parsed.status || 'continue');
      let status = validStatuses.has(rawStatus) ? rawStatus : 'continue';
      const rawActions = Array.isArray(parsed.actions)
        ? (parsed.actions as Array<Record<string, unknown>>).filter(
            (a) => a && typeof a === 'object' && typeof a.type === 'string'
          )
        : [];
      const clampedActions = rawActions.slice(0, maxBatchActions);

      const parsedQueue: AgentQueueItem[] = Array.isArray(parsed.queueState)
        ? (parsed.queueState as Array<Record<string, unknown>>)
            .filter((q) => q && typeof q === 'object' && typeof q.name === 'string')
            .slice(0, 40)
            .map((q, idx) => ({
              id: String(q.id || idx + 1),
              name: String(q.name).slice(0, 140),
              status:
                q.status === 'active' || q.status === 'done' || q.status === 'failed'
                  ? q.status
                  : 'pending',
              ...(q.note ? { note: String(q.note).slice(0, 140) } : {}),
            }))
        : [];

      // ANTI-PREMATURE-DONE GUARD: never stop while pending/active files remain in the autonomous queue!
      const remainingQueueItems = parsedQueue.filter((q) => q.status === 'pending' || q.status === 'active');
      let progressSummary = String(parsed.progressSummary || '');
      if (body.continuousLoop !== true && status === 'done' && remainingQueueItems.length > 0) {
        status = 'continue';
        progressSummary = `File completato — passo automaticamente al prossimo (${remainingQueueItems[0].name})`;
      }

      const validKinds = new Set(['button', 'field', 'tab', 'menu', 'shortcut', 'workflow']);
      const parsedInsights = Array.isArray(parsed.learnedInsights)
        ? (parsed.learnedInsights as Array<Record<string, unknown>>)
            .filter((ins) => ins && typeof ins === 'object' && typeof ins.label === 'string' && String(ins.label).trim().length >= 2)
            .slice(0, 6)
            .map((ins) => {
              const kindStr = String(ins.kind || 'button');
              const hasX = typeof ins.x === 'number' && Number.isFinite(ins.x) && ins.x >= 0 && ins.x <= 1000;
              const hasY = typeof ins.y === 'number' && Number.isFinite(ins.y) && ins.y >= 0 && ins.y <= 1000;
              const opStr = String(ins.op || 'save');
              return {
                op: (opStr === 'fix' || opStr === 'forget' ? opStr : 'save') as 'save' | 'fix' | 'forget',
                label: String(ins.label).trim().slice(0, 96),
                kind: (validKinds.has(kindStr) ? kindStr : hasX && hasY ? 'button' : 'workflow') as
                  | 'button'
                  | 'field'
                  | 'tab'
                  | 'menu'
                  | 'shortcut'
                  | 'workflow',
                ...(hasX ? { x: Math.round(ins.x as number) } : {}),
                ...(hasY ? { y: Math.round(ins.y as number) } : {}),
                note: String(ins.note || '').trim().slice(0, 180),
              };
            })
        : [];

      return res.json({
        status,
        thought: String(parsed.thought || ''),
        progressSummary,
        scratchpad: String(parsed.scratchpad || body.scratchpad || ''),
        queueState: parsedQueue,
        activeSkills: skillSelection.activeSkillIds,
        learnedInsights: parsedInsights,
        finalAuditPassed: status === 'done' && parsed.finalAuditPassed === true,
        verifiedAbsentId: typeof parsed.verifiedAbsentId === 'string' ? parsed.verifiedAbsentId : undefined,
        sourceEndEvidence: typeof parsed.sourceEndEvidence === 'string' ? parsed.sourceEndEvidence.trim().slice(0, 250) : '',
        userMessage: String(parsed.userMessage || ''),
        actions: clampedActions,
        plannerProvider,
      });
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: string };
      console.error('Error in /api/agent-step:', err);
      const httpCode = errObj?.status && errObj.status >= 400 && errObj.status < 600 ? errObj.status : 500;
      return res.status(httpCode).json({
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
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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

      // IMPORTANT: Keep gemini-4-live in fast default mode (NO thinkingConfig) so tool calls
      // fire instantaneously in ~200ms with ZERO Thinker-Talker "errore di sistema" backend failures!
      // All deep reasoning (thinking_level: high/medium/low + 1920px HD vision + Playbooks) runs
      // reliably inside POST /api/agent-step!
      try {
        const session = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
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
                console.log(
                  `[Gemini Live] toolCall (${rdpSpeed}):`,
                  message.toolCall.functionCalls.map((c) => c.name).join(', ')
                );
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
              console.error('[Gemini Live] session error:', err);
              sendSafe({ type: 'error', message: msg });
            },
            onclose: (ev?: { code?: number; reason?: string }) => {
              console.log('[Gemini Live] session closed:', ev?.code, ev?.reason || '');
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
