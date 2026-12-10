# Backend Guideline

- `Server`는 FastAPI API, SQLAlchemy·Alembic DB, 익명 게스트 세션·인증정보, LLM(`openai`·`gemini`·`ollama`) 및 토스증권 읽기 전용 어댑터를 소유한다.
- 요청과 모델 출력은 `Shared` 계약과 Pydantic 스키마로 검증하고, 금융·투자·뉴스 수치는 공용 `Engine`으로 계산한다.
- DB 쿼리는 매개변수화하며 비밀정보·공급자 원문 오류를 응답·로그·LLM 입력에 넣지 않는다.
- AI 또는 외부 API 장애에도 수동 시뮬레이션·저장·모의투자 흐름을 유지한다.
- API 상세 명세는 `Server/API_ENDPOINTS.md`, 워크스페이스 계약은 `Shared/`, 계산 규칙은 `docs/simulation-rules.md`를 기준으로 한다.
- DB 스키마 변경은 `Server/app/models.py`와 `Server/migrations/` Alembic 마이그레이션에 함께 반영한다.
- API 테스트용 Swagger UI는 `/docs`, ReDoc 문서는 `/redoc`, OpenAPI 원본은 `/openapi.json`에서 확인한다.
- 로컬 기본 실행(`npm run dev:server:local`)은 SQLite(`.data/dev.db`)를, Docker Compose(`npm run dev:server`)와 배포·CI 검증은 PostgreSQL을 사용한다. DB 연결은 환경 변수 `DATABASE_URL`을 따른다.
