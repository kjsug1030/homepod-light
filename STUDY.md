# HomePod Light 학습 노트

Cloudflare Workers와 SwitchBot Open API를 처음 접하는 독자를 위한 문서입니다. 사전 지식부터 읽은 뒤, HomePod 음성 명령이 천장등까지 전달되는 과정을 따라가며 관련 코드를 살펴봅니다. 설치와 배포 절차는 [SETUP.md](./SETUP.md)에 있습니다.

## 1. 사전 지식

### Cloudflare Workers와 배포

**Cloudflare Workers**는 Cloudflare가 제공하는 코드 실행 서비스입니다. 여기에 배포한 프로그램 하나를 **Worker**라고 부릅니다. 이 프로젝트에서는 `worker.js`를 배포하고, Apple 홈 자동화가 Worker 주소로 요청을 보내면 Cloudflare가 코드를 실행해 결과를 돌려줍니다. Cloudflare가 실행 환경을 관리하므로 집 컴퓨터를 계속 켜 둘 필요가 없습니다. 이런 운영 방식을 **서버리스(serverless)**라고 합니다. [Cloudflare Workers 소개](https://developers.cloudflare.com/workers/)

**배포**는 코드와 설정을 서비스에서 실행할 수 있도록 반영하는 작업입니다. 이 프로젝트의 소스 코드는 GitHub에 보관합니다. Cloudflare에서 실행하려면 터미널에서 사용하는 배포 도구인 **Wrangler**로 수동 배포합니다. [Cloudflare Workers 시작 가이드](https://developers.cloudflare.com/workers/get-started/guide/)

### SwitchBot 허브와 가상 리모컨

**SwitchBot**은 스마트홈 기기와 제어 서비스를 제공하는 브랜드입니다. 집에 설치한 **SwitchBot Hub Mini Matter Enabled**는 원래 리모컨의 적외선 신호를 학습한 뒤, 버튼 명령을 받으면 그 신호를 천장등으로 보냅니다. SwitchBot 앱에서 천장등용 **가상 리모컨**을 추가하면 학습한 버튼을 화면에서 누를 수 있습니다. [SwitchBot Hub Mini 제품 설명](https://www.switchbot.jp/products/switchbot-hub-mini-matter)

**Matter**는 서로 다른 제조사의 스마트홈 기기가 함께 작동할 수 있도록 만든 공통 규격입니다. 이 프로젝트에서는 허브의 Matter 기능을 통해 가상 리모컨을 Apple 홈에 추가합니다. [SwitchBot Matter 연동 안내](https://support.switch-bot.com/hc/en-us/articles/34970312963991-How-to-Sync-the-Added-IR-Remotes-to-Apple-Home-App)

### API와 HTTP 요청

**API**는 프로그램끼리 기능을 호출하거나 데이터를 주고받는 방법을 정한 규칙입니다. **SwitchBot Open API**를 사용하면 Worker가 인터넷을 통해 등록된 기기를 조회하거나 가상 리모컨의 버튼 명령을 보낼 수 있습니다. SwitchBot 서버가 명령을 받고, 집의 허브가 천장등에 적외선 신호를 보냅니다. [SwitchBot Open API](https://github.com/OpenWonderLabs/SwitchBotAPI#devices)

이 프로젝트는 **HTTP**라는 통신 규칙을 사용합니다. 요청에는 주소의 **경로**와 작업 종류를 나타내는 **메서드**가 들어갑니다. 예를 들어 `GET /v1.1/devices`는 기기 목록을 조회하고, `POST /lights/off-followup`은 Worker에 후속 소등 처리를 요청합니다. 인증 정보는 일반적으로 요청의 **헤더**에, 버튼 이름 같은 명령 정보는 **본문**에 넣습니다. 서버는 처리 결과를 응답으로 돌려줍니다. [Workers의 HTTP 요청 처리](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/)

## 2. 음성 명령이 천장등에 전달되는 과정

일반등이 켜진 상태에서 첫 번째 버튼 신호가 상야등으로 전환하므로, 완전히 끄려면 같은 신호가 한 번 더 필요합니다. Worker는 이 두 번째 신호를 보내는 시점과 중복 요청을 처리하는 규칙을 관리합니다.

1. HomePod에서 끄기 음성 명령을 받으면 Apple 홈이 Matter로 허브에 명령을 전달합니다. 허브가 첫 번째 적외선 신호를 보냅니다.
2. Apple 홈의 끄기 자동화가 Cloudflare Worker에 `POST /lights/off-followup`을 보냅니다.
3. Worker가 요청 경로, 메서드, 호출 키와 설정을 확인합니다. 같은 조명의 후속 요청이 2초 안에 다시 들어오면 생략합니다.
4. Worker가 설정된 시간만큼 기다린 뒤 SwitchBot에 학습 버튼 명령을 보냅니다. 허브가 두 번째 적외선 신호를 보냅니다.
5. Worker가 SwitchBot의 응답을 확인해 Apple 홈에 결과를 반환하고, Cloudflare에 처리 결과를 기록합니다.

코드를 읽을 때는 [worker.js](./worker.js)의 `fetch(request, env)`부터 시작합니다. `FollowupGate.reserve()`에서 중복 여부를 확인하고, `sendFollowup()`에서 후속 명령을 보냅니다. `makeSwitchBotHeaders()`는 이때 사용할 인증 헤더를 만드는 함수입니다.

## 3. SwitchBot Open API v1.1

| 키워드 | 이 프로젝트에서의 의미 |
| --- | --- |
| `GET /v1.1/devices` | 계정에 등록된 기기를 조회합니다. 가상 적외선 리모컨은 응답의 `infraredRemoteList`에서 찾습니다. |
| `deviceId` / `hubDeviceId` | 각각 명령 대상인 가상 리모컨과 그 리모컨을 담당하는 허브의 식별자입니다. |
| `POST /v1.1/devices/{deviceId}/commands` | 가상 리모컨에 명령을 보냅니다. Worker는 `commandType: "customize"`와 학습 버튼 이름을 전달합니다. |
| Open Token / Secret Key | Open Token은 요청의 `Authorization` 헤더로 보냅니다. Secret Key는 요청이 유효한지 확인하는 데 쓰이는 서명을 계산할 때 사용합니다. |
| `t` / `nonce` / `sign` | `t`는 밀리초 단위로 나타낸 요청 시각, `nonce`는 요청마다 새로 만든 식별값, `sign`은 서명입니다. |
| HMAC-SHA256 / Base64 | HMAC-SHA256은 비밀 키를 사용해 서명을 만드는 방식입니다. Worker는 Secret Key로 `token + t + nonce`의 서명을 계산하고, Base64로 인코딩해 헤더에 넣을 문자열로 바꿉니다. |
| HTTP 상태 코드 / SwitchBot 상태 코드 | HTTP 상태 코드는 서버가 반환한 HTTP 응답의 결과입니다. SwitchBot은 응답 본문에도 별도의 `statusCode`를 담습니다. Worker는 HTTP 응답이 정상이고 `statusCode`가 `100`일 때 명령이 수락됐다고 처리합니다. `171`은 허브 오프라인을 뜻합니다. |

[SwitchBot 인증 예제](https://github.com/OpenWonderLabs/SwitchBotAPI#python-3-example-code) · [장치 목록](https://github.com/OpenWonderLabs/SwitchBotAPI#get-device-list) · [명령 요청과 오류 코드](https://github.com/OpenWonderLabs/SwitchBotAPI#send-device-control-commands)

### 요청 방향에 따른 인증 방식

- **Apple 홈에서 Worker로 보내는 요청.** Apple 홈은 `Authorization: Bearer <호출 키>`를 보냅니다. Worker의 `isAuthorized()` 함수가 저장된 `HOME_AUTOMATION_KEY`와 비교합니다.
- **Worker에서 SwitchBot으로 보내는 요청.** Worker는 `makeSwitchBotHeaders()`에서 SwitchBot 토큰과 서명을 헤더에 넣습니다.

배포한 Worker가 사용할 키는 Cloudflare Secrets에 등록합니다. 로컬에서 쓰는 실제 값은 Git 추적에서 제외된 `.env`에 저장합니다. `.env.example`은 필요한 설정 이름과 기본값을 보여 주는 템플릿입니다. [Cloudflare Workers Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## 4. Worker의 코드와 설정

| 용어 | 이 프로젝트에서 쓰는 방식 |
| --- | --- |
| 요청 처리 함수 (fetch handler) | `fetch(request, env)`가 HTTP 요청을 받아 `Response`를 반환합니다. |
| 바인딩 (binding) | Cloudflare의 설정값이나 서비스를 코드에서 사용할 수 있게 연결하는 설정입니다. Worker는 `env.HOME_AUTOMATION_KEY`로 호출 키를 읽고, `env.FOLLOWUP_GATE`로 Durable Object를 호출합니다. |
| `wrangler.jsonc` | Wrangler가 읽는 설정 파일입니다. 처음 실행할 파일인 `worker.js`, 호환성 날짜, 바인딩, 로그 설정을 정의합니다. 호환성 날짜는 Worker에 적용할 실행 환경의 기본 동작을 정하는 기준입니다. |
| Durable Object | 상태를 저장하면서 여러 요청을 조정할 수 있는 Cloudflare 기능입니다. 같은 조명의 요청을 한 객체로 보내고, 다음 요청을 허용할 시각을 저장합니다. `wrangler.jsonc`의 `migrations` 항목에서 SQLite 기반의 `FollowupGate` 클래스를 등록합니다. |
| 중복 요청 처리 | `reserve()`는 같은 조명의 다음 요청을 허용할 시각을 저장합니다. 첫 요청 허용 후 2초가 지나기 전에 들어온 요청은 Worker가 생략하고, `duplicate_suppressed`로 기록합니다. |
| 대기 시간과 타임아웃 | `FOLLOWUP_DELAY_MS`는 두 번째 적외선 명령을 보내기 전 Worker가 기다리는 시간으로, 기본값은 1초입니다. 타임아웃은 SwitchBot API 응답을 기다리다가 요청을 중단하는 시간으로, 현재 코드에서는 5초입니다. |
| 구조화 로그 | 검색할 수 있도록 데이터를 항목별로 남기는 기록입니다. `respond()`는 처리 결과(`event`), 요청 식별자(`requestId`), Worker 응답 상태(`status`), 처리 시간(`durationMs`)을 기록합니다. 처리 시간은 Worker가 요청을 받은 뒤부터 측정합니다. |

[Fetch handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/fetch/) · [Wrangler 설정](https://developers.cloudflare.com/workers/wrangler/configuration/) · [Durable Objects](https://developers.cloudflare.com/durable-objects/) · [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/)

## 5. 응답과 로그 해석

| 응답 또는 로그 | 의미 |
| --- | --- |
| Worker 응답이 `401` | Apple 홈에서 보낸 호출 키가 누락됐거나 Worker에 저장된 값과 일치하지 않습니다. |
| `switchbot_http_error`와 `httpStatus: 401` | Worker가 Apple 홈의 요청을 받아 SwitchBot에 명령을 보냈고, SwitchBot이 인증을 거부했습니다. |
| `switchbot_command_accepted` | SwitchBot API가 명령을 수락했습니다. 실제 소등 여부는 조명을 보고 확인합니다. |
| `switchbot_timeout` | 정해진 시간 안에 SwitchBot 응답을 받지 못했습니다. 명령이 이미 전달됐을 수 있으므로 Worker는 자동 재시도를 하지 않습니다. |
| `duplicate_suppressed` | 같은 조명의 후속 요청이 2초 안에 도착해 생략됐습니다. 명령 결과는 먼저 들어온 요청의 로그에서 확인합니다. |

**멱등성(idempotency)**은 같은 요청을 여러 번 실행해도 최종 상태가 같은 성질입니다. 예를 들어 전용 소등 명령을 반복하면 조명은 계속 꺼져 있습니다. 이 천장등은 같은 버튼 명령을 보낼 때마다 일반등·상야등·꺼짐 순서로 바뀝니다. 현재의 2초 중복 방지는 짧은 시간에 겹친 요청을 줄이는 역할을 합니다.

## 6. 학습 순서

1. `fetch()`에서 인증에 실패하면 어디서 `401`을 반환하는지 찾습니다. 인증을 통과한 요청이 어떤 함수에서 SwitchBot으로 전달되는지도 확인합니다.
2. 외부 `fetch`를 모의 응답으로 바꾸고, 로컬에서 명령 수락(`statusCode: 100`), 허브 오프라인(`171`), 타임아웃을 각각 재현합니다. 이 실습의 키는 테스트 값으로 설정합니다. [Workers 외부 요청 모의 테스트](https://developers.cloudflare.com/workers/testing/vitest-integration/mock-outbound-requests/)
3. 인증된 요청 두 건을 거의 동시에 보내 모의 SwitchBot 호출이 한 번만 발생하는지 확인합니다. 2초가 지난 뒤 보낸 요청이 어떻게 처리되는지도 비교합니다.
4. 배포 후 [SETUP.md의 6절](./SETUP.md#6-조명이-꺼지지-않았을-때)을 따라 HomePod에 명령한 시각의 `event`와 `durationMs`를 확인합니다. 로그와 실제 조명 상태를 함께 보면 API가 명령을 받아들인 경우와 조명이 완전히 꺼진 경우를 구분할 수 있습니다.
