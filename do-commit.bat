@echo off
cd /d "D:\Vinus Agent\vinus-finance"
echo Adding files...
git add components/transactions/PDFParser.tsx components/transactions/EditTransactionSheet.tsx components/transactions/TransactionPreview.tsx components/transactions/TransferForm.tsx app/api/ingest/route.ts lib/ai/parser.ts lib/i18n/index.ts lib/i18n/locales/zh.ts lib/i18n/locales/en.ts lib/i18n/locales/ms.ts lib/changelog.ts package.json
echo Committing...
git commit -m "feat: statement image upload + no auto-create account + 2dp amount (v1.056)"
echo Pushing...
git push origin main
echo Done!
pause
