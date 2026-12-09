.PHONY: install frontend build verify

install:
	cd frontend && npm ci

frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build

verify:
	cd frontend && npm run test && npm run test:e2e
