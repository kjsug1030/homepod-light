# HomePod · SwitchBot Worker 설정

이 폴더의 `worker.js`가 Apple 홈 자동화의 POST 요청을 받고, SwitchBot 가상 적외선 리모컨의 학습 버튼을 한 번 더 실행합니다. `wrangler.jsonc`는 Cloudflare 배포 설정입니다.

## 1. SwitchBot Open Token과 Secret Key 받기

1. Hub Mini E2와 천장등 가상 리모컨이 등록된 계정으로 iPhone의 SwitchBot 앱에 로그인합니다.
2. `プロフィール → 設定 → 情報 / 基本データ → アプリバージョン`으로 이동해 앱 버전을 약 10회 연속 누릅니다. 화면 표시는 앱 버전에 따라 다를 수 있습니다.
3. `開発者向けオプション`에서 `トークンを取得 / Get Token`을 엽니다. 표시되는 **Open Token**은 `SWITCHBOT_TOKEN`, **Secret Key**는 `SWITCHBOT_SECRET`에 넣을 값입니다.

[SwitchBot Open API 시작 가이드](https://github.com/OpenWonderLabs/SwitchBotAPI#getting-started) · [SwitchBot 인증 사양](https://github.com/OpenWonderLabs/SwitchBotAPI#authentication)

## 2. 천장등 ID와 학습 버튼명 확인

`SWITCHBOT_DEVICE_ID`는 장치 목록의 `body.infraredRemoteList`에 있는 천장등 가상 리모컨의 `deviceId`입니다. 목록의 `deviceName`으로 찾을 수 있습니다. `hubDeviceId`는 허브의 ID입니다.

Windows PowerShell에서 아래 예제를 실행하고 발급받은 두 값을 입력하면, 이 계정에 등록된 가상 리모컨 목록을 조회합니다. 입력한 키는 화면에 표시하거나 파일에 저장하지 않습니다.

```powershell
& {
    $tokenInput = Read-Host 'SwitchBot Open Token' -AsSecureString
    $secretInput = Read-Host 'SwitchBot Secret Key' -AsSecureString
    $token = [System.Net.NetworkCredential]::new('', $tokenInput).Password
    $secret = [System.Net.NetworkCredential]::new('', $secretInput).Password

    $t = [string][DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $nonce = [guid]::NewGuid().ToString()
    $utf8 = [System.Text.Encoding]::UTF8
    $hmac = [System.Security.Cryptography.HMACSHA256]::new()
    try {
        $hmac.Key = $utf8.GetBytes($secret)
        $signature = $hmac.ComputeHash($utf8.GetBytes($token + $t + $nonce))
    } finally {
        $hmac.Dispose()
    }

    $headers = @{
        Authorization = $token
        t = $t
        nonce = $nonce
        sign = [Convert]::ToBase64String($signature)
    }
    $result = Invoke-RestMethod -Uri 'https://api.switch-bot.com/v1.1/devices' -Headers $headers -TimeoutSec 15
    if ($result.statusCode -ne 100) {
        throw "SwitchBot device list failed. statusCode=$($result.statusCode)"
    }
    $result.body.infraredRemoteList | Select-Object deviceName, deviceId, remoteType
}
```

`SWITCHBOT_BUTTON_NAME`에는 SwitchBot 앱의 가상 리모컨에 표시된 **학습 버튼 이름을 그대로** 입력합니다. 실제 상야등이 켜져 있을 때 선택한 버튼을 한 번 눌러 완전히 꺼지는지 먼저 확인합니다.

[SwitchBot 장치 목록](https://github.com/OpenWonderLabs/SwitchBotAPI#get-device-list) · [SwitchBot 기기 명령](https://github.com/OpenWonderLabs/SwitchBotAPI#send-device-control-commands)

## 3. Apple 홈 호출 키 만들기

바탕화면의 `homepod-light` 폴더에서 PowerShell을 열고 아래 명령을 실행하면 Node.js가 무작위 32바이트 값을 16진수 문자열로 생성합니다. 이 값이 `HOME_AUTOMATION_KEY`입니다. 생성한 값은 Cloudflare의 Secret과 Apple 홈 자동화의 `Authorization` 헤더에 사용합니다.

```powershell
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

[Node.js randomBytes 문서](https://nodejs.org/api/crypto.html#cryptorandombytessize-callback)

## 4. Cloudflare 배포와 설정

1. Cloudflare 계정에 로그인합니다. 기존에 이 Worker를 설정했다면 `wrangler.jsonc`의 `name`이 대시보드에 표시되는 Worker 이름과 같은지 확인합니다. 이름이 같은 Worker에는 새 버전을 배포합니다.
2. 이 폴더에서 `npx.cmd wrangler deploy`를 실행합니다. 처음이면 브라우저 인증이 열릴 수 있습니다. 배포 시 중복 요청을 판별하는 Durable Object가 생성됩니다. Apple 홈이 사용하는 기본 `workers.dev` 주소는 유지하고 버전별 URL은 사용하지 않습니다.
3. 대시보드의 `Workers & Pages → 해당 Worker → Settings → Variables and Secrets → Add`에서 아래 값을 등록합니다.

| 이름 | 유형 | 값 |
| --- | --- | --- |
| `HOME_AUTOMATION_KEY` | Secret | 3단계에서 직접 만든 키 |
| `SWITCHBOT_TOKEN` | Secret | SwitchBot 앱의 Open Token |
| `SWITCHBOT_SECRET` | Secret | SwitchBot 앱의 Secret Key |
| `SWITCHBOT_DEVICE_ID` | Text | 천장등 가상 리모컨의 `deviceId` |
| `SWITCHBOT_BUTTON_NAME` | Text | 정확한 학습 버튼 이름 |
| `FOLLOWUP_DELAY_MS` | Text · 선택 | 기본 `1000`ms |

세 Secret 값은 Cloudflare Secrets와 로컬 환경 파일에서 관리합니다. Git에는 빈 키가 들어 있는 `.env.example`을 올립니다. 첫 커밋 전에 `git check-ignore -v .env`와 `git diff --cached --name-only`로 로컬 환경 파일이 제외됐는지 확인합니다. Cloudflare 로그인 계정은 Wrangler 인증에 사용합니다.

[Cloudflare 대시보드](https://dash.cloudflare.com/) · [Wrangler 배포 가이드](https://developers.cloudflare.com/workers/get-started/guide/) · [Cloudflare Secrets 설정](https://developers.cloudflare.com/workers/configuration/secrets/)

## 5. Apple 홈 연결과 실기 테스트

Apple 홈 앱에서 천장등이 꺼질 때 실행하는 홈 자동화를 단축어로 변환합니다. `URLの内容を取得` 액션에는 아래 값을 입력합니다.

| 이름 | 값 |
| --- | --- |
| URL | 배포에서 나온 `https://…workers.dev`에 `/lights/off-followup`을 추가 |
| 메서드 | `POST` |
| 헤더 이름 | `Authorization` |
| 헤더 값 | `Bearer ` 뒤에 3단계에서 만든 키 |
| 본문 | 비워 두거나 빈 JSON 객체 `{}` |

일반등이 켜진 상태에서 HomePod에 「ライト消して」라고 말합니다. 천장등이 완전히 어두워지고 Apple 홈이 OFF인지 확인합니다. Cloudflare의 Worker **Logs → Live**에서 `switchbot_command_accepted`가 한 번인지 확인합니다. 이미 OFF에서 반복 발화했을 때 조명이 다시 켜지지 않는지도 확인합니다. 실기 테스트 결과가 만족스럽지 않으면 Apple 홈의 해당 자동화를 끄고 첫 신호와 추가 신호의 순서를 점검합니다.

[Apple 홈 자동화](https://support.apple.com/ja-jp/guide/iphone/iph6d50ec543/27/ios/27) · [Cloudflare 실시간 로그](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/)

## 6. 조명이 꺼지지 않았을 때

### Cloudflare에서 요청과 오류 확인하기

| 확인할 내용 | Cloudflare에서 여는 화면 |
| --- | --- |
| 지금 보낸 음성 명령 | **Workers & Pages → homepod-light → Logs → Live**를 연 뒤 HomePod에 끄기를 요청합니다. 터미널에서는 프로젝트 폴더에서 `npx.cmd wrangler tail`을 실행합니다. [실시간 로그](https://developers.cloudflare.com/workers/observability/logs/real-time-logs/) |
| 이전 장애의 원인 | **Workers & Pages → homepod-light → Observability → Overview**에서 장애 시각 전후로 조회 범위를 좁힙니다. Query Builder에서 아래 조건을 **Filter**에 추가하고 **Events**에서 개별 기록을 확인합니다. [Query Builder](https://developers.cloudflare.com/workers/observability/query-builder/) |
| 전체 요청 수와 런타임 오류 추이 | Worker의 **Metrics**에서 요청 수와 처리되지 않은 예외, 리소스 한도 초과 같은 런타임 오류를 확인합니다. Worker가 처리해서 반환한 `502`·`504` 응답은 **Observability**에서 `status`로 조회합니다. [Workers 지표](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/#requests) |

| 찾을 기록 | Query Builder 필터 |
| --- | --- |
| Worker의 5xx 응답 | 숫자 필드 `status`가 `500` 이상 |
| SwitchBot 허브 오프라인 | `event`가 `switchbot_command_rejected`와 일치하고 숫자 필드 `switchBotStatus`가 `171`과 일치 |
| 중복으로 생략된 후속 요청 | `event`가 `duplicate_suppressed`와 일치 |
| 특정 요청 | `requestId`가 확인할 요청 ID와 일치 |

`durationMs`에는 후속 명령 전 대기 시간이 포함됩니다. `status`는 Worker가 Apple 홈에 반환한 HTTP 상태이고, `httpStatus`와 `switchBotStatus`는 각각 SwitchBot의 HTTP 상태와 API 상태입니다.

현재 Wrangler 설정은 Worker가 직접 남기는 로그를 저장하고 Cloudflare의 기본 요청 상세 로그는 끕니다. Worker는 `/lights/off-followup`의 처리 결과를 기록합니다. 경로가 다른 요청은 `404`를 반환하며 이 프로젝트의 사용자 정의 로그에는 기록되지 않습니다. 발화 시각에 기록이 없으면 Apple 홈 자동화와 호출 URL을 함께 확인합니다. [Cloudflare Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#features)

### 로그 결과별 확인 방법

같은 장치의 후속 요청이 처음 허용된 시점부터 2초 이내에 다시 들어오면 Worker는 추가 IR 신호를 보내지 않습니다. 이 시간 안에 의도적으로 다시 호출해도 후속 신호는 생략됩니다.

| 로그에서 보이는 결과 | 확인할 곳 |
| --- | --- |
| 해당 시각에 기록 없음 | 조회 시간과 로그 설정을 확인한 뒤 Apple 홈 자동화, 홈 허브 연결, 호출 URL을 확인합니다. |
| `method_not_allowed` (405) 또는 `unauthorized` (401) | 단축어가 POST로 호출하는지, Authorization 헤더의 Bearer 키가 Cloudflare의 `HOME_AUTOMATION_KEY`와 일치하는지 확인합니다. |
| `worker_configuration_invalid` (503) | Cloudflare의 SwitchBot 설정과 `FOLLOWUP_DELAY_MS` 값이 0~5000 범위의 정수인지 확인합니다. |
| `followup_gate_unavailable` (503) | 중복 여부를 확인할 수 없어 IR 명령을 보내지 않았습니다. Cloudflare의 Durable Object 바인딩과 배포 상태를 확인합니다. |
| `duplicate_suppressed` (200) | 같은 장치에 2초 이내에 들어온 요청을 생략했습니다. 먼저 들어온 요청의 로그에서 명령 결과를 확인합니다. |
| `switchbot_http_error` (502)와 `httpStatus: 401` | SwitchBot 인증 정보를 확인합니다. |
| `switchbot_command_rejected` (502) | `switchBotStatus`가 152면 장치 ID, 161이면 장치 연결, 171이면 허브 연결을 확인합니다. |
| `switchbot_timeout` (504) 또는 `switchbot_request_failed` (502) | SwitchBot 앱과 허브 연결을 확인합니다. 타임아웃 뒤에는 조명 상태부터 확인합니다. |
| `switchbot_command_accepted` (200)인데 조명이 켜져 있음 | API는 명령을 수락했습니다. SwitchBot 앱에서 같은 학습 버튼을 한 번 눌러 보고, 앱에서도 실패하면 IR 송신 위치와 학습 버튼을, 앱에서 성공하면 두 IR 신호의 순서와 간격을 확인합니다. |

가상 IR 리모컨은 SwitchBot API에서 실제 조명 상태를 제공하지 않습니다. 실제 소등 실패를 자동으로 감지하려면 조도 센서처럼 조명 상태를 확인할 별도 신호가 필요합니다.

[Cloudflare Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [SwitchBot 명령 오류 코드](https://github.com/OpenWonderLabs/SwitchBotAPI#error-codes)
