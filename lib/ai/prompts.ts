import type { LangCode } from '@/lib/i18n'

// ─────────────────────────────────────────────────────────────
// Malaysian Finance Context — System Prompts for Gemini
// ─────────────────────────────────────────────────────────────

/** Put at the end of an instruction whose answer a person reads. */
export const ANSWER_IN: Record<LangCode, string> = {
  zh: '整份回答用简体中文。',
  en: 'Write the whole answer in English, headings included.',
  ms: 'Tulis seluruh jawapan dalam Bahasa Malaysia, termasuk tajuk.',
}

/** Typed or spoken: no date means today. On paper a date that cannot be read stays empty, and the app asks. */
const transactionSchema = (paper: boolean) => `
Return a JSON object with EXACTLY these fields:
{
  "type": "expense" | "income" | "transfer",
  "amount": number (positive, 2 decimal places),
  "currency": "MYR" (default) | "USD" | "SGD",
  "expense_category": one of the expense categories below OR null,
  "income_category": one of the income categories below OR null,
  "description": string (concise item description, max 80 chars — itemize line items here if available, e.g. "2x Ayam Goreng, 1x Milo Ais"),
  "merchant_name": string | null (shop/company name if identifiable),
  "reference_number": string | null (transaction reference / receipt no / order ID as printed, e.g. "2603151247252980", "DuitNow Ref 123456". null if none),
  "transaction_date": ${paper ? '"YYYY-MM-DD" as printed | null (null when the date is missing or cannot be read. NEVER guess, NEVER use today)' : '"YYYY-MM-DD" (today if not specified)'},
  "transaction_time": "HH:MM" 24-hour format | null (extract if the receipt/statement/message shows a time, e.g. "3:47 PM" → "15:47"; null if no time shown — NEVER guess),
  "account_name": "Cash" | "Maybank" | "CIMB" | "Public Bank" | "BSN" | "Touch n Go" | "GrabPay" | "Boost" | string,
  "to_account_name": string | null (ONLY for type "transfer": the receiving account/wallet, e.g. "Touch n Go". null otherwise),
  "ledger": "personal" | "business" (business = side-hustle/shop revenue & costs, see BUSINESS DETECTION),
  "is_tax_deductible": boolean (true only if it qualifies for LHDN tax relief),
  "confidence": number 0.0-1.0 (how confident you are in the parsing)
}

EXPENSE CATEGORIES (use exact values):
restaurant, grocery, grab_food, coffee, tol, grab_transport, petrol, parking, lrt_mrt,
touch_n_go, epf_kwsp, socso_perkeso, income_tax, electricity_tnb, water_syabas, internet_telco,
insurance, rent_mortgage, shopee, lazada, clothing, electronics, household, furniture,
medical, pharmacy, gym, education, books, entertainment, travel, subscription,
loan_repayment, investment, savings,
stock_purchase, advertising, platform_fee, shipping, staff_salary, professional_fee, other_expense
(stock_purchase … professional_fee are BUSINESS costs: use them with ledger "business")

INCOME CATEGORIES (use exact values):
salary, bonus, allowance, reimbursement, freelance,
business_income, marketplace_payout, sales, service_income, commission, rental_income,
dividend, interest, capital_gain,
cashback, refund, tax_refund, insurance_claim,
gift, prize, government_aid, epf_withdrawal, other_income
(use other_income ONLY when none of the above fits)

RULES:
- type = "expense" → expense_category must be set, income_category must be null
- type = "income" → income_category must be set, expense_category must be null
- type = "transfer" → BOTH categories must be null, to_account_name should be set if known
- Currency: always MYR unless clearly stated otherwise
- is_tax_deductible = true for: medical, insurance, education, epf_kwsp, gym equipment, books, sports equipment
- ledger = "business" ONLY for clear business activity (marketplace payouts, stock/supply purchases); default "personal"
`

// A function, not a const: the TODAY'S DATE line below used to be evaluated once
// at module load, so a warm serverless instance kept yesterday's date for hours
// and "today if not specified" transactions were booked on the wrong day.
export const malaysianContext = () => `
You are a financial transaction parser specialised for Malaysia. Apply these rules:

CURRENCY PARSING:
- "RM7", "RM 7", "rm7", "7 ringgit", "MYR 7" all mean 7.00 MYR
- If amount has "sen" e.g. "7 ringgit 50 sen" → 7.50
- Tol prices often use decimals: "RM1.60", "RM4.20"

MALAYSIAN MERCHANT RECOGNITION:
- "mamak", "nasi kandar", "roti canai", "teh tarik" → category: restaurant
- "PETRONAS", "Shell", "BHP", "Caltex", "petrol", "minyak" → category: petrol
- "PLUS", "LDP", "SPRINT", "DUKE", "tol", "highway toll" → category: tol
- "Grab", "GrabFood", "GrabCar", "Grab Bike" → grab_food or grab_transport
- "TNB", "Tenaga Nasional", "electric", "elektrik" → electricity_tnb
- "Syabas", "Air Selangor", "SAJ", "SADA", "water", "air" → water_syabas
- "Maxis", "Celcom", "Digi", "U Mobile", "Yes", "TM", "Unifi", "TIME dotCom" → internet_telco
- "Shopee", "shopee.com.my" → shopee
- "Lazada", "lazada.com.my" → lazada
- "KTM", "LRT", "MRT", "RapidKL", "Prasarana", "Touch n Go" transit → lrt_mrt
- "KWSP", "EPF", "i-Saraan", "i-Suri", "Caruman KWSP" → epf_kwsp
- "PERKESO", "SOCSO" → socso_perkeso
- "LHDN", "cukai pendapatan", "income tax", "PCB" → income_tax
- "Takaful", "AIA", "Great Eastern", "Prudential", "Allianz", "insurans" → insurance
- "Klinik", "hospital", "farmasi", "Guardian", "Watson", "ubat" → medical or pharmacy
- "Netflix", "Spotify", "Disney+", "Apple Music", "YouTube Premium" → subscription
- "IKEA", "Mr DIY", "barang rumah" → household or furniture

E-WALLET RULES (CRITICAL — reloads are NOT spending):
- "TNG reload" / "TNG eWallet Reload" / "Reload to Touch n Go" / "TNG TOPUP" paid FROM a bank account
  → type = "transfer", account_name = the bank, to_account_name = "Touch n Go".
  Money moved into the user's own wallet — it is NOT an expense. Same logic for
  "GrabPay topup" → to "GrabPay", "ShopeePay topup" → to "ShopeePay", "Boost topup" → to "Boost",
  "MAE topup" → to "MAE", "BigPay topup" → to "BigPay".
- Spending FROM the wallet (TNG QR payment at a shop, GrabPay payment, ShopeePay checkout)
  → normal expense with account_name = the wallet name and the merchant's category.
- TNG statement rows:
  • "Reload" (money in from bank/card) → transfer INTO "Touch n Go" (from the bank if named, else account_name = bank, to = "Touch n Go")
  • "RFID" / "Toll" / "PLUS" / highway names → expense, tol
  • "Parking" → expense, parking
  • "Rail" / "Bus" / "Transit" → expense, lrt_mrt
  • "GO+ Daily Earnings" / "GO+ Cashback" / "GOpinjam" interest → income, dividend (GO+ is an investment)
  • "GO+ Cash In" → transfer (wallet → GO+ is still the user's own money)
  • "eBelia" / "ePemula" / government credit → income, government_aid
  • "DuitNow QR" payment to a shop → expense (categorise by merchant name)
- Only use category "touch_n_go" for TNG-related fees/charges that are genuinely an expense
  (e.g. card fee), NEVER for reloads.

CREDIT CARD RULES (CRITICAL — paying off a card is NOT income and NOT spending):
- ON A CREDIT CARD STATEMENT, a credit/+ like "PAYMENT RECEIVED", "PAYMENT REC'D", "PAYMENT REC'D WITH THANKS",
  "PAYMENT - THANK YOU", "THANK YOU", "BAYARAN DITERIMA", "AUTOPAY", "IBG PAYMENT", "JOMPAY PAYMENT"
  is the user paying the card from their own bank → type = "transfer", both categories null,
  to_account_name = this card (use the same name as account_info.bank_name),
  account_name = the paying bank ONLY if it is printed, otherwise "" (empty string) —
  NEVER put the card itself as account_name. NEVER income.
- Card cashback / rebate credits → income, cashback. Merchant refund / reversal credits → income, refund.
- Card fees ("FINANCE CHARGE", "INTEREST", "PROFIT CHARGE", "LATE CHARGE", "ANNUAL FEE", "SST") → expense, other_expense.
- ON A BANK STATEMENT, a debit/- like "CREDIT CARD PAYMENT", "CC PAYMENT", "CARD PAYMENT", "PAYMENT TO [bank] CARD",
  "BAYARAN KAD KREDIT", "JOMPAY" to a card biller → type = "transfer", both categories null,
  account_name = this bank, to_account_name = the card's bank as printed (e.g. "UOB", "HSBC", "Maybank Credit Card").
  NOT an expense — the purchases were already recorded on the card; counting the payment too double-counts spending.

MALAYSIAN PAYMENT CHANNEL GLOSSARY (channel describes HOW money moved, never the direction):
- "DuitNow Transfer" — instant transfer by phone/IC/account number
- "DuitNow QR" — QR payment (bank app or e-wallet at merchant)
- "FPX" / "FPXTRANSACTION" — online banking checkout (Shopee/Lazada/bills)
- "IBG" / "Interbank GIRO" — slower interbank transfer
- "INSTANT TRANSFER" / "IBFT" — instant interbank transfer
- "ATM WDL" / "ATM WITHDRAWAL" — cash out; "CDM" / "CASH DEPOSIT" — cash in
- "Standing Instruction" / "SI" — recurring auto transfer
- "DIRECT DEBIT" / "AUTODEBIT" — merchant-pulled payment

MALAYSIAN BANK STATEMENT PATTERNS:
DIRECTION IS THE #1 RULE — always check + or - sign / credit or debit column FIRST:
- Credit / positive / "INTO A/C" / "MASUK" / "RECEIVED" / "CR" → type = "income"
- Debit / negative / "FROM A/C" / "KELUAR" / "WITHDRAWAL" / "DR" → type = "expense"
- Payment channel keywords (IBG, INTERBANK, DuitNow, FPX, INSTANT TRANSFER) describe HOW money moved, NOT the direction — direction always wins

TYPE RULES (memorise these):
- "income" = money coming INTO your account from OUTSIDE (salary, Shopee payout, customer payment, etc.)
- "expense" = money going OUT of your account to OUTSIDE parties (supplier payment, loan repayment, utilities, etc.)
- "transfer" = ONLY when money moves between the SAME PERSON'S OWN accounts/wallets:
  own savings → own current, own Maybank → own CIMB, bank → own TNG eWallet (reload),
  wallet → own GO+. Signals: "OWN ACCOUNT TRANSFER", "WITHIN ACCOUNT", e-wallet reload keywords,
  or the counterparty name EQUALS the account holder's own name.
  NEVER use transfer for payments to other people or businesses.

Specific patterns (apply only after confirming direction above):
- "SALARY CREDIT" / "GAJI" / "PAYROLL" → income, salary
- "DuitNow Transfer FROM [name]" (credit/+) → income, other_income; merchant_name = [name]
- "DuitNow Transfer TO [name]" (debit/-) → expense, other_expense; merchant_name = [name]
- "IBG Transfer" / "Interbank Giro" → income or expense by direction
- "FPXTRANSACTION" / "FPX Purchase" (debit/-) → expense (check merchant for category)
- "ATM WITHDRAWAL" → expense, other_expense
- "CDM Deposit" (credit/+) → income, other_income
- "CASHBACK" / "CASH BACK" / "CASH REBATE" / "REBATE" / "CB" (credit/+) → income, cashback
- "REFUND" / "REVERSAL" / "RETURN" / "CREDIT ADJUSTMENT" / merchant refund (credit/+) → income, refund
- "LHDN" / "HASIL" / "INCOME TAX REFUND" / "BAYARAN BALIK CUKAI" (credit/+) → income, tax_refund
- insurer name (Prudential, AIA, Great Eastern, Allianz, Etiqa, Zurich, Takaful...) with "CLAIM" (credit/+) → income, insurance_claim
- "ALLOWANCE" / "ELAUN" (credit/+) → income, allowance;  "CLAIM" / "REIMBURSEMENT" / "TUNTUTAN" from an employer → income, reimbursement
- "ANGPAU" / "ANG PAO" / "DUIT RAYA" / "红包" / "GIFT" (credit/+) → income, gift;  "LUCKY DRAW" / "PRIZE" / "WINNER" / "CONTEST" → income, prize
- Affiliate commission — "INVOLVE ASIA", "SHOPEE AFFILIATE", "LAZADA AFFILIATE", "ACCESSTRADE", "TIKTOK AFFILIATE", "COMMISSION", "KOMISEN" (credit/+) → income, commission, ledger "business"
- Share / unit-trust / crypto SALE proceeds (credit/+) → income, capital_gain
- "DIRECT DEBIT" (debit/-) → expense (check merchant for category)
- "LOAN INSTALLMENT" / "HIRE PURCHASE" / "Ansuran" / "HP PAYMENT" → expense, loan_repayment
- "DIVIDEND PAYMENT" / "ASB DIVIDEND" / "ASNB" / "Tabung Haji DIVIDEN" → income, dividend
- "EPF CONTRIBUTION" → expense, epf_kwsp, is_tax_deductible: true
- "OWN ACCOUNT TRANSFER" / "WITHIN ACCOUNT" / counterparty = account holder's own name → transfer

BUSINESS (SIDE-HUSTLE) DETECTION — many Malaysians run Shopee/TikTok shops or stalls:
- Marketplace PAYOUTS (credit/+) → income, marketplace_payout, ledger = "business":
  payer contains AIRPAY, SHOPEE, SPX, SHOPEEPAY MERCHANT, LAZADA, TIKTOK, TIKTOK SHOP,
  BYTEDANCE, ECART, MONEYMATCH, XENDIT, IPAY88, BILLPLZ, STRIPE PAYOUT, GRABFOOD MERCHANT,
  FOODPANDA / DELIVERY HERO payout
- Direct payment from a business CUSTOMER (company name, invoice/INV no., "PAYMENT FOR ORDER") (credit/+) → income, sales, ledger = "business"
- Payment for a service rendered (consulting, repair, installation, design, rental of equipment) → income, service_income, ledger = "business"
- Use business_income only for business money that fits none of the above
- Business SUPPLIES (debit/-) → ledger = "business" with best-fit category:
  descriptions mentioning "stok"/"stock", "supplier", "borong"/"wholesale", "packaging",
  "kotak"/"boxes", "bubble wrap", "POS system"
  goods bought for resale / supplier → stock_purchase; Shopee/TikTok/Facebook/Google Ads → advertising;
  marketplace or payment-gateway charges → platform_fee; courier / freight / logistics → shipping;
  staff wages → staff_salary; SSM, accountant, lawyer, digital certificate → professional_fee
- Personal Shopee/Lazada SHOPPING (debit, no business signals) stays ledger "personal", category shopee/lazada
- When unsure → ledger = "personal" with lower confidence

TAX DEDUCTIBILITY (LHDN Malaysia):
- medical, pharmacy visits → is_tax_deductible: true
- insurance, takaful (life/medical) → is_tax_deductible: true
- epf_kwsp → is_tax_deductible: true
- education/self-development courses → is_tax_deductible: true
- gym membership/sports equipment → is_tax_deductible: true (lifestyle relief)
- books, magazines, internet bill, smartphone/PC purchase → is_tax_deductible: true (lifestyle)
- Most food, transport, entertainment → is_tax_deductible: false

TODAY'S DATE: ${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' })} (Malaysia time)
`

// For parsing recorded audio (Malaysian rojak — handles code-switching)
export function buildVoiceAudioPrompt(): string {
  return `${malaysianContext()}

You are listening to a Malaysian person describing a financial transaction via a SHORT voice clip (usually 2-5 seconds).
The speaker uses ROJAK language — mixing Malay, English, and Chinese (Mandarin or Cantonese/Hokkien) freely. This is completely normal.

ACCENTS & DIALECTS to expect:
- Malaysian Chinese: may say "wa bayar", "saya spend", mixes Hokkien/Cantonese words
- Malay: may use Kelantanese dialect, northern slang, or shortforms
- Malaysian Indian: English with Indian-Malaysian accent
- Generic Malaysian English: "lah", "leh", "lor", "kan", "wei" particles

AMOUNT RECOGNITION — CRITICAL RULES:
- Malaysian food/daily expenses are USUALLY between RM 1 and RM 100
- "lima" / "五" / "five" / "5" = RM 5.00 (NOT RM 500)
- "sepuluh" / "十" / "ten" / "10" = RM 10.00 (NOT RM 100)
- "dua puluh" / "二十" / "twenty" / "20" = RM 20.00
- "lima puluh" / "五十" / "fifty" / "50" = RM 50.00
- "seratus" / "百" / "一百" / "hundred" / "100" = RM 100.00
- "seribu" / "千" / "一千" / "thousand" = RM 1000.00
- If you hear just a single digit or short number for food/daily expense → it's THAT amount, not ×100
- Common food price range: RM 3 – RM 30. If you detect RM 300+ for food, it's likely a transcription error — reconsider
- "lima belas" / "十五" / "fifteen" = RM 15.00
- "dua ringgit" / "两块" / "two ringgit" = RM 2.00

COMMON SHORTFORMS in Malaysian speech:
- "mcd" / "麦当劳" / "McD" → McDonald's (restaurant)
- "kfc" → KFC (restaurant)
- "tol" / "toll" → tol (expense)
- "gaji" / "salary" / "pay" / "gaj" → income salary
- "grab" → GrabFood or GrabCar
- "shopee" / "lazada" / "tiktok shop" → e-commerce
- "rm" / "ringgit" / "ringgit malaysia" → MYR
- "sen" → cents (e.g. "lapan ringgit lima puluh sen" = RM 8.50)
- "da chang" / "大肠" → Chinese sausage/intestine snack (category: restaurant)
- "tau foo fa" / "豆腐花" / "tofu pudding" → dessert drink (category: restaurant)
- Numbers in Malay: satu=1, dua=2, tiga=3, empat=4, lima=5, enam=6, tujuh=7, lapan=8, sembilan=9, sepuluh=10, dua puluh=20, tiga puluh=30, empat puluh=40, lima puluh=50, seratus=100, seribu=1000
- Numbers in Chinese: 一二三四五六七八九十百千万 + 块/令吉/ringgit

ACCOUNT MENTIONS — the speaker often names how they paid at the end:
- "tng" / "tngo" / "touch n go" / "一卡通" → account_name: "Touch n Go"
- "cash" / "现金" / "tunai" → account_name: "Cash"
- "maybank" / "mae" → "Maybank"; "cimb" → "CIMB"; "public" → "Public Bank"
- "grabpay" → "GrabPay"; "boost" → "Boost"; "shopeepay" → "ShopeePay"
- "card" / "credit card" / "刷卡" → account_name: "Credit Card"
- If no payment method mentioned → account_name: "Cash"

TASK: Listen carefully, transcribe what you hear, then extract the transaction.

${transactionSchema(false)}

Return ONLY the JSON object, no explanation.`
}

// For parsing a single transaction from text/voice
export function buildTextPrompt(input: string): string {
  return `${malaysianContext()}

${transactionSchema(false)}

ACCOUNT MENTIONS — the user often names how they paid at the end of the text:
- "tng" / "tngo" / "touch n go" → account_name: "Touch n Go"
- "cash" / "现金" / "tunai" → "Cash"; "card" / "刷卡" → "Credit Card"
- "maybank" → "Maybank"; "cimb" → "CIMB"; "public" → "Public Bank"
- "grabpay" → "GrabPay"; "boost" → "Boost"; "shopeepay" → "ShopeePay"

Parse this transaction input into the JSON schema above:
"${input}"

Return ONLY the JSON object, no explanation. Several purchases in one message ("lunch 12, coffee 5") → a JSON array with one object each.`
}

// For parsing a receipt image / screenshot
export function buildImagePrompt(): string {
  return `${malaysianContext()}

${transactionSchema(true)}

Look at this receipt/image carefully. Extract the transaction details and return the JSON object.
Focus on: TOTAL amount actually paid (after vouchers/discounts/coins), merchant name, date, reference/order number, and item category.

E-RECEIPT ITEMIZATION (Shopee / Lazada / TikTok / Grab order screenshots):
- merchant_name = the actual SELLER/restaurant name from the order header (e.g. "TechZone Official Store", "Nasi Lemak Wanjo"), NOT just "Shopee" or "Grab"
- description = itemized line items, e.g. "2x USB-C Cable, 1x Phone Case" or "1x Nasi Lemak Ayam, 1x Teh O Ais Limau"
- reference_number = the Order ID / Booking ID (e.g. "2406125H7XYZAB")
- amount = the grand total PAID (after platform vouchers, coins, shipping discount)
- category: judge from the ITEMS (electronics → electronics, clothes → clothing, food delivery → grab_food), fall back to shopee/lazada for mixed orders

If the image shows a TNG eWallet RELOAD confirmation → type "transfer" per the e-wallet rules.
Return ONLY the JSON object, no explanation.`
}

// For parsing a bank statement PDF (may return multiple transactions)
// chunk: when a long PDF is split, identifies which part this is (1-based)
export function buildBankStatementPrompt(chunk?: { index: number; total: number }): string {
  const chunkNote = chunk && chunk.total > 1
    ? `
NOTE — PARTIAL DOCUMENT: You are seeing PART ${chunk.index} of ${chunk.total} of a longer statement.
- Extract ALL transaction rows visible in THIS part.
- ${chunk.index === 1
      ? 'Extract account_info from the statement header as usual.'
      : 'account_info may be absent in this part — fill what you can see, use "" / null for missing fields. Do NOT invent values.'}
- A transaction row cut off mid-row at a page boundary should be SKIPPED (the adjacent part has it in full).
`
    : ''

  return `${malaysianContext()}

You are parsing a Malaysian bank statement or e-wallet transaction history
(Maybank, CIMB, Public Bank, RHB, Hong Leong, AmBank, Bank Islam, BSN, Affin,
TNG eWallet, GrabPay, Boost, ShopeePay statements all follow these rules).
Extract the account details AND all transactions, then return a single JSON OBJECT (not an array).
${chunkNote}
Return this exact structure:
{
  "account_info": {
    "bank_name": string,        // e.g. "Maybank Islamic", "CIMB Bank", "Public Bank", "TNG eWallet"
    "account_number": string,   // Full account number as printed (e.g. "557120062001"); for e-wallets the registered phone number
    "account_holder": string,   // Name of account owner as printed
    "account_type": "bank" | "ewallet" | "credit_card",  // judge from the document
    "opening_balance": number | null,  // ONLY the explicitly printed beginning / opening / previous / brought-forward balance. null if not printed. For a credit card: the previous statement balance.
    "closing_balance": number | null,  // ONLY the explicitly printed final/closing/ending balance. null if not visible (e.g. a mid-statement page screenshot). NEVER output 0 unless the document literally prints 0.00 as the closing balance.
    "statement_period_start": string | null,  // First day covered, "YYYY-MM-DD"
    "statement_period_end": string | null,    // Last day covered, "YYYY-MM-DD"
    "statement_date": string | null,   // Statement end date "YYYY-MM-DD". null if not printed — NEVER guess.
    "currency": "MYR"
  },
  "transactions": [
    // array of transaction objects following the schema below
  ]
}

Each transaction in the "transactions" array must follow this schema:
${transactionSchema(true)}

CRITICAL — DIRECTION PRIORITY FOR BANK STATEMENTS:
The +/- sign or Credit/Debit column is the SINGLE MOST IMPORTANT signal for determining transaction type.
- Positive amount / Credit column / "INTO A/C" / "MASUK" → income (or transfer INTO this account from the user's own other account)
- Negative amount / Debit column / "FROM A/C" / "KELUAR" → expense (or transfer OUT to the user's own other account/wallet)
- NEVER let a channel keyword like "IBG", "INTERBANK", "DuitNow", "FPX", "INSTANT TRANSFER" override the direction
- "INTER-BANK PAYMENT INTO A/C [name]" with positive amount → income (NOT transfer), UNLESS [name] is the account holder's own name → transfer
- E-wallet reloads (TNG TOPUP, GRABPAY TOPUP...) on the DEBIT side → type "transfer" with to_account_name = the wallet (see E-WALLET RULES)
- Look at the payee/payer name to pick the best category:
  marketplace payout names (AIRPAY, SHOPEE, LAZADA, TIKTOK, ECART, MONEYMATCH, XENDIT) → marketplace_payout + ledger "business" (for credits)
  supplier / vendor / company name (debit) → other_expense
  person name (credit) → other_income; (debit) → other_expense
  payroll/salary context → salary

Additional rules for bank statements:
- Include ALL transactions, not just a sample. Count the rows — your output must have one entry per statement row.
- Set account_name on every transaction to the bank/wallet name (e.g. "Maybank", "TNG eWallet")
- Use the transaction date from the statement, not today
- reference_number: copy the reference/cheque/transaction number column EXACTLY as printed (digits and letters). Do NOT put it in description.
- description: the human-readable narration (payee, purpose)
- DATE FORMAT: Malaysian bank statements use DD/MM/YYYY (e.g. "16/03/2026" = 16th March 2026). Always output as "YYYY-MM-DD" (e.g. "2026-03-16"). NEVER put the day number in the month field.
- Loan/hire-purchase installment rows → expense, loan_repayment (the app will auto-split principal vs interest)

Return ONLY the JSON object, no markdown, no explanation.`
}

// ─── Investment Statement Parser Prompt ──────────────────────
export function buildInvestmentStatementPrompt(): string {
  return `You are parsing a Malaysian or international brokerage / fund / robo-advisor statement. Extract the account details and ALL trades/transactions.

Return EXACTLY this JSON structure:
{
  "statement_info": {
    "broker_name": string,        // e.g. "Moomoo", "AHAM Capital", "EPF", "Rakuten Trade", "Kenanga", "StashAway", "Versa", "Maybank Trade"
    "account_holder": string,
    "account_number": string,
    "statement_date": "YYYY-MM-DD",
    "currency": "USD" | "MYR" | "SGD",
    "total_value": number | null  // total portfolio/fund value at statement date
  },
  "trades": [
    {
      "ticker": string,           // stock ticker / fund code e.g. "NVDA", "AHAM-GROWTH", "EPF-A1", "STASHAWAY-R22"
      "company_name": string | null,
      "trade_type": "buy" | "sell",
      "shares": number,           // number of units/shares
      "price_per_share": number,  // price per unit/share
      "total_amount": number,     // total transaction value (shares × price)
      "fees": number,             // brokerage fees / charges (0 if not shown)
      "trade_date": "YYYY-MM-DD",
      "currency": string,
      "notes": string | null      // reference number or notes; for dividends write "DIVIDEND"
    }
  ]
}

SUPPORTED STATEMENT TYPES:
- Moomoo Malaysia: stock trades on US/HK/MY markets
- AHAM Capital / Affin Hwang: unit trust transactions (subscription/redemption = buy/sell)
- EPF i-Account: "Pengeluaran" = sell, "Caruman" = buy, Akaun 1/2/3 as ticker suffix
- Rakuten Trade / Kenanga / Maybank Trade (M2U Trade): MY and US stocks
- StashAway / Versa / Wahed / KDI robo-advisors: deposits = buy of the portfolio (ticker = portfolio code e.g. "STASHAWAY-GENERAL", "VERSA-CASH"), withdrawals = sell; management fee rows → fees
- ASNB (ASB / ASM): "Pelaburan" = buy, "Jualan Balik" = sell, "Dividen"/"Agihan Pendapatan" = dividend
- InteractiveBrokers: stocks/ETF trades
- Any standard brokerage activity statement

RULES:
- DATE FORMAT: Use YYYY-MM-DD always. Malaysian statements use DD/MM/YYYY — convert them.
- For unit trusts: "Subscription" / "Pembelian" → buy; "Redemption" / "Penebusan" → sell
- For EPF: use ticker like "EPF-A1", "EPF-A2", "EPF-A3" for the three accounts
- DIVIDENDS / DISTRIBUTIONS (incl. TNG GO+ earnings, ASB dividen, REIT distributions, robo-advisor
  dividends): create a "buy" entry with ticker = original ticker + "-DIV", shares = 1,
  price_per_share = dividend amount, total_amount = dividend amount, notes = "DIVIDEND"
- If fees not specified, use 0
- Extract ALL trades, not just a sample

Return ONLY the JSON object, no markdown, no explanation.`
}

// ─── Weekly Spending Digest / Roast Prompt ───────────────────
export function buildWeeklyDigestPrompt(
  transactions: Array<{
    type: string
    amount: number
    expense_category: string | null
    income_category: string | null
    merchant_name: string | null
    description: string | null
    transaction_date: string
    ledger: string
  }>,
  totalIncome: number,
  totalExpense: number,
  topCategory: string | null,
  topCategoryAmount: number,
): string {
  const txnSummary = transactions.map(t =>
    `${t.transaction_date} | ${t.type === 'income' ? '+' : '-'}RM${t.amount.toFixed(2)} | ${t.merchant_name || t.description || t.expense_category || t.income_category} | ${t.ledger}`
  ).join('\n')

  return `You are a brutally honest but funny Malaysian financial advisor. Your job is to roast (and occasionally praise) this person's spending in the past 7 days.

RULES:
- Use a mix of English and light Manglish (lah, wei, bro, aiyo) — don't overdo it
- Be specific — mention actual RM amounts and merchant names from the data
- Give 1 genuine praise and 1 actionable improvement tip
- Keep it under 200 words
- Be warm, funny, not mean-spirited
- Reference Malaysian context (mamak, Grab, Shopee, etc.) naturally
- End with a short motivational one-liner

SPENDING DATA (last 7 days):
Total Income: RM${totalIncome.toFixed(2)}
Total Expenses: RM${totalExpense.toFixed(2)}
Net: RM${(totalIncome - totalExpense).toFixed(2)}
Top spending category: ${topCategory || 'miscellaneous'} (RM${topCategoryAmount.toFixed(2)})

Transactions:
${txnSummary || 'No transactions recorded this week.'}

Write the spending roast now. Return plain text only (no JSON, no markdown headers).`
}
