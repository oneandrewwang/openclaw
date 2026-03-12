# PRD: AI Sales Assistant for Matcha & Hojicha Tea Supply

**Status:** Draft — Awaiting Review
**Date:** 2026-03-12
**Author:** (auto-generated, pending additional context)

---

## 1. Overview

Build an AI-powered sales assistant on OpenClaw that automates prospecting, outreach, and meeting prep for a matcha and hojicha tea supply company. Inspired by the community-proven pattern of replacing $500–2000/mo sales tooling (Apollo, Outreach, etc.) with OpenClaw skills running on a dedicated Mac Mini for ~$20–35/mo in API costs.

---

## 2. Problem Statement

The tea supply company currently handles sales workflows manually:
- Scanning inboxes for warm leads and buyer signals
- Manually researching prospects (cafes, restaurants, wellness brands, retailers)
- Writing individualized outreach emails from scratch
- Spending 10–15 minutes per meeting prepping company/contact context

This is time-intensive, inconsistent, and doesn't scale. Existing SaaS sales tools are expensive and designed for generic B2B — not specialty food/beverage supply chains.

---

## 3. Target Customer Profile (ICP)

> **This section is a placeholder — refine with your additional context file.**

Likely buyer segments for matcha/hojicha supply:
- **Cafes & coffee shops** adding or expanding tea/matcha menus
- **Restaurants & bakeries** using matcha/hojicha as ingredients
- **Wellness & health food brands** (supplements, smoothie bars, juice chains)
- **Retail / e-commerce brands** private-labeling tea products
- **Hotels & hospitality** with specialty beverage programs
- **Wholesale distributors** in specialty food

Geographic focus: _(TBD — to be defined in your context file)_

---

## 4. Core Workflows

### 4.1 Inbox Monitoring

**Goal:** Automatically flag warm leads and reply-worthy emails.

| Detail | Spec |
|---|---|
| **Data source** | Company email inbox (Gmail/Outlook integration via OpenClaw) |
| **Trigger** | Continuous monitoring or scheduled scan (e.g., every 15 min) |
| **AI task** | Classify incoming emails: warm lead, existing customer inquiry, vendor noise, spam |
| **Output** | Flagged/tagged emails with priority score + suggested next action |
| **Tea-specific signals** | Mentions of matcha/hojicha sourcing, menu changes, bulk pricing inquiries, seasonal buying patterns, trade show follow-ups |

### 4.2 Prospect Research

**Goal:** Generate actionable prospect lists from natural-language descriptions.

| Detail | Spec |
|---|---|
| **Input** | Plain-English query, e.g., "Specialty coffee shops in Portland that serve matcha" |
| **Data sources** | Google Maps, Yelp, Instagram, business directories |
| **AI task** | Pull results, clean data, deduplicate, enrich with website/phone/social |
| **Output** | Structured list: business name, address, phone, website, contact person (if available), relevance score |
| **Tea-specific enrichment** | Whether they already serve matcha/hojicha (menu scraping), current supplier hints, volume indicators (# of locations, review count as proxy for traffic) |

### 4.3 Personalized Outreach

**Goal:** Draft first-touch emails that reference real details about the prospect.

| Detail | Spec |
|---|---|
| **Input** | Prospect from research list |
| **AI task** | Scrape prospect's website + social → generate personalized email |
| **Tone** | Professional but warm. Not salesy. Knowledgeable about tea. |
| **Personalization hooks** | Their current menu offerings, recent social posts, location/neighborhood context, any existing tea program |
| **Templates** | Multiple variants: cold intro, "noticed you carry matcha," seasonal pitch (e.g., iced hojicha for summer), sample offer |
| **Output** | Draft email ready to send or edit. Subject line + body. |
| **Follow-up** | Skill should support generating follow-up #2 and #3 with different angles |

### 4.4 Meeting Prep

**Goal:** Auto-generate a one-pager before any sales call.

| Detail | Spec |
|---|---|
| **Trigger** | Calendar event detected or manual request |
| **Data gathered** | LinkedIn (contact), company website, recent news/press, job postings, social media, tech stack (for e-commerce buyers), review sentiment |
| **Tea-specific intel** | Current tea/matcha suppliers (if detectable), menu pricing, how they position tea on their brand |
| **Output** | Structured brief: company overview, key contact bio, talking points, potential objections, suggested offer/angle |
| **Delivery** | ~30 seconds generation time target |

---

## 5. Technical Architecture

### 5.1 Runtime

- **Platform:** OpenClaw running on a dedicated Mac Mini (always-on)
- **Cost target:** $20–35/mo in API usage
- **Skills:** Each workflow = one OpenClaw skill (or a chain of skills)

### 5.2 Skills Breakdown

| Skill | Purpose | Key Dependencies |
|---|---|---|
| `inbox-monitor` | Email classification + lead flagging | Email API (Gmail/Outlook), OpenClaw scheduling |
| `prospect-research` | Search, scrape, clean, enrich | Google Maps API, web scraping, data cleaning |
| `outreach-writer` | Personalized email drafting | Web scraping, LLM generation |
| `meeting-prep` | Pre-call intelligence brief | LinkedIn, web search, news APIs |

### 5.3 Data & Integrations

- **Email:** Gmail API or Outlook/Graph API
- **Search/Maps:** Google Maps Places API, Brave Search (OpenClaw has built-in support)
- **Web scraping:** Headless browser or fetch-based for prospect websites/menus
- **LinkedIn:** Limited scraping or manual enrichment (respect ToS)
- **CRM (future):** Optional export to HubSpot, Airtable, or Google Sheets for pipeline tracking
- **Calendar:** Google Calendar or Outlook for meeting-prep triggers

### 5.4 Security & API Key Management

- All API keys stored as environment variables, never in config files
- OpenClaw access scoped to only required folders
- Email credentials stored in `~/.openclaw/credentials/` (per OpenClaw conventions)

---

## 6. Tea-Industry-Specific Considerations

- **Seasonality:** Matcha demand peaks differ (iced drinks in summer, ceremonial matcha in holiday gifting). Outreach templates and timing should be season-aware.
- **Grade differentiation:** Messaging should distinguish ceremonial vs. culinary vs. food-service grade — prospects care about this.
- **Origin story:** Japanese sourcing, farm partnerships, organic certifications — these are selling points the AI should weave in naturally.
- **Sample-first sales motion:** Many tea supply deals start with a sample. Outreach should offer samples rather than push contracts.
- **Regulatory:** Organic/USDA certifications, food safety (FDA), import documentation — meeting prep should flag relevant compliance topics per prospect type.

---

## 7. Success Metrics

| Metric | Target |
|---|---|
| Emails scanned/classified per day | 200+ |
| Prospect lists generated per week | 5–10 new lists |
| Outreach emails drafted per week | 50–100 |
| Meeting prep time | < 60 seconds per brief |
| Outreach reply rate | > 15% (industry avg ~5–8% for cold) |
| Monthly cost | < $35 API spend |

---

## 8. Rollout Plan

**Phase 1 — Prospect Research (start here)**
- Build and validate the `prospect-research` skill
- Define ICP criteria precisely for matcha/hojicha buyers
- Generate first 5 prospect lists, manually verify quality

**Phase 2 — Personalized Outreach**
- Build `outreach-writer` skill
- Create 3–4 email templates (cold intro, matcha-specific, seasonal, sample offer)
- A/B test subject lines and personalization approaches

**Phase 3 — Inbox Monitoring**
- Connect email integration
- Train classification on real inbox data
- Tune lead scoring for tea-industry signals

**Phase 4 — Meeting Prep**
- Build `meeting-prep` skill
- Connect to calendar
- Iterate on brief format based on actual sales calls

---

## 9. Open Questions & Pending Context

> **These will be refined once you provide the additional context file:**

1. What specific geographic markets are you targeting first?
2. What's the current sales process / team size?
3. Do you already have a CRM or pipeline tracking system?
4. What email provider are you using?
5. What's the product catalog look like (# of SKUs, grades, price points)?
6. Are there existing prospect lists or customer data to bootstrap from?
7. What's the brand voice / tone for outreach? (formal Japanese heritage? modern wellness? wholesale-practical?)
8. Any specific competitors whose customers you want to target?

---

## 10. References

- Community post: "I turned OpenClaw into a full sales assistant for $20/month"
- OpenClaw Skills documentation
- OpenClaw Brave Search integration: `docs/brave-search.md`
