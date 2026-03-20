# Security notes

## Environment files

- **Never commit** `.env` or any file containing real API keys, database passwords, or tokens.
- **`.env.example`** must contain **placeholders only** (e.g. `sk-your-openai-key`, generic `DATABASE_URL`).
- Copy `.env.example` → `.env` locally and fill in real values; `.env` is listed in `.gitignore`.

## If a secret was committed or exposed

1. **Revoke / rotate** the credential immediately (e.g. OpenAI: [API keys](https://platform.openai.com/api-keys), Neon: dashboard).
2. Remove the secret from Git history if it was ever pushed (e.g. `git filter-repo` or BFG), then force-push as appropriate for your team policy.
3. Treat the old key as compromised; do not reuse it.

## Verification

```bash
# Should print nothing (file must not be tracked)
git ls-files --error-unmatch .env 2>&1

# Should report ignored
git check-ignore -q .env && echo ".env is ignored"
```
