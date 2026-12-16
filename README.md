# AI Film Director

المرحلة 1: فكرة ← دستور المخرج ← شخصيات وأماكن ← قائمة لقطات مع البرومبتات.

## النشر على Cloudflare
1. Workers & Pages ← Create ← Import a repository ← `ai-film-director`.
2. اترك أمر النشر `npx wrangler deploy`.
3. Settings ← Variables and Secrets، أضف كنوع Secret:
   - `ICREAT_API_KEY`: مفتاحك من icreat.ai
   - `APP_PASSWORD`: كلمة سر طويلة من اختيارك

لا تكتب أي مفتاح داخل ملفات المستودع.

## الاختبار
`npm test`
