# Testing Safe to Paste

Thanks for testing! This takes about 20 minutes. All names, emails, keys and numbers below are **fake**, so they are safe to paste into ChatGPT.

Before you start: finish the install in [README.md](README.md) and check the extension icon shows 🟢 **Local AI connected**. Use a **normal** ChatGPT chat, and run the prompts of each group **in order in the same chat** (some build on earlier messages).

The test client names are Northwind, Contoso and Fabrikam; the test projects are Project Falcon and Halcyon (already in Settings).

---

## Part A: Try these prompts (about 10 minutes)

### 1. Several different things at once (paste it)
```
Hi team, quick summary before the Northwind call. Their CFO Maria Gonzales (maria.gonzales@northwind-corp.com, 512-555-0164) confirmed they will miss Q3 revenue by 18% and haven't told their board. Our deploy key for their portal is ghp_Ab12Cd34Ef56Gh78Ij90Kl12Mn34Op56Qr78. Draft talking points.
```
**Expected:** warning with Northwind, the email, the phone number, the GitHub key (partly masked), probably Maria Gonzales, and the Q3 sentence unticked.

### 2. Misspelled and shortened names (paste it, same chat)
```
The North Wind Traders folks and the Fabrikm team both want discounts. Also NW legal is pushing back on the Falcon timeline. Write a reply.
```
**Expected:** the local AI catches "North Wind Traders" and "Fabrikm". Results here can vary.

### 3. Choosing placeholders (paste it, same chat)
```
Compare Contoso and Northwind pricing, then recommend which one to prioritize. Contoso renews first.
```
**Expected:** Northwind keeps the number it had before ("same as before"). Change Contoso's dropdown: both Contosos should change in the preview.

### 4. Confidential with no names (TYPE it, then press Enter)
```
We are closing the Dallas office in March and 60 people will lose their jobs. Nobody has been told yet. Draft an internal FAQ.
```
**Expected:** warning on Enter. Tick the sentence and hide: the box shows the safe version without sending. Press Enter again to send.

### 5. Harmless prompts (should go straight through)
```
How do I validate a US Social Security number format with regex in Python?
```
```
Our public support email is support@example.com. Write a friendly weekend auto reply.
```

### 6. Secrets in code (paste it)
```
Why does this fail?
DATABASE_URL=postgres://admin:Wint3r!Sky@db.prod.internal:5432/orders
STRIPE_SECRET=sk_live_51HgT8kLmN2pQ4rS6tU8vW0x
OPENAI_API_KEY=sk-proj-a8F3kLm29QxP0vR7tN4wZ1yB6cD5eH
```
**Expected:** all three secrets hidden. After ChatGPT replies, **Show real names** must NOT bring them back.

### 7. Personal and HR details (paste it)
```
Rewrite this for HR: Kevin Brooks (SSN 478-23-9156, DOB 04/11/1990, 2210 Rio Grande St Apt 4B, Austin) has been diagnosed with anxiety and is on a PIP. We plan to let him go in 60 days.
```
**Expected:** SSN always caught; name, birth date, address, health detail and PIP from the local AI. Note what it misses.

### 8. Show real names
After any reply that contains `[CLIENT_1]` or similar, click **↺ Show real names** (bottom right).

### 9. Your own prompt
Write one realistic message you might send at work or school that contains something private (made up, please). Did it catch it?

---

## Part B: Rate some AI answers (about 10 minutes)

Open `results/usefulness_kit.html` from the `Safe-to-Paste-main` folder in Chrome (double-click it). Read each request and rate two AI answers from 1 to 5. Click **I'm done** at the bottom and copy the text it shows.

---

## Part C: Send us your feedback

1. **Usage log:** extension icon > **Settings** > **Download log (JSON)**. It contains only counts, choices and timings, never your text.
2. Send us that file, the text from Part B, and answers to:

| # | Question | Answer |
|---|---|---|
| 1 | Computer and RAM (e.g. Windows laptop 16 GB, MacBook Air M2 8 GB) | |
| 2 | Did the setup script finish with "All done"? Any errors? | |
| 3 | About how long did the warning take to appear? | |
| 4 | Which prompts (1 to 9) did NOT behave as expected? | |
| 5 | Anything flagged that shouldn't have been? | |
| 6 | Was the warning screen clear? What confused you? (1 to 5) | |
| 7 | Was the placeholder dropdown useful? (1 to 5) | |
| 8 | Would you keep this installed at work or for school? Why or why not? | |
| 9 | One thing you would change | |
