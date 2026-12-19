import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PttShortcut, RdpSpeed, VoiceName } from '../types/invoice';
import { LiveToolCallPayload } from '../services/desktopBridgeClient';
import { formatAiNetworkError, resolveLiveWebSocketUrl } from '../services/apiConfig';

export interface LiveTranscriptItem {
  id: string;
  role: 'ai' | 'user' | 'system';
  text: string;
  time: string;
}

export interface LiveToolResponsePayload {
  id?: string;
  name?: string;
  response: Record<string, unknown>;
}

interface UseGeminiLiveOptions {
  voiceEnabled: boolean;
  voiceName: VoiceName;
  pttShortcut: PttShortcut;
  /** Calibrated precision/speed mode synced to Gemini Live + Windows bridge */
  rdpSpeed?: RdpSpeed;
  enabledForPtt?: boolean;
  /** When true, mic streams continuously (hands-free mode) without needing Ctrl+Space */
  continuousMic?: boolean;
  /** When true, Gemini Live receives real Windows mouse/keyboard control tools */
  desktopBridgeConnected?: boolean;
  /** Handler invoked when Gemini Live calls desktop control or autonomous task tools */
  onToolCalls?: (calls: LiveToolCallPayload[]) => Promise<LiveToolResponsePayload[]>;
  /** Called immediately when user initiates PTT so any running autonomous task can cleanly pause */
  onPttStarted?: () => void;
  /** Optional callback providing latest work summary only when user talks (preserves KV cache) */
  getLiveWorkSnapshot?: () => string;
}

/**
 * High-clarity 16,000 Hz PCM16 encoder with boxcar anti-aliasing averaging
 * whenever the hardware runs above 16kHz (avoids high-frequency consonant aliasing).
 */
function downsampleTo16kPcmBase64(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  let samples: Float32Array;

  if (Math.abs(inputSampleRate - targetRate) < 20) {
    samples = input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const outLength = Math.max(1, Math.floor(input.length / ratio));
    samples = new Float32Array(outLength);
    for (let i = 0; i < outLength; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
      let acc = 0;
      for (let j = start; j < end; j++) {
        acc += input[j];
      }
      samples[i] = acc / (end - start);
    }
  }

  const buf = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buf);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Pre-built 120ms silence chunk at 16kHz PCM16 for clean end-of-speech flush */
const SILENCE_120MS_BASE64 = (() => {
  const bytes = new Uint8Array(1920 * 2);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
})();

function base64Pcm24kToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const samples = Math.floor(len / 2);
  const out = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

export function matchesPttEvent(e: KeyboardEvent, shortcut: PttShortcut): boolean {
  const isSpace =
    e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar' || e.keyCode === 32;
  // Also always accept F9 as an extra reliable fallback on Windows
  if (e.key === 'F9' || e.code === 'F9') {
    return true;
  }
  if (shortcut === 'Ctrl+Space') {
    return (e.ctrlKey || e.metaKey) && isSpace;
  }
  if (shortcut === 'Alt+V') {
    return e.altKey && (e.key.toLowerCase() === 'v' || e.code === 'KeyV');
  }
  return false;
}

export function useGeminiLiveAgent({
  voiceEnabled,
  voiceName,
  pttShortcut,
  rdpSpeed = 'normal',
  enabledForPtt = true,
  continuousMic = false,
  desktopBridgeConnected = false,
  onToolCalls,
  onPttStarted,
  getLiveWorkSnapshot,
}: UseGeminiLiveOptions) {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [micReady, setMicReady] = useState(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [isPttActive, setIsPttActive] = useState(false);
  const [isProcessingReply, setIsProcessingReply] = useState(false);
  const [isExecutingTool, setIsExecutingTool] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [micPermissionError, setMicPermissionError] = useState<string | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<LiveTranscriptItem[]>([]);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const muteGainRef = useRef<GainNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const pttActiveRef = useRef<boolean>(false);
  const pttIntentRef = useRef<boolean>(false);
  const pttStartedByKeyboardRef = useRef<boolean>(false);
  const ctrlHeldRef = useRef<boolean>(false);
  const spaceHeldRef = useRef<boolean>(false);
  const continuousMicRef = useRef<boolean>(continuousMic);
  const suppressAiAudioRef = useRef<boolean>(false);
  const voiceEnabledRef = useRef<boolean>(voiceEnabled);
  const bridgeConnectedRef = useRef<boolean>(desktopBridgeConnected);
  const aiSpeakingTimerRef = useRef<number | null>(null);
  const processingTimeoutRef = useRef<number | null>(null);
  const lastLevelUpdateRef = useRef<number>(0);

  const clearProcessingState = useCallback(() => {
    if (processingTimeoutRef.current) {
      window.clearTimeout(processingTimeoutRef.current);
      processingTimeoutRef.current = null;
    }
    setIsProcessingReply(false);
  }, []);

  const armProcessingWatchdog = useCallback(() => {
    if (processingTimeoutRef.current) {
      window.clearTimeout(processingTimeoutRef.current);
    }
    setIsProcessingReply(true);
    // Watchdog guarantees "Risposta AI..." can NEVER hang permanently
    processingTimeoutRef.current = window.setTimeout(() => {
      processingTimeoutRef.current = null;
      setIsProcessingReply(false);
    }, 5500);
  }, []);
  const lastSnapshotSentRef = useRef<string>('');
  const getSnapshotRef = useRef(getLiveWorkSnapshot);
  const onToolCallsRef = useRef(onToolCalls);
  const onPttStartedRef = useRef(onPttStarted);
  const rdpSpeedRef = useRef<RdpSpeed>(rdpSpeed);

  getSnapshotRef.current = getLiveWorkSnapshot;
  onToolCallsRef.current = onToolCalls;
  onPttStartedRef.current = onPttStarted;
  rdpSpeedRef.current = rdpSpeed;
  bridgeConnectedRef.current = desktopBridgeConnected;

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
  }, [voiceEnabled]);

  const ensureMicReadyRef = useRef<() => Promise<boolean>>(async () => false);

  useEffect(() => {
    const prev = continuousMicRef.current;
    continuousMicRef.current = continuousMic;
    if (continuousMic) {
      suppressAiAudioRef.current = false;
      ensureMicReadyRef.current().catch(() => {});
    } else {
      if (!pttActiveRef.current) {
        setMicLevel(0);
      }
      if (prev && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'audio', audio: SILENCE_120MS_BASE64 }));
        wsRef.current.send(JSON.stringify({ type: 'audioStreamEnd' }));
      }
    }
  }, [continuousMic]);

  const appendTranscript = useCallback((role: LiveTranscriptItem['role'], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    const time = new Date().toLocaleTimeString('it-IT', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    setTranscripts((prev) => {
      if (prev.length > 0 && prev[prev.length - 1].role === role && role !== 'system') {
        const last = prev[prev.length - 1];
        if (last.text.length < 220) {
          const updated = [...prev];
          const needsSpace =
            !last.text.endsWith(' ') && !clean.startsWith(' ') && !/^[.,!?]/.test(clean);
          updated[updated.length - 1] = {
            ...last,
            text: `${last.text}${needsSpace ? ' ' : ''}${clean}`,
          };
          return updated.slice(-24);
        }
      }
      return [
        ...prev.slice(-23),
        { id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, role, text: clean, time },
      ];
    });
  }, []);

  const ensureOutputAudioContext = useCallback((): AudioContext | null => {
    try {
      if (!outputCtxRef.current || outputCtxRef.current.state === 'closed') {
        // Use OS native sample rate (48kHz / 44.1kHz / Bluetooth HFP) so Windows/WebView2
        // NEVER stalls audio when getUserMedia activates the mic; createBuffer(1, len, 24000)
        // resamples Gemini Live's 24kHz PCM cleanly in hardware.
        outputCtxRef.current = new AudioContext();
        nextStartTimeRef.current = outputCtxRef.current.currentTime;
      }
      if (outputCtxRef.current.state === 'suspended') {
        outputCtxRef.current.resume().catch(() => {});
      }
      return outputCtxRef.current;
    } catch {
      return null;
    }
  }, []);

  const unlockAudio = useCallback(() => {
    suppressAiAudioRef.current = false;
    const ctx = ensureOutputAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }, [ensureOutputAudioContext]);

  const stopPlaybackQueue = useCallback(() => {
    if (aiSpeakingTimerRef.current) {
      window.clearTimeout(aiSpeakingTimerRef.current);
      aiSpeakingTimerRef.current = null;
    }
    if ('speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    });
    activeSourcesRef.current.clear();
    if (outputCtxRef.current && outputCtxRef.current.state !== 'closed') {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    setIsAiSpeaking(false);
  }, []);

  const scheduleFloat32OnContext = useCallback((ctx: AudioContext, float32: Float32Array) => {
    const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(new Float32Array(float32), 0);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    // Guard against stale or drifted clock timestamps after window focus changes
    if (nextStartTimeRef.current < now || nextStartTimeRef.current > now + 12) {
      nextStartTimeRef.current = now + 0.014;
    }
    const startAt = Math.max(now + 0.012, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + audioBuffer.duration;

    activeSourcesRef.current.add(source);
    setIsAiSpeaking(true);

    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        if (aiSpeakingTimerRef.current) window.clearTimeout(aiSpeakingTimerRef.current);
        aiSpeakingTimerRef.current = window.setTimeout(() => {
          if (activeSourcesRef.current.size === 0) {
            setIsAiSpeaking(false);
          }
        }, 180);
      }
    };
  }, []);

  const playPcm24kChunk = useCallback(
    (base64Audio: string) => {
      // Only silence audio if user muted Voice AI OR is physically holding a keyboard PTT key
      const keyboardBargeIn = pttActiveRef.current && pttStartedByKeyboardRef.current;
      if (!voiceEnabledRef.current || suppressAiAudioRef.current || keyboardBargeIn) return;

      setIsProcessingReply(false);
      try {
        const ctx = ensureOutputAudioContext();
        if (!ctx) return;

        const float32 = base64Pcm24kToFloat32(base64Audio);
        if (float32.length === 0) return;

        if (ctx.state === 'suspended') {
          ctx
            .resume()
            .then(() => {
              if (ctx.state === 'running' && voiceEnabledRef.current && !suppressAiAudioRef.current) {
                scheduleFloat32OnContext(ctx, float32);
              }
            })
            .catch(() => {});
          return;
        }

        scheduleFloat32OnContext(ctx, float32);
      } catch (err) {
        console.error('Audio playback chunk error:', err);
      }
    },
    [ensureOutputAudioContext, scheduleFloat32OnContext]
  );

  const ensureMicReady = useCallback(async () => {
    if (micStreamRef.current && inputCtxRef.current) {
      if (inputCtxRef.current.state === 'suspended') {
        await inputCtxRef.current.resume().catch(() => {});
      }
      setMicReady(true);
      return true;
    }
    try {
      setMicPermissionError(null);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      micStreamRef.current = stream;

      // Prefer native 16kHz AudioContext so Chromium uses its studio-grade sinc resampler
      let inputCtx: AudioContext;
      try {
        inputCtx = new AudioContext({ sampleRate: 16000 });
      } catch {
        inputCtx = new AudioContext();
      }
      inputCtxRef.current = inputCtx;
      if (inputCtx.state === 'suspended') {
        await inputCtx.resume().catch(() => {});
      }

      const source = inputCtx.createMediaStreamSource(stream);
      // 1024 samples at 16kHz (~64ms) or 2048 at 48kHz (~42ms) for snappy streaming
      const bufferSize = inputCtx.sampleRate <= 20000 ? 1024 : 2048;
      const processor = inputCtx.createScriptProcessor(bufferSize, 1, 1);
      const muteGain = inputCtx.createGain();
      muteGain.gain.value = 0;

      processorRef.current = processor;
      muteGainRef.current = muteGain;

      processor.onaudioprocess = (e) => {
        // Transmit audio when PTT is active OR hands-free continuousMic mode is enabled
        if (!pttActiveRef.current && !continuousMicRef.current) return;

        const channel = e.inputBuffer.getChannelData(0);

        const now = performance.now();
        if (now - lastLevelUpdateRef.current > 60) {
          let sumSq = 0;
          for (let i = 0; i < channel.length; i += 4) {
            sumSq += channel[i] * channel[i];
          }
          const rms = Math.sqrt(sumSq / (channel.length / 4));
          const level = Math.min(100, Math.round(rms * 420));
          setMicLevel(level);
          lastLevelUpdateRef.current = now;
        }

        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;

        const b64 = downsampleTo16kPcmBase64(channel, inputCtx.sampleRate);
        ws.send(JSON.stringify({ type: 'audio', audio: b64 }));
      };

      source.connect(processor);
      processor.connect(muteGain);
      muteGain.connect(inputCtx.destination);
      setMicReady(true);
      return true;
    } catch {
      setMicReady(false);
      setMicPermissionError(
        'Microfono non autorizzato dal browser. Clicca l’icona del lucchetto nella barra indirizzi e consenti il microfono (oppure apri in una nuova scheda).'
      );
      return false;
    }
  }, []);

  ensureMicReadyRef.current = ensureMicReady;

  const disconnect = useCallback(() => {
    pttIntentRef.current = false;
    pttActiveRef.current = false;
    pttStartedByKeyboardRef.current = false;
    ctrlHeldRef.current = false;
    spaceHeldRef.current = false;
    suppressAiAudioRef.current = false;
    setIsPttActive(false);
    clearProcessingState();
    setIsExecutingTool(false);
    setMicLevel(0);
    setMicReady(false);
    stopPlaybackQueue();

    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }

    if (muteGainRef.current) {
      try {
        muteGainRef.current.disconnect();
      } catch {
        // ignore
      }
      muteGainRef.current = null;
    }

    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }

    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }

    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }

    setConnected(false);
    setConnecting(false);
  }, [clearProcessingState, stopPlaybackQueue]);

  const connect = useCallback(
    async (initialContext = '', bridgeConnectedOverride?: boolean) => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        unlockAudio();
        await ensureMicReady();
        return true;
      }
      setLiveError(null);
      setConnecting(true);
      lastSnapshotSentRef.current = initialContext;

      const useBridge =
        typeof bridgeConnectedOverride === 'boolean'
          ? bridgeConnectedOverride
          : bridgeConnectedRef.current;

      try {
        const ctx = ensureOutputAudioContext();
        if (ctx && ctx.state === 'suspended') {
          await ctx.resume();
        }
      } catch {
        // ignore
      }

      ensureMicReady().catch(() => {});

      return new Promise<boolean>((resolve) => {
        const wsUrl = resolveLiveWebSocketUrl();
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        let resolved = false;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'start',
              voiceName,
              rdpSpeed: rdpSpeedRef.current,
              extraContext: initialContext,
              desktopBridgeConnected: useBridge,
            })
          );
        };

        ws.onmessage = async (event) => {
          try {
            const msg = JSON.parse(event.data) as {
              type?: string;
              data?: string;
              text?: string;
              message?: string;
              status?: string;
              isIdle?: boolean;
              calls?: LiveToolCallPayload[];
            };
            if (msg.type === 'ready') {
              setConnected(true);
              setConnecting(false);
              if (!resolved) {
                resolved = true;
                resolve(true);
              }
            } else if (msg.type === 'audio' && msg.data) {
              clearProcessingState();
              playPcm24kChunk(msg.data);
            } else if (msg.type === 'outputTranscript' && msg.text) {
              clearProcessingState();
              if (!suppressAiAudioRef.current) {
                appendTranscript('ai', msg.text);
              }
            } else if (msg.type === 'inputTranscript' && msg.text) {
              appendTranscript('user', msg.text);
            } else if (msg.type === 'interactionStatus') {
              if (msg.isIdle) {
                clearProcessingState();
              } else if (msg.status === 'IN_PROGRESS') {
                setIsProcessingReply(true);
              }
            } else if (msg.type === 'toolCall' && Array.isArray(msg.calls) && msg.calls.length > 0) {
              clearProcessingState();
              setIsExecutingTool(true);
              try {
                const handler = onToolCallsRef.current;
                let responses: LiveToolResponsePayload[];
                try {
                  responses = handler
                    ? await handler(msg.calls)
                    : msg.calls.map((c) => ({
                        id: c.id,
                        name: c.name,
                        response: {
                          success: false,
                          error: 'Ponte Windows non collegato.',
                        },
                      }));
                } catch (toolErr: unknown) {
                  const errMsg =
                    toolErr instanceof Error ? toolErr.message : 'Errore imprevisto durante esecuzione azione.';
                  responses = msg.calls.map((c) => ({
                    id: c.id,
                    name: c.name,
                    response: { success: false, error: errMsg },
                  }));
                }
                if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
                  // Always wake audio output right before Gemini speaks its confirmation ("Fatto!", "Chiuso!", ...)
                  unlockAudio();
                  wsRef.current.send(JSON.stringify({ type: 'toolResponse', responses }));
                }
              } finally {
                setIsExecutingTool(false);
              }
            } else if (msg.type === 'interrupted') {
              stopPlaybackQueue();
              clearProcessingState();
            } else if (msg.type === 'turnComplete') {
              clearProcessingState();
            } else if (msg.type === 'error') {
              setLiveError(msg.message || 'Errore connessione Gemini Live.');
              setConnecting(false);
              clearProcessingState();
              if (!resolved) {
                resolved = true;
                resolve(false);
              }
            } else if (msg.type === 'closed') {
              setConnected(false);
              setConnecting(false);
              clearProcessingState();
            }
          } catch {
            // ignore malformed frame
          }
        };

        ws.onerror = () => {
          setLiveError(
            formatAiNetworkError(
              new Error('Connessione live interrotta.'),
              'Connessione live interrotta. Verifica che il server sia attivo.'
            )
          );
          setConnecting(false);
          setConnected(false);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };

        ws.onclose = () => {
          setConnected(false);
          setConnecting(false);
          if (!resolved) {
            resolved = true;
            resolve(false);
          }
        };
      });
    },
    [appendTranscript, clearProcessingState, ensureMicReady, ensureOutputAudioContext, playPcm24kChunk, stopPlaybackQueue, unlockAudio, voiceName]
  );

  const sendVideoFrame = useCallback((base64Jpeg: string, force = false) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (!force && pttActiveRef.current && pttStartedByKeyboardRef.current) return;
    const cleaned = base64Jpeg.includes(',') ? base64Jpeg.split(',')[1] : base64Jpeg;
    ws.send(JSON.stringify({ type: 'video', video: cleaned }));
  }, []);

  const pushWorkContext = useCallback((statusSummary: string) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (!statusSummary || statusSummary === lastSnapshotSentRef.current) return;
    lastSnapshotSentRef.current = statusSummary;
    ws.send(JSON.stringify({ type: 'context', systemInstruction: statusSummary }));
  }, []);

  const speakShortStatus = useCallback(
    (instructionText: string) => {
      if (pttActiveRef.current) return;
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        suppressAiAudioRef.current = false;
        ws.send(JSON.stringify({ type: 'text', text: instructionText }));
        return;
      }
      if (voiceEnabledRef.current && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(instructionText);
          utter.lang = 'it-IT';
          utter.rate = 1.08;
          utter.onstart = () => setIsAiSpeaking(true);
          utter.onend = () => setIsAiSpeaking(false);
          window.speechSynthesis.speak(utter);
          appendTranscript('ai', instructionText);
        } catch {
          // ignore
        }
      } else {
        appendTranscript('ai', instructionText);
      }
    },
    [appendTranscript]
  );

  const startPtt = useCallback(
    async (byKeyboard = false) => {
      pttIntentRef.current = true;
      if (pttActiveRef.current) return;

      // Notify caller immediately so any active autonomous loop can cleanly pause & save checkpoint
      onPttStartedRef.current?.();

      // Only suppress AI audio during active hold barge-in
      if (byKeyboard) {
        suppressAiAudioRef.current = true;
        stopPlaybackQueue();
      } else {
        unlockAudio();
      }
      clearProcessingState();

      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        pttIntentRef.current = false;
        suppressAiAudioRef.current = false;
        return;
      }

      if (getSnapshotRef.current) {
        const snap = getSnapshotRef.current();
        if (snap && snap !== lastSnapshotSentRef.current) {
          lastSnapshotSentRef.current = snap;
          wsRef.current.send(JSON.stringify({ type: 'context', systemInstruction: snap }));
        }
      }

      // Fast synchronous path when mic is already pre-warmed (zero latency on Ctrl+Space!)
      if (micStreamRef.current && inputCtxRef.current) {
        if (inputCtxRef.current.state === 'suspended') {
          inputCtxRef.current.resume().catch(() => {});
        }
        pttStartedByKeyboardRef.current = byKeyboard;
        pttActiveRef.current = true;
        setIsPttActive(true);
        return;
      }

      const ok = await ensureMicReady();
      // If user already released Ctrl+Space while mic permission/init was pending, abort cleanly!
      if (!ok || !pttIntentRef.current) {
        pttIntentRef.current = false;
        pttStartedByKeyboardRef.current = false;
        suppressAiAudioRef.current = false;
        return;
      }

      pttStartedByKeyboardRef.current = byKeyboard;
      pttActiveRef.current = true;
      setIsPttActive(true);
    },
    [clearProcessingState, ensureMicReady, stopPlaybackQueue, unlockAudio]
  );

  const stopPtt = useCallback(() => {
    pttIntentRef.current = false;
    const wasActive = pttActiveRef.current;
    pttActiveRef.current = false;
    pttStartedByKeyboardRef.current = false;
    suppressAiAudioRef.current = false;
    setIsPttActive(false);
    if (!continuousMicRef.current) {
      setMicLevel(0);
    }

    // Wake output audio synchronously right as user releases Ctrl+Space so AI reply is ALWAYS heard!
    unlockAudio();
    if (outputCtxRef.current && outputCtxRef.current.state !== 'closed') {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }

    if (!wasActive) return;

    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      armProcessingWatchdog();
      ws.send(JSON.stringify({ type: 'audio', audio: SILENCE_120MS_BASE64 }));
      ws.send(JSON.stringify({ type: 'audioStreamEnd' }));
    }
  }, [armProcessingWatchdog, unlockAudio]);

  const togglePtt = useCallback(() => {
    if (pttActiveRef.current) {
      stopPtt();
    } else {
      startPtt(false);
    }
  }, [startPtt, stopPtt]);

  // Global Push-to-Talk keyboard listener (capture phase — works in any key order for Ctrl+Space!)
  useEffect(() => {
    if (!enabledForPtt || !connected) return;

    const isSpaceKey = (e: KeyboardEvent) =>
      e.code === 'Space' || e.key === ' ' || e.key === 'Spacebar' || e.keyCode === 32;
    const isCtrlKey = (e: KeyboardEvent) =>
      e.key === 'Control' || e.code === 'ControlLeft' || e.code === 'ControlRight' || e.key === 'Meta';

    const onKeyDown = (e: KeyboardEvent) => {
      if (continuousMicRef.current) return;

      if (isCtrlKey(e)) ctrlHeldRef.current = true;
      if (isSpaceKey(e)) spaceHeldRef.current = true;

      const ctrlSpaceMatched =
        pttShortcut === 'Ctrl+Space' &&
        ((e.ctrlKey && isSpaceKey(e)) ||
          (ctrlHeldRef.current && isSpaceKey(e)) ||
          (spaceHeldRef.current && isCtrlKey(e)));

      if (ctrlSpaceMatched || matchesPttEvent(e, pttShortcut)) {
        e.preventDefault();
        e.stopPropagation();
        if (!pttIntentRef.current) {
          startPtt(true);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isCtrlKey(e)) ctrlHeldRef.current = false;
      if (isSpaceKey(e)) spaceHeldRef.current = false;

      if (!pttIntentRef.current && !pttActiveRef.current) return;
      if (!pttStartedByKeyboardRef.current) return;

      if (
        e.key === 'F9' ||
        e.code === 'F9' ||
        (pttShortcut === 'Ctrl+Space' && (isSpaceKey(e) || isCtrlKey(e))) ||
        (pttShortcut === 'Alt+V' && (e.key.toLowerCase() === 'v' || e.code === 'KeyV' || e.key === 'Alt'))
      ) {
        e.preventDefault();
        e.stopPropagation();
        stopPtt();
      }
    };

    const onBlur = () => {
      ctrlHeldRef.current = false;
      spaceHeldRef.current = false;
      // When Windows desktop bridge is connected, global GetAsyncKeyState handles Ctrl+Space across all windows!
      if (!bridgeConnectedRef.current && (pttIntentRef.current || pttActiveRef.current) && pttStartedByKeyboardRef.current) {
        stopPtt();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [connected, enabledForPtt, pttShortcut, startPtt, stopPtt]);

  const disconnectRef = useRef(disconnect);
  disconnectRef.current = disconnect;

  useEffect(() => {
    return () => {
      disconnectRef.current();
    };
  }, []);

  const clearTranscripts = useCallback(() => setTranscripts([]), []);

  return useMemo(
    () => ({
      connected,
      connecting,
      micReady,
      isAiSpeaking,
      isPttActive,
      isProcessingReply,
      isExecutingTool,
      micLevel,
      micPermissionError,
      liveError,
      transcripts,
      connect,
      disconnect,
      sendVideoFrame,
      pushWorkContext,
      speakShortStatus,
      startPtt,
      stopPtt,
      togglePtt,
      unlockAudio,
      appendTranscript,
      clearTranscripts,
    }),
    [
      connected,
      connecting,
      micReady,
      isAiSpeaking,
      isPttActive,
      isProcessingReply,
      isExecutingTool,
      micLevel,
      micPermissionError,
      liveError,
      transcripts,
      connect,
      disconnect,
      sendVideoFrame,
      pushWorkContext,
      speakShortStatus,
      startPtt,
      stopPtt,
      togglePtt,
      unlockAudio,
      appendTranscript,
      clearTranscripts,
    ]
  );
}
