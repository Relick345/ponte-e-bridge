type Reply = { ok: boolean; state?: unknown; canRetry?: unknown; retried?: unknown };
type RecoveryBridge = {
  getBridgeJson: (path: string, timeout?: number) => Promise<Reply>;
  postBridgeAction: (path: string, body: Record<string, unknown>, timeout?: number) => Promise<Reply>;
  sleep: (ms: number) => Promise<void>;
};

export async function recoverRdpSession(bridge: RecoveryBridge, stopped: () => boolean, onWait: () => void) {
  let retried = false;
  let observedProblem = false;
  for (const delay of [0, 400, 800, 1400, 2200, 3500, 5000, 5000]) {
    if (delay) await bridge.sleep(delay);
    if (stopped()) return 'interrupted';
    const current = await bridge.getBridgeJson('/rdp/connection', 1000);
    if (!current.ok) return observedProblem ? 'blocked' : 'idle';
    if (current.state === 'idle' || !current.state) return observedProblem ? 'reobserve' : 'idle';
    if (current.state === 'manual') return 'blocked';
    if (!observedProblem) onWait();
    observedProblem = true;
    if (current.state === 'disconnected') {
      if (!current.canRetry) return 'blocked';
      if (retried) continue;
      const response = await bridge.postBridgeAction('/rdp/recover', {}, 1500);
      if (!response.ok || response.retried !== true) return 'blocked';
      retried = true;
    }
  }
  return 'blocked';
}
