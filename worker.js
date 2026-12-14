import { DurableObject } from 'cloudflare:workers';

// Worker의 요청 경로, SwitchBot API 주소, 대기 및 타임아웃 설정입니다.
const ROUTE = '/lights/off-followup';
const SWITCHBOT_URL = 'https://api.switch-bot.com/v1.1/devices';
const DEFAULT_DELAY_MS = 1_000;
const MAX_DELAY_MS = 5_000;
const SWITCHBOT_TIMEOUT_MS = 5_000;
const DUPLICATE_WINDOW_MS = 2_000;
const utf8 = new TextEncoder();

// 공통 JSON 응답을 만들고 응답이 캐시에 저장되지 않도록 합니다.
function json(status, body, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', ...headers },
  });
}

// Apple 홈의 Bearer 키를 같은 길이의 바이트끼리 비교해 인증합니다.
function isAuthorized(request, key) {
  const authorization = request.headers.get('Authorization');
  if (!key || !authorization) return false;

  const received = utf8.encode(authorization);
  const expected = utf8.encode(`Bearer ${key}`);
  return received.byteLength === expected.byteLength && crypto.subtle.timingSafeEqual(received, expected);
}

// Worker에 설정된 필수 값과 후속 명령의 대기 시간 범위를 검증합니다.
function readSettings(env) {
  const token = env.SWITCHBOT_TOKEN?.trim();
  const secret = env.SWITCHBOT_SECRET?.trim();
  const deviceId = env.SWITCHBOT_DEVICE_ID?.trim();
  const buttonName = env.SWITCHBOT_BUTTON_NAME;
  const delay = env.FOLLOWUP_DELAY_MS?.trim();
  const delayMs = delay ? Number(delay) : DEFAULT_DELAY_MS;

  if (!token || !secret || !deviceId || !buttonName?.trim()) return null;
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > MAX_DELAY_MS) return null;

  return { token, secret, deviceId, buttonName, delayMs };
}

// 토큰, 시각, 난수로 SwitchBot API용 HMAC 서명을 생성합니다.
async function makeSwitchBotHeaders(token, secret) {
  const t = String(Date.now());
  const nonce = crypto.randomUUID();
  const key = await crypto.subtle.importKey('raw', utf8.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  const signature = await crypto.subtle.sign('HMAC', key, utf8.encode(token + t + nonce));
  const sign = btoa(String.fromCharCode(...new Uint8Array(signature)));

  return {
    Authorization: token,
    'Content-Type': 'application/json; charset=utf8',
    t,
    nonce,
    sign,
  };
}

// SwitchBot에 학습된 버튼 명령을 한 번 보내고 API 응답을 확인합니다.
async function sendFollowup(settings, respond) {
  let timeout;

  try {
    // Matter 연동이 첫 번째 적외선 신호를 보낸 뒤 후속 명령을 보내도록 기다립니다.
    if (settings.delayMs > 0) await scheduler.wait(settings.delayMs);

    const headers = await makeSwitchBotHeaders(settings.token, settings.secret);
    timeout = AbortSignal.timeout(SWITCHBOT_TIMEOUT_MS);
    const upstream = await fetch(`${SWITCHBOT_URL}/${encodeURIComponent(settings.deviceId)}/commands`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        commandType: 'customize',
        command: settings.buttonName,
        parameter: 'default',
      }),
      redirect: 'manual',
      signal: timeout,
    });

    if (!upstream.ok) {
      return respond(502, 'switchbot_http_error', { httpStatus: upstream.status });
    }

    const result = await upstream.json();
    if (result?.statusCode !== 100) {
      return respond(502, 'switchbot_command_rejected', {
        switchBotStatus: Number.isInteger(result?.statusCode) ? result.statusCode : null,
      });
    }

    return respond(200, 'command_accepted', { event: 'switchbot_command_accepted' });
  } catch (error) {
    // 같은 적외선 명령을 반복하면 조명 상태가 다시 바뀔 수 있으므로 재시도하지 않습니다.
    const timedOut = timeout?.aborted ?? false;
    const result = timedOut ? 'switchbot_timeout' : 'switchbot_request_failed';
    return respond(timedOut ? 504 : 502, result, {
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });
  }
}

// 여러 Worker 인스턴스가 받아도 같은 장치의 요청 시각을 한 곳에서 관리합니다.
export class FollowupGate extends DurableObject {
  async reserve() {
    // 저장소 읽기와 쓰기 사이에 외부 I/O 없이 예약을 확정합니다.
    const nextAllowedAt = await this.ctx.storage.get('nextAllowedAt') ?? 0;
    const now = Date.now();
    if (now < nextAllowedAt) return false;

    await this.ctx.storage.put('nextAllowedAt', now + DUPLICATE_WINDOW_MS);
    return true;
  }
}

// Apple 홈 요청의 진입점입니다. 경로, 메서드, 인증, 설정을 확인합니다.
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== ROUTE) return json(404, { result: 'not_found' });

    const requestId = crypto.randomUUID();
    const startedAt = performance.now();
    // 요청별 결과와 소요 시간을 기록하고 Apple 홈에 응답을 반환합니다.
    function respond(status, result, { event = result, headers, ...details } = {}) {
      const level = status === 503 ? 'error' : status >= 400 ? 'warn' : 'info';
      console[level]({
        event,
        requestId,
        status,
        durationMs: Math.round(performance.now() - startedAt),
        ...details,
      });
      return json(status, { result }, headers);
    }

    if (request.method !== 'POST') return respond(405, 'method_not_allowed', { headers: { Allow: 'POST' } });
    if (!isAuthorized(request, env.HOME_AUTOMATION_KEY)) return respond(401, 'unauthorized');
    const settings = readSettings(env);
    if (!settings) return respond(503, 'worker_configuration_invalid');

    let reserved;
    try {
      reserved = await env.FOLLOWUP_GATE.getByName(settings.deviceId).reserve();
    } catch {
      return respond(503, 'followup_gate_unavailable');
    }

    if (!reserved) return respond(200, 'duplicate_suppressed');
    return sendFollowup(settings, respond);
  },
};
