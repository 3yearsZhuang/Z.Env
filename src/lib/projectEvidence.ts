import { useLayoutEffect, useState } from "react";

const lifetime = 120_000;

// 刷新声明不延长原清单寿命。时间倒退或任一时钟超时后不能恢复该次授权。
export function evidenceWindow(...observations: number[]) {
  const wall = Date.now();
  const tick = performance.now();
  const oldest = Math.min(wall, ...observations);
  let expired = observations.some((time) => !Number.isFinite(time) || time > wall);
  function remaining() {
    const now = Date.now();
    const age = now - oldest;
    const elapsed = performance.now() - tick;
    if (now < wall || elapsed < 0 || Math.max(age, elapsed) >= lifetime) expired = true;
    return expired ? 0 : lifetime - Math.max(age, elapsed);
  }
  return { remaining, fresh: () => remaining() > 0 };
}
export type EvidenceWindow = ReturnType<typeof evidenceWindow>;

export function useExpiredEvidence(evidence?: EvidenceWindow) {
  const [expired, setExpired] = useState<EvidenceWindow>();
  useLayoutEffect(() => {
    if (!evidence) return;
    let timer: number;
    const check = () => {
      const remaining = evidence.remaining();
      if (remaining > 0) timer = window.setTimeout(check, Math.ceil(remaining));
      else setExpired(evidence);
    };
    check();
    return () => window.clearTimeout(timer);
  }, [evidence]);
  return !!evidence && (expired === evidence || !evidence.fresh());
}
