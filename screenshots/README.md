# 앱 등록용 이미지

모든 이미지는 실제 앱 화면을 그대로 캡처했습니다. 스토어 규정에 맞춰 RGB이고 투명도가 없습니다.

| 폴더 / 파일 | 해상도 | 용도 |
|---|---|---|
| `appstore-iphone-6.9in/` | 1320 × 2868 | App Store iPhone 6.9″ (필수 크기, 작은 iPhone 크기는 자동 축소) |
| `appstore-ipad-13in/` | 2064 × 2752 | App Store iPad 13″ |
| `googleplay-phone/` | 1080 × 1920 | Google Play 휴대전화 스크린샷 (9:16) |
| `desktop-1920x1080/` | 1920 × 1080 | Google Play 태블릿·Chromebook, 웹/PWA 스토어, 홍보용 |
| `googleplay-feature-graphic-1024x500.png` | 1024 × 500 | Google Play 그래픽 이미지(피처 그래픽) |

## 장면 구성 (각 폴더 공통, 01~08 순서 권장)

1. `01-solar-system` — 태양계와 행성 궤도, 탐색 UI
2. `02-black-hole` — 궁수자리 A* 실시간 광선추적 블랙홀 (몰입 모드)
3. `03-earth` — 지구 근접 궤도: 바다, 구름, 대기, 명암경계선, 달
4. `04-saturn` — 토성과 실제 구조의 고리, 고리 위 행성 그림자 (몰입 모드)
5. `05-nebula` — 독수리 성운(창조의 기둥)과 천체 상세 정보
6. `06-infinite-stars` — 3,200광년 시야를 채운 절차적 3D 별 볼륨 (몰입 모드)
7. `07-powers-of-ten` — 광대함 여정의 끝: 관측 가능한 우주와 '우리는 여기'
8. `08-documentary` — 다큐멘터리 모드: 쌀알무늬·흑점이 보이는 태양과 내레이션 ("태양 — 46억 년째 타고 있다")

## 앱 아이콘 (`../icons/`)

| 파일 | 해상도 | 용도 |
|---|---|---|
| `app-icon-1024.png` | 1024 × 1024 | App Store (모서리는 iOS가 자동으로 둥글게 처리) |
| `app-icon-512.png` | 512 × 512 | Google Play 앱 아이콘 |
| `icon-512-maskable.png` | 512 × 512 | Android 적응형/PWA maskable (80% 안전 영역 안에 배치) |
| `icon-192.png` | 192 × 192 | Android·PWA |
| `apple-touch-icon.png` | 180 × 180 | iOS 홈 화면 바로가기 (웹앱에 연결됨) |
| `favicon-48.png`, `favicon-32.png` | 48, 32 | 브라우저 탭 아이콘 (웹앱에 연결됨) |

아이콘은 앱의 블랙홀 광선추적 렌더러로 직접 그린 M87* 아인슈타인 고리입니다.
