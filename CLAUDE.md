# Kitroom

## 한 줄 정의
이미 구독 중인 AI 코딩 도구(Claude Code·Codex CLI·Copilot CLI·Antigravity CLI)의 에이전트·스킬·규칙·MCP 설정을 한 화면에서 만들고 모든 도구에 적용한 뒤, 그 도구들을 한 창에서 띄워 쓰는 무료 오픈소스 데스크톱 앱 (macOS·Windows·Linux, MIT).
앱은 AI를 직접 호출하지 않는다. AI는 각 공식 CLI가 사용자의 구독으로 돌린다.

## 바뀌지 않는 원칙 (어기는 변경은 먼저 물어볼 것)
1. 앱은 AI를 직접 호출하지 않는다. 사용자는 기존 구독만으로 쓴다.
2. 사용자의 로그인·토큰·인증 파일에 손대지 않는다.
3. 모든 도구는 `packages/model` 공통 데이터 구조로 연결하고, 새 도구는 어댑터 추가로만 붙인다.
4. 사용자 파일은 미리보기와 백업 없이 바꾸지 않는다.
5. 사용자 컴퓨터 안에서만 돈다. 자체 서버·계정을 만들지 않는다.

## 스택과 폴더 구조
- 앱: Electron + electron-builder (TypeScript)
- UI: React + Vite + Tailwind (`apps/desktop/renderer`)
- 메인 프로세스: 설정 파일 읽기·쓰기, 파일 감시(chokidar), pty (`apps/desktop/main`)
- `packages/model`: 에이전트·스킬·규칙·MCP의 공통 데이터 구조
- `packages/adapters`: 도구별 설정 읽기·쓰기 (`claude`, `codex`, `copilot`, `antigravity`). 도구마다 파일 하나로 분리
  - rulesync를 라이브러리로 쓸 수 있으면 변환은 rulesync에 맡기고, 어댑터는 얇게 유지한다
- 실행 창: xterm.js(화면) + node-pty(프로세스)
- 저장: `~/.kitroom/` — 앱이 관리하는 에이전트·스킬 원본, 적용 전 백업
- `gallery/`: 기본 템플릿
- 배포: GitHub Releases(dmg·exe·AppImage) + Homebrew cask, electron-updater, GitHub Actions에서 OS별 빌드

## 데이터 출처와 규칙
- AI API를 호출하지 않는다. API 키 입력 화면도 만들지 않는다.
- 각 CLI의 로그인·토큰·인증 파일은 읽지도, 복사하지도, 다른 곳으로 보내지도 않는다. 실행 창은 공식 CLI 바이너리를 그대로 띄울 뿐이다.
- 사용자 설정 파일에 쓰기 전에는 반드시 diff를 보여주고, `~/.kitroom/backups/`에 원본을 백업한다. 되돌리기를 항상 제공한다.
- 도구별 경로·형식은 `packages/adapters/<tool>/paths.ts` 한 곳에 모은다. 하드코딩을 흩뿌리지 않는다.
- 감지되지 않은 도구는 화면에서 숨긴다. 지원 도구 목록은 설정에서 끄고 켤 수 있게 한다.
- 렌더러는 Node 접근 없이(contextIsolation) preload로 노출한 API만 쓴다.

## 설계 결정 (바꾸기 전에 이유를 확인할 것)

### 쓰기 파이프라인 (`packages/adapters/write/`)
- 흐름: 앱 원본(`~/.kitroom/source`) → rulesync를 **임시 홈을 가리키는 별도 프로세스**에서 실행 → 결과를 실제 파일과 비교한 미리보기 → 백업 → 적용 → 되돌리기
- 쓰기 허용 폴더·파일을 제한한다(`assertWritable`). 미리보기 이후 바뀐 파일이 있으면 적용 거부, 되돌리기는 사용자가 고친 파일을 건드리지 않는다
- 형식만 다른 마크다운(frontmatter 값·본문이 같음)은 `unchanged`로 보고 원래 파일 유지 (`sameMarkdown`)
- 파이프라인은 텍스트 파일만 다룬다 (바이너리는 깨지므로 가져오지 않음)

### 도구별 출력
| | 전역 | 프로젝트 |
|---|---|---|
| 에이전트 | `~/.claude/agents/*.md`, `~/.codex/agents/*.toml` | `.claude/agents`, `.codex/agents` |
| 스킬 | `~/.claude/skills/<이름>/`, `~/.agents/skills/<이름>/` | `.claude/skills`, `.agents/skills` |
| 규칙 | `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md` | `CLAUDE.md`, `AGENTS.md` |
| 권한 | `~/.claude/settings.json`, Codex는 명령 규칙만 `~/.codex/rules/kitroom.rules` (#49) | `.claude/settings.json`, `.codex/rules/kitroom.rules` |
| hooks | `~/.claude/settings.json`의 `hooks`, `~/.codex/hooks.json`의 `hooks` (#50) | `.claude/settings.json`, `.codex/hooks.json` |
| 출력 스타일 | `~/.claude/output-styles/*.md` | `.claude/output-styles/*.md` |
| 단축키 | `~/.claude/keybindings.json` (Claude Code만) | 없음 (Claude Code가 전역만 읽음) |
| 일반 설정 | `~/.claude/settings.json`의 model·effortLevel·outputStyle·env·statusLine·permissions.defaultMode·additionalDirectories | `.claude/settings.json` |
| Codex 기본 모델 | `~/.codex/config.toml`의 최상위 `model` | `.codex/config.toml` |
| MCP | Claude: 공식 CLI `claude mcp add-json - -s user`/`remove` (`~/.claude.json` 직접 쓰기 금지), Codex: `config.toml`의 MCP 부분만 | `.mcp.json`(파일로 직접), `.codex/config.toml` |

- claude.ai 동기화 스킬(`~/.claude/skills/synced`)은 쓰기 금지, 이름 `synced` 예약
- Codex `config.toml`·`.mcp.json`은 실제 파일을 스테이징에 복사해 다른 키를 보존
- 적용할 도구는 항목마다(에이전트·스킬·규칙·MCP 서버 `targets`) 고른다 (#37). 도구를 빼면 그 도구 쪽 출력이 다음 적용에서 사라진다: 항목 파일은 `state.managed` 해시가 같을 때 `delete`, MCP는 공유 파일에서 그 서버만 빠짐, 규칙 파일(CLAUDE.md·AGENTS.md)은 규칙을 관리 중이고 Kitroom이 쓴 그대로일 때만 `delete`(관리 중단 때는 남김)
- `~/.codex/AGENTS.override.md`가 있으면 미리보기에서 경고 (Codex가 AGENTS.md 대신 읽음)
- Codex에 안 넘어가는 설정은 미리보기 `codex-lossy` 경고 (`write/lossy.ts`, #33): 에이전트 tools·model·Claude 전용 키(color 제외), 스킬의 Codex가 못 쓰는 키, MCP SSE, `${VAR}`가 다른 글자와 섞인 헤더, 규칙의 `@경로` 불러오기(코드 밖, 경로처럼 보이는 것만)·32KB(`project_doc_max_bytes` 기본값) 초과. Codex 쪽 파일이 바뀌는 항목만. 목록·편집 화면은 IPC `codexLoss`(저장된 항목 기준, 값은 보내지 않음)로 같은 판단을 배지로 보여 준다 (#35) 주장마다 `lossy.test.ts`가 실제 rulesync 출력으로 확인하므로 rulesync를 올리면 같이 본다
- Claude Code 세션 안에서 실행된 앱은 전역 Claude MCP 변경을 막는다 (Claude Code가 세션 안 stdin 추가를 거부하므로 우회하지 않음)

### 적용 기록 타임라인 (#42)
- 적용 때 백업(`NNN.bak`)과 함께 쓴 내용 사본(`NNN.new`, 0600)도 남긴다. `applyDetail`은 파일별 전/후를 미리보기와 같은 규칙(`maskerFor`, `maskClaudeDef`)으로 가려서 준다. 사본이 없는 이전 백업은 지금 파일의 해시가 같을 때만 후 내용을 보여 준다
- `restoreTo(id)`: 그 뒤의 되돌리지 않은 적용을 최근 것부터 `undo` — 되돌리기 규칙(사용자가 고친 파일은 남김)을 그대로 따른다. Kitroom 원본은 바꾸지 않는다

### 가져오기와 보존
- 처음에 기존 설정을 가져와 합친다: `importAgents`/`importSkills`/`importRule`/`importMcp` (`write/import.ts`). 가져온 직후 적용은 "이미 최신"이어야 한다 — 테스트로 확인
- 화면에 없는 필드는 읽기 전용으로 보존: 에이전트 `claudeExtra`·`codexExtra`, 스킬 `extra`(rulesync 형식: 최상위 키 + `claudecode` 섹션)와 묶음 파일, MCP `codexExtra`. 렌더러는 이 값을 보내지 않고, 저장할 때 저장된 값을 유지한다
- 가져오지 않는 것: 파일·폴더 이름과 `name`이 다른 에이전트·스킬(중복 생성), rulesync가 다시 쓰지 못하는 frontmatter가 있는 스킬(`SKILL_KEYS`, 예: Codex 스킬의 `license`), 바이너리·링크·200개/20MB 초과, Codex `agents/openai.yaml`, 옛 위치 `~/.codex/skills`, claude.ai 동기화 스킬
- 실제 공개 모음(anthropics/skills, wshobson/agents, VoltAgent 서브에이전트 400여 개)으로 가져오기 → 미리보기가 전부 `unchanged`인 것을 확인함. 가져오기 규칙을 바꾸면 같은 방식으로 다시 확인할 것
- 에이전트의 Codex 전용 값(#36): `codexModel`·`codexReasoningEffort`는 원본 `codexcli` 섹션의 `model`·`model_reasoning_effort`로 저장하고 rulesync가 Codex TOML에 그대로 넘긴다(확인함). 문자열이 아닌 값은 `codexExtra`로 남김. `sandbox_mode` 등은 Codex가 에이전트 파일에서 무시하므로 편집 칸을 두지 않는다(공식 문서). Codex 모델이 있으면 `codex-lossy`의 model 경고를 내지 않음
- 명시적인 빈 `tools: []`(도구 없음)는 생략(모든 도구)과 다르므로 `claudeExtra`로 보존
- 같은 이름이 두 도구에서 다르면 Claude Code 쪽을 가져오고 알린다. 첫 적용 전까지 "비교해서 고르기"로 Codex 쪽을 고를 수 있다 (`write/import-conflicts.ts`, #39): 상태를 따로 두지 않고 매번 디스크에서 찾는다 — 두 도구 파일이 있고 다르며 Codex 쪽을 Kitroom이 아직 쓰지 않았고(`state.managed`/`parts`) Kitroom 항목이 둘 중 하나와 같을 때만. 에이전트·스킬은 설명·본문만 바꾸고(묶음 파일·도구별 필드 유지), MCP는 정의만 바꾸며 값은 가려서 보낸다

### Kitroom 밖에서 바뀐 파일 (`write/drift.ts`, `write/managed-parts.ts`, #43)
- `state.json`의 `managed`(마지막으로 쓴 내용의 해시)와 지금 파일을 비교. 공유 파일(settings.json·config.toml·.mcp.json)은 Kitroom이 관리하는 부분의 지문(`parts`)만 비교한다 — Claude Code가 theme 등을 저장하므로. 지문이 없는(이전 버전이 쓴) 공유 파일은 알리지 않음
- 적용 때 `parts`를 기록하고, 되돌리기는 복원한 내용이 예전에 Kitroom이 쓴 것과 같을 때만 지문을 되살린다
- 미리보기: 그런 파일은 "Kitroom이 만들지 않은 파일" 대신 `externalEdit` 표시
- "이 내용 유지"(`adoptDrift`): 그 도구의 파일 하나만 다시 가져와(`importAgents/importSkills`의 `only`) 다른 도구 쪽 설정·대상은 유지. 규칙·출력 스타일은 내용 그대로, settings.json은 관리 중인 부분(권한·hooks·일반)을 다시 가져온다. MCP 파일은 지원하지 않음. 가져온 뒤 그 파일을 Kitroom이 쓴 것으로 기록
- 메인 프로세스는 `detectDrift`가 지금 알리는 경로만 `adoptDrift`로 받는다

### 설정 묶음 (`write/bundle.ts`, #26 내보내기)
- 형식: `{format: "kitroom-bundle", version: 1, name, description?, createdAt, items, files, secrets}`. `files`는 Kitroom 원본 파일을 `source/` 아래 POSIX 경로로 그대로 담는다(rulesync 원본·Claude 전용 저장본) — 가져올 때 변환이 필요 없고 모든 필드가 보존된다. MCP는 고른 서버만 모아 `mcp.jsonc` 하나로 만든다
- 비밀값은 `${VAR}` 참조로 바꾸고 `secrets`에 (항목, 위치, 변수 이름)만 남긴다: MCP env(키 이름 그대로)·headers(`Bearer `는 유지)·가리기 규칙에 걸리는 인자·URL의 사용자/비밀번호와 비밀값 이름의 쿼리, 일반 설정 env, hooks의 env·headers·url·비밀값 이름 필드. 값은 렌더러로도 가지 않는다
- 알려진 형식의 토큰(`findTokens`)이 남은 항목은 내보내기 불가, 완성된 묶음 전체를 한 번 더 검사해 토큰이 있으면 거부. 에이전트 frontmatter 등 다른 곳의 일반 문자열 비밀값은 토큰 형식이 아니면 걸러지지 않는다
- 범위는 지금 적용 대상(전역/프로젝트). 저장 위치는 메인 프로세스의 저장 대화상자로만 정한다
- 가져오기(`write/bundle-import.ts`, #27): 묶음은 신뢰하지 않는 입력. `parseBundle`이 경로를 Kitroom 원본 위치(`subagents/<이름>.md`, `skills/<이름>/…`, `claude-output-styles/<id>.md`, 단일 파일들)로만 허용하고 `..`·절대경로·`synced` 거부, 20MB·2000개 제한, `items`는 믿지 않고 파일에서 다시 만든다
- 스테이징: 임시 `KITROOM_HOME` 두 개(묶음 원본 / 지금 원본 복사본)를 만들어 기존 reader·saver로 합친다. 통째 항목(에이전트·스킬·출력 스타일·규칙·MCP 서버 하나)은 없으면 추가, 다르면 `overwrite`일 때만 교체. 합치는 항목(권한·hooks·일반·단축키)은 새 값은 더하고 겹치는 값은 `overwrite`일 때만 묶음 것. 관리 전인 종류는 먼저 도구에서 가져온 뒤 합친다(`imported`). 기본은 내 것 유지
- 커밋은 같은 스테이징을 비밀값을 채워 다시 하고, 고른 항목의 파일만 실제 원본에 복사한다(빠진 종류는 첫 가져오기도 남지 않음). 계획 때의 원본 지문(`token`)과 다르면 거부. 도구 파일은 바꾸지 않는다 — 다음 적용의 미리보기·백업·되돌리기를 그대로 탄다
- 새로 생기는 hook·상태 줄 명령은 가져오기 창에서 먼저 보여 준다. 비밀값 입력은 `kind:id:VAR` 키로 메인에 한 번만 보내고 `${VAR}`를 그 항목 안에서만 바꾼다

### 표준 따르기 (`write/standard.ts`, #30·#31)
- 표준 = 범위마다 하나의 묶음 사본(`<scopeRoot>/standard/standard.json`, 0600, `{setAt, source, bundle}`). 받아 오기·강제 없음: 사용자가 파일을 고르고 새 버전도 다시 고른다. 적용은 묶음 가져오기(원본만) → 다음 적용의 미리보기
- 겹치기 규칙(`standardChoices`): 이전 표준과 비교해 그대로인 통째 항목만 `overwrite`, 이전 표준에 있었는데 지금 없는 항목은 `include: false`, 합치는 종류는 항상 내 값 우선(새 값만 더함). 새 버전에서 빠진 항목은 지우지 않는다
- 비교(`compare`)는 `planBundleImport`를 전부 `overwrite`로 돌려 상태를 얻는다(new→missing, adds→partial, conflict→changed). MCP는 표준의 `${VAR}` 자리를 값으로 채운 것도 같다고 본다(`fills`). 새 버전을 따를 때 그 값은 메인 프로세스가 가져오기에 넘긴다(`standardSecretValues`, 렌더러로 가지 않음)
- 목록 표시는 `standardOrigins`(같음·partial → 표준, changed → 고침)
- 제안(`proposeStandard`, #32): 빈 홈·빈 프로젝트·임시 `KITROOM_HOME`에 표준 원본을 풀고 고른 항목의 묶음을 전부 덮어쓰기로 가져온 뒤 그 홈 전체를 묶음으로 만든다. 도구 파일·다른 내 설정은 들어가지 않고 비밀값은 `${VAR}`. 승인은 팀의 PR 리뷰 등 기존 도구로. git 출처면 "저장소로 보내기"로 같은 묶음을 push 할 수 있다(`pushStandard`, 내 기기 간 동기화용 #29). push 뒤 그 커밋을 표준으로 따른다
- git 출처(`write/standard-git.ts`, #28): 사용자의 `git` CLI로 얕은 clone(`--depth 1`, submodule·태그 없음, `protocol.ext` 금지, 심볼릭 링크 끔)을 임시 폴더에 받아 파일 하나만 읽고 지운다. 저장소 밖을 가리키는 링크·20MB 초과 거부. 인증은 사용자의 git 설정 그대로이고 `GIT_TERMINAL_PROMPT=0`(입력 창 없음), https 주소의 사용자 정보는 거부. `source`에 url·path·ref·commit을 남기고, "새 버전 확인"은 `sameBundle`로 같으면 "최신"

### 명령 → 스킬 옮기기 (`write/commands.ts`)
- Claude Code는 커스텀 명령을 스킬로 합쳤고 Codex는 커스텀 프롬프트를 deprecated 했으므로, 명령을 별도 종류로 관리하지 않고 스킬로 옮기는 기능만 둔다 (#20)
- 읽기: Claude `~/.claude/commands`(공식 문서에 없음 → `verified: false`)·`.claude/commands`, Codex `~/.codex/prompts`(전역만). 하위 폴더 명령·같은 이름 스킬·스킬이 못 지키는 frontmatter는 옮기지 않음
- 옮기기는 Kitroom 원본만 만든다. 원래 파일 삭제는 사용자가 고른 경우 `retired.json`에 (경로, 해시, 스킬, 도구)로 남기고 다음 적용의 미리보기에 `delete`로 넣는다. 해시가 바뀌었거나 스킬이 없거나 그 도구를 대상으로 하지 않으면 지우지 않는다. 적용 후 목록에서 빼므로 되돌리기로 복구한 파일은 다시 지우지 않는다
- 명령 폴더는 `retirableRoots`: 쓰기 허용(삭제·복구용)이지만 생성 대상 아님
- Codex 프롬프트는 이름으로 부를 때만 쓰이므로 스킬로 옮길 때 `disable-model-invocation: true` (rulesync가 Codex `agents/openai.yaml`의 `allow_implicit_invocation: false`로 씀)
- 스킬 화면의 "이름으로 부를 때만"·"인자 힌트"는 `extra`에서 꺼내 편집 가능 필드(`userOnly`·`argumentHint`)로 둔다. `false`나 목록형 값처럼 화면이 그대로 보여 줄 수 없는 값은 `extra`에 남겨 보존

### Claude Code 권한 (`write/permissions.ts`)
- 원본 `source/permissions.jsonc`(rulesync 형식: 분류 → 패턴 → allow/ask/deny). 화면은 settings.json 모양(`Bash(git push:*)`)으로 주고받는다
- rulesync `permissions`는 Claude Code 대상으로만 따로 실행(워커 `runs`). rulesync의 Codex 변환은 샌드박스 프로필(`default_permissions`)·승인 정책을 바꾸므로 쓰지 않는다 (#49, 아래 Codex 명령 규칙)
- 실제 settings.json을 스테이징에 복사하고, rulesync 결과에서 allow/ask/deny 목록만 꺼내 원래 파일에 넣는다(`patchClaudeSettings`). rulesync가 더하는 `$schema`·정렬·모양 변경은 반영하지 않으며, 순서만 다르면 원래 파일 유지
- 관리하는 도구(분류)의 규칙은 통째로 바뀌므로, Kitroom 목록에 없는 규칙이 지워지면 `removed-permissions` 경고. 가져오기는 rulesync가 다른 모양으로 쓰는 규칙(`Bash(*)`, `Write(…)`)·여러 목록 규칙과 그 도구의 규칙 전체를 남겨 둔다
- 미리보기에서 settings.json의 `env` 값과 비밀값 같은 키는 가린다(`maskClaudeSettings`). `settings.local.json`·managed settings는 쓰지 않음
- "Claude 설정" 탭(일반·권한·Hooks)은 Claude Code가 감지·사용 중일 때만 보인다
- settings.json은 `claude-settings.ts`의 `buildClaudeSettings` 한 곳에서 권한·hooks를 함께 만든다

### 효과 없는 설정 점검 (#45)
- MCP(`write/mcp-check.ts`): stdio 명령이 로그인 셸 PATH(Windows는 PATHEXT)에 없거나 경로로 쓴 파일이 없거나, HTTP/SSE URL이 http(s)가 아니면 표시. 실행하지 않고 디스크만 본다. `$`·`%`·`~`가 든 명령, 전역의 상대 경로(도구가 시작하는 위치에 따라 다름), Codex `cwd`가 있는 서버는 판단하지 않는다. IPC `checkMcp`는 서버 이름과 종류만 돌려준다
- 권한(`packages/model/permission-check.ts`): Claude Code는 deny → ask → allow 순서로 처음 맞는 규칙을 쓰므로, 앞 목록의 규칙이 덮는 규칙은 `shadowed`, 같은 목록의 더 넓은 규칙이 덮는 규칙은 `redundant`. 확실히 덮는 경우만 판단한다: 같은 규칙, 도구 전체(`Bash`·`Bash(*)`), `Bash(cmd:*)`/`Bash(cmd *)` 접두사(단어 경계), `mcp__server`(`__*`). 경로 glob 등은 비교하지 않아 잘못된 경고가 없다. 렌더러가 편집 중인 목록으로 바로 계산
- CLAUDE.md·AGENTS.md 같은 문장 지시의 중복·충돌은 판단하지 않는다 (AI 없이 확실히 알 수 없음)

### Claude Code hooks (`write/claude-hooks.ts`) — rulesync를 쓰지 않음
- 이유: rulesync(43.x)는 hook 명령을 다시 쓰고(`./x.sh` → `"$CLAUDE_PROJECT_DIR"/x.sh`) 관리하지 않는 이벤트를 지운다. hook은 자동 실행 명령이므로 사용자가 쓴 그대로 써야 한다. Claude 형식은 settings.json 모양 그대로라 변환도 필요 없다 (#19)
- 원본 `source/claude-hooks.json`(0600)에 Claude `hooks` 객체를 그대로 저장. 가져온 직후 적용은 "이미 최신"
- 화면은 command hook의 matcher·명령·timeout만 편집. 다른 종류(prompt/agent/http)와 추가 필드는 `ref`로 저장본에서 가져와 보존하고, 렌더러에는 가려서 보낸다(env·headers·url·비밀값 키)
- 미리보기 경고 `hook-commands`: 새로 생기거나 바뀐 명령, 프로젝트면 팀원도 실행한다는 안내

### Codex 명령 규칙 (`write/codex-rules.ts`, #49) — rulesync를 쓰지 않음
- Kitroom 전용 파일 `rules/kitroom.rules` 하나만 `prefix_rule(pattern, decision, justification)`(Starlark, 문자열은 JSON 이스케이프)로 쓴다. `default.rules`(Codex가 "항상 허용"을 저장)·다른 규칙 파일·`config.toml`의 샌드박스·승인 설정은 읽지도 바꾸지도 않는다
- 원본 `source/codex-rules.json`. 빈 목록이면 파일을 만들지 않고, Kitroom이 쓴 그대로일 때만 `delete`(관리 중단 때는 남김). drift "이 내용 유지"는 지원하지 않음
- Claude 권한에서 가져오기는 `Bash(cmd:*)`/`Bash(cmd *)`만. Codex 규칙은 항상 정확한 접두사라 명령 전체·와일드카드 규칙은 넓어지므로 넣지 않는다
- 미리보기 경고 `codex-allow-rules`: 새 allow 규칙(이전에 Kitroom이 쓴 파일과 비교, 아니면 전부)

### Codex hooks (`write/codex-hooks.ts`, #50) — rulesync를 쓰지 않음
- Codex `hooks.json`은 Claude `hooks`와 같은 모양이라 `claude-hooks.ts`의 `asRawHooks`·`toView`·`fromView`를 그대로 쓴다. 원본 `source/codex-hooks.json`(0600), 시작할 때 지금 파일의 `hooks`를 가져온다
- 파일의 `hooks`만 바꾸고 다른 키 유지, 뜻이 같으면 글자 유지. `config.toml`의 `[hooks]` 표는 건드리지 않음. 미리보기 경고 `codex-hook-commands`
- Codex는 새·바뀐 hook을 `/hooks`에서 신뢰해야 실행한다. Kitroom은 이를 우회하지 않는다(`--dangerously-bypass-hook-trust` 등 안내 안 함)
- "Claude Code hooks에서 추가"는 저장하지 않고 렌더러 편집본에 더한다. Codex 이벤트 목록은 `CODEX_HOOK_EVENTS`(공식 문서 2026-12)

### Claude Code 일반 설정 (`write/claude-general.ts`)
- 관리 키는 `model`, `effortLevel`, `outputStyle`, `env`, `statusLine`, `permissions.defaultMode`, `permissions.additionalDirectories`만 (#22, #23). 다른 명령 실행 키(apiKeyHelper, awsAuthRefresh, otelHeadersHelper…)·managed 전용 키·나머지는 건드리지 않는다
- `statusLine`은 `type: "command"`이고 Kitroom이 아는 필드(command·padding·refreshInterval·hideVimModeIndicator)만 있을 때 관리한다(`statusLineFrom`). 다른 모양은 가져오지도 지우지도 않음. 새로 생기거나 바뀐 명령은 `hook-commands` 경고에 `statusLine`으로 함께 나온다. 템플릿은 `gallery/statusline/`
- 원본 `source/claude-settings.json`(0600). `env`는 렌더러로 보낼 때 가리고, 가려진 값을 그대로 보내면 저장된 값 유지. 단 모델 이름만 담는 변수(`CLAUDE_MODEL_ENV`: `CLAUDE_CODE_SUBAGENT_MODEL`, `ANTHROPIC_DEFAULT_*_MODEL`)는 비밀값이 아니므로 가리지 않고, 미리보기·묶음 내보내기·`project-settings-env` 경고에서도 제외
- 서브에이전트 기본 모델(#17)은 settings.json 키가 없어 `env.CLAUDE_CODE_SUBAGENT_MODEL`로 쓴다(공식 문서). 화면은 별도 칸으로 보여 주고 env 목록에서는 뺀다. 에이전트의 `model`이 우선
- 값이 비면 키를 지운다. 단 파일에 Kitroom이 읽지 않는 모양(예: 문자열이 아닌 env 값)으로 있으면 지우지 않는다
- `auto`·`bypassPermissions`는 프로젝트 설정에서 무시되므로 프로젝트에서 저장 거부. 미리보기 경고: `permission-mode`(bypassPermissions·dontAsk), `project-settings-env`(프로젝트에 값이 그대로 들어가는 env)

### Codex 기본 모델 (`write/codex-general.ts`, #17)
- 원본 `source/codex-settings.json`(`{ model }`). config.toml은 사용자·MCP 출력과 함께 쓰는 파일이라 텍스트로 `model = …` 한 줄만 바꾸고/더하고/지운다(첫 표 머리글 앞, 여러 줄 문자열 안은 건너뜀). 결과를 다시 파싱해 "원래 값에서 model만 바뀐 것"과 같지 않으면 거부. 같은 줄의 주석은 사라질 수 있음
- rulesync MCP 출력이 있으면 그 위에 적용. 값이 비면 키를 지운다. 관리 중단해도 파일은 남는다
- drift: 관리 중일 때만 config.toml 지문에 `model`을 넣는다. 이전 모양(MCP만)으로 기록된 지문도 받아들여 업그레이드 후 잘못된 알림이 없게 한다. "이 내용 유지"는 지원하지 않음(MCP와 같은 파일)
- 화면은 "Codex 설정" 탭(Codex가 감지될 때만). 설정 묶음에는 아직 넣지 않음(프로필은 `source/` 통째 복사라 포함)

### Claude Code 출력 스타일 (`write/claude-output-styles.ts`) — rulesync를 쓰지 않음
- rulesync(43.x)에는 Claude Code 출력 스타일이 없다. 파일 형식이 Claude 것 그대로라 변환도 필요 없다 (#24)
- 원본 `source/claude-output-styles/<id>.md`에 파일을 그대로 저장하고 그대로 쓴다. 앱에서 저장할 때 필드가 같으면 저장된 글자 그대로 유지, frontmatter의 다른 키는 저장본에서 가져와 보존(렌더러 값 안 씀)
- `output-styles` 폴더는 `writableRoots`(항목 파일). 관리 중단(원본 폴더 삭제) 후에는 이전에 쓴 파일을 지우지 않는다
- 어떤 스타일을 쓸지는 일반 설정의 `outputStyle`

### Claude Code 단축키 (`write/claude-keybindings.ts`, #25)
- 원본 `source/claude-keybindings.json`에 파일 객체를 그대로 저장하고 파일 전체를 쓴다. 뜻이 같으면 원래 글자 유지, `bindings` 외 최상위 키 보존. 새 파일에는 `/keybindings`처럼 `$schema`·`$docs`를 넣는다
- 프로젝트 범위는 거부(Claude Code가 전역만 읽음). 저장 때 Claude Code가 디버그 로그에만 남기는 실수를 막는다: 모르는 보조 키, `+` 옆 공백, 예약 키(Ctrl+C/D/M/[/I/H), 같은 context의 중복 키. context·동작 목록은 `packages/model/keybindings.ts`(공식 문서 2026-12 기준, 제안용 — 모르는 동작은 경고만)
- 관리 중단해도 파일은 남는다. 밖에서 바뀌면 drift "이 내용 유지"로 다시 가져온다

### 비밀값
- MCP의 env·headers·인자·URL 쿼리는 렌더러로 보낼 때 가린다. 가려진 값을 그대로 저장하면 원래 값 유지
- 원본 `mcp.jsonc`와 백업은 0600. 프로젝트 `.mcp.json`에 값이 그대로 들어가면 미리보기에서 경고 (env·headers, 가리기 규칙에 걸리는 인자·URL 쿼리; `${VAR}`는 제외 — `mcpHasLiteralSecret`)
- 미리보기 `hardcoded-tokens` (`write/secret-lint.ts`, #44): 접두사가 정해진 토큰 형식(GitHub·Anthropic·OpenAI·AWS·Slack·Google·GitLab·Stripe·npm·개인 키)이 새로 들어가는 파일. 종류와 경로만 알리고 값은 경고에 넣지 않는다. 이미 파일에 있던 토큰은 알리지 않음. 전역의 settings.json·config.toml은 MCP·env 비밀값을 일부러 두는 곳이라 제외, 프로젝트는 모든 파일
- 미리보기 `env-not-ignored`: git 프로젝트 루트의 `.env`·`.env.*`(예시 파일 제외)가 루트 `.gitignore`·`.git/info/exclude`에 걸리지 않으면 경고. 하위 폴더 .gitignore·전역 excludesFile은 보지 않으며 git을 실행하지 않는다
- 테스트에서 토큰 모양 문자열은 실행 중에 만든다(저장소에 토큰처럼 보이는 글자를 두지 않음)
- 한 곳에서 참조 (`write/mcp-env.ts`, #40): 값 자리의 `${VAR}`·`Bearer ${VAR}`는 비밀값이 아니므로 가리지 않는다(`isEnvRef`, 화면·미리보기). Claude Code는 `${VAR}`를 스스로 푼다(공식 문서: command·args·env·url·headers, `claude mcp list`가 user 범위 참조도 이름으로 보여 줌). Codex는 풀지 않으므로 Codex 쪽만 바꾼다: stdio의 `NAME=${NAME}` env → `env_vars`(같은 이름만 가능), 헤더는 rulesync가 `bearer_token_env_var`·`env_http_headers`로. 이를 위해 Codex에 다르게 쓸 서버가 있으면 MCP를 Claude용(원본)과 Codex용(스테이징의 `codex-mcp/mcp.jsonc`) rulesync 실행으로 나눈다(워커의 run별 `inputRoot`). 다른 이름·섞인 값·인자·URL의 `${VAR}`는 `codex-lossy`
- 값 보관: `~/.kitroom/secrets.env`(전역 하나, 0600, `export NAME='값'`). "비밀값 한 곳으로 옮기기"가 서버 하나의 env·헤더 값을 옮기고 참조로 바꾼다(env는 키 이름 그대로 — Codex `env_vars` 때문, Authorization은 `Bearer ${서버_TOKEN}`, 그 밖의 헤더는 값 전체). 같은 이름·같은 값이면 재사용, 다른 값이면 서버 이름을 앞에 붙임. 인자·URL은 Codex가 못 읽으므로 옮기지 않음. 셸 설정 파일은 건드리지 않고 불러오는 줄만 보여 준다. 실행 창은 이 값을 CLI 환경에 넣는다. Windows는 아직 거부(셸 파일을 불러올 방법이 없음). 렌더러에는 변수·필드 이름만 간다

### 프로젝트 단위 쓰기
- 원본은 `~/.kitroom/projects/<이름-해시>/`(내 컴퓨터에만), 결과 파일만 프로젝트 안에 생긴다
- 렌더러는 "전역/이 프로젝트"만 고르고 실제 폴더는 메인 프로세스가 정한다. 홈 폴더·그 상위·`~/.kitroom`는 프로젝트로 거부

### 템플릿 (`gallery/`)
- `gallery/{agents,skills,rules,mcp}/` 마크다운(평평한 `key: value` frontmatter)·JSON. 파서는 `packages/model/gallery.ts`, 렌더러가 빌드 때 `import.meta.glob`으로 포함 (IPC·파일 읽기 없음)
- 입력란만 채운다(저장·적용은 사용자가). 규칙은 끝에 덧붙이기만. 지시문은 영어, 제목·소개는 한국어/영어
- 비밀값 금지(MCP env·headers는 `${VAR}`만) — `npm test`가 검사. Codex가 `${VAR}` 헤더를 풀지 않으므로 토큰이 필요한 MCP 템플릿은 넣지 않는다

### 모델 추천 (`packages/model/model-hint.ts`, #16·#18)
- AI 없이 규칙으로만: 허용 도구를 명시했고 읽기 도구(`Read`·`Grep`·`Glob`·`LS`·`WebFetch`·`WebSearch`)뿐인 에이전트만 판단. 이름·설명에 보안·설계 점검 → `opus`, 검색·요약 → `haiku`, 그 밖은 추천 없음(기본값 상속). 편집 화면에서 모델 칸이 비었을 때만 보이고 누르면 채움
- 템플릿의 `model`은 이 추천과 같아야 한다(`model-hint.test.ts`). Codex 모델은 추천하지 않음(모델 이름이 자주 바뀜)

### 프로필 (`write/profiles.ts`, #41)
- 프로필 = 지금 범위의 `source/` 폴더를 그대로 복사한 것(`<scopeRoot>/profiles/<id>/source`, 파일 0600, 비밀값 그대로). 묶음 형식으로 바꾸지 않아 모든 필드가 보존된다. 내 컴퓨터 밖으로 나가지 않으므로 비밀값을 가리지 않는다
- 전환: 지금 `source/`를 `previous`("전환 전")로 저장한 뒤 프로필 사본으로 바꾼다(옆에 복사 → rename). 도구 파일은 다음 적용에서 — 프로필에 없는 항목은 삭제, 관리하지 않는 종류(원본 파일 없음)는 손대지 않음. `state.json`·백업은 그대로
- `active.json`에 마지막으로 저장·전환한 프로필과 그때의 원본 지문을 두어 "사용 중"/"사용 중, 고침"을 표시. id는 `이름-8자리` 또는 `previous`만 허용

### 도구 간 차이 (`write/parity.ts`, #38)
- 지금 범위에서 Claude Code·Codex가 다음 적용 뒤 갖게 될 에이전트·스킬·규칙·MCP 수와 한쪽에만 있는 항목. Kitroom 항목은 `targets`, 관리 밖은 도구 파일(claude.ai 동기화 스킬·옛 `~/.codex/skills` 제외)
- 맞추기는 대상 도구만 더한다. 관리 밖 항목은 그 항목만 가져온 뒤(`importAgents/importSkills`의 `only`), 규칙은 `importRule`, MCP는 적용이 목록 전체를 바꾸므로 `importMcp`로 전부 가져온 뒤. 메인은 새 보고서에서 다시 찾아 한쪽에만 있는 항목만 받는다

### 플러그인 보기 (`packages/adapters/claude/plugins.ts`, #5) — 읽기 전용
- 출처(공식 문서): 플러그인 루트(`~/.claude/plugins` 또는 `$CLAUDE_CODE_PLUGIN_CACHE_DIR`)의 `installed_plugins.json`(설치마다 scope·installPath·version)·`known_marketplaces.json`(source·lastUpdated·autoUpdate), settings.json `enabledPlugins`(user < project < local, 높은 쪽이 이김), 설치 폴더의 `.claude-plugin/plugin.json`과 기본 폴더. 문서가 필드 이름만 주고 파일 모양은 주지 않아 방어적으로 읽는다
- 구성 요소는 이름만: skills(목록 경로는 기본 폴더에 더함), commands·agents·outputStyles(목록 경로가 기본을 대체, commands 객체는 키), hooks(이벤트 이름)·mcpServers(서버 이름, 명령·env 값은 읽지 않음)는 기본 파일과 합친다. 플러그인 밖으로 나가는 경로는 버림
- 플러그인 루트 밖의 설치 폴더는 열지 않음(`problem: "outside"`). 마켓플레이스 출처 URL의 사용자 정보·쿼리는 지움. `known_marketplaces_claudeai.json`은 읽지 않음
- 화면은 한눈에 보기의 "플러그인" 탭(Claude Code가 감지될 때만). 지금 고른 프로젝트 기준으로 읽는다(project·local 설정 포함)
- 마켓플레이스 목록(`available`)은 `<installLocation>/.claude-plugin/marketplace.json`의 이름·설명만. 플러그인 루트 안이거나 사용자가 추가한 로컬 폴더(`directory` 출처와 같은 경로)일 때만 연다

### 플러그인 바꾸기 (`packages/adapters/claude/plugin-ops.ts`, #6·#7) — 공식 CLI로만
- Kitroom은 플러그인 파일을 직접 쓰지 않는다. 바꾸기마다 `claude plugin …` 명령 하나(`packages/model/plugin-command.ts`): install·uninstall·enable·disable·update(`--scope user|project|local`), marketplace add·remove·update. 항상 `--json`, `-y`·`--accept-command`는 절대 붙이지 않는다 — 마켓플레이스가 설치 명령을 선언한 플러그인은 CLI가 거부하고 Kitroom은 `/plugin`으로 안내. uninstall은 항상 `--keep-data`(다시 설치하는 되돌리기가 같은 데이터를 씀)
- 흐름: 계획(명령 그대로·실행 위치(project·local은 프로젝트 폴더)·바뀔 수 있는 파일(그 범위 settings·`installed_plugins.json`·`known_marketplaces.json`)·되돌리기 명령) → 확인 → 그 파일 백업(`~/.kitroom/backups/plugins/<id>/`) → 실행 → 기록(`~/.kitroom/plugins/history.json`, 50개). 계획은 메인이 들고 있고 렌더러는 id로만 실행(인자를 바꿀 수 없음)
- 되돌리기 = 반대 명령: install↔uninstall, enable↔disable, marketplace add → CLI가 알려 준 이름으로 remove, remove → `known_marketplaces.json`의 원래 출처로 사용자 범위 add(URL에 인증 정보가 있으면 되돌리기 없음). update는 되돌리기 없음(다운그레이드 없음)
- 입력 검사: 플러그인은 `이름@마켓플레이스`, 출처는 공백·셸 문자 없음(Windows는 .cmd shim이 cmd.exe를 거침)·`-`로 시작 금지·URL 인증 정보 거부
- Claude Code 세션 안에서도 plugin 명령은 동작함(확인). Claude Code 2.1.346으로 가짜 HOME·로컬 마켓플레이스에서 명령·`--json` 출력·파일 변화를 확인함

### 적용 범위 (`packages/adapters/scope-map.ts`, #8·#9) — 읽기 전용
- 행 = 스킬·에이전트·MCP(이름), 열 = 전역 + 프로젝트. 프로젝트는 Kitroom이 관리한 적 있는 것(`~/.kitroom/projects/*/project.json`, 프로젝트 범위를 처음 쓸 때 생김) + 지금 고른 것. 폴더가 없으면 숫자만 알림
- 각 도구의 reader를 범위마다 돌려 global 항목은 전역 열, project·local 항목은 그 프로젝트 열에. 플러그인은 `readClaudePlugins`로 범위마다 켜짐을 풀어(user < project < local, 설치는 user·managed 또는 그 프로젝트) 전역과 다를 때만 프로젝트 열에 `plugin`/`pluginOff`. `enabledPlugins`가 없는 플러그인은 켜진 것으로 보지 않는다(추측하지 않음)
- 이름만 돌려준다. 화면은 한눈에 보기 "적용 범위" 탭, 프로젝트 하나를 고르면 그 프로젝트에서 실제로 쓰이는 것만

### 프로젝트에서 끄기 (`write/project-off.ts`, #10)
- 지금 고른 프로젝트에서 전역 스킬·MCP를 끈다. Kitroom 원본만 바꾸고 다음 적용의 미리보기를 탄다. 프로젝트의 공유 파일에 쓰므로 팀에도 적용됨
- Claude Code(공식 문서): 기존 권한 원본에 deny `Skill(이름)`+`Skill(이름 *)`(둘 다 있어야 끈 것으로 봄), MCP는 `mcp__서버`. 같은 규칙이 allow·ask에 있으면 거부. Claude 자체 스위치(`/mcp` → `~/.claude.json`의 `projects[경로].disabledMcpServers`, `/skills` → `settings.local.json`의 `skillOverrides`)는 Kitroom이 쓰지 않는 파일이라 읽기만(적용 범위 표시)
- Codex: 프로젝트 `config.toml`의 `[mcp_servers.<이름>] enabled = false`만 있는 표(`codex-general.ts`의 `mcpOff`, 텍스트로 더하고/빼고 다시 파싱해 확인). Codex가 층을 TOML 표 단위로 합쳐서 전역 서버가 꺼진다 — Codex 0.177 실제 실행으로 확인(신뢰한 프로젝트에서만). 이런 표는 서버가 아니므로 reader·`unmanaged-mcp` 경고에서 뺀다. Codex 스킬은 `skills.config`를 사용자 설정에서만 읽어 프로젝트별로 끌 수 없음(소스 확인)
- 관리 전에는 프로젝트 파일 상태를 보여 주고, 처음 끌 때 권한·Codex 설정을 가져온 뒤 바꾼다. 플러그인 항목(`이름:`)은 대상 아님(플러그인 켜기/끄기로)

### 열린 세션에 알리기 (`packages/model/reload.ts`, #13)
- CLI에 외부에서 다시 읽으라고 보내는 공식 신호는 없다. Kitroom은 세션에 아무것도 보내지 않고(입력 주입·재시작 없음), 적용 알림에 안내만 붙인다
- 대상은 Kitroom 실행 창에 열린 CLI(`runningTools`)만. 바뀐 파일을 종류로 나누고(`write/reload-kinds.ts`, `paths.ts` 기준) Claude MCP는 CLI 명령이 있으면 추가
- Claude Code(공식 문서): settings·hooks·에이전트·단축키는 바로, 스킬은 고친 것은 바로·새 것은 `/reload-skills`, 출력 스타일은 다시 시작. 규칙·MCP는 문서에 없어 `unknown`. Codex는 공식 문서를 확인하지 못해(developers.openai.com 접속 불가) 전부 `unknown` — 확인되면 표를 고친다

### 도구 비교표 (`packages/model/support.ts`, #34)
- 한눈에 보기의 "도구 비교" 탭. 기능 × 도구마다 지원 수준(`yes`/`partial`/`no`/`unknown`)과 Kitroom이 하는 일(`write`/`move`/`read`). 확인하지 않은 것은 `unknown`("확인 안 됨")으로 두고 추측하지 않는다
- `support.test.ts`가 어댑터 `paths.ts`의 위치 종류(규칙·에이전트·스킬·명령·MCP·hooks)와 `WRITABLE_AGENT_TOOLS`·Claude 전용 관리 기능과 맞는지 확인한다. 경로·관리 범위를 바꾸면 표도 같이 고친다
- 감지된(켜진) 도구 열만 보인다

### 사용량 (`usage.ts`, #46)
- 사용자가 `세기`를 누를 때만 각 CLI의 세션 기록을 읽는다: Claude `~/.claude/projects/**/*.jsonl`의 `tool_use`(MCP는 `mcp__서버__도구`, 스킬은 `Skill` 입력의 `skill`/`command`), Codex `~/.codex/sessions/**/*.jsonl`의 `mcp_tool_call_end`(없으면 `mcp__` 함수 호출). 경로는 `paths.ts`(unverified path)
- 이름·횟수·마지막 날짜만 돌려주고 대화 내용·인자는 남기지 않는다. 저장하지 않음. 인증 파일은 읽지 않음
- 프로젝트 범위: Claude는 경로로 만든 폴더 이름, Codex는 `session_meta`의 `cwd`. 최근 수정 파일부터 5000개까지
- 형식이 공개되지 않아 읽지 못한 파일은 `unreadable`로 따로 센다(안 씀으로 보지 않음)

### 네트워크
- 앱이 스스로 하는 네트워크 요청은 새 버전 확인뿐이다(`main/update.ts`: GitHub `/releases/latest`만, 설정에서 끔). 다른 정보는 보내지 않고 자동 설치하지 않는다. 스모크 테스트 중에는 요청하지 않음
- 예외: 표준의 git 출처(#28)는 사용자가 버튼을 누를 때만 사용자의 `git`이 그 저장소에 접속한다. 자동 확인·주기적 받아 오기는 하지 않는다
- 예외: "저장소로 보내기"(#29)는 사용자가 diff를 보고 확인할 때만 사용자의 `git`으로 커밋 하나를 push 한다(사용자의 이름·이메일·인증 그대로, Kitroom은 읽지 않음). force push·병합 없음: 따르는 커밋 이후 브랜치가 움직였으면 거부. 태그는 거부. 보내는 내용은 제안과 같은 묶음(비밀값 `${VAR}`)

### 실행 창 옆 미리보기 (`main/preview.ts`, #15)
- 이 컴퓨터 주소만 연다(`shared/preview-url.ts`의 `isLocalUrl`: http(s)의 `localhost`·`*.localhost`·`127.0.0.0/8`·`[::1]`, 사용자 정보 있는 URL 거부. 주소창의 `0.0.0.0`은 `localhost`로). 다른 주소는 일반 브라우저가 아니게 하려고 시스템 브라우저로 넘긴다(새 창·이동), 리다이렉트는 막고 알림
- 메인이 가진 `WebContentsView` 하나를 렌더러가 비워 둔 자리(CSS px × 확대 비율)에 올린다. 렌더러는 자리·주소·동작만 보낸다. 페이지가 없거나 오류일 때·다른 화면·설정 창이 열렸을 때는 뷰를 내린다(네이티브 뷰는 렌더러 위에 그려져 대화상자를 가림)
- 격리: 메모리 전용 세션(`kitroom-preview`), sandbox·contextIsolation, preload·Node 없음, 권한 요청·확인 모두 거부, 다운로드 취소. 실제 앱에서 외부 링크·`file:` 이동 차단, 위치 권한 거부, `require`/`process` 없음을 확인함
- 터미널 출력의 로컬 링크는 미리보기로, 그 밖의 링크는 기존대로 브라우저로

### 실행 창과 빌드
- 터미널: xterm.js + node-pty. node-pty는 prebuild(macOS arm64·x64, Windows) 사용, Linux는 설치 시 빌드. macOS `spawn-helper` 실행 권한은 루트 `postinstall`(`scripts/fix-node-pty.mjs`)이 복구
- 로그인 셸의 PATH를 가져와 CLI를 찾는다
- CI(`.github/workflows/desktop.yml`): macOS·Windows·Linux 패키지 앱 스모크 테스트(rulesync 워커와 pty 실행까지). Intel Mac은 Rosetta로 참고용 확인
- 아직 코드 서명 없음
- Homebrew: 별도 저장소 `dev-aiden/homebrew-tap`의 `Casks/kitroom.rb`. 그 저장소의 워크플로가 6시간마다 최신 릴리스의 `SHA256SUMS.txt`를 읽어 버전·체크섬을 갱신한다 (이 저장소에 토큰 불필요). 최소 macOS는 앱과 같은 Ventura

### 확인 필요
- Copilot·Antigravity 경로와 Codex 에이전트 폴더는 공식 문서로 확인했다(2026-11). 실제 설치로는 써 보지 않았다. 공식 문서에 없는 경로는 `paths.ts`에 "unverified path"를 달고 `verified: false`로 읽는다(화면에 `미확인 경로` 배지)
- Copilot `providers.json`(API 키 평문)·`config.json`, Antigravity `mcp_oauth_tokens.json`은 민감 파일로 읽지 않는다

## 작업 방식
- 사용자 설정 파일을 건드리는 코드는 테스트용 임시 폴더(가짜 HOME)에서 먼저 검증한다
- 변경 후 실행해서 확인한다 (`npm test`, `npm run typecheck`, 필요하면 앱을 띄워 확인)
- 커밋 메시지는 한국어. README·코드 주석·`docs/usage.md`는 영어, `docs/ko/`는 한국어
- 커밋 작성자 이메일은 GitHub noreply 주소
- 사용자 문서: `docs/usage.md`, `docs/ko/사용법.md` — 화면 문구가 바뀌면 함께 고친다

## 하지 않을 것
- AI 직접 호출, API 키 입력
- 구독 로그인·토큰을 대신 다루거나 다른 앱으로 넘기는 기능
- 터미널 렌더링 엔진 자체 개발 (xterm.js 사용)
- 클라우드 동기화, 회원 가입, 자체 서버
- 병렬 실행·worktree 관리를 v0.1 핵심으로 키우는 것 (P1 이후)
