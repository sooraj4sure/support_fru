# FR U Logistics — Support Only

Only support feature. No other CRM sections.

## Flow
Customer WhatsApp/email → Chatomatic webhook → AI (Claude) extracts AWB,
category, priority + summary → ticket on dashboard with customer real
message + AI summary → support drafts/edits reply → Send this msg.
No AWB: ticket Waiting for AWB + ask-AWB reply text; customer reply with
AWB updates same ticket.

## Deploy on Vercel
1. Import this folder as Vercel project.
2. Environment Variables: ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL=
   https://api.mwapi.dev, ANTHROPIC_MODEL=claude-haiku-5-5,
   CHATOMATIC_WEBHOOK_SECRET (create yourself, long random),
   CRM_BASIC_USER, CRM_BASIC_PASSWORD.
3. Storage tab: connect Vercel KV / Upstash Redis (tickets persist),
   redeploy.
4. Chatomatic webhook: Title FR U CRM Support Tickets, URL
   https://PROJECT.vercel.app/api/webhooks/chatomatic?secret=YOUR-SECRET,
   tick only Incoming Messages.
5. Test: personal WhatsApp to FR U number with AWB, open Support page,
   Refresh tickets.

## Local run
npm install && npm run dev
Create .env.local from .env.example. Simulate box on page tests the
full ticket flow without Chatomatic.

## Notes
- Support send currently opens WhatsApp prefilled with final edited
  message (manual send) / email app for email tickets. Real auto-send
  connects when Chatomatic send-message API is confirmed.
- Email webhook: POST /api/webhooks/email (same ticket flow).
