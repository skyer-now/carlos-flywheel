/**
 * 过滤测试噪声事件：显式 platform=test-client 或 sessionID 以 p0-fakeacc- 开头的合成流量。
 * 只用于学习/告警聚合，不影响原始日志文件与证据核验行号。
 */
export function isTestNoiseEvent(obj) {
  if (!obj || typeof obj !== 'object') return false;
  const platform = String(obj.platform || obj.platformName || '');
  if (platform === 'test-client') return true;
  const session = String(obj.sessionID || obj.sessionId || '');
  return session.startsWith('p0-fakeacc-');
}

export function filterNoiseEvents(events) {
  return Array.isArray(events) ? events.filter((event) => !isTestNoiseEvent(event)) : [];
}
