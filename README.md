# HomePod Light

HomePod에 천장등을 꺼 달라고 하면 일반등에서 상야등으로만 바뀌는 경우가 있었습니다. 이 프로젝트는 Apple 홈의 끄기 동작에 적외선 신호를 한 번 더 보내, 상야등까지 끄기 위해 만들었습니다.

## 동작 방식

1. HomePod에 조명을 꺼 달라고 하면 Apple 홈에 연결된 SwitchBot Matter 기기가 첫 적외선 신호를 보냅니다.
2. Apple 홈의 끄기 자동화가 Cloudflare Worker를 호출합니다.
3. Worker는 잠시 기다린 뒤 SwitchBot API를 통해 허브에 학습된 버튼 명령을 한 번 보냅니다. 같은 조명의 후속 요청이 2초 안에 다시 들어오면 추가 신호를 생략합니다.

## 사용 기기

| 공식 제품명 | 프로젝트에서의 역할 | 제조사 자료 |
| --- | --- | --- |
| iPhone 17 | 홈 앱에서 조명을 제어하고 끄기 자동화를 설정합니다. | [Apple 기술 사양](https://support.apple.com/ko-kr/125089) |
| SwitchBot Hub Mini Matter Enabled | Matter로 가상 리모컨을 Apple 홈에 연결하고 천장등에 적외선 신호를 보냅니다. | [SwitchBot 제품 비교](https://support.switch-bot.com/hc/en-us/articles/13569889726743-Differences-Between-Hub-Mini-Hub-2-Hub-Mini-Matter-Enabled-Hub-3-and-Hub-4) |
| HomePod mini 2 | Siri 음성 명령을 받아 Apple 홈에서 조명을 제어합니다. | [Apple 기술 사양](https://support.apple.com/en-us/149360) |

## 설치와 문제 해결

[SETUP.md](./SETUP.md)에서 SwitchBot 설정, Cloudflare 수동 배포, Apple 홈 자동화 연결, 실기 테스트 방법을 확인할 수 있습니다. 조명이 기대대로 동작하지 않으면 같은 문서의 6절에서 Cloudflare 실시간 로그를 열고 오류나 중복 요청을 찾는 방법을 확인하세요.

## 현재 한계

이 천장등은 같은 적외선 명령으로 일반등·상야등·꺼짐 상태를 순환합니다. Worker 로그에는 SwitchBot의 명령 수락 여부가 기록됩니다. 실제 조명이 꺼졌는지는 눈으로 확인해야 하며, 홈 앱 표시와 실제 상태가 어긋났다면 두 상태를 수동으로 맞춰야 합니다.
